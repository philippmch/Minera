// The open log as one table, a part of its cases at a time (round PN): "Turn
// the log into a table" held every row beside the log and answered with all of
// them twice, 57 MB for 34,000 events, and refused more than a million. The
// page needs the first rows, their number and a CSV file.
// Included by minera_server.cpp before handle_log_conversion.

class LogTableRows {
 public:
  // `data`: the session's selected view, which must outlive this.
  LogTableRows(const minera::EventDataView& data, minera::LogConversionOptions options) : data_(data), options_(std::move(options)) {
    options_.max_rows_to_materialize.reset();
    if (options_.remove_null_fields || data_.kind() == minera::EventDataKind::kEventStream) {
      table_ = std::make_shared<const minera::EventTable>(minera::event_data_to_table(data_, options_));
    }
    if (const auto* table = whole_table()) {
      columns_ = table->columns;
      rows_ = table->rows.size();
    } else if (data_.kind() == minera::EventDataKind::kLazyEventTable) {
      columns_ = data_.lazy_table()->columns();
      if (const auto known = data_.lazy_table()->row_count()) rows_ = *known;
      else data_.lazy_table()->scan([&](const minera::EventTable::Row&) { ++rows_; });
    } else {
      read_parts();
    }
  }

  [[nodiscard]] const std::vector<std::string>& columns() const { return columns_; }
  [[nodiscard]] std::size_t rows() const { return rows_; }

  // Hands `take` each row in order until it answers false.
  void scan(const std::function<bool(const minera::EventTable::Row&)>& take) const {
    if (const auto* table = whole_table()) {
      for (const auto& row : table->rows)
        if (!take(row)) return;
      return;
    }
    if (data_.kind() == minera::EventDataKind::kLazyEventTable) {
      struct Enough {};
      try {
        data_.lazy_table()->scan([&](const minera::EventTable::Row& row) {
          if (!take(row)) throw Enough{};
        });
      } catch (const Enough&) {
      }
      return;
    }
    std::unordered_map<std::string_view, std::size_t> places;
    for (std::size_t c = 0; c < columns_.size(); ++c) places.emplace(columns_[c], c);
    for (std::size_t part = 0; part + 1 < parts_.size(); ++part) {
      const auto table = part_table(part);
      std::vector<std::size_t> moved;
      for (const auto& column : table.columns) moved.push_back(places.at(column));
      for (const auto& row : table.rows) {
        minera::EventTable::Row placed(columns_.size());
        for (std::size_t c = 0; c < row.size(); ++c) placed[moved[c]] = row[c];
        if (!take(placed)) return;
      }
    }
  }

 private:
  static constexpr std::size_t kPartEvents = 20'000;

  [[nodiscard]] const minera::EventTable* whole_table() const {
    return table_ ? table_.get() : data_.kind() == minera::EventDataKind::kEventTable ? data_.table() : nullptr;
  }
  [[nodiscard]] minera::EventTable part_table(std::size_t part) const {
    const auto& log = *data_.log();
    minera::EventLog some;
    minera::copy_event_log_context(log, some);
    for (auto trace = parts_[part]; trace < parts_[part + 1]; ++trace) some.traces.push_back(minera::detail::shared_case(log.traces[trace]));
    return minera::event_log_to_table(some, options_);
  }
  // The columns in the order the whole log names them, and the rows' number.
  void read_parts() {
    const auto& log = *data_.log();
    std::size_t events = 0;
    parts_.push_back(0);
    for (std::size_t trace = 0; trace < log.traces.size(); ++trace) {
      events += log.traces[trace].events.size();
      if (events < kPartEvents && trace + 1 < log.traces.size()) continue;
      parts_.push_back(trace + 1);
      events = 0;
    }
    struct Read {
      std::vector<std::string> columns;
      std::size_t rows = 0;
    };
    std::vector<Read> read(parts_.size() - 1);
    minera::detail::in_parallel_tasks(read.size(), read.size(), 1, [&](std::size_t part) {
      auto table = part_table(part);
      read[part] = {std::move(table.columns), table.rows.size()};
    });
    std::unordered_set<std::string> known;
    for (auto& part : read) {
      rows_ += part.rows;
      for (auto& column : part.columns)
        if (known.insert(column).second) columns_.push_back(std::move(column));
    }
  }

  minera::EventDataView data_;
  minera::LogConversionOptions options_;
  std::shared_ptr<const minera::EventTable> table_;
  std::vector<std::string> columns_;
  std::size_t rows_ = 0;
  std::vector<std::size_t> parts_;  // the first case of each part, and the end
};

// The first rows as a table of their own.
minera::EventTable first_table_rows(const LogTableRows& rows, std::size_t most) {
  minera::EventTable table;
  table.columns = rows.columns();
  if (most == 0) return table;
  rows.scan([&](const minera::EventTable::Row& row) {
    table.rows.push_back(row);
    return table.rows.size() < most;
  });
  return table;
}

// All rows as CSV, an empty cell where there is no value.
bool write_table_csv(const LogTableRows& rows, const std::function<bool(std::string_view)>& send) {
  std::string out;
  const auto& columns = rows.columns();
  for (std::size_t c = 0; c < columns.size(); ++c) {
    if (c) out += ',';
    append_csv_cell(out, columns[c]);
  }
  out += "\r\n";
  bool wanted = true;
  rows.scan([&](const minera::EventTable::Row& row) {
    for (std::size_t c = 0; c < row.size(); ++c) {
      if (c) out += ',';
      if (row[c] && !std::as_const(row[c])->is_null) append_csv_cell(out, std::as_const(row[c])->value);
    }
    out += "\r\n";
    if (out.size() < (std::size_t{1} << 20)) return true;
    wanted = send(out);
    out.clear();
    return wanted;
  });
  return wanted && (out.empty() || send(out));
}
