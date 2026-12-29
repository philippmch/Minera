// The first rows of a transformation, and all of them as a file (round PO):
// features of 600,000 cases were 97 MB for a table that shows 25 rows at a
// time, prediction targets of 6.8 million events 187 MB.
// Included by minera_server.cpp before transformation_json.

// `rows=<number>` of the app's requests: a result of more rows than that comes
// with those of its first cases, and says how many there are in all.
std::optional<std::size_t> asked_rows(const httplib::Request& request, bool include_source) {
  if (!request.has_param("rows")) return std::nullopt;
  const auto text = request.get_param_value("rows");
  std::size_t most = 0;
  const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), most);
  if (!include_source || error != std::errc() || end != text.data() + text.size() || most == 0 || most > 100000)
    throw std::invalid_argument("rows is a number from 1 up to 100000, with include_source");
  return most;
}

// Whether the request asks for the whole table as CSV.
bool asked_csv(const httplib::Request& request, bool include_source) {
  if (!request.has_param("output")) return false;
  if (!include_source || request.get_param_value("output") != "csv")
    throw std::invalid_argument("this result has no output named " + request.get_param_value("output"));
  return true;
}

// What a cut answer says of the whole: the cases it names are the first ones.
struct ShownPart {
  std::size_t cases = 0;
  std::uint64_t rows = 0;
};

// The part to show of a table where case t has `rows_of(t)` rows; none where
// all of it is.
template <class RowsOf>
std::optional<ShownPart> shown_part(std::size_t cases, std::size_t most, const RowsOf& rows_of) {
  ShownPart part;
  bool full = false;
  for (std::size_t t = 0; t < cases; ++t) {
    part.rows += rows_of(t);
    if (part.rows > most && t > 0) full = true;
    if (!full) part.cases = t + 1;
  }
  return full ? std::optional(part) : std::nullopt;
}

// Lines of a CSV file, sent some at a time.
class CsvLines {
 public:
  explicit CsvLines(std::function<bool(std::string_view)> send) : send_(std::move(send)) {}
  void text(std::string_view cell) {
    comma();
    append_csv_cell(out_, cell);
  }
  void number(double value) {
    comma();
    if (std::isnan(value)) out_ += "NaN";
    else if (std::isinf(value)) out_ += value < 0 ? "-Infinity" : "Infinity";
    else {
      char buffer[40];
      const bool whole = value == std::trunc(value) && std::fabs(value) < 1e15;
      const auto written = whole ? std::to_chars(buffer, buffer + sizeof buffer, static_cast<std::int64_t>(value))
                                 : std::to_chars(buffer, buffer + sizeof buffer, value);
      out_.append(buffer, written.ptr);
    }
  }
  // False once nobody reads on.
  bool end_line() {
    out_ += "\r\n";
    first_ = true;
    return out_.size() < (std::size_t{1} << 20) || flush();
  }
  bool flush() {
    const bool wanted = out_.empty() || send_(out_);
    out_.clear();
    return wanted;
  }

 private:
  void comma() {
    if (!first_) out_ += ',';
    first_ = false;
  }
  std::function<bool(std::string_view)> send_;
  std::string out_;
  bool first_ = true;
};

// Answers with the file `write(lines)` writes; it is false once nobody reads on.
void respond_csv_lines(httplib::Response& response, std::function<bool(CsvLines&)> write) {
  response.set_chunked_content_provider("text/csv; charset=utf-8", [write = std::move(write)](std::size_t, httplib::DataSink& sink) {
    try {
      CsvLines lines([&](std::string_view part) { return sink.write(part.data(), part.size()); });
      if (!write(lines) || !lines.flush()) return false;
      sink.done();
      return true;
    } catch (const std::exception&) {
      return false;
    }
  });
}

bool write_targets_csv(const minera::EventLog& log, const minera::LogToTargetOptions& options, CsvLines& lines) {
  bool wanted = true;
  minera::scan_log_to_target(
      log, options,
      [&](const minera::LogToTargetResult& head) {
        for (const auto* name : {"source_case_position", "source_case_id", "event_position", "row_kind"}) lines.text(name);
        for (const auto& name : head.classes) lines.text(name);
        wanted = lines.end_line();
      },
      [&](std::size_t t, std::vector<std::vector<double>>&& rows) {
        const auto events = log.traces[t].events.size();
        for (std::size_t i = 0; wanted && i < rows.size(); ++i) {
          lines.number(static_cast<double>(t));
          lines.text(log.traces[t].case_id);
          lines.number(static_cast<double>(i));
          lines.text(i < events ? "event" : "padding");
          for (const auto value : rows[i]) lines.number(value);
          wanted = lines.end_line();
        }
        return wanted;
      });
  return wanted;
}

