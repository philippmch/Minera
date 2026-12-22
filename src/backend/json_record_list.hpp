#pragma once

#include <cstddef>
#include <initializer_list>
#include <ostream>
#include <sstream>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

namespace minera::detail {

// A list of flat JSON records with the same keys (round MP): each row's
// values in the order of the keys, a value something to print or a callable
// that writes its JSON to the stream it is given.
//
// By rows it is the usual [{"source": 0, "target": 1}, ...]. By columns each
// key is written once and followed by its values:
//   {"rows": 3, "columns": {"source": {"runs": [0, 3]}, "target": [1,2,5]}}
// where a column of repeated values is written as runs, value and length in
// turn, whenever that is shorter. A log of hundreds of different steps has
// hundreds of thousands of related pairs, whose keys and leading ids were
// most of an opening answer of 140 MB.
class JsonRecordList {
 public:
  // The rows from which a list asked for by columns is written so.
  static constexpr std::size_t kColumnsFrom = 64;

  // `lines`: by rows, one record a line, as the "edges" list is laid out.
  JsonRecordList(std::ostream& out, bool by_columns, std::size_t expected_rows,
                 std::initializer_list<std::string_view> keys, bool lines = false)
      : out_(out), by_columns_(by_columns && expected_rows >= kColumnsFrom), lines_(lines), keys_(keys) {
    if (by_columns_) {
      columns_ = std::vector<Column>(keys_.size());
      for (auto& column : columns_) {
        column.values.copyfmt(out_);
        column.runs.copyfmt(out_);
      }
    } else {
      out_ << (lines_ ? "[\n" : "[");
    }
  }
  JsonRecordList(const JsonRecordList&) = delete;
  JsonRecordList& operator=(const JsonRecordList&) = delete;

  template <class... Values>
  void row(const Values&... values) {
    std::size_t key = 0;
    if (by_columns_) {
      (columns_[key++].add(values, rows_ == 0), ...);
    } else {
      if (rows_ != 0) out_ << (lines_ ? ",\n" : ", ");
      out_ << (lines_ ? "    {" : "{");
      ((out_ << (key == 0 ? "\"" : ", \"") << keys_[key] << "\": ", ++key, write(out_, values)), ...);
      out_ << '}';
    }
    ++rows_;
  }

  // Writes what is left of the list; no row may follow.
  void finish() {
    if (!by_columns_) {
      out_ << (!lines_ ? "]" : rows_ != 0 ? "\n  ]" : "  ]");
      return;
    }
    out_ << "{\"rows\": " << rows_ << ", \"columns\": {";
    for (std::size_t key = 0; key < keys_.size(); ++key) {
      auto& column = columns_[key];
      if (rows_ != 0) column.end_run();
      const auto values = column.values.view(), runs = column.runs.view();
      const bool shorter = runs.size() + 10 < values.size();
      out_ << (key == 0 ? "\"" : ", \"") << keys_[key] << "\": " << (shorter ? "{\"runs\": [" : "[");
      out_ << (shorter ? runs : values) << (shorter ? "]}" : "]");
    }
    out_ << "}}";
  }

 private:
  template <class Value>
  static void write(std::ostream& out, const Value& value) {
    if constexpr (std::is_invocable_v<const Value&, std::ostream&>) value(out);
    else out << value;
  }

  struct Column {
    std::ostringstream values, runs;
    std::size_t last_begin = 0, last_end = 0, run = 0;

    template <class Value>
    void add(const Value& value, bool first) {
      if (!first) values << ',';
      const auto begin = static_cast<std::size_t>(values.tellp());
      write(values, value);
      const auto text = values.view();
      if (!first && text.substr(begin) == text.substr(last_begin, last_end - last_begin)) {
        ++run;
      } else {
        if (!first) end_run();
        run = 1;
      }
      last_begin = begin;
      last_end = text.size();
    }
    void end_run() {
      if (runs.tellp() != std::streampos(0)) runs << ',';
      runs << values.view().substr(last_begin, last_end - last_begin) << ',' << run;
    }
  };

  std::ostream& out_;
  bool by_columns_, lines_;
  std::vector<std::string_view> keys_;
  std::vector<Column> columns_;
  std::size_t rows_ = 0;
};

}  // namespace minera::detail
