#include "minera/ocel_csv.hpp"

#include "minera/csv_event_log_importer.hpp"

#include "minera/timestamp.hpp"
#include "ocel_csv_object_cell.hpp"
#include "ocel_frame_types.hpp"
#include "ocel_rows.hpp"
#include "ocel_ids.hpp"
#include "ocel_reader_index.hpp"
#include "pandas_to_datetime.hpp"
#include "pandas_to_datetime_guess.hpp"
#include "parallel_parts.hpp"
#include "minera/csv_date_order.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <iomanip>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

namespace minera {
namespace {

using Row = std::vector<std::string>;
using Table = std::vector<Row>;

std::string trim(std::string value) {
  const auto first = value.find_first_not_of(" \t\r\n");
  if (first == std::string::npos) return {};
  const auto last = value.find_last_not_of(" \t\r\n");
  return value.substr(first, last - first + 1);
}

// Both tables are read as pandas.read_csv(..., index_col=False) reads them,
// the reference OCEL CSV path. Quoting follows its default C tokenizer: a
// quote opens a quoted field only as a field's first character (anywhere
// else it is literal), "" inside a quoted field is one quote, text after the
// closing quote is appended to the field ("ab"cd is abcd), a quoted field may
// span lines, and an unterminated one is an error. Records that are empty or
// hold only spaces and tabs are skipped but still count as lines; the first
// remaining record is the header. Row shapes: the first data row fixes the
// field count (the header's, or more when that row is longer); a later row
// with more fields is refused with read_csv's message, fields past the header
// are dropped (index_col=False keeps the header's columns), and a short row
// reads its missing trailing cells as missing values (empty here). After a
// blank record ended by a lone "\r", a delimiter is dropped as pandas drops
// it (see skip_after_lone_cr_blank).
Table parse_table(std::string_view input, char delimiter, bool trim_fields,
                  const char* label) {
  if (delimiter == '"' || delimiter == '\r' || delimiter == '\n' ||
      delimiter == '\0') {
    throw std::invalid_argument("invalid CSV delimiter");
  }
  if (input.size() >= 3 && static_cast<unsigned char>(input[0]) == 0xef &&
      static_cast<unsigned char>(input[1]) == 0xbb &&
      static_cast<unsigned char>(input[2]) == 0xbf) {
    input.remove_prefix(3);
  }

  enum class State { kFieldStart, kUnquoted, kQuoted, kQuoteInQuoted };
  Table rows;
  Row row;
  std::string field;
  auto state = State::kFieldStart;
  bool blank = true;  // the record so far holds only spaces and tabs
  std::size_t line = 0;
  std::size_t expected = 0;
  const auto finish_field = [&]() {
    row.push_back(trim_fields ? trim(std::move(field)) : std::move(field));
    field.clear();
    state = State::kFieldStart;
  };
  const auto finish_record = [&]() {
    ++line;
    if (blank) {
      row.clear();
      field.clear();
      state = State::kFieldStart;
      return;
    }
    finish_field();
    if (!rows.empty()) {
      const auto width = rows.front().size();
      if (rows.size() == 1) expected = std::max(width, row.size());
      if (row.size() > expected) {
        const auto fields = [](std::size_t n) {
          return std::to_string(n) + (n == 1 ? " field" : " fields");
        };
        throw std::invalid_argument(
            std::string(label) + " CSV line " + std::to_string(line) + " has " +
            fields(row.size()) + ", but rows of this file have at most " +
            fields(expected) +
            "; pandas.read_csv refuses the file: Error tokenizing data. C error: Expected " +
            std::to_string(expected) + " fields in line " + std::to_string(line) +
            ", saw " + std::to_string(row.size()));
      }
      row.resize(width);
    }
    rows.push_back(std::move(row));
    row = Row{};
    blank = true;
  };

  // pandas' tokenizer quirk after a skipped blank record that a lone "\r"
  // ends (observed black-box): a delimiter right after it is dropped, so
  // "\r\r,5,6" reads as the row 5,6. A record that then starts with spaces or
  // tabs before other text is misread by pandas (rows of garbage), so it is
  // refused here. `i` is the position of the "\r".
  const auto skip_after_lone_cr_blank = [&](std::size_t& i) {
    std::size_t next = i + 1;
    if (next < input.size() && input[next] == delimiter) i = next++;
    if (next >= input.size() || (input[next] != ' ' && input[next] != '\t')) return;
    while (next < input.size() && (input[next] == ' ' || input[next] == '\t')) ++next;
    if (next < input.size() && input[next] != '\n' && input[next] != '\r') {
      throw std::invalid_argument(
          std::string(label) + " CSV line " + std::to_string(line + 1) +
          " starts with spaces or tabs after a blank line ended by a lone carriage return, "
          "which pandas.read_csv misreads; this reader refuses it");
    }
  };
  for (std::size_t i = 0; i < input.size(); ++i) {
    const char ch = input[i];
    if (state == State::kQuoted) {
      if (ch == '"') state = State::kQuoteInQuoted;
      else field.push_back(ch);
    } else if (state == State::kQuoteInQuoted && ch == '"') {
      field.push_back('"');
      state = State::kQuoted;
    } else if (ch == delimiter) {
      blank = false;
      finish_field();
    } else if (ch == '\n' || ch == '\r') {
      const bool lone_cr = ch == '\r' && !(i + 1 < input.size() && input[i + 1] == '\n');
      if (ch == '\r' && !lone_cr) ++i;
      const bool skipped = blank;
      finish_record();
      if (skipped && lone_cr) skip_after_lone_cr_blank(i);
    } else if (state == State::kFieldStart && ch == '"') {
      blank = false;
      state = State::kQuoted;
    } else {
      if (ch != ' ' && ch != '\t') blank = false;
      field.push_back(ch);
      state = State::kUnquoted;
    }
  }
  if (state == State::kQuoted) {
    throw std::invalid_argument(std::string(label) +
                                " CSV contains an unterminated quote");
  }
  finish_record();
  return rows;
}

struct Header {
  std::vector<std::string> names;
  std::unordered_map<std::string, std::size_t> indexes;
};

Header read_header(const Table& table, const OcelCsvImportOptions& options,
                   const char* label) {
  if (!options.has_header) {
    throw std::invalid_argument("OCEL CSV requires a header row");
  }
  if (table.empty()) throw std::invalid_argument(std::string(label) + " CSV is empty");
  // Column names as read_csv gives them: an empty name (a header starting or
  // ending with the delimiter) is "Unnamed: i" and a repeated one "name.1",
  // so ",ocel:eid,..." has an "Unnamed: 0" attribute column and a second
  // "ocel:type:order" column lists objects of type "order.1".
  Header header{reference_csv_header_names(table.front()), {}};
  for (std::size_t i = 0; i < header.names.size(); ++i)
    header.indexes.emplace(header.names[i], i);
  return header;
}

std::size_t required_column(const Header& header, const std::string& name,
                            const char* label) {
  const auto it = header.indexes.find(name);
  if (it == header.indexes.end()) {
    throw std::invalid_argument(std::string(label) + " CSV is missing column: " +
                                name);
  }
  return it->second;
}

const OcelAttribute* find_attribute(const std::vector<OcelAttribute>& attrs,
                                    std::string_view key) {
  const OcelAttribute* found = nullptr;
  for (const auto& attr : attrs) {
    if (attr.key != key) continue;
    if (found != nullptr) {
      throw std::invalid_argument("duplicate OCEL attribute: " + std::string(key));
    }
    found = &attr;
  }
  return found;
}

// A cell as pandas to_csv prints it: Python's str, floats as their repr,
// booleans as True/False; an integer in a float64 frame column (one with a
// float or a missing cell) prints as a float.
std::string value_text(const OcelValue& value, bool float_column = false) {
  if (std::holds_alternative<std::nullptr_t>(value)) return {};
  if (const auto* real = std::get_if<double>(&value)) {
    if (!std::isfinite(*real)) throw std::invalid_argument("OCEL CSV cannot encode non-finite values");
  }
  if (const auto* integer = std::get_if<std::int64_t>(&value); integer && float_column)
    return ocel_frame::float_repr(static_cast<double>(*integer));
  return ocel_frame::python_str(value);
}

// An attribute cell: a value of an attribute the owner's catalog declares a
// date is printed as to_csv prints the reference's datetime64[us, UTC]
// column ("2024-02-01 08:30:00+00:00", value by value).
std::string csv_attribute_text(const OcelAttribute& attribute, const OcelTypeCatalog& catalog,
                               const std::string& owner, ocel_frame::Dtype dtype) {
  if (const auto* text = !attribute.text && ocel_frame::declared_date(catalog, owner, attribute.key)
                             ? ocel_frame::date_value_text(attribute.value)
                             : nullptr)
    return ocel_frame::utc_timestamp_text(*text, ' ', "+00:00");
  return value_text(attribute.value, dtype == ocel_frame::Dtype::kFloat64);
}

// Round FB: a column of naive datetimes alone (datetime64[us] in the
// reference frame, missing cells NaT) prints as to_csv prints such a column:
// one format for the whole column, the date alone when every value is a
// midnight (observed black-box: OCEL 2.0 JSON time attributes dateutil reads
// as naive midnights, "2024" -> "2024-11-20", where native printed
// "2024-11-20 00:00:00"). Per row: the printed text, or nullopt to print
// the cell as before.
template <typename Entry, typename Owner>
std::vector<std::optional<std::string>> naive_date_column_texts(const std::vector<Entry>& rows,
                                                                const ocel_frame::Columns& dated,
                                                                const std::string& key,
                                                                const OcelTypeCatalog& catalog,
                                                                Owner owner) {
  std::vector<std::optional<std::string>> out(rows.size());
  const auto* stats = dated.stats(key);
  if (dated.dtype(key) != ocel_frame::Dtype::kDatetime || stats == nullptr || !stats->has_naive_date)
    return out;
  std::vector<std::string_view> texts;
  std::vector<std::size_t> at;
  for (std::size_t index = 0; index < rows.size(); ++index) {
    const auto* attr = find_attribute(rows[index].attributes, key);
    if (attr == nullptr || !ocel_frame::reference_date_value(catalog, owner(rows[index]), *attr)) continue;
    texts.emplace_back(std::get<std::string>(attr->value));
    at.push_back(index);
  }
  auto printed = ocel_frame::pandas_timestamp_column_text(texts);
  for (std::size_t index = 0; index < at.size(); ++index) out[at[index]] = std::move(printed[index]);
  return out;
}

// Round EO: write_ocel_csv's to_csv quotes as Python's csv module does
// with QUOTE_MINIMAL: a field holding the delimiter, a quote, CR or LF, not
// one with leading or trailing blanks (observed black-box: x52_0031's
// " 3").
std::string escape_csv(std::string_view value, char delimiter) {
  if (value.find_first_of(std::string("\"\r\n") + delimiter) == std::string_view::npos)
    return std::string(value);
  std::string out;
  out.reserve(value.size() + 2);
  out.push_back('"');
  for (const char ch : value) {
    if (ch == '"') out.push_back('"');
    out.push_back(ch);
  }
  out.push_back('"');
  return out;
}

void write_row(std::ostream& out, const Row& row, char delimiter) {
  for (std::size_t i = 0; i < row.size(); ++i) {
    if (i != 0) out << delimiter;
    out << escape_csv(row[i], delimiter);
  }
  out << '\n';
}

// An object-id cell as the reference writes it: the Python list repr.
std::string list_text(const std::vector<std::string_view>& ids) {
  std::string out = "[";
  for (std::size_t i = 0; i < ids.size(); ++i) {
    if (i != 0) out += ", ";
    out += ocel_frame::python_str_repr(ids[i]);
  }
  out += ']';
  return out;
}

void validate_objects(const Ocel& log) {
  ocel_ids::PlaceTable ids(log.objects.size());
  for (const auto& object : log.objects) {
    if (object.id.empty() || object.type.empty()) {
      throw std::invalid_argument("OCEL CSV requires non-empty object ids and types");
    }
    if (const auto known = ids.size(); ids.add(object.id) != known) {
      throw std::invalid_argument("duplicate OCEL object id: " + object.id);
    }
  }
}

void validate_events(const Ocel& log) {
  ocel_ids::PlaceTable ids(log.events.size());
  for (const auto& event : log.events) {
    // Round EH: an empty time is NaT, which pandas writes as an empty cell.
    if (event.id.empty() || event.activity.empty()) {
      throw std::invalid_argument("OCEL CSV requires non-empty event id and activity");
    }
    if (const auto known = ids.size(); ids.add(event.id) != known) {
      throw std::invalid_argument("duplicate OCEL event id: " + event.id);
    }
  }
}

void check_lossy_fields(const Ocel& log, const OcelCsvExportOptions& options,
                        bool has_object_table) {
  if (options.allow_lossy) return;
  // The reference OCEL 1.0 writers' own globals (scope defaults, computed log
  // scope) carry nothing a CSV loses.
  const bool globals = std::any_of(log.globals.begin(), log.globals.end(), [](const auto& global) {
    return !ocel_reference_generated_global(global.first, global.second);
  });
  if (!log.o2o.empty() || !log.e2e.empty() || !log.object_changes.empty() || globals) {
    throw std::invalid_argument(
        "OCEL extended CSV cannot represent O2O/E2E links, object changes, or globals");
  }
  for (const auto& relation : log.relations) {
    if (!relation.qualifier.empty()) {
      throw std::invalid_argument(
          "OCEL extended CSV cannot represent qualified event-object relations");
    }
  }
  if (!has_object_table) {
    for (const auto& object : log.objects) {
      if (!object.attributes.empty()) {
        throw std::invalid_argument(
            "object attributes require the separate OCEL object CSV table");
      }
    }
  }
}

// The event table as the reference writes it: id, timestamp and activity
// (the column order of a frame read from OCEL JSON), the event attributes in
// first-appearance order, then one object list per object type in
// first-appearance order; rows in log order. A cell without objects of a
// type stays empty.
void write_event_table(std::ostream& out, const Ocel& log,
                       const OcelCsvExportOptions& options,
                       bool has_object_table) {
  if (options.delimiter == '"' || options.delimiter == '\r' ||
      options.delimiter == '\n' || options.delimiter == '\0') {
    throw std::invalid_argument("invalid CSV delimiter");
  }
  validate_objects(log);
  validate_events(log);
  check_lossy_fields(log, options, has_object_table);

  std::vector<std::string> event_attributes;
  std::unordered_set<std::string> known_attributes;
  for (const auto& event : log.events) {
    std::unordered_set<std::string> seen;
    for (const auto& attr : event.attributes) {
      if (!seen.insert(attr.key).second) {
        throw std::invalid_argument("duplicate event attribute: " + attr.key);
      }
      // Round EO: a key whose values are all null is a frame column of NaN,
      // which write_ocel_csv writes (observed black-box, bank b56).
      if (known_attributes.insert(attr.key).second) event_attributes.push_back(attr.key);
    }
  }
  // Round EM: the frame as the reference built it (OcelFrameHint): its
  // column order, and the columns only the dropped rows held (empty there,
  // observed black-box).
  const auto frame = ocel_frame::event_frame(log);
  if (!log.event_frame_hint.empty()) {
    for (const auto& key : log.event_frame_hint.columns)
      if (known_attributes.insert(key).second) event_attributes.push_back(key);
    std::stable_sort(event_attributes.begin(), event_attributes.end(),
                     [&](const std::string& left, const std::string& right) {
                       return frame.position(left) < frame.position(right);
                     });
  }

  // Every relation row is written, a repeated event-object pair as a
  // repeated list entry, as the reference's get_extended_table aggregates
  // the relation rows per event and type into lists.
  const ocel_ids::Relations ids(log);
  std::vector<std::string> types;
  ocel_ids::PlaceTable known_types;
  const auto type_place = [&](const std::string& type) {
    const auto place = known_types.add(type);
    if (place == types.size()) types.push_back(type);
    return place;
  };
  std::vector<std::uint32_t> type_of(ids.objects.size(), ocel_ids::kNoPlace);  // by object place: its column
  for (std::size_t i = 0; i < log.relations.size(); ++i) {
    if (!ids.listed(i)) throw std::invalid_argument("OCEL relation references an unknown id");
    auto& column = type_of[ids.object_of[i]];
    if (column == ocel_ids::kNoPlace) column = type_place(log.objects[ids.object_row[ids.object_of[i]]].type);
  }
  for (const auto& object : log.objects) type_place(object.type);
  // The relations event by event.
  std::vector<std::size_t> relations_from(ids.events.size() + 1);
  for (const auto event : ids.event_of) ++relations_from[event + 1];
  std::partial_sum(relations_from.begin(), relations_from.end(), relations_from.begin());
  std::vector<std::uint32_t> relation_at(log.relations.size());
  {
    auto next = relations_from;
    for (std::size_t i = 0; i < relation_at.size(); ++i)
      relation_at[next[ids.event_of[i]]++] = static_cast<std::uint32_t>(i);
  }

  // The reference frame's column order (activity first after an XML read;
  // round EP: the frame's own columns where OcelFrameHint::reserved places
  // them, ocel:eid first as write_ocel_csv puts it).
  const bool activity_first = log.event_activity_first;
  for (const auto& key : event_attributes) {
    if (key.empty() || key == options.event_id_column || key == options.activity_column ||
        key == options.timestamp_column ||
        key.rfind(options.object_type_prefix, 0) == 0) {
      throw std::invalid_argument("event attribute collides with an OCEL CSV column: " + key);
    }
  }
  enum class Cell : std::size_t { kId, kTime, kActivity, kAttribute };
  std::vector<std::pair<Cell, std::size_t>> cells{{Cell::kId, 0}};
  {
    std::unordered_map<std::string_view, std::size_t> attribute_at;
    for (std::size_t i = 0; i < event_attributes.size(); ++i) attribute_at.emplace(event_attributes[i], i);
    const auto order = ocel_frame::frame_column_order(
        log.event_frame_hint,
        activity_first ? std::vector<std::string>{"ocel:eid", "ocel:activity", "ocel:timestamp"}
                       : std::vector<std::string>{"ocel:eid", "ocel:timestamp", "ocel:activity"},
        event_attributes);
    for (const auto& name : order) {
      if (name == "ocel:eid") continue;
      if (name == "ocel:timestamp") cells.emplace_back(Cell::kTime, 0);
      else if (name == "ocel:activity") cells.emplace_back(Cell::kActivity, 0);
      else cells.emplace_back(Cell::kAttribute, attribute_at.at(name));
    }
  }
  Row header;
  for (const auto& [cell, at] : cells) {
    switch (cell) {
      case Cell::kId: header.push_back(options.event_id_column); break;
      case Cell::kTime: header.push_back(options.timestamp_column); break;
      case Cell::kActivity: header.push_back(options.activity_column); break;
      case Cell::kAttribute: header.push_back(event_attributes[at]); break;
    }
  }
  for (const auto& type : types) {
    const std::string name = options.object_type_prefix + type;
    if (name.empty() || std::find(header.begin(), header.end(), name) != header.end()) {
      throw std::invalid_argument("OCEL CSV object type column collides with a required column");
    }
    header.push_back(name);
  }
  std::set<std::string> header_seen;
  for (const auto& name : header) {
    if (!header_seen.insert(name).second) {
      throw std::invalid_argument("duplicate OCEL CSV output column: " + name);
    }
  }
  write_row(out, header, options.delimiter);

  std::vector<std::string_view> timestamp_texts;
  timestamp_texts.reserve(log.events.size());
  for (const auto& event : log.events) timestamp_texts.emplace_back(event.timestamp);
  // Round EL: a raw time column (OcelRawTime) writes each Python value's
  // str(), NaN as an empty cell (observed black-box, probe el wo.py).
  const bool raw_times = std::any_of(log.events.begin(), log.events.end(),
                                     [](const OcelEvent& event) { return event.raw_time != OcelRawTime::kNone; });
  std::vector<std::string> timestamps;
  if (raw_times) {
    for (const auto& event : log.events)
      timestamps.push_back(ocel_raw_time_missing(event.raw_time) ? std::string{} : event.timestamp);
  } else {
    timestamps = ocel_frame::pandas_timestamp_column_text(timestamp_texts);
  }
  const auto dated = ocel_frame::event_frame(log, true);
  std::vector<std::vector<std::optional<std::string>>> naive_dates;
  naive_dates.reserve(event_attributes.size());
  for (const auto& key : event_attributes)
    naive_dates.push_back(naive_date_column_texts(log.events, dated, key, log.event_type_attributes,
                                                  [](const OcelEvent& event) -> const std::string& { return event.activity; }));
  ocel_rows::write_rows(out, log.events.size(), [&](std::ostream& out, std::size_t index) {
    const auto& event = log.events[index];
    Row row;
    for (const auto& [cell, at] : cells) {
      switch (cell) {
        case Cell::kId: row.push_back(event.id); break;
        case Cell::kTime: row.push_back(std::move(timestamps[index])); break;
        case Cell::kActivity: row.push_back(event.activity); break;
        case Cell::kAttribute: {
          const auto& key = event_attributes[at];
          const auto* attr = find_attribute(event.attributes, key);
          if (auto& naive = naive_dates[at][index]) row.push_back(std::move(*naive));
          else row.push_back(attr == nullptr ? std::string{}
                                             : csv_attribute_text(*attr, log.event_type_attributes,
                                                                  event.activity, frame.dtype(key)));
          break;
        }
      }
    }
    // Each event id stands once: its place is its row.
    std::vector<std::vector<std::string_view>> related(types.size());
    for (auto i = relations_from[index]; i < relations_from[index + 1]; ++i)
      related[type_of[ids.object_of[relation_at[i]]]].push_back(log.relations[relation_at[i]].object_id);
    for (const auto& objects : related) row.push_back(objects.empty() ? std::string{} : list_text(objects));
    write_row(out, row, options.delimiter);
  });
}

// The object table: id, type and the attributes in first-appearance order,
// rows in log order.
void write_object_table(std::ostream& out, const Ocel& log,
                        const OcelCsvExportOptions& options) {
  if (options.delimiter == '"' || options.delimiter == '\r' ||
      options.delimiter == '\n' || options.delimiter == '\0') {
    throw std::invalid_argument("invalid CSV delimiter");
  }
  validate_objects(log);
  check_lossy_fields(log, options, true);
  std::vector<std::string> attributes;
  std::unordered_set<std::string> known;
  for (const auto& object : log.objects) {
    std::unordered_set<std::string> seen;
    for (const auto& attr : object.attributes) {
      if (!seen.insert(attr.key).second) {
        throw std::invalid_argument("duplicate object attribute: " + attr.key);
      }
      if (known.insert(attr.key).second) attributes.push_back(attr.key);  // nulls too (round EO)
    }
  }
  // Round EM: as for the events (OcelFrameHint).
  const auto frame = ocel_frame::object_frame(log);
  if (!log.object_frame_hint.empty()) {
    for (const auto& key : log.object_frame_hint.columns)
      if (known.insert(key).second) attributes.push_back(key);
    std::stable_sort(attributes.begin(), attributes.end(), [&](const std::string& left, const std::string& right) {
      return frame.position(left) < frame.position(right);
    });
  }
  for (const auto& key : attributes) {
    if (key.empty() || key == options.object_id_column || key == options.object_type_column) {
      throw std::invalid_argument("object attribute collides with an OCEL CSV column: " + key);
    }
  }
  // Round EP: the frame's order as is, id and type where
  // OcelFrameHint::reserved places them (observed black-box).
  const auto order = ocel_frame::frame_column_order(log.object_frame_hint, {"ocel:oid", "ocel:type"}, attributes);
  Row header;
  for (const auto& name : order)
    header.push_back(name == "ocel:oid"    ? options.object_id_column
                     : name == "ocel:type" ? options.object_type_column
                                           : name);
  write_row(out, header, options.delimiter);
  const auto dated = ocel_frame::object_frame(log, true);
  std::unordered_map<std::string, std::vector<std::optional<std::string>>> naive_dates;
  for (const auto& key : attributes)
    naive_dates.emplace(key, naive_date_column_texts(log.objects, dated, key, log.object_type_attributes,
                                                     [](const OcelObject& object) -> const std::string& { return object.type; }));
  ocel_rows::write_rows(out, log.objects.size(), [&](std::ostream& out, std::size_t index) {
    const auto& object = log.objects[index];
    Row row;
    for (const auto& key : order) {
      if (key == "ocel:oid") {
        row.push_back(object.id);
        continue;
      }
      if (key == "ocel:type") {
        row.push_back(object.type);
        continue;
      }
      const auto* attr = find_attribute(object.attributes, key);
      if (auto& naive = naive_dates.at(key)[index]) row.push_back(std::move(*naive));
      else row.push_back(attr == nullptr ? std::string{}
                                         : csv_attribute_text(*attr, log.object_type_attributes,
                                                              object.type, frame.dtype(key)));
    }
    write_row(out, row, options.delimiter);
  });
}

// Round DV: pm4py.read_ocel_csv parses the timestamp column (every row,
// dropped ones included; empty cells are NaN) with pd.to_datetime, which
// infers one format from the first text and holds every later text to it,
// then refuses mixed offsets (observed black-box; a Python model of the rule
// matched pandas on 28,000 fuzzed columns). The model covers columns whose
// texts all have the ISO shape YYYY-MM-DD[( |T)HH:MM[:SS[.digits]][Z|+HH:MM|
// +HHMM]]; any other shape keeps the native reading (declared).
namespace pandas_iso {

bool digits_at(std::string_view text, std::size_t at, std::size_t count) {
  if (at + count > text.size()) return false;
  for (std::size_t i = 0; i < count; ++i)
    if (!std::isdigit(static_cast<unsigned char>(text[at + i]))) return false;
  return true;
}

// The format pandas infers from a text of the shape above, or nullopt for
// any other shape.
std::optional<std::string> inferred_format(std::string_view text) {
  if (!digits_at(text, 0, 4) || text.size() < 10 || text[4] != '-' || !digits_at(text, 5, 2) ||
      text[7] != '-' || !digits_at(text, 8, 2))
    return std::nullopt;
  std::string format = "%Y-%m-%d";
  std::size_t at = 10;
  if (at == text.size()) return format;
  if (text[at] != ' ' && text[at] != 'T') return std::nullopt;
  format += text[at++];
  if (!digits_at(text, at, 2) || at + 2 >= text.size() || text[at + 2] != ':' ||
      !digits_at(text, at + 3, 2))
    return std::nullopt;
  format += "%H:%M";
  at += 5;
  if (at < text.size() && text[at] == ':') {
    if (!digits_at(text, at + 1, 2)) return std::nullopt;
    format += ":%S";
    at += 3;
    if (at < text.size() && text[at] == '.') {
      if (!digits_at(text, at + 1, 1)) return std::nullopt;
      ++at;
      while (at < text.size() && std::isdigit(static_cast<unsigned char>(text[at]))) ++at;
      format += ".%f";
    }
  }
  if (at == text.size()) return format;
  if (text[at] == 'Z') {
    ++at;
  } else if (text[at] == '+' || text[at] == '-') {
    if (!digits_at(text, at + 1, 2)) return std::nullopt;
    at += 3;
    if (at < text.size() && text[at] == ':') ++at;
    if (!digits_at(text, at, 2)) return std::nullopt;
    at += 2;
  } else {
    return std::nullopt;
  }
  if (at != text.size()) return std::nullopt;
  return format + "%z";
}

struct Match {
  enum class Kind { kOk, kNoMatch, kRemains } kind = Kind::kOk;
  std::string rest;
  std::optional<int> offset_minutes;
};

// The text held to an inferred format by pandas' ISO parser: fixed-width
// fields, up to nine fraction digits (further digits are skipped at the end
// of the text or before an offset the format expects), and the unconverted
// rest when the format ends first.
Match match(std::string_view text, std::string_view format) {
  Match result;
  std::size_t at = 0;
  for (std::size_t f = 0; f < format.size(); ++f) {
    if (format[f] != '%') {
      if (at >= text.size() || text[at] != format[f]) return {Match::Kind::kNoMatch, {}, {}};
      ++at;
      continue;
    }
    const char token = format[++f];
    if (token == 'Y' || token == 'm' || token == 'd' || token == 'H' || token == 'M' || token == 'S') {
      const std::size_t width = token == 'Y' ? 4 : 2;
      if (!digits_at(text, at, width)) return {Match::Kind::kNoMatch, {}, {}};
      at += width;
    } else if (token == 'f') {
      std::size_t count = 0;
      while (count < 9 && at + count < text.size() &&
             std::isdigit(static_cast<unsigned char>(text[at + count])))
        ++count;
      if (count == 0) return {Match::Kind::kNoMatch, {}, {}};
      at += count;
      std::size_t skipped = at;
      while (skipped < text.size() && std::isdigit(static_cast<unsigned char>(text[skipped]))) ++skipped;
      const bool zone_next = f + 2 < format.size() && format[f + 1] == '%' && format[f + 2] == 'z';
      if (skipped == text.size() || zone_next) at = skipped;
    } else if (token == 'z') {
      if (at < text.size() && text[at] == 'Z') {
        ++at;
        result.offset_minutes = 0;
      } else if (at < text.size() && (text[at] == '+' || text[at] == '-') && digits_at(text, at + 1, 2)) {
        const int sign = text[at] == '+' ? 1 : -1;
        int minutes = ((text[at + 1] - '0') * 10 + (text[at + 2] - '0')) * 60;
        at += 3;
        std::size_t next = at < text.size() && text[at] == ':' ? at + 1 : at;
        if (digits_at(text, next, 2)) {
          minutes += (text[next] - '0') * 10 + (text[next + 1] - '0');
          at = next + 2;
        }
        result.offset_minutes = sign * minutes;
      } else {
        return {Match::Kind::kNoMatch, {}, {}};
      }
    }
  }
  if (at != text.size()) return {Match::Kind::kRemains, std::string(text.substr(at)), {}};
  return result;
}

constexpr const char* kSuggestions =
    ". You might want to try:\n    - passing `format` if your strings have a consistent format;\n    - "
    "passing `format='ISO8601'` if your strings are all ISO8601 but not necessarily in exactly the same "
    "format;\n    - passing `format='mixed'`, and the format will be inferred for each element "
    "individually. You might want to use `dayfirst` alongside this.";

// Whether every text (missing cells skipped) has the ISO shape above.
bool covers(const std::vector<std::string_view>& texts) {
  bool any = false;
  for (const auto text : texts) {
    if (text.empty()) continue;
    if (!inferred_format(text)) return false;
    any = true;
  }
  return any;
}

// Throws the ValueError pd.to_datetime raises for these texts (missing cells
// skipped), if any.
void check_column(const std::vector<std::string_view>& texts) {
  std::optional<std::string> format;
  bool first = true;
  for (const auto text : texts) {
    if (text.empty()) continue;
    if (first) {
      first = false;
      format = inferred_format(text);
    }
    if (!format || !inferred_format(text)) return;
  }
  if (!format) return;
  std::set<int> offsets;
  bool naive = false;
  for (const auto text : texts) {
    if (text.empty()) continue;
    const auto matched = match(text, *format);
    if (matched.kind == Match::Kind::kNoMatch)
      throw std::invalid_argument("ValueError: time data \"" + std::string(text) +
                                  "\" doesn't match format \"" + *format + "\"" + kSuggestions);
    if (matched.kind == Match::Kind::kRemains)
      throw std::invalid_argument("ValueError: unconverted data remains when parsing with format \"" +
                                  *format + "\": \"" + matched.rest + "\"" + kSuggestions);
    if (matched.offset_minutes) offsets.insert(*matched.offset_minutes);
    else naive = true;
  }
  if (offsets.size() + (naive ? 1 : 0) > 1)
    throw std::invalid_argument(
        "ValueError: Mixed timezones detected. Pass utc=True in to_datetime or tz='UTC' in "
        "DatetimeIndex to convert to a common timezone.");
}

}  // namespace pandas_iso

// Rounds DZ and EA: pd.to_datetime of the timestamp column beyond the ISO
// family above (pandas_to_datetime.hpp: the format pandas guesses from the
// first text through dateutil, the ISO parser and the strptime rules with a
// format, every text on its own through dateutil without one; observed
// black-box, a Python model matched pandas on 37,249 fuzzed columns of
// round EA and 86,729 of round DZ). The reader then keeps every event time
// as the ISO text of the instant pandas reads; columns outside the model
// keep the native reading (declared).
namespace pandas_guess {

std::int64_t days_from_civil(std::int64_t y, unsigned m, unsigned d) {
  y -= m <= 2 ? 1 : 0;
  const std::int64_t era = (y >= 0 ? y : y - 399) / 400;
  const auto yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<std::int64_t>(doe) - 719468;
}

void civil_from_days(std::int64_t z, std::int64_t& y, unsigned& m, unsigned& d) {
  z += 719468;
  const std::int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const auto doe = static_cast<unsigned>(z - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  y = static_cast<std::int64_t>(yoe) + era * 400;
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  d = doy - (153 * mp + 2) / 5 + 1;
  m = mp < 10 ? mp + 3 : mp - 9;
  y += m <= 2 ? 1 : 0;
}

struct Column {
  std::vector<std::string> texts;  // one per cell, "" for a missing one
};

std::string two(int value) {
  std::string out = std::to_string(value);
  return out.size() < 2 ? "0" + out : out;
}

std::string padded(std::uint32_t value, std::size_t width) {
  std::string out = std::to_string(value);
  return std::string(width > out.size() ? width - out.size() : 0, '0') + out;
}

// pandas.read_csv's default NA spellings, missing values like an empty cell.
bool na_text(std::string_view text) {
  static constexpr std::string_view kTokens[] = {
      "#N/A", "#N/A N/A", "#NA", "-1.#IND", "-1.#QNAN", "-NaN", "-nan", "1.#IND", "1.#QNAN", "<NA>",
      "N/A",  "NA",       "NULL", "NaN",    "None",     "n/a",  "nan",  "null"};
  return std::find(std::begin(kTokens), std::end(kTokens), text) != std::end(kTokens);
}

// The event times of a covered column as ISO texts, nullopt for any other
// column; throws the error pd.to_datetime raises.
std::optional<Column> convert(const std::vector<std::string_view>& cells) {
  // The reference reads the column as texts, NA spellings as missing.
  std::vector<std::string_view> texts;
  texts.reserve(cells.size());
  for (const auto cell : cells) texts.push_back(na_text(cell) ? std::string_view() : cell);
  // Round KK (deliberate divergence, as the CSV event log importer since
  // round KH): pandas guesses the format from the first text, month-first
  // when its leading numbers are both at most 12, so a column of European
  // dates opening with "05.01.2026 08:00" misreads early January or fails on
  // "26.01.2026". When cells show only the day-first order, the format is
  // guessed from the first such cell.
  std::optional<std::string_view> day_first_text;
  // Only a column of numeric dates alone (every present cell "D.M.Y" with one
  // separator, a time after a space or T allowed) whose first cell pandas
  // would read month-first; any other column keeps pandas' guess.
  const auto numeric_date = [](std::string_view text) {
    std::size_t at = 0;
    const auto digits = [&](std::size_t low, std::size_t high) {
      const auto start = at;
      while (at < text.size() && text[at] >= '0' && text[at] <= '9') ++at;
      return at - start >= low && at - start <= high;
    };
    if (!digits(1, 2) || at >= text.size()) return false;
    const char separator = text[at];
    if (separator != '.' && separator != '/' && separator != '-') return false;
    ++at;
    if (!digits(1, 2) || at >= text.size() || text[at] != separator) return false;
    ++at;
    const auto year_start = at;
    if (!digits(2, 4) || at - year_start == 3) return false;
    return at == text.size() || text[at] == ' ' || text[at] == 'T';
  };
  const auto first_present = std::find_if(texts.begin(), texts.end(), [](std::string_view text) { return !text.empty(); });
  // One separator for the whole column, as a column written by one program has.
  const auto separator_of = [](std::string_view text) {
    const auto at = text.find_first_of("./-");
    return at == std::string_view::npos ? '\0' : text[at];
  };
  const bool candidate = first_present != texts.end() &&
                         std::all_of(texts.begin(), texts.end(), [&](std::string_view text) {
                           return text.empty() || separator_of(text) == separator_of(*first_present);
                         }) &&
                         numeric_date_order_evidence(*first_present) == DateOrderEvidence::kNone &&
                         std::all_of(texts.begin(), texts.end(), [&](std::string_view text) {
                           return text.empty() || numeric_date(text);
                         });
  if (candidate) {
    bool month_first = false;
    for (const auto text : texts) {
      switch (numeric_date_order_evidence(text)) {
        case DateOrderEvidence::kDayFirst:
          if (!day_first_text) day_first_text = text;
          break;
        case DateOrderEvidence::kMonthFirst: month_first = true; break;
        case DateOrderEvidence::kNone: break;
      }
      if (month_first) break;
    }
    if (month_first) day_first_text.reset();
  }
  // The day-first reading stands only when its format reads every cell;
  // otherwise the column gets pandas' own guess (and its error).
  std::optional<pandas_to_datetime::Result> day_first_result;
  if (day_first_text) {
    try {
      day_first_result = pandas_to_datetime::to_datetime_guessing_from(texts, *day_first_text);
    } catch (const std::invalid_argument&) {
      day_first_result.reset();
    }
  }
  const auto result = day_first_result ? std::move(day_first_result) : pandas_to_datetime::to_datetime(texts);
  if (!result) return std::nullopt;
  const auto offset = result->offset_minutes;
  Column column;
  for (const auto& value : result->values) {
    if (!value) {
      column.texts.emplace_back();
      continue;
    }
    // Seconds 60 and 61 roll over into the next minute.
    const std::int64_t seconds = days_from_civil(value->year, static_cast<unsigned>(value->month),
                                                 static_cast<unsigned>(value->day)) * 86400 +
                                 value->hour * 3600 + value->minute * 60 + value->second;
    std::int64_t day = seconds >= 0 ? seconds / 86400 : (seconds - 86399) / 86400;
    const auto in_day = seconds - day * 86400;
    std::int64_t year;
    unsigned month, day_of_month;
    civil_from_days(day, year, month, day_of_month);
    if (year < 1 || year > 9999) return std::nullopt;
    std::string text = padded(static_cast<std::uint32_t>(year), 4) + "-" + two(static_cast<int>(month)) + "-" +
                       two(static_cast<int>(day_of_month)) + "T" + two(static_cast<int>(in_day / 3600)) +
                       ":" + two(static_cast<int>(in_day / 60 % 60)) + ":" + two(static_cast<int>(in_day % 60));
    const std::uint32_t nanoseconds =
        result->nanoseconds ? value->nanoseconds : value->nanoseconds / 1000 * 1000;
    if (result->nanoseconds) text += "." + padded(nanoseconds, 9);
    else if (nanoseconds != 0) text += "." + padded(nanoseconds / 1000, 6);
    if (offset) {
      text += *offset < 0 ? "-" : "+";
      text += two(std::abs(*offset) / 60) + ":" + two(std::abs(*offset) % 60);
    }
    // The instant native reads back; a cell of the ISO family that native
    // already reads as that instant keeps its text.
    const auto same = [&](std::string_view cell) {
      const auto parsed = parse_timestamp_exact(cell);
      return parsed && parsed->seconds == seconds - offset.value_or(0) * 60 &&
             parsed->nanoseconds == nanoseconds && parsed->timezone_aware == offset.has_value() &&
             (!offset || parsed->offset_minutes == *offset);
    };
    const auto cell = cells[column.texts.size()];
    if (pandas_iso::inferred_format(cell) && same(cell)) {
      column.texts.emplace_back(cell);
      continue;
    }
    // An instant native cannot hold (an offset past 14 hours) keeps the
    // native reading.
    if (!same(text)) return std::nullopt;
    column.texts.push_back(std::move(text));
  }
  return column;
}

}  // namespace pandas_guess

// Round OI: the ids of an object cell as nearly every file has them, a list of quoted texts without escapes
// ("['o-1', 'o-2']"): `take(id)` gets each, empty ones too, as a view of the cell. A cell that is no list has none.
// False for any other cell, which ocel_csv_cell reads as Python would.
template <typename Take>
bool plain_ids(std::string_view cell, const Take& take) {
  if (cell.empty() || cell.front() != '[') return true;
  std::size_t at = 1;
  const auto skip = [&] { while (at < cell.size() && cell[at] == ' ') ++at; };
  skip();
  if (at + 1 == cell.size() && cell[at] == ']') return true;
  for (;;) {
    if (at >= cell.size() || (cell[at] != '\'' && cell[at] != '"')) return false;
    const char quote = cell[at++];
    const auto start = at;
    while (at < cell.size() && cell[at] != quote && cell[at] != '\\' && cell[at] != '\n' && cell[at] != '\r' &&
           cell[at] != '\0')
      ++at;
    if (at >= cell.size() || cell[at] != quote) return false;
    take(cell.substr(start, at - start));
    ++at;
    skip();
    if (at >= cell.size()) return false;
    if (cell[at] == ']') return at + 1 == cell.size();
    if (cell[at++] != ',') return false;
    skip();
  }
}

// The ids of every row's object cells, column by column, when all cells are plain ones.
struct PlainIds {
  std::vector<std::size_t> start;         // by row and column, and one past the last
  std::vector<std::string_view> ids;      // without the empty ones
  bool any = false;                       // any element, empty ones included
};
std::optional<PlainIds> plain_object_ids(const std::vector<std::pair<const Row*, bool>>& rows,
                                         const std::vector<std::pair<std::string, std::size_t>>& columns) {
  constexpr std::size_t kEach = 20'000;
  PlainIds result;
  result.start.resize(rows.size() * columns.size() + 1);
  std::atomic<bool> any{false}, plain{true};
  detail::in_parallel_parts(rows.size(), kEach, [&](std::size_t begin, std::size_t end) {
    bool seen = false;
    for (std::size_t row = begin; row < end && plain; ++row)
      for (std::size_t column = 0; column < columns.size(); ++column) {
        std::size_t count = 0;
        if (!plain_ids((*rows[row].first)[columns[column].second], [&](std::string_view id) {
              seen = true;
              if (!id.empty()) ++count;
            }))
          plain = false;
        result.start[row * columns.size() + column + 1] = count;
      }
    if (seen) any = true;
  });
  if (!plain) return std::nullopt;
  result.any = any;
  std::partial_sum(result.start.begin(), result.start.end(), result.start.begin());
  result.ids.resize(result.start.back());
  detail::in_parallel_parts(rows.size(), kEach, [&](std::size_t begin, std::size_t end) {
    auto at = result.start[begin * columns.size()];
    for (std::size_t row = begin; row < end; ++row)
      for (const auto& column : columns)
        plain_ids((*rows[row].first)[column.second], [&](std::string_view id) {
          if (!id.empty()) result.ids[at++] = id;
        });
  });
  return result;
}

Ocel parse_tables(const Table& event_table, const Table* object_table,
                  const OcelCsvImportOptions& options) {
  const auto event_header = read_header(event_table, options, "event");
  // Round ES: read_ocel_csv converts the time column first (KeyError on the
  // name without it), then numbers the rows in an "@@index" column, which
  // raises on a file's own "@@index" column (a str column) when it has rows,
  // then selects the id and activity columns (KeyError "[...] not in index"
  // naming the missing ones), observed black-box (probes es x5 p5.py to
  // p8.py).
  const auto timestamp_column = event_header.indexes.find(options.timestamp_column);
  if (timestamp_column == event_header.indexes.end())
    throw std::invalid_argument("KeyError: '" + options.timestamp_column + "'");
  const auto timestamp = timestamp_column->second;
  // Each data row's event time: the cell, or the ISO text of the instant
  // pandas reads from a column of the round DZ shapes.
  std::optional<pandas_guess::Column> guessed;
  if (options.sort_events_by_timestamp) {
    std::vector<std::string_view> texts;
    texts.reserve(event_table.size());
    for (std::size_t row_index = 1; row_index < event_table.size(); ++row_index)
      texts.emplace_back(event_table[row_index][timestamp]);
    guessed = pandas_guess::convert(texts);
    if (!guessed && pandas_iso::covers(texts)) pandas_iso::check_column(texts);
  }
  if (event_header.indexes.contains(std::string(ocel_frame::kReaderEventIndexColumn)) && event_table.size() > 1)
    throw std::invalid_argument("TypeError: Invalid value 'RangeIndex(start=0, stop=" +
                                std::to_string(event_table.size() - 1) + ", step=1)' for dtype 'str'");
  {
    std::string missing;
    for (const auto* name : {&options.event_id_column, &options.activity_column})
      if (!event_header.indexes.contains(*name)) missing += (missing.empty() ? "'" : ", '") + *name + "'";
    if (!missing.empty()) throw std::invalid_argument("KeyError: \"[" + missing + "] not in index\"");
  }
  const auto event_id = required_column(event_header, options.event_id_column, "event");
  const auto activity = required_column(event_header, options.activity_column, "event");
  const auto time_text = [&](std::size_t row_index) -> const std::string& {
    return guessed ? guessed->texts[row_index - 1] : event_table[row_index][timestamp];
  };
  // Round EH: a time cell pandas reads as NaT (an empty cell, a read_csv NA
  // spelling, or one of to_datetime's NaT, nat, NAT, nan, NaN, NAN) is an
  // event time the reference holds as NaT; native keeps an empty time (see
  // ocel_frame::nat_time_text), as for the SQLite reader (round EG).
  const auto nat_cell = [&](std::size_t row_index) {
    const auto& text = time_text(row_index);
    if (text.empty()) return true;
    if (guessed || !options.sort_events_by_timestamp) return false;
    return pandas_guess::na_text(text) || text == "NaT" || text == "nat" || text == "NAT" ||
           text == "NAN";
  };

  // Round OI: each data row's time, read once and on several threads; the sort asked for it with every comparison.
  struct RowTime {
    bool missing = false;
    std::optional<double> seconds;
    bool aware = false, nanoseconds = false;
  };
  std::vector<RowTime> times(event_table.size() - 1);
  detail::in_parallel_parts(times.size(), 20'000, [&](std::size_t begin, std::size_t end) {
    for (std::size_t i = begin; i < end; ++i) {
      auto& time = times[i];
      time.missing = nat_cell(i + 1);
      if (time.missing) continue;
      const auto& text = time_text(i + 1);
      time.seconds = parse_timestamp(text);
      const auto exact = parse_timestamp_exact(text);
      time.aware = exact && exact->timezone_aware;
      const auto dot = text.find('.');
      if (dot == std::string::npos) continue;
      std::size_t digits = 0;
      while (dot + 1 + digits < text.size() && std::isdigit(static_cast<unsigned char>(text[dot + 1 + digits]))) ++digits;
      time.nanoseconds = digits > 6;
    }
  });

