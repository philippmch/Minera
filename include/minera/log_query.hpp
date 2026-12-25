#pragma once
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <variant>
#include <vector>
#include "minera/event_data.hpp"

namespace minera {
struct QueryBlob { std::string hex; };
using QueryValue = std::variant<std::monostate,std::int64_t,double,std::string,QueryBlob>;
struct LogQueryOptions {
  std::string table_name="dataframe";
  std::size_t max_rows=1000;
  std::size_t max_vm_steps=50000000;
  // Bound on the result values held in memory (text bytes, blob hex digits,
  // 8 bytes per number or null) and on any single SQLite string or blob.
  // Exceeding it throws std::length_error naming the limit.
  std::size_t max_output_bytes=16u*1024u*1024u;
  std::vector<QueryValue> parameters;
  // Round NX: asked now and then while a query runs; true stops it with
  // OperationCancelled (the server's client gave up).
  std::function<bool()> cancelled;
  // Round NX: only selected_event_indices of every row, without the rows:
  // max_rows and max_output_bytes do not bound a selection then.
  bool indices_only=false;
};
struct LogQueryTable {
  EventTable table;
  std::string event_index_column;
};
struct LogQueryResult {
  std::string engine="sqlite";
  std::string sql;
  std::string event_index_column;
  std::vector<std::string> columns;
  std::vector<std::vector<QueryValue>> rows;
  bool output_truncated=false;
  bool can_filter=false;
  std::vector<std::size_t> selected_event_indices;
};
[[nodiscard]] LogQueryTable log_query_table(const EventLog& log);
[[nodiscard]] LogQueryResult query_log_sqlite(const LogQueryTable& table,std::string_view sql,const LogQueryOptions& options={});
// A query table read in place, row by row (round LU: each query copied the
// whole session table to append the index column, 7 GB and 10 s on Road
// Traffic Fines). `scan` gives `row_count` rows of `columns`' cells; the
// event index column is appended as each row's position.
struct LogQueryRows {
  std::vector<std::string> columns;
  std::size_t row_count=0;
  std::function<void(const std::function<void(const EventTable::Row&)>&)> scan;
  std::string event_index_column;
};
// The rows loaded once into SQLite, queried any number of times (one query
// at a time; each is checked and bounded as query_log_sqlite's).
class LogQueryDatabase {
 public:
  explicit LogQueryDatabase(const LogQueryRows& rows,std::string table_name="dataframe");
  ~LogQueryDatabase();
  LogQueryDatabase(const LogQueryDatabase&)=delete;
  LogQueryDatabase& operator=(const LogQueryDatabase&)=delete;
  [[nodiscard]] LogQueryResult query(std::string_view sql,const LogQueryOptions& options={}) const;
  [[nodiscard]] std::size_t row_count() const noexcept;
  [[nodiscard]] const std::string& event_index_column() const noexcept;
 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};
[[nodiscard]] EventLog filter_query_events(const EventLog& log,const std::vector<std::size_t>& indices,bool whole_cases=false);
[[nodiscard]] std::string log_query_json(const LogQueryResult& result);
[[nodiscard]] std::string log_query_table_json(const LogQueryTable& table);
[[nodiscard]] bool sqlite_log_query_available();
} // namespace minera
