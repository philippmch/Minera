// The object-centric log of a request. Included by minera_server.cpp, inside its anonymous namespace.
//
// The app shows one object-centric log and asks about it with every click: another model, a tool, an export. Reading
// 665,000 events takes seconds, so the log read last is kept (round MT). Until round OH the app sent the whole file
// each time, up to 440 MB, for the server to see that it was the same one, and an XML or SQLite file came as the JSON
// the server had made of it. Now the file goes up once, as it is:
// - "keep_log" set to true asks to keep the log under a name, answered in X-Minera-Kept-Log;
// - "kept_log" with that name stands for the file in the requests that follow. Once the server no longer has it, the
//   answer is 410 and the app sends the file again;
// - a prepared log that the app is about to open ("open_output") is read right after it was written, from the file the
//   app gets, and answered with its name in X-Minera-Kept-Output (round PV: the app sent 214 MB straight back).

// Object-centric files may be as large as the tables of /api/mine; the memory budget decides what fits.
constexpr std::size_t kMaxOcelBytes = kMaxLogUploadBytes;
// What reading a file takes at most, as a multiple of its bytes (measured on 16 to 440 MB: JSON 5.5, OCEL 1.0 JSON 15,
// 1.0 XML 10, 2.0 XML 5.5, SQLite 5.5, CSV 14.5; a 2.0 JSON file whose types stand behind its lists 9).
constexpr unsigned kOcelJsonMemory = 10, kOcelClassicJsonMemory = 15, kOcelXmlMemory = 10, kOcelSqliteMemory = 6, kOcelCsvMemory = 16;
// Smaller files are read again, which costs less than keeping them.
constexpr std::size_t kKeptOcelBodyBytes = std::size_t{1} << 20;
// A log read from more JSON than this holds on to little of what the document took (parse_ocel_json_to_keep).
constexpr std::size_t kSettledOcelBytes = std::size_t{16} << 20;

// An object-centric upload as the reader takes it, inflated when it came compressed.
std::string inflated_ocel(std::string body, const char* what) {
  if (!minera::detail::is_gzip_data(body)) return body;
  try {
    return minera::detail::gzip_decompress(body, kMaxOcelBytes);
  } catch (const minera::detail::GzipOutputLimitError&) {
    throw std::invalid_argument(std::string("the compressed ") + what + " is larger than " +
                                minera::ocel_limit_text(kMaxOcelBytes) + " once inflated");
  }
}

struct KeptOcel {
  std::string id;    // empty where nobody asked for a name
  std::string body;  // empty where it goes by its name
  bool literal_names = false;
  std::shared_ptr<const minera::Ocel> log;
};
std::mutex g_kept_ocel_mutex;
std::shared_ptr<const KeptOcel> g_kept_ocel;

// What the request handled on this thread said about its log.
struct OcelRequestLog {
  bool keep = false;                      // keep_log
  std::shared_ptr<const KeptOcel> named;  // kept_log
  std::string kept_id;                    // the name its log is kept under now
  bool gone = false;                      // the named log was read in another way than this request needs
  bool open_output = false;               // the answer is a log the app opens next
};
thread_local OcelRequestLog* t_ocel_request = nullptr;

constexpr const char* kKeptOcelGone = "the server no longer has this log; send it in the form field log";

// Whether a multipart field is one of the two above, for routes that refuse fields they do not know.
bool names_ocel_log(std::string_view field) { return t_ocel_request && field == "keep_log"; }

void refuse_ocel_beyond_memory(std::size_t bytes, unsigned times, const char* what) {
  const auto needed = static_cast<std::uint64_t>(bytes) * times, budget = mine_memory_budget();
  if (needed <= budget) return;
  const auto mib = [](std::uint64_t value) { return std::to_string((value + (1u << 20) - 1) >> 20) + " MiB"; };
  throw std::invalid_argument("reading this " + mib(bytes) + " of " + what + " would need about " + mib(needed) +
                              " of memory, more than the server's budget of " + mib(budget) +
                              ". Open a shorter period or fewer objects of it, or start minera_server with a larger "
                              "--mine-memory-budget.");
}