  std::vector<std::pair<std::string, std::size_t>> object_columns;
  // Columns as pm4py.read_ocel_csv selects them (observed black-box): every
  // prefixed column lists objects of the type its name ends with, except a
  // bare prefix (no type), which lists none and is no attribute either; any
  // other column, an unselected "ocel:" one included (a repeated
  // "ocel:eid.1", "ocel:foo"), is an event attribute.
  std::vector<std::size_t> ignored_columns;
  for (std::size_t i = 0; i < event_header.names.size(); ++i) {
    const auto& name = event_header.names[i];
    if (i == event_id || i == activity || i == timestamp) continue;
    if (name.rfind(options.object_type_prefix, 0) == 0) {
      const std::string type = name.substr(options.object_type_prefix.size());
      if (type.empty()) ignored_columns.push_back(i);
      else object_columns.emplace_back(type, i);
    }
  }
  // Objects in object-table order, then objects only the event table names
  // in first-appearance order.
  std::vector<OcelObject> object_list;
  std::unordered_map<std::string, std::size_t> object_index;
  // Round EP: the files' attribute columns in file order and the rows the
  // reference drops, for the frame hints (see below).
  std::vector<std::string> event_file_columns, object_file_columns;
  std::vector<ocel_frame::HintRow> dropped_events, dropped_objects;
  // The objects frame's own columns among them (OcelFrameHint::reserved):
  // the object table's order, or (ocel:type, ocel:oid) without one.
  std::vector<std::string> object_order{"ocel:type", "ocel:oid"};
  if (object_table != nullptr) {
    const auto object_header = read_header(*object_table, options, "object");
    // Round ES: an objects file with rows but no id column raises KeyError
    // on the name (observed black-box, probe es x5 p8.py; without rows, or
    // without a type column, pm4py reads it: declared).
    if (!object_header.indexes.contains(options.object_id_column) && object_table->size() > 1)
      throw std::invalid_argument("KeyError: '" + options.object_id_column + "'");
    const auto object_id = required_column(object_header, options.object_id_column, "object");
    const auto object_type = required_column(object_header, options.object_type_column, "object");
    if (options.reject_unsupported) {
      for (const auto& name : object_header.names) {
        if (name == "ocel:qualifier" || name == "ocel:source" ||
            name == "ocel:target" || name == "ocel:timestamp") {
          throw std::invalid_argument("unsupported reserved OCEL object CSV column: " + name);
        }
      }
    }
    object_order.clear();
    for (std::size_t i = 0; i < object_header.names.size(); ++i) {
      if (i == object_id) object_order.emplace_back("ocel:oid");
      else if (i == object_type) object_order.emplace_back("ocel:type");
      else {
        object_file_columns.push_back(object_header.names[i]);
        object_order.push_back(object_header.names[i]);
      }
    }
    for (std::size_t row_index = 1; row_index < object_table->size(); ++row_index) {
      const auto& row = (*object_table)[row_index];
      // A missing id or type (an empty cell or a short row) is NaN in the
      // reference frame, which drops the row.
      const std::string& id = row[object_id];
      const std::string& type = row[object_type];
      if (id.empty() || type.empty()) {
        auto& dropped = dropped_objects.emplace_back();
        for (std::size_t i = 0; i < object_header.names.size(); ++i)
          if (i != object_id && i != object_type && !row[i].empty())
            dropped.cells.push_back({object_header.names[i], row[i]});
        continue;
      }
      OcelObject object{id, type, {}};
      for (std::size_t i = 0; i < object_header.names.size(); ++i) {
        if (i == object_id || i == object_type) continue;
        const std::string value = row[i];
        if (!value.empty()) object.attributes.push_back({object_header.names[i], value});
      }
      if (!object_index.emplace(id, object_list.size()).second) {
        throw std::invalid_argument("duplicate object CSV id: " + id +
                                    " (pm4py keeps a row for each listing, which a native OCEL "
                                    "cannot hold)");
      }
      object_list.push_back(std::move(object));
    }
  }
  // Attribute cells stay text, as the reference CSV reader keeps them (it
  // types only the timestamp); empty cells are missing values.
  std::vector<std::size_t> attribute_indices;
  std::vector<std::string> event_order;
  for (std::size_t i = 0; i < event_header.names.size(); ++i) {
    if (i == event_id) event_order.emplace_back("ocel:eid");
    if (i == activity) event_order.emplace_back("ocel:activity");
    if (i == timestamp) event_order.emplace_back("ocel:timestamp");
    if (i == event_id || i == activity || i == timestamp ||
        std::any_of(object_columns.begin(), object_columns.end(),
                    [i](const auto& column) { return column.second == i; }) ||
        std::find(ignored_columns.begin(), ignored_columns.end(), i) != ignored_columns.end()) {
      continue;
    }
    attribute_indices.push_back(i);
    event_file_columns.push_back(event_header.names[i]);
    event_order.push_back(event_header.names[i]);
  }
  Ocel log;
  // Its frame keeps the file's column order.
  log.event_activity_first = activity < timestamp;
  ocel_ids::PlaceTable event_ids(event_table.size());
  // Every data row in file order, and whether it became an event.
  std::vector<std::pair<const Row*, bool>> event_rows;
  std::vector<std::optional<double>> event_times;  // by event
  log.events.reserve(event_table.size() - 1);
  event_rows.reserve(event_table.size() - 1);
  event_times.reserve(event_table.size() - 1);
  for (std::size_t row_index = 1; row_index < event_table.size(); ++row_index) {
    const auto& row = event_table[row_index];
    // A missing id or activity (an empty cell or a short row) is NaN in the
    // reference frame, which drops the event; without an object table its
    // objects are still listed, as the reference collects them from every
    // row. A missing timestamp is NaT there (round EH: an empty native time,
    // sorted last). The reference parses the timestamp column before it drops
    // rows, so a dropped row's unreadable timestamp still refuses the file.
    if (row[event_id].empty() || row[activity].empty()) {
      if (options.sort_events_by_timestamp && !times[row_index - 1].missing && !times[row_index - 1].seconds) {
        throw std::invalid_argument("event CSV timestamp is not ISO-8601: " + row[timestamp]);
      }
      event_rows.emplace_back(&row, false);
      auto& dropped = dropped_events.emplace_back();
      for (const auto i : attribute_indices)
        if (!row[i].empty()) dropped.cells.push_back({event_header.names[i], row[i]});
      continue;
    }
    const bool nat = times[row_index - 1].missing;
    OcelEvent event{row[event_id], row[activity], nat ? std::string() : time_text(row_index), {}};
    if (event.timestamp.empty() && !options.sort_events_by_timestamp) {
      throw std::invalid_argument("event CSV event " + event.id +
                                  " has no timestamp (the reference reads NaT)");
    }
    const auto ids_before = event_ids.size();
    if (event_ids.add(row[event_id]) != ids_before) {
      throw std::invalid_argument("duplicate event CSV id: " + event.id);
    }
    if (options.sort_events_by_timestamp && !nat && !times[row_index - 1].seconds)
      throw std::invalid_argument("event CSV timestamp is not ISO-8601: " + event.timestamp);
    for (std::size_t i = 0; i < event_header.names.size(); ++i) {
      if (i == event_id || i == activity || i == timestamp ||
          std::any_of(object_columns.begin(), object_columns.end(),
                      [i](const auto& column) { return column.second == i; }) ||
          std::find(ignored_columns.begin(), ignored_columns.end(), i) != ignored_columns.end()) {
        continue;
      }
      const std::string value = row[i];
      if (!value.empty()) event.attributes.push_back({event_header.names[i], value});
    }
    log.events.push_back(std::move(event));
    event_times.push_back(times[row_index - 1].seconds);
    event_rows.emplace_back(&row, true);
  }
  // The objects each event names, as places in `object_list`, event by event.
  std::vector<std::size_t> event_objects, relations_start{0};
  relations_start.reserve(log.events.size() + 1);
  const auto refuse_two_types = [](const std::string& id, const std::string& one, const std::string& other) {
    // pm4py.read_ocel_csv lists such an id once per type, each relation
    // keeping its column's type, and its statistics, OC-DFG and
    // flattening count it under both (observed black-box); a native
    // OCEL holds one object per id (declared).
    throw std::invalid_argument("object id appears under multiple types: " + id + " (" + one + " and " + other +
                                "); pm4py lists it as one object per type, which a native OCEL cannot hold");
  };
  bool any_element = false;
  if (const auto plain = plain_object_ids(event_rows, object_columns)) {
    // Texts alone: each is its object's id.
    any_element = plain->any;
    ocel_ids::PlaceTable places(object_list.size() + plain->ids.size() / 8);
    std::vector<std::string> listed;  // the views need texts that stay
    listed.reserve(object_list.size());
    for (const auto& object : object_list) places.add(listed.emplace_back(object.id));
    event_objects.reserve(plain->ids.size());
    for (std::size_t row_index = 0; row_index < event_rows.size(); ++row_index) {
      const bool kept = event_rows[row_index].second;
      if (!kept && object_table != nullptr) continue;
      for (std::size_t column = 0; column < object_columns.size(); ++column) {
        const auto& type = object_columns[column].first;
        const auto cell = row_index * object_columns.size() + column;
        for (auto at = plain->start[cell]; at < plain->start[cell + 1]; ++at) {
          const auto place = places.add(plain->ids[at]);
          if (place == object_list.size()) object_list.push_back(OcelObject{std::string(plain->ids[at]), type, {}});
          else if (object_list[place].type != type)
            refuse_two_types(object_list[place].id, object_list[place].type, type);
          if (kept) event_objects.push_back(place);
        }
      }
      if (kept) relations_start.push_back(event_objects.size());
    }
  } else {
    std::unordered_map<std::string, std::string> object_types;
    for (const auto& object : object_list) object_types.emplace(object.id, object.type);
    // Every object cell of every row (dropped rows too) is read first: pandas
    // types the relations' object ids from all their elements together (see
    // infer_id_dtype), so [1] next to [None] relates "1.0".
    std::vector<std::vector<std::optional<std::vector<ocel_csv_cell::Value>>>> cells;
    cells.reserve(event_rows.size());
    std::vector<const ocel_csv_cell::Value*> elements;
    for (const auto& [row_pointer, kept] : event_rows) {
      (void)kept;
      auto& row_cells = cells.emplace_back();
      for (const auto& column : object_columns)
        row_cells.push_back(ocel_csv_cell::parse_object_cell((*row_pointer)[column.second]));
    }
    for (const auto& row_cells : cells)
      for (const auto& cell : row_cells)
        if (cell)
          for (const auto& value : *cell) elements.push_back(&value);
    const auto dtype = ocel_csv_cell::infer_id_dtype(elements);
    // Without an object table the reference lists one object per value Python
    // compares equal (its first occurrence; the distinct values typed together
    // again), while each relation names the id its own entry got in the
    // relations' column. Where the two disagree (1 and 1.0 in one file, 1 and
    // '1', or [1] next to [None] beside [0] and [-0.0]), the reference relates
    // ids it lists no object for, or lists one id twice, which a native OCEL
    // cannot hold, so such a file is refused.
    std::unordered_map<std::string, std::string> object_text_by_key;
    if (object_table == nullptr) {
      std::unordered_map<std::string, const ocel_csv_cell::Value*> first_by_key;
      std::vector<const ocel_csv_cell::Value*> distinct;
      for (const auto* value : elements) {
        const auto id = ocel_csv_cell::element_id(*value, dtype, false);  // refuses containers
        const auto key = id ? id->raw.key : value->kind == ocel_csv_cell::Value::Kind::kNone
                                                ? std::string("n")
                                                : "s" + value->text;
        if (first_by_key.emplace(key, value).second) distinct.push_back(value);
      }
      const auto object_dtype = ocel_csv_cell::infer_id_dtype(distinct);
      std::unordered_map<std::string, std::string> key_by_object_text;
      for (const auto* value : distinct) {
        const auto id = ocel_csv_cell::element_id(*value, object_dtype, false);
        if (!id) continue;
        object_text_by_key.emplace(id->raw.key, id->relation.text);
        const auto [it, inserted] = key_by_object_text.emplace(id->relation.text, id->raw.key);
        if (!inserted && it->second != id->raw.key)
          throw std::invalid_argument(
              "OCEL CSV object references of different Python types print as one object id (" +
              id->relation.text +
              ") in pm4py.read_ocel_csv, which lists that object twice; this reader does not "
              "support them");
      }
    }
    const auto check_reference = [&](const ocel_csv_cell::ElementId& id) {
      const auto found = object_text_by_key.find(id.raw.key);
      if (found != object_text_by_key.end() && found->second == id.relation.text) return;
      throw std::invalid_argument(
          "OCEL CSV object reference " + id.raw.text + " relates the id " + id.relation.text +
          " in pm4py.read_ocel_csv, which lists its object as " +
          (found == object_text_by_key.end() ? std::string("nothing") : found->second) +
          " (values of different Python types, or pandas typing the ids as numbers); this "
          "reader does not support them");
    };
    for (std::size_t row_index = 0; row_index < event_rows.size(); ++row_index) {
      const bool kept = event_rows[row_index].second;
      for (std::size_t column = 0; column < object_columns.size(); ++column) {
        const auto& cell = cells[row_index][column];
        if (!cell) continue;
        const auto& type = object_columns[column].first;
        for (const auto& value : *cell) {
          const auto id = ocel_csv_cell::element_id(value, dtype, object_table != nullptr);
          if (!id || (!kept && object_table != nullptr)) continue;
          if (object_table == nullptr) check_reference(*id);
          const auto& object_id = id->relation.text;
          const auto [it, inserted] = object_types.emplace(object_id, type);
          if (!inserted && it->second != type) refuse_two_types(object_id, it->second, type);
          const auto [it_object, listed] = object_index.emplace(object_id, object_list.size());
          if (listed) object_list.push_back(OcelObject{object_id, type, {}});
          if (kept) event_objects.push_back(it_object->second);
        }
      }
      if (kept) relations_start.push_back(event_objects.size());
    }
    any_element = !elements.empty();
  }
  // The events in time order: NaT times go after every time, in file order (pandas' na_position).
  std::vector<std::uint32_t> order(log.events.size());
  std::iota(order.begin(), order.end(), 0u);
  if (options.sort_events_by_timestamp) {
    const auto before = [&](std::uint32_t left, std::uint32_t right) {
      if (!event_times[left] || !event_times[right]) return event_times[left].has_value() && !event_times[right];
      return *event_times[left] < *event_times[right];
    };
    if (!std::is_sorted(order.begin(), order.end(), before)) {
      std::stable_sort(order.begin(), order.end(), before);
      std::vector<OcelEvent> sorted;
      sorted.reserve(order.size());
      for (const auto event : order) sorted.push_back(std::move(log.events[event]));
      log.events = std::move(sorted);
    }
  }
  // Round EH: the reference sorts the relations frame by time too, stably
  // (NaT last), so relations follow their events' order, ties in row order
  // (observed black-box on files whose rows are not in time order).
  {
    std::vector<std::size_t> start(order.size() + 1);
    for (std::size_t event = 0; event < order.size(); ++event)
      start[event + 1] = start[event] + relations_start[order[event] + 1] - relations_start[order[event]];
    log.relations.resize(start.back());
    detail::in_parallel_parts(order.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (std::size_t event = begin; event < end; ++event) {
        auto at = start[event];
        for (auto i = relations_start[order[event]]; i < relations_start[order[event] + 1]; ++i, ++at) {
          log.relations[at].event_id = log.events[event].id;
          log.relations[at].object_id = object_list[event_objects[i]].id;
        }
      }
    });
  }

