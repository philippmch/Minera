#pragma once
#include <chrono>
#include <cstddef>
#include <filesystem>
#include <string>

namespace minera {

struct SqliteViewOptions {
  // One view to read; empty reads every view of the database.
  std::string view;
  // Rows returned of each view; all its rows are still counted, as far as the time allows.
  std::size_t max_rows = 1000;
  std::size_t max_output_bytes = 256u * 1024u * 1024u;
  std::chrono::milliseconds timeout{30000};
};

// The rows of a SQLite database's views as JSON:
// {"family":"SQLITE_VIEWS","views":[{"name","columns","rows","row_count","complete"}]}.
// Values are texts or null (binary values too). A view that cannot be computed
// (its tables are gone, it calls a program's own function, it takes too long)
// has an "error" instead of rows; asked for by name, that is thrown.
[[nodiscard]] std::string sqlite_views_json(const std::filesystem::path& database,
                                            const SqliteViewOptions& options = {});

}  // namespace minera