minera::Ocel read_ocel_database(const std::string& bytes, const minera::OcelSqliteOptions& options = {}) {
  refuse_ocel_beyond_memory(bytes.size(), kOcelSqliteMemory, "OCEL SQLite");
  // A private directory holds the database; it is removed with this call, and on SIGTERM/SIGINT.
  minera::secure_temp::PrivateDirectory directory("minera_ocel_");
  const auto file = directory.file("ocel.sqlite");
  {
    std::ofstream output(file, std::ios::binary | std::ios::trunc);
    if (!output) throw std::runtime_error("cannot create temporary SQLite upload");
    output.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    if (!output.flush()) throw std::runtime_error("cannot write temporary SQLite upload");
  }
  return minera::import_ocel_sqlite(file, options);
}

// The app shows a database, an XML or a CSV file as the log it holds, not as the
// frames pm4py reads it into (round OH; the exchange routes keep those): a
// time kept as a text is the time it says, and the rows a reader counted are
// no attribute of an object. False where an event is listed twice, which only
// the JSON reader makes one of.
bool as_opened(minera::Ocel& log) {
  for (auto& change : log.object_changes) {
    if (change.raw_time == minera::OcelRawTime::kStr && minera::parse_timestamp(change.timestamp))
      change.raw_time = minera::OcelRawTime::kNone;
    std::erase_if(change.cells, [](const auto& cell) { return cell.key == minera::kOcelCumcountColumn; });
  }
  std::unordered_set<std::string_view> ids(log.events.size());
  for (const auto& event : log.events)
    if (!ids.insert(event.id).second) return false;
  return true;
}

// Whether a file begins with the header of pm4py's object-centric CSV (as the app tells one).
bool is_ocel_csv(std::string_view bytes) {
  const auto line = bytes.substr(0, std::min<std::size_t>(bytes.find_first_of("\r\n"), std::size_t{1} << 16));
  return line.find("ocel:eid") != std::string_view::npos && line.find("ocel:activity") != std::string_view::npos &&
         line.find("ocel:timestamp") != std::string_view::npos && line.find_first_of("{<") == std::string_view::npos;
}

// A log file of any object-centric format, told by its first bytes.
minera::Ocel read_ocel_file(const std::string& bytes, bool literal_names = false) {
  if (minera::detail::is_gzip_data(bytes)) return read_ocel_file(inflated_ocel(bytes, "OCEL file"), literal_names);
  const auto json = [literal_names](const std::string& text) {
    minera::OcelJsonLimits limits;
    limits.max_bytes = kMaxOcelBytes;
    limits.max_nodes *= 8;
    if (text.size() >= kSettledOcelBytes) return minera::detail::parse_ocel_json_to_keep(text, limits, literal_names);
    return literal_names ? minera::parse_ocel_json_literal_names(text, limits) : minera::parse_ocel_json(text, limits);
  };
  std::optional<minera::Ocel> log;
  if (bytes.starts_with(std::string_view("SQLite format 3\0", 16))) {
    log = read_ocel_database(bytes);
  } else {
    const auto first = bytes.find_first_not_of(" \t\r\n", bytes.starts_with("\xEF\xBB\xBF") ? 3 : 0);
    if (first != std::string::npos && bytes[first] == '<') {
      refuse_ocel_beyond_memory(bytes.size(), kOcelXmlMemory, "OCEL XML");
      minera::OcelXmlImportOptions options;
      options.max_bytes = kMaxOcelBytes;
      log = minera::parse_ocel_xml(bytes, options);
    } else if (is_ocel_csv(bytes)) {
      refuse_ocel_beyond_memory(bytes.size(), kOcelCsvMemory, "object-centric CSV");
      log = minera::parse_ocel_csv(bytes);
    }
  }
  if (!log) {
    const bool classic = std::string_view(bytes).substr(0, 4096).find("\"ocel:") != std::string_view::npos;
    refuse_ocel_beyond_memory(bytes.size(), classic ? kOcelClassicJsonMemory : kOcelJsonMemory, "OCEL JSON");
    return json(bytes);
  }
  // Names read as they are written is a way to read the JSON of a log.
  return !as_opened(*log) || literal_names ? json(minera::serialize_ocel_json(*log, minera::OcelJsonFormat::kStandard)) : std::move(*log);
}