  if (object_table == nullptr) {
    // Round EF: without an object table the reference lists the objects type
    // by type, in the order of the type columns (`ocel:type:t` before
    // `ocel:type:u` puts every t object first, whichever row names it
    // first); within a type it follows set iteration, which changes with
    // PYTHONHASHSEED, so native keeps the first appearance there (observed
    // black-box). The order reaches the per-type feature columns, the
    // flattening's traces and every route that walks the objects.
    std::unordered_map<std::string, std::size_t> type_position;
    for (const auto& column : object_columns)
      type_position.emplace(column.first, type_position.size());
    std::stable_sort(object_list.begin(), object_list.end(),
                     [&type_position](const OcelObject& left, const OcelObject& right) {
                       return type_position.at(left.type) < type_position.at(right.type);
                     });
  }
  log.objects = std::move(object_list);
  // Round DU: the reference parses the whole timestamp column (dropped rows
  // included) to one dtype; without any offset it is naive, datetime64[us]
  // (ns past six fraction digits, s without any text), and stays so through
  // filters, splits and enrichment (black-box: filter_ocel_events_timestamp
  // then raises TypeError). See Ocel::naive_event_time_unit.
  bool any_aware = false, nanoseconds = false, any_time = false;
  for (const auto& time : times) {
    if (time.missing) continue;
    any_time = true;
    any_aware = any_aware || time.aware;
    nanoseconds = nanoseconds || time.nanoseconds;
  }
  if (!any_aware)
    log.naive_event_time_unit = !any_time ? "s" : nanoseconds ? "ns" : "us";
  // Round FK: an aware column at nanoseconds keeps that unit when filters
  // remove those rows (Ocel::nanosecond_event_times).
  else
    log.nanosecond_event_times = nanoseconds;
  // Round DV: a file whose rows (dropped ones included) name no object, not
  // even None, gets a relations frame with only ocel:qualifier, where nearly
  // every later function raises KeyError (black-box; see
  // ocel_relations_frame_degenerate). An object table changes nothing.
  if (!any_element) mark_ocel_relation_free_frames(log, false);
  // Round EO: read_ocel_csv's O2O frame is float64 (Ocel::untyped_o2o).
  log.untyped_o2o = log.o2o.empty();
  // Round EP: pandas' frames keep the files' attribute columns in file order,
  // all-empty ones too (write_ocel_csv prints them, the JSON and XML writers
  // list them among the attribute names), and every row the reference then
  // drops (an event row without id or activity, an object row without id or
  // type) is in the build (observed black-box, bank b57).
  const auto hint = [](OcelFrameHint& frame_hint, std::vector<std::string> columns,
                       const std::vector<std::string>& natural) {
    frame_hint.columns = std::move(columns);
    if (frame_hint.columns == natural) frame_hint.columns.clear();
  };
  hint(log.event_frame_hint, event_file_columns, ocel_frame::event_frame(log).names());
  // Round FC: read_ocel_csv reads the files with dtype=str, so every event
  // attribute column is a str one, a column of empty cells alone too (the
  // attribute window compares nothing there; observed black-box, bank q26).
  log.event_frame_hint.str_columns = true;
  if (object_table != nullptr)
    hint(log.object_frame_hint, object_file_columns, ocel_frame::object_frame(log).names());
  if (!dropped_events.empty() || !dropped_objects.empty()) {
    if (!dropped_events.empty() && log.event_frame_hint.columns.empty())
      log.event_frame_hint.columns = event_file_columns;
    if (!dropped_objects.empty() && log.object_frame_hint.columns.empty())
      log.object_frame_hint.columns = object_file_columns;
    ocel_frame::hint_extra_rows(log, dropped_events, dropped_objects, {});
  }
  // The frames' own columns stand where the files put them (an event file
  // with its time column first, an object table with the type first) and
  // the objects frame without an object table is (ocel:type, ocel:oid);
  // write_ocel_csv and the SQLite writer follow that order (observed
  // black-box, bank b57).
  const std::vector<std::string> event_own{"ocel:eid", "ocel:activity", "ocel:timestamp"};
  ocel_frame::hint_reserved_order(
      log.event_frame_hint, event_order, event_own,
      log.event_activity_first
          ? std::vector<std::string>{"ocel:eid", "ocel:activity", "ocel:timestamp"}
          : std::vector<std::string>{"ocel:eid", "ocel:timestamp", "ocel:activity"},
      event_file_columns);
  const std::vector<std::string> object_own{"ocel:oid", "ocel:type"};
  ocel_frame::hint_reserved_order(log.object_frame_hint, object_order, object_own, object_own,
                                  object_file_columns);
  // Round ES: a file's "@@index" column without rows is lost (see above).
  ocel_frame::drop_reader_event_index(log);
  return log;
}

}  // namespace

