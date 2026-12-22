#undef NDEBUG
// Round LM-C81: the rows of a database's views.
#include <cassert>
#include <filesystem>
#include <stdexcept>
#include <string>

#include "minera/sqlite_view.hpp"

#ifdef MINERA_HAS_SQLITE
#ifdef _WIN32
#include <winsqlite/winsqlite3.h>
#else
#include <sqlite3.h>
#endif

namespace {

bool holds(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

std::string failure(const std::filesystem::path& path, const minera::SqliteViewOptions& options) {
  try {
    (void)minera::sqlite_views_json(path, options);
  } catch (const std::exception& error) {
    return error.what();
  }
  return {};
}

}  // namespace

int main() {
  const auto path = std::filesystem::temp_directory_path() / "minera_sqlite_view_test.db";
  std::filesystem::remove(path);
  sqlite3* db = nullptr;
  assert(sqlite3_open(path.string().c_str(), &db) == SQLITE_OK);
  assert(sqlite3_exec(db,
                      "CREATE TABLE claim(id INTEGER PRIMARY KEY, ref TEXT, received TEXT, paid TEXT, scan BLOB);"
                      "INSERT INTO claim VALUES(1,'CL-\"1\"','2025-01-01 08:00:00','2025-01-03 09:30:00',x'00ff'),"
                      "(2,'CL-2','2025-01-02 08:00:00',NULL,NULL);"
                      "CREATE VIEW event_log AS SELECT ref AS case_id,'Receive' AS activity,received AS at FROM claim"
                      " UNION ALL SELECT ref,'Pay',paid FROM claim WHERE paid IS NOT NULL;"
                      "CREATE VIEW \"odd \"\"name\" AS SELECT id, scan, paid FROM claim;"
                      "CREATE TABLE gone(a); CREATE VIEW broken AS SELECT a FROM gone; DROP TABLE gone;"
                      "CREATE VIEW endless AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT i FROM n;",
                      nullptr, nullptr, nullptr) == SQLITE_OK);
  sqlite3_close(db);

  minera::SqliteViewOptions options;
  options.timeout = std::chrono::milliseconds(300);
  options.max_rows = 2;
  const auto all = minera::sqlite_views_json(path, options);
  assert(holds(all, "{\"name\":\"event_log\",\"columns\":[\"case_id\",\"activity\",\"at\"],\"rows\":"
                    "[[\"CL-\\\"1\\\"\",\"Receive\",\"2025-01-01 08:00:00\"],[\"CL-2\",\"Receive\",\"2025-01-02 08:00:00\"]],"
                    "\"row_count\":3,\"complete\":true}"));
  // Binary values are left empty; a name with a quote is asked for as it is.
  assert(holds(all, "{\"name\":\"odd \\\"name\",\"columns\":[\"id\",\"scan\",\"paid\"],\"rows\":[[\"1\",null,\"2025-01-03 09:30:00\"],"));
  // One view that cannot be computed does not take the others with it.
  assert(holds(all, "{\"name\":\"broken\",\"error\":"));
  // One without an end is read as far as the time goes.
  assert(holds(all, "{\"name\":\"endless\",\"columns\":[\"i\"],\"rows\":[[\"1\"],[\"2\"]],"));
  assert(holds(all, "\"complete\":false}"));

  options.view = "event_log";
  options.max_rows = 1000;
  const auto one = minera::sqlite_views_json(path, options);
  assert(holds(one, "[\"CL-\\\"1\\\"\",\"Pay\",\"2025-01-03 09:30:00\"]]"));
  assert(!holds(one, "odd"));
  options.view = "claim";
  assert(holds(failure(path, options), "has no view"));
  options.view = "broken";
  assert(holds(failure(path, options), "cannot be read"));
  options.view = "endless";
  assert(holds(failure(path, options), "too long"));
  std::filesystem::remove(path);
  assert(!failure(path, {}).empty());
}
#else
int main() {}
#endif