// Reads a file as the log that is kept from now on: under a name, which `id` gets, or beside its bytes.
std::shared_ptr<const minera::Ocel> read_and_keep_ocel(const std::string& body, bool literal_names, bool by_name, std::string& id) {
  release_kept_ocel();  // not both the old and the new one while this is read
  // Its events' and objects' numbers are kept with it (round OL).
  const std::shared_ptr<const minera::Ocel> log(new minera::Ocel(read_ocel_file(body, literal_names)), [](const minera::Ocel* gone) {
    minera::ocel_ids::forget_index_of(gone);
    delete gone;
  });
  minera::ocel_ids::keep_index_of(*log);
  g_trim_after_send = true;
  try {
    auto kept = std::make_shared<KeptOcel>();
    if (by_name) kept->id = next_kept_upload_id();
    else kept->body = body;
    kept->literal_names = literal_names;
    kept->log = log;
    id = kept->id;
    std::lock_guard<std::mutex> lock(g_kept_ocel_mutex);
    g_kept_ocel = std::move(kept);
  } catch (const std::bad_alloc&) {
    id.clear();  // Answered without keeping it.
  }
  return log;
}

std::shared_ptr<const minera::Ocel> read_ocel_json(const std::string& body, bool literal_names = false) {
  auto* const request = t_ocel_request;
  if (request && request->named && body == request->named->id) {
    if (request->named->literal_names != literal_names) {
      request->gone = true;
      throw std::invalid_argument(kKeptOcelGone);
    }
    request->kept_id = request->named->id;
    return request->named->log;
  }
  const auto read = [&] { return std::make_shared<const minera::Ocel>(read_ocel_file(body, literal_names)); };
  if (body.size() < kKeptOcelBodyBytes) return read();
  const bool by_name = request && request->keep;
  if (!by_name) {
    std::shared_ptr<const KeptOcel> kept;
    {
      std::lock_guard<std::mutex> lock(g_kept_ocel_mutex);
      kept = g_kept_ocel;
    }
    if (kept && !kept->body.empty() && kept->literal_names == literal_names && kept->body == body) return kept->log;
  }
  std::string id;
  auto log = read_and_keep_ocel(body, literal_names, by_name, id);
  if (by_name) request->kept_id = std::move(id);
  return log;
}

// Lets the kept log go: another kind of log opens, or memory ran out.
void release_kept_ocel() {
  std::shared_ptr<const KeptOcel> kept;
  std::lock_guard<std::mutex> lock(g_kept_ocel_mutex);
  kept.swap(g_kept_ocel);
}

// A route that reads an object-centric log from the multipart field `field`, or by the name it is kept under.
httplib::Server::Handler ocel_log_route(httplib::Server::Handler handler, std::string field = "log") {
  return [handler = std::move(handler), field = std::move(field)](const httplib::Request& request,
                                                                  httplib::Response& response) {
    OcelRequestLog log;
    struct Scope {
      OcelRequestLog* previous = t_ocel_request;
      ~Scope() { t_ocel_request = previous; }
    } scope;
    t_ocel_request = &log;
    const auto refuse = [&](int status, const std::string& message) {
      response.status = status;
      response.set_content(error_json(message), "application/json");
    };
    if (request.has_file("keep_log")) {
      const auto value = request.get_file_value("keep_log").content;
      if (value != "true" && value != "false") return refuse(400, "keep_log expects true or false");
      log.keep = value == "true";
    }
    if (request.has_file("kept_log")) {
      if (request.has_file(field)) return refuse(400, "send either " + field + " or kept_log");
      const auto id = request.get_file_value("kept_log").content;
      {
        std::lock_guard<std::mutex> lock(g_kept_ocel_mutex);
        if (g_kept_ocel && !id.empty() && g_kept_ocel->id == id) log.named = g_kept_ocel;
      }
      if (!log.named) return refuse(410, kKeptOcelGone);
      auto named = request;
      named.files.erase("kept_log");
      httplib::MultipartFormData file;
      file.name = field;
      file.filename = "log";
      file.content = id;
      named.files.emplace(field, std::move(file));
      handler(named, response);
      if (log.gone) refuse(410, kKeptOcelGone);
    } else {
      handler(request, response);
    }
    if (!log.kept_id.empty()) response.set_header("X-Minera-Kept-Log", log.kept_id);
    if (log.open_output && response.body.size() >= kKeptOcelBodyBytes && (response.status == -1 || response.status == 200)) {
      log.named.reset();  // the log it was made of goes first
      try {
        std::string id;
        read_and_keep_ocel(response.body, false, true, id);
        if (!id.empty()) response.set_header("X-Minera-Kept-Output", id);
      } catch (const std::exception&) {
        // The app sends the file then, and hears what is wrong with it.
      }
    }
  };
}