Ocel parse_ocel_csv(std::string_view event_table,
                    const OcelCsvImportOptions& options) {
  const auto events = parse_table(event_table, options.delimiter, options.trim_fields, "event");
  return parse_tables(events, nullptr, options);
}

Ocel parse_ocel_csv(std::string_view event_table, std::string_view object_table,
                    const OcelCsvImportOptions& options) {
  const auto events = parse_table(event_table, options.delimiter, options.trim_fields, "event");
  const auto objects = parse_table(object_table, options.delimiter, options.trim_fields, "object");
  return parse_tables(events, &objects, options);
}

Ocel import_ocel_csv(std::istream& event_input,
                     const OcelCsvImportOptions& options) {
  std::ostringstream events;
  events << event_input.rdbuf();
  return parse_ocel_csv(events.str(), options);
}

Ocel import_ocel_csv(std::istream& event_input, std::istream& object_input,
                     const OcelCsvImportOptions& options) {
  std::ostringstream events;
  events << event_input.rdbuf();
  std::ostringstream objects;
  objects << object_input.rdbuf();
  return parse_ocel_csv(events.str(), objects.str(), options);
}

Ocel import_ocel_csv(const std::filesystem::path& event_path,
                     const OcelCsvImportOptions& options) {
  std::ifstream input(event_path, std::ios::binary);
  if (!input) throw std::runtime_error("Unable to open OCEL event CSV: " + event_path.string());
  return import_ocel_csv(input, options);
}

