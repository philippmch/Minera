#pragma once

#include <optional>
#include <string_view>

#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"

#include <map>
#include <set>
#include <string>
#include <vector>

namespace minera {

// Keys of a log read on pm4py's DataFrame path (CSV and XES uploads, see
// dataframe_columns.hpp), as pm4py's functions resolve them on that frame:
// a key is a column name, with no alias (org:resource is only the column of
// that name, so a CSV resource column under another header has no
// org:resource), and a cell is the frame's typed value (observed
// black-box with the organizational mining functions).
//
// kEventLog reads the keys of convert_to_event_log's events (the `case:`
// columns then sit on the trace and are no event key); kDataFrame reads the
// columns of the frame itself, the `case:` columns included.
enum class FrameKeyScope { kEventLog, kDataFrame };

// What Python's sorted() can compare a value with: bools and numbers compare
// with each other (NaN too), text only with text, dates only with dates.
enum class FrameValueClass { kText, kNumber, kDate, kMissing };

struct FrameValue {
  // str() of the frame's Python value ("7" for the int 7, "2.5" for the float
  // 2.5, "True"); empty for a missing cell.
  std::string text;
  FrameValueClass value_class = FrameValueClass::kMissing;
  bool missing() const { return value_class == FrameValueClass::kMissing; }
};

// The keys `frame` (dataframe_frame_event_log's view of a log with
// dataframe_columns) holds in `scope`.
[[nodiscard]] std::set<std::string> frame_keys(const EventLog& frame, FrameKeyScope scope);

// Throws std::invalid_argument("KeyError: '<key>'") when `keys` lacks `key`,
// as the reference raises KeyError for a column the frame does not have.
void require_frame_key(const std::set<std::string>& keys, const std::string& key);

// The value of `key` for one event of `frame` (dataframe_frame_event_log's
// view; a key of frame_keys). A CSV activity column under its own header is
// typed as read_csv typed it (DataFrameColumns::activity_type), its copy
// concept:name is text.
[[nodiscard]] FrameValue frame_value(const EventLog& frame, const Trace& trace,
                                     const Event& event, const std::string& key,
                                     FrameKeyScope scope);

// The frame value of one attribute of dataframe_frame_event_log's view (its
// typed cell; a NaN or NaT cell is missing).
[[nodiscard]] FrameValue frame_attribute_value(const EventAttribute& attribute);

// Throws std::invalid_argument with pandas' KeyError text for the columns of
// a `df[[...]]` selection the frame lacks: "['x'] not in index" when some of
// them exist, "None of [Index([...], dtype='str')] are in the [columns]" when
// none does.
void require_frame_columns(const std::set<std::string>& keys,
                           const std::vector<std::string>& selection);

// A number's value (True 1, False 0).
[[nodiscard]] double frame_number(const FrameValue& value);

// The names values take as Python dict keys and the order sorted() gives
// them: numbers equal in value are one key (True, 1 and 1.0, compared
// exactly, so ints past 2**53 stay apart), named by the first one met;
// numbers order by value, text by code point.
class FrameNames {
 public:
  std::string name(const FrameValue& value);
  [[nodiscard]] bool less(const std::string& left, const std::string& right) const;

