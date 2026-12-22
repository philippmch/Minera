#include "minera/sqlite_view.hpp"

#include <memory>
#include <stdexcept>
#include <vector>

#ifdef MINERA_HAS_SQLITE
#ifdef _WIN32
#include <winsqlite/winsqlite3.h>
#else
#include <sqlite3.h>
#endif
#include "sqlite_untrusted.hpp"
#endif

// Round LM-C81: the event log someone prepared in a database is often a view
// ("SELECT order_id, 'Shipped', shipped_at FROM shipments UNION ALL ...").
// The app reads a database's tables in the browser; only SQLite can compute a
// view, so those are asked for here.

namespace minera {

#ifdef MINERA_HAS_SQLITE
namespace {

using Clock = std::chrono::steady_clock;
using Handle = std::unique_ptr<sqlite3, decltype(&sqlite3_close)>;
using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;

constexpr std::size_t kMaxViews = 100;

void append_json(std::string& out, const char* text, std::size_t size) {
  constexpr char kHex[] = "0123456789abcdef";
  out += '"';
  for (std::size_t i = 0; i < size; ++i) {
    const auto c = static_cast<unsigned char>(text[i]);
    if (c == '"' || c == '\\') {
      out += '\\';
      out += static_cast<char>(c);
    } else if (c < 32) {
      out += "\\u00";
      out += kHex[c >> 4];
      out += kHex[c & 15];
    } else {
      out += static_cast<char>(c);
    }
  }
  out += '"';
}

Statement prepare(sqlite3* db, const std::string& sql) {
  sqlite3_stmt* raw = nullptr;
  const auto status = sqlite3_prepare_v2(db, sql.c_str(), static_cast<int>(sql.size()), &raw, nullptr);
  Statement statement(raw, &sqlite3_finalize);
  if (status != SQLITE_OK || !raw) throw std::invalid_argument(sqlite3_errmsg(db));
  return statement;
}

std::vector<std::string> view_names(sqlite3* db) {
  std::vector<std::string> names;
  const auto statement = prepare(db, "SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY rowid");
  int status = SQLITE_ROW;
  while ((status = sqlite3_step(statement.get())) == SQLITE_ROW) {
    if (const auto* text = sqlite3_column_text(statement.get(), 0))
      names.emplace_back(reinterpret_cast<const char*>(text),
                         static_cast<std::size_t>(sqlite3_column_bytes(statement.get(), 0)));
  }
  if (status != SQLITE_DONE) throw std::invalid_argument("this is not a readable SQLite database");
  return names;
}

// Appends the columns and rows of one view; `out` is left as it was when that fails.
void append_view(sqlite3* db, const std::string& name, const SqliteViewOptions& options, std::string& out) {
  std::string quoted = "\"";
  for (const char c : name) quoted += c == '"' ? "\"\"" : std::string(1, c);
  quoted += '"';
  const auto statement = prepare(db, "SELECT * FROM " + quoted);
  const int columns = sqlite3_column_count(statement.get());
  std::string part = ",\"columns\":[";
  for (int i = 0; i < columns; ++i) {
    if (i) part += ',';
    const std::string column = sqlite3_column_name(statement.get(), i);
    append_json(part, column.data(), column.size());
  }
  part += "],\"rows\":[";
  std::size_t rows = 0;
  bool complete = true;
  for (;;) {
    const int status = sqlite3_step(statement.get());
    if (status == SQLITE_DONE) break;
    if (status != SQLITE_ROW) {
      // Rows were read, only their number is not known: enough to say what the view holds.
      if (status == SQLITE_INTERRUPT && options.view.empty() && rows > options.max_rows) {
        complete = false;
        break;
      }
      throw std::invalid_argument(status == SQLITE_INTERRUPT ? "it takes too long to compute"
                                                             : sqlite3_errmsg(db));
    }
    if (++rows > options.max_rows) continue;
    if (rows > 1) part += ',';
    part += '[';
    for (int i = 0; i < columns; ++i) {
      if (i) part += ',';
      const int type = sqlite3_column_type(statement.get(), i);
      const auto* text = type == SQLITE_NULL || type == SQLITE_BLOB ? nullptr : sqlite3_column_text(statement.get(), i);
      if (!text) part += "null";
      else append_json(part, reinterpret_cast<const char*>(text),
                       static_cast<std::size_t>(sqlite3_column_bytes(statement.get(), i)));
    }
    part += ']';
    if (out.size() + part.size() > options.max_output_bytes)
      throw std::length_error("its rows are more than " + std::to_string(options.max_output_bytes >> 20) + " MB");
  }
  part += "],\"row_count\":" + std::to_string(rows) + ",\"complete\":" + (complete ? "true" : "false");
  out += part;
}

}  // namespace

std::string sqlite_views_json(const std::filesystem::path& database, const SqliteViewOptions& options) {
  sqlite3* raw = nullptr;
  const auto name = database.u8string();
  const auto status = sqlite3_open_v2(reinterpret_cast<const char*>(name.c_str()), &raw, SQLITE_OPEN_READONLY, nullptr);
  const Handle db(raw, &sqlite3_close);
  if (status != SQLITE_OK) throw std::invalid_argument("this is not a readable SQLite database");
  detail::harden_untrusted_sqlite(raw);
  // A view may join a table with itself without end: the time is for all of them together.
  const auto deadline = Clock::now() + options.timeout;
  sqlite3_progress_handler(
      raw, 1000, [](void* until) { return Clock::now() > *static_cast<const Clock::time_point*>(until) ? 1 : 0; },
      const_cast<Clock::time_point*>(&deadline));
  auto names = view_names(raw);
  if (!options.view.empty()) {
    bool found = false;
    for (const auto& each : names) found = found || each == options.view;
    if (!found) throw std::invalid_argument("the database has no view “" + options.view + "”");
    names = {options.view};
  } else if (names.size() > kMaxViews) {
    names.resize(kMaxViews);
  }
  std::string out = "{\"family\":\"SQLITE_VIEWS\",\"views\":[";
  for (std::size_t i = 0; i < names.size(); ++i) {
    if (i) out += ',';
    out += "{\"name\":";
    append_json(out, names[i].data(), names[i].size());
    try {
      append_view(raw, names[i], options, out);
    } catch (const std::exception& error) {
      if (!options.view.empty())
        throw std::invalid_argument("the view “" + options.view + "” cannot be read: " + error.what());
      const std::string why = error.what();
      out += ",\"error\":";
      append_json(out, why.data(), why.size());
    }
    out += '}';
  }
  return out + "]}";
}

#else

std::string sqlite_views_json(const std::filesystem::path&, const SqliteViewOptions&) {
  throw std::runtime_error("this server was built without SQLite");
}

#endif

}  // namespace minera