Ocel import_ocel_csv(const std::filesystem::path& event_path,
                     const std::filesystem::path& object_path,
                     const OcelCsvImportOptions& options) {
  std::ifstream events(event_path, std::ios::binary);
  if (!events) throw std::runtime_error("Unable to open OCEL event CSV: " + event_path.string());
  std::ifstream objects(object_path, std::ios::binary);
  if (!objects) throw std::runtime_error("Unable to open OCEL object CSV: " + object_path.string());
  return import_ocel_csv(events, objects, options);
}

// Round EH: the CSV writers, as every reference writer, leave out the events
// and objects without an event-object relation (ocel_written_entries).
void write_ocel_csv(std::ostream& out, const Ocel& log,
                    const OcelCsvExportOptions& options) {
  std::optional<Ocel> written;
  write_event_table(out, ocel_written_entries(log, written), options, false);
}

void write_ocel_objects_csv(std::ostream& out, const Ocel& log,
                            const OcelCsvExportOptions& options) {
  std::optional<Ocel> written;
  write_object_table(out, ocel_written_entries(log, written), options);
}

std::string serialize_ocel_csv(const Ocel& log,
                               const OcelCsvExportOptions& options) {
  std::ostringstream out;
  write_ocel_csv(out, log, options);
  return std::move(out).str();
}