 private:
  // A number's Python identity (python_scalar.hpp) and the name it took.
  std::map<std::string, std::string> numbers_;
  // A name's number, as its Python literal ("7", "2.5", "True").
  std::map<std::string, std::string> number_of_;
};

// Throws std::invalid_argument with Python's TypeError text when sorted()
// would compare values of two classes (text beside numbers, a NaN cell or
// dates). kMissing counts as a number (NaN is a float).
void require_sortable_classes(const std::set<FrameValueClass>& classes);

// pm4py's EventLog algorithms (alpha, heuristics, Inductive, POWL) keyed by a
// column of an upload's frame read convert_to_event_log's cells: an activity
// is the cell's Python object, so a number, a date or a missing cell is no
// str (round BS, observed black-box). `log` is the input with each event's
// activity set to str() of its cell ("7", "2.0", "True", "2020-01-01
// 00:00:00+00:00", "nan" for a missing cell, "NaT" in a date column) under
// concept:name; `types` holds each event's Python type name ("" for a str).
// Cells equal as dict keys are one activity named str() of the first one met
// in log order (round HN: a float64 column's -0.0 beside 0.0).
struct FrameKeyedActivities {
  EventLog log;
  std::vector<std::vector<std::string>> types;
  std::vector<std::vector<bool>> missing;  // NaN or NaT cells
  bool any_missing = false;
  bool any_text = false;
  bool non_text = false;            // some cell is no str
  std::string first_non_text_type;  // in log order
  std::size_t distinct = 0;         // distinct labels
  std::optional<DataFrameColumnType> column;  // the key's dtype
  // Round HF: an XES upload's log shape (legacy_keyed_activities). Events
  // without the key (pm4py's KeyError where a family reads one) and dict
  // cells (a <list> with children, unhashable; their label is empty).
  bool legacy = false;
  std::vector<std::vector<bool>> absent;
  bool any_absent = false;
  bool any_dict = false;
  // Round HN: str() of each event's own object ("" for an event without
  // one), where `log` names a class of equal objects after its first.
  std::vector<std::vector<std::string>> printed;
};

// The log shape of an XES upload keyed by an event attribute (round HF,
// observed black-box): pm4py's EventLog families read read_xes' legacy
// objects (xes_legacy_cell.hpp): an int of any width, a float of its own
// (each NaN its own object, missing), a bool, a datetime.datetime (its wall
// clock marked UTC), None for a valueless value, a dict for a list with
// children. Each value equal to another as a dict key (1, 1.0 and True) is
// one activity, named str() of the first one met in log order; values
// printed alike but unequal ('1' beside 1, each NaN) get trailing \x1f
// (printed_activity_label). nullopt unless the log is an XES upload whose
// events hold the key as some other value than text or lack it, or when a
// value is one Minera cannot tell.
[[nodiscard]] std::optional<FrameKeyedActivities> legacy_keyed_activities(const EventLog& log,
                                                                          const std::string& key);

// Round HG (observed black-box): `key`'s legacy objects as a model mined
// under `model_key` meets them (a replay, a conformance check or a precision
// keyed otherwise than the miner): the model's activities are named first,
// as legacy_keyed_activities(log, model_key) names them (a str by its text
// where model_key is concept:name), and a value of `key` equal to one of
// them as a dict key takes its label, so labels match where pm4py's ==
// does; '1' never matches 1, nor one NaN another. The same as
// legacy_keyed_activities when the keys are equal; nullopt when neither key
// holds a value other than text, or as legacy_keyed_activities.
[[nodiscard]] std::optional<FrameKeyedActivities> legacy_keyed_activities_in(const EventLog& log,
                                                                             const std::string& key,
                                                                             const std::string& model_key);

// Round JJ (observed black-box): pm4py's classic Alpha miner on such a log
// names each class of equal objects after the first object its
// directly-follows pairs meet (pairs in log order, source before target),
// then after its first event in log order (a trace of one event); the other
// families, Alpha+ included, keep the first object in log order. The
// renaming of the classes whose printed name changes (empty when none), each
// new name made unique with trailing \x1f; events without the key are left
// out.
[[nodiscard]] std::map<std::string, std::string> alpha_pair_labels(const FrameKeyedActivities& keyed);
// Renames each event's activity found in `names`.
void rename_keyed_activities(EventLog& log, const std::map<std::string, std::string>& names);

// nullopt when the log has no frame, or the key is concept:name (or
// "activity") or no column of the frame. With every cell text (non_text
// false) the labels are the cells' text, which the log's own lookup reads
// too, except for a first-class column such as the case column. kDataFrame
// also keys by the frame's case columns (pm4py's discover_* on a DataFrame).
// Round JW (observed black-box): a CSV log whose activity column has the
// header `activity` and read_csv typed it as no text (format_dataframe
// keeps it beside its text copy concept:name). The key `activity` then
// names that column, as in pm4py, not Minera's alias of the activity.
[[nodiscard]] bool csv_typed_activity_header(const EventLog& log);

// Round JX (observed black-box): on an XES upload (a log with frame columns
// that is no CSV text) the key `activity` names, in pm4py, an attribute of
// that name (read_xes' objects), not Minera's alias of concept:name: true
// when some event holds no such attribute (pm4py's KeyError: 'activity').
[[nodiscard]] bool xes_event_holds_literal_activity(const Event& event);
[[nodiscard]] bool xes_upload_lacks_literal_activity(const EventLog& log);

// Round KC (observed black-box): pm4py has no alias `activity`. Whether the
// key `activity` names an upload's own attribute or column, read as any
// other key: an XES upload, or a CSV upload whose frame holds a column
// `activity` beside another activity column. Minera's alias of the activity
// stays its own default elsewhere (minera/activity_alias.hpp).
[[nodiscard]] bool upload_reads_literal_activity(const EventLog& log);

[[nodiscard]] std::optional<FrameKeyedActivities> frame_keyed_activities(
    const EventLog& log, std::string_view key, FrameKeyScope scope = FrameKeyScope::kEventLog);

// The TypeError pm4py's heuristics miner raises on such activities when a
// directly-follows pair holds one that is no str (empty when none does).
[[nodiscard]] std::string frame_keyed_heuristics_error(const FrameKeyedActivities& keyed);

// The TypeError pm4py's Inductive miner raises on such activities (any cell
// that is no str), and the one its POWL discovery raises (only text beside
// another type: sorted() of the labels); empty when none.
// A CSV upload's log shape keyed by a float64 column: convert_to_event_log
// holds each gap as a fresh float NaN, never equal to another, so pm4py's
// heuristics miner names one node per gap (round GQ). The second gap on is
// named "nan" with as many trailing \x1f as gaps before it (shown as
// printed, printed_activity_label).
void distinct_float_gap_labels(FrameKeyedActivities& keyed);

// An activity name as printed: the trailing \x1f that tell apart values
// printed alike (rounds GM, GQ) dropped.
[[nodiscard]] std::string_view printed_activity_label(std::string_view label);

[[nodiscard]] std::string frame_keyed_inductive_error(const FrameKeyedActivities& keyed);
[[nodiscard]] std::string frame_keyed_powl_error(const FrameKeyedActivities& keyed);

// pm4py's DataFrame column check of an activity key on an upload's frame
// (check_pandas_dataframe_columns, run by the simplified interface's
// get_start_activities, get_end_activities, get_variants and
// discover_performance_dfg): "the activity column should be of type
// string." for a column of another dtype, then "the activity column should
// not contain any empty value." for a gap (round BT, observed black-box).
// Empty when the key passes, is concept:name, names no frame column, or the
// log has no frame.
[[nodiscard]] std::string frame_activity_column_error(const FrameKeyedActivities& keyed);
[[nodiscard]] std::string frame_activity_column_error(const EventLog& log, std::string_view key);

// pandas' DataFrame DFG on a CSV upload's frame names an activity str() of
// the frame's cell (round BT, observed black-box): an int column's "007" is
// "7", a float column's "2" is "2.0", a date cell its UTC Timestamp. The
// next row's label goes through shift(), which turns an int64 column into
// float64 ("7.0"). csv_frame_label_type is the key's dtype when its labels
// are no text (nullopt: the cells' text is the label, or no CSV frame);
// csv_frame_cell_label the label of a present cell (nullopt: missing).
[[nodiscard]] std::optional<DataFrameColumnType> csv_frame_label_type(const EventLog& log,
                                                                      const std::string& key);
[[nodiscard]] std::optional<std::string> csv_frame_cell_label(DataFrameColumnType type,
                                                              const std::string& key,
                                                              const std::string& text, bool shifted);

}  // namespace minera