bool write_features_csv(const minera::EventLog& log, const minera::LogToFeaturesResult& result, CsvLines& lines) {
  using Variant = minera::LogToFeaturesVariant;
  const auto head = [&](std::initializer_list<const char*> names) {
    for (const auto* name : names) lines.text(name);
    for (const auto& name : result.feature_names) lines.text(name);
    return lines.end_line();
  };
  if (result.variant == Variant::TEMPORAL) {
    if (!head({"bucket_position", "timestamp_epoch_seconds", "timestamp_epoch_nanoseconds"})) return false;
    for (std::size_t i = 0; i < result.temporal_rows.size(); ++i) {
      const auto& row = result.temporal_rows[i];
      lines.number(static_cast<double>(i));
      lines.number(row.timestamp);
      lines.text(row.timestamp_ns.value_or(""));
      for (const auto& cell : row.values) {
        if (const auto* number = std::get_if<double>(&cell)) lines.number(*number);
        else lines.text(std::get<std::string>(cell));
      }
      if (!lines.end_line()) return false;
    }
    return true;
  }
  if (result.variant == Variant::EVENT_BASED) {
    if (!head({"source_case_position", "source_case_id", "event_position", "row_kind"})) return false;
    for (std::size_t t = 0; t < result.event_rows.size(); ++t)
      for (std::size_t i = 0; i < result.event_rows[t].size(); ++i) {
        lines.number(static_cast<double>(t));
        lines.text(log.traces[t].case_id);
        lines.number(static_cast<double>(i));
        lines.text(i < log.traces[t].events.size() ? "event" : "padding");
        for (const auto value : result.event_rows[t][i]) lines.number(value);
        if (!lines.end_line()) return false;
      }
    return true;
  }
  const bool named = !result.case_ids.empty();
  if (!(named ? head({"source_case_position", "source_case_id", "result_case_id"}) : head({"source_case_position", "source_case_id"})))
    return false;
  const auto rows = result.packed ? result.packed->rows
                    : result.trace_rows.empty() ? result.trace_numbers.size() : result.trace_rows.size();
  for (std::size_t t = 0; t < rows; ++t) {
    lines.number(static_cast<double>(t));
    lines.text(log.traces[t].case_id);
    if (named) lines.text(result.case_ids[t]);
    if (result.packed) {
      for (const auto value : result.packed->row(t)) lines.number(value);
    } else if (result.trace_rows.empty()) {
      for (const auto value : result.trace_numbers[t]) lines.number(value);
    } else {
      for (const auto& cell : result.trace_rows[t]) {
        if (const auto* number = std::get_if<double>(&cell)) lines.number(*number);
        else if (const auto& attribute = std::get<minera::EventAttribute>(cell); attribute.is_null) lines.text("null");
        else lines.text(attribute.value);
      }
    }
    if (!lines.end_line()) return false;
  }
  return true;
}

// The rows of a features table: one a case, or each case's own. None for
// temporal rows, which are few.
std::optional<ShownPart> cut_features(minera::LogToFeaturesResult& result, std::size_t most) {
  using Variant = minera::LogToFeaturesVariant;
  if (result.variant == Variant::TEMPORAL) return std::nullopt;
  if (result.variant == Variant::EVENT_BASED) {
    const auto part = shown_part(result.event_rows.size(), most, [&](std::size_t t) { return result.event_rows[t].size(); });
    if (part) result.event_rows.resize(part->cases);
    return part;
  }
  if (result.packed) {
    const auto part = shown_part(result.packed->rows, most, [](std::size_t) { return std::size_t{1}; });
    const auto rows = part ? part->cases : result.packed->rows;
    for (std::size_t t = 0; t < rows; ++t) result.trace_numbers.push_back(result.packed->row(t));
    result.packed.reset();
    return part;
  }
  const auto part = shown_part(result.trace_rows.empty() ? result.trace_numbers.size() : result.trace_rows.size(), most,
                               [](std::size_t) { return std::size_t{1}; });
  if (!part) return std::nullopt;
  if (!result.trace_rows.empty()) result.trace_rows.resize(part->cases);
  else result.trace_numbers.resize(part->cases);
  if (!result.case_ids.empty()) result.case_ids.resize(part->cases);
  return part;
}