std::string serialize_ocel_objects_csv(const Ocel& log,
                                       const OcelCsvExportOptions& options) {
  std::ostringstream out;
  write_ocel_objects_csv(out, log, options);
  return std::move(out).str();
}

void export_ocel_csv(const Ocel& input, const std::filesystem::path& event_path,
                     const OcelCsvExportOptions& options) {
  std::optional<Ocel> written;
  const Ocel& log = ocel_written_entries(input, written);
  std::ofstream events(event_path, std::ios::binary);
  if (!events) throw std::runtime_error("Unable to create OCEL event CSV: " + event_path.string());
  write_event_table(events, log, options, false);
}

void export_ocel_csv(const Ocel& input, const std::filesystem::path& event_path,
                     const std::filesystem::path& object_path,
                     const OcelCsvExportOptions& options) {
  std::optional<Ocel> written;
  const Ocel& log = ocel_written_entries(input, written);
  std::ofstream events(event_path, std::ios::binary);
  if (!events) throw std::runtime_error("Unable to create OCEL event CSV: " + event_path.string());
  // When the object table is suppressed, object attributes have no lossless
  // representation.  Let the normal lossiness validation reject that case
  // instead of silently discarding them from a two-file export.
  write_event_table(events, log, options, options.emit_objects);
  if (options.emit_objects) {
    std::ofstream objects(object_path, std::ios::binary);
    if (!objects) throw std::runtime_error("Unable to create OCEL object CSV: " + object_path.string());
    write_object_table(objects, log, options);
  }
}

}  // namespace minera
