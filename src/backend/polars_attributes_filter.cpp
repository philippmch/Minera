#include "minera/polars_attributes_filter.hpp"
#include "polars_eager_diagnostic.hpp"
#include "polars_datetime.hpp"
#include "polars_column_hint.hpp"
#include "polars_key_selection.hpp"
#include "polars_group_keys.hpp"
#include "polars_float_text.hpp"
#include "polars_list_literal.hpp"
#include "polars_lit_model.hpp"
#include "pandas_parameter_carrier.hpp"

#include <sstream>
#include <chrono>
#include <algorithm>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <map>
#include <set>
#include <numeric>
#include <unordered_map>
#include <unordered_set>
#include <variant>

#include "minera/timestamp.hpp"
#include "minera/token_integer.hpp"
#include "root_cause_trace_key.hpp"

namespace minera {
namespace {
using Op = PolarsAttributesFilterOperation;
[[noreturn]] void fail(std::string type, const std::string& phase, std::string message) {
  throw PolarsAttributesFilterError(std::move(type), phase, std::move(message));
}
bool null(const EventAttribute& v) { return v.is_null || is_native_na_attribute(v); }
bool collection(const EventAttribute& v) { return v.container != AttributeContainerKind::kScalar; }
// Round CJ: a dict argument (a struct literal in Polars).
bool mapping(const EventAttribute& v) { return v.container == AttributeContainerKind::kContainer; }
bool boolean(const EventAttribute& v) { return v.kind == AttributeKind::kBoolean || std::holds_alternative<bool>(v.typed_value); }
bool integer(const EventAttribute& v) { return v.kind == AttributeKind::kInt || std::holds_alternative<std::int64_t>(v.typed_value) || std::holds_alternative<std::uint64_t>(v.typed_value); }
bool real(const EventAttribute& v) { return v.kind == AttributeKind::kFloat || std::holds_alternative<double>(v.typed_value); }
bool date(const EventAttribute& v) { return v.kind == AttributeKind::kDate || std::holds_alternative<NativeDate>(v.typed_value); }
bool text(const EventAttribute& v) { return !collection(v) && !null(v) && !boolean(v) && !integer(v) && !real(v) && !date(v); }
TokenInteger exact(const EventAttribute& v) {
  if (const auto* p = std::get_if<std::int64_t>(&v.typed_value)) return TokenInteger(*p);
  if (const auto* p = std::get_if<std::uint64_t>(&v.typed_value)) return TokenInteger(*p);
  if (const auto* p = std::get_if<bool>(&v.typed_value)) return TokenInteger(*p ? 1 : 0);
  if (boolean(v)) return TokenInteger(v.value == "true" || v.value == "1" ? 1 : 0);
  return TokenInteger(v.value);
}
double number(const EventAttribute& v) { return integer(v) || boolean(v) ? static_cast<double>(exact(v)) : native_attribute_number(v); }
bool truth(const EventAttribute& v) {
  if (null(v)) return false;
  if (collection(v)) return !v.children.empty();
  if (integer(v) || boolean(v)) return static_cast<bool>(exact(v));
  if (real(v)) return number(v) != 0;
  return !v.value.empty();
}
std::string python_type(const EventAttribute& v) {
  if (collection(v)) return v.container == AttributeContainerKind::kList ? "list" : v.container == AttributeContainerKind::kTuple ? "tuple" : v.container == AttributeContainerKind::kContainer ? "dict" : v.container == AttributeContainerKind::kFrozenSet ? "frozenset" : "set";
  if (null(v)) return "NoneType";
  if (boolean(v)) return "bool";
  if (integer(v)) return "int";
  if (real(v)) return "float";
  if (date(v)) return "datetime";
  return "str";
}
// The type name CPython's own TypeError and AttributeError messages print.
std::string core_type(const EventAttribute& v) {
  if (!collection(v) && !null(v) && date(v)) {
    const auto* native = std::get_if<NativeDate>(&v.typed_value);
    return (native ? native->value : v.value).size() == 10 ? "datetime.date" : "datetime.datetime";
  }
  return python_type(v);
}
// PyO3's downcast errors print the type's short __name__ ('date', 'datetime').
std::string pyo3_type(const EventAttribute& v) {
  const std::string name = core_type(v);
  return name.rfind("datetime.", 0) == 0 ? name.substr(9) : name;
}
std::string quote(const std::string& v) { return '"' + v + '"'; }
std::string debug_quote(const std::string& v) {
  std::string result = "\"";
  for (const auto c : v) {
    switch (c) {
      case '\\': result += "\\\\"; break;
      case '"': result += "\\\""; break;
      case '\n': result += "\\n"; break;
      case '\r': result += "\\r"; break;
      case '\t': result += "\\t"; break;
      case '\0': result += "\\0"; break;
      default: result += c;
    }
  }
  return result + '"';
}
std::string real_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-inf" : "inf";
  char buffer[128]; const auto converted = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (converted.ec != std::errc{}) throw std::invalid_argument("Unsupported native Polars numeric text");
  return std::string(buffer, converted.ptr);
}
std::string group_key(const std::optional<EventAttribute>& cell, const std::string& dtype) {
  if (!cell || null(*cell) || dtype == "Null") return "n";
  const auto& v = *cell;
  if (dtype == "String" || dtype == "Categorical" || dtype.starts_with("Categorical(") || dtype.starts_with("Enum(")) return "s" + v.value;
  if (dtype == "Float64" || dtype == "Float32") {
    const auto n = number(v);
    return std::isnan(n) ? "fNaN" : n == 0 ? "f0" : "f" + std::to_string(std::bit_cast<std::uint64_t>(n));
  }
  if (dtype == "Boolean" || dtype == "Int64" || dtype == "UInt64" || dtype == "UInt32" || dtype == "Int32" || dtype == "UInt16" || dtype == "Int16" || dtype == "UInt8" || dtype == "Int8") return "i" + exact(v).decimal();
  if (polars_datetime::temporal(dtype)) {
    const auto parsed = polars_datetime::ticks(std::get_if<NativeDate>(&v.typed_value) ? std::get<NativeDate>(v.typed_value).value : v.value, polars_datetime::column_unit(dtype));
    if (!parsed) throw std::invalid_argument("Native Polars case grouping requires valid declared temporal cells");
    return "t" + std::to_string(*parsed);
  }
  throw std::invalid_argument("Unsupported native Polars case dtype: " + dtype);
}
std::string frame_plan(const EventTable& source) {
  std::string out="DF [";
  for(std::size_t i=0;i<std::min<std::size_t>(4,source.columns.size());++i){if(i)out+=", ";out+=quote(source.columns[i]);}
  if(source.columns.size()>4)out+=", ...";
  return out+"]; PROJECT */"+std::to_string(source.columns.size())+" COLUMNS";
}
std::string phase(bool eager) { return eager ? "apply" : "collect"; }
bool traced(Op op) { return op==Op::kTraces || op==Op::kNumericTraces || op==Op::kOnValues; }
bool numeric(Op op) { return op==Op::kNumericTraces || op==Op::kNumericEvents; }
bool statistics(Op op) { return op==Op::kThreshold || op==Op::kTopActivities || op==Op::kRelative || op==Op::kCounts; }
std::string function_name(Op op) {
  switch(op) {
    case Op::kTraces:return "apply";case Op::kEvents:return "apply_events";
    case Op::kNumericTraces:return "apply_numeric";case Op::kNumericEvents:return "apply_numeric_events";
    case Op::kThreshold:return "filter_df_keeping_activ_exc_thresh";case Op::kTopActivities:return "filter_df_keeping_spno_activities";
    case Op::kOnValues:return "filter_df_on_attribute_values";case Op::kRelative:return "filter_df_relative_occurrence_event_attribute";
    default:return "get_attribute_values";
  }
}
EventAttribute nil() { EventAttribute v;v.is_null=true;return v; }
EventAttribute count_value(std::size_t n) { EventAttribute v{"",std::to_string(n),AttributeKind::kInt};v.typed_value=static_cast<std::uint64_t>(n);return v; }
std::string stack(const std::vector<std::string>& items) {
  if(items.empty())return "";
  std::string out="\n\nThis error occurred with the following context stack:\n";
  for(std::size_t i=0;i<items.size();++i)out+="\t["+std::to_string(i+1)+"] "+items[i]+"\n";
  return out;
}
std::string resolved(std::string node,const std::string& plan,const std::vector<std::string>& nodes={}) {
  return "\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING "+node+" <---\n"+plan+stack(nodes);
}
std::vector<std::string> join_stack(bool filter=false) {
  std::vector<std::string> out;if(filter)out.push_back("'filter' failed");
  out.insert(out.end(),{"'select'","'unique'","'join right'","'join'"});return out;
}
std::string filter_plan(const EventTable& table,const std::string& expression) {
  return "FILTER "+expression+"\nFROM\n  "+frame_plan(table);
}
std::string expression_literal(const EventAttribute& value,bool dynamic=false,bool decimal=false) {
  if(null(value))return "null";
  if(collection(value)) {
    // Round CE: a list or tuple as pl.lit built it.
    if(value.container!=AttributeContainerKind::kContainer)
      try{return detail::polars_lit::literal_list_display(detail::polars_lit::argument_literal(value,true));}catch(const PolarsSequenceFilterError&){}
    // Polars prints the first two and the last item of a longer list.
    const auto& items=value.children;std::string out="[";
    for(std::size_t i=0;i<items.size();++i) {
      if(items.size()>3&&i==2){out+=", \xe2\x80\xa6 "+expression_literal(items.back());break;}
      if(i)out+=", ";out+=expression_literal(items[i]);
    }
    return out+"]";
  }
  if(boolean(value))return truth(value)?"true":"false";
  if(date(value))return detail::polars_lit::scalar_display(detail::polars_lit::value_of(value,true));
  if(integer(value))return decimal?real_text(number(value))+ (real_text(number(value)).find('.')==std::string::npos?".0":"") : (dynamic?"dyn int: ":"")+exact(value).decimal();
  // Round CF: a dynamic float prints as Rust's Display (1e17 in full).
  if(real(value)&&dynamic)return "dyn float: "+detail::polars_dyn_float(number(value));
  if(real(value)) {auto out=real_text(number(value));if(decimal && std::isfinite(number(value)) && out.find_first_of(".eE")==std::string::npos)out+=".0";return out;}
  return quote(value.value);
}
// Round DD: a literal as an expression list shows it before simplification
// (an int or float `dyn`, a dict its struct, None null).
std::string dsl_literal(const EventAttribute& v) {
  if(null(v))return "null";
  if(mapping(v))return detail::polars_lit::dict_literal_display(v);
  return expression_literal(v,true);
}
std::string membership_expr(const std::string& key,const EventAttribute& values,bool positive) {
  std::string operand;
  // Polars folds membership in an empty literal list to a false literal.
  if(positive&&collection(values)&&values.container!=AttributeContainerKind::kContainer&&values.children.empty())return "false.alias("+quote(key)+")";
  // Round CF: a None scalar folds the membership to a false literal too.
  if(positive&&null(values))return "false.alias("+quote(key)+")";
  if(text(values))operand="col("+quote(values.value)+").implode()";
  else if(collection(values)) {
    if(values.container==AttributeContainerKind::kContainer) {
      // Round CI: a dict's keys as Python iterates them (a repeated key once,
      // in its first place).
      EventAttribute keys=values;keys.container=AttributeContainerKind::kList;keys.children.clear();
      // Round DQ: a key that is not a str keeps its type (typed_key).
      for(const auto& v:values.children)
        if(std::none_of(keys.children.begin(),keys.children.end(),[&](const EventAttribute& k){return k==dict_entry_key(v);}))keys.children.push_back(dict_entry_key(v));
      operand=expression_literal(keys);
    } else operand=expression_literal(values);
  } else operand=expression_literal(values,true)+".implode()";
  return "col("+quote(key)+").is_in(["+operand+"])"+(positive?"":".not()");
}
namespace keys = detail::polars_keys;
std::string column_prefix(const EventTable& source,const std::string& key) {
  if(keys::by_name(key))return keys::by_name_message(key);
  std::string out="unable to find column "+quote(key)+"; valid columns: [";
  for(std::size_t i=0;i<source.columns.size();++i){if(i)out+=", ";out+=debug_quote(source.columns[i]);}out+="]";
  if (const auto hint = detail::polars_column_hint(key, source.columns)) out += "\n\nDid you mean " + debug_quote(*hint) + '?';
  return out;
}
std::optional<std::size_t> index_of(const EventTable& table,const std::string& name) {
  auto p=std::find(table.columns.begin(),table.columns.end(),name);if(p==table.columns.end())return {};return std::distance(table.columns.begin(),p);
}
// The pl.col checks Python makes; true where a non-empty key list remains
// that the native selector cannot model.
bool col_selector_unmodelled(const EventAttribute& value) {
  // Round DQ: a dict with a key that is not a str is checked as the list of
  // its keys (probe dq/tq1).
  if(mapping(value)&&std::any_of(value.children.begin(),value.children.end(),[](const EventAttribute& c){return c.typed_key!=nullptr;})) {
    EventAttribute list{value.key,""};list.container=AttributeContainerKind::kList;
    for(const auto& child:value.children)list.children.push_back(dict_entry_key(child));
    return col_selector_unmodelled(list);
  }
  if(!text(value)&&!collection(value))fail("TypeError","apply","invalid input for `col`\n\nExpected `str` or `DataType`, got '"+python_type(value)+"'.");
  // Round CL: pl.col of a list names the first item's type when it is not a
  // str, else the first later item that is not one.
  if(collection(value)&&!mapping(value)&&!value.children.empty()&&!text(value.children.front()))
    fail("TypeError","apply","invalid input for `col`\n\nExpected iterable of type `str` or `DataType`, got iterable of type '"+python_type(value.children.front())+"'.");
  // Round CM: a dict selects its names (str keys), so its values go unread.
  if(collection(value)&&!mapping(value))for(const auto& item:value.children)if(!text(item))fail("TypeError","apply",null(item)?"'None' is not an instance of 'str'":"'"+pyo3_type(item)+"' object is not an instance of 'str'");
  // Round DB: a set selects its names as pl.col does (keys::col_key).
  return collection(value)&&!mapping(value)&&!value.children.empty()&&!detail::polars_lit::set_argument(value);
}
void col_selector(const EventAttribute& value) {
  if(col_selector_unmodelled(value))throw std::invalid_argument("Native Polars attribute selector accepts only literal String or captured empty list");
}
// The checked selector as pl.col reads it (round CM).
EventAttribute col_key(const EventAttribute& value,const std::vector<std::string>& columns) {
  col_selector(value);
  auto key=keys::col_key(value,columns);
  if(collection(key)&&!key.children.empty())throw std::invalid_argument("Native Polars attribute selector accepts only literal String or captured empty list");
  return key;
}
void dict_argument(const EventAttribute& key){if(mapping(key))fail("TypeError","apply",keys::dict_argument_message());}
// Round DC: several distinct names that all name columns, over which the
// numeric filters' bound predicate expands (CI set probe case 259, probe
// dc/nm1).
bool expanded_key(const EventAttribute& key,const std::vector<std::string>& columns) {
  const auto c=key.container;
  if(c!=AttributeContainerKind::kList&&c!=AttributeContainerKind::kTuple&&c!=AttributeContainerKind::kSet&&c!=AttributeContainerKind::kFrozenSet)return false;
  if(key.children.size()<2)return false;
  // Round DD: a repeated name counts once (pl.col keeps the first place).
  std::vector<std::string> names;
  for(const auto& item:key.children) {
    if(!text(item)||std::find(columns.begin(),columns.end(),item.value)==columns.end())return false;
    if(std::find(names.begin(),names.end(),item.value)==names.end())names.push_back(item.value);
  }
  return names.size()>=2;
}
// Round DD: the distinct names of an expanded key, in their first places.
EventAttribute distinct_names(const EventAttribute& key) {
  EventAttribute names{key.key,""};names.container=AttributeContainerKind::kList;
  for(const auto& item:key.children)
    if(std::none_of(names.children.begin(),names.children.end(),[&](const EventAttribute& n){return n.value==item.value;}))names.children.push_back(EventAttribute{"",item.value});
  return names;
}
// Round DD: a non-empty list, tuple or set of str names, which pl.col reads
// by name (keys::col_key) in the filters whose predicate it selects.
bool name_list(const EventAttribute& key) {
  const auto c=key.container;
  if(c!=AttributeContainerKind::kList&&c!=AttributeContainerKind::kTuple&&c!=AttributeContainerKind::kSet&&c!=AttributeContainerKind::kFrozenSet)return false;
  return !key.children.empty()&&std::all_of(key.children.begin(),key.children.end(),[](const EventAttribute& item){return keys::plain_text(item);});
}
void list_literal(const EventAttribute& v) {
  if(!collection(v)||v.container==AttributeContainerKind::kContainer)return;
  try{(void)detail::polars_lit::literal_of(detail::polars_lit::value_of(v,true));}
  catch(const PolarsSequenceFilterError& error){fail(error.type,"apply",error.message);}
}
// Python builds the bound literals, then each stream filter's column and
// literal; round CJ: a dict literal converts strictly (its TypeError).
void numeric_literal(const EventAttribute& v) {
  // Round DF: pl.lit refuses an int past the Int128 range (probe df/i1).
  try{detail::polars_lit::scalar_int_range(v);}catch(const PolarsSequenceFilterError& error){fail(error.type,"apply",error.message);}
  // Round DB: pl.lit refuses a set bound or stream value.
  if(detail::polars_lit::set_argument(v))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
  if(mapping(v)){if(const auto error=detail::polars_lit::dict_literal_error(v))fail("TypeError","apply",*error);return;}
  list_literal(v);
}
void case_key_arguments(const EventAttribute& key) {
  if(null(key))fail("ValueError","apply","must specify `on` OR `left_on` and `right_on`");
  // Round CM: unique(case) refuses a dict while the plan is built.
  dict_argument(key);
  if(!text(key)&&!collection(key)&&!integer(key))col_selector(key);
  // Round DY: select(case) builds each list item that is no str as pl.lit,
  // which refuses a set or a dict it cannot convert, before the plan below
  // it resolves (probe dx/p2).
  if(detail::polars_group_keys::sequence_key(key))
    try{(void)detail::polars_group_keys::build(key);}catch(const PolarsSequenceFilterError& error){fail(error.type,"apply",error.message);}
}
PolarsAttributesFilterCall prepare(PolarsAttributesFilterCall call,const std::vector<std::string>& columns,bool eager=false) {
  const auto op=call.operation;
  std::string required;
  if(op==Op::kTraces||op==Op::kEvents||op==Op::kOnValues){if(!call.values)required="values";}
  else if(numeric(op)){if(!call.lower)required="int1";else if(!call.upper)required="int2";}
  else if(op==Op::kThreshold){if(!call.threshold)required="thresh";}
  else if(op==Op::kRelative){if(!call.stake)required="min_relative_stake";}
  else if(op==Op::kCounts){if(!call.attribute)required="attribute_key";}
  if(!required.empty())fail("TypeError","apply",function_name(op)+"() missing 1 required positional argument: '"+required+"'");
  if(call.parameter_value && !null(*call.parameter_value)) {
    const auto& v=*call.parameter_value;
    if(collection(v)&&v.container==AttributeContainerKind::kContainer) {
      std::vector<PolarsAttributesFilterParameter> items;for(const auto& child:v.children)items.push_back({child.key,child,false});call.parameters=std::move(items);
    } else {
      detail::check_parameter_carrier(v,[](const std::string& type,const std::string& message){fail(type,"apply",message);});
      call.parameters=std::vector<PolarsAttributesFilterParameter>{};
    }
  }
  if(call.parameters) {
    const auto& values=*call.parameters;
    auto get=[&](const std::string& key)->const EventAttribute* {
      // Ordinary helpers use public enum precedence; relative forwards string
      // aliases into its counts helper, retaining the observed String override.
      const EventAttribute* plain=nullptr;const EventAttribute* enumerated=nullptr;
      for(const auto& p:values)if(p.key==key)(p.enum_key?enumerated:plain)=&p.value;
      return op==Op::kRelative && key=="pm4py:param:attribute_key" ? (plain?plain:enumerated) : (enumerated?enumerated:plain);
    };
    for(auto [name,target]:std::vector<std::pair<std::string,EventAttribute*>>{{"pm4py:param:attribute_key",&call.options.attribute_key},{"pm4py:param:activity_key",&call.options.activity_key},{"pm4py:param:case_id_key",&call.options.case_id_key},{"positive",&call.options.positive},{"decreasingFactor",&call.options.decreasing_factor}})if(auto v=get(name))*target=*v;
    for(auto [name,target]:std::vector<std::pair<std::string,std::optional<EventAttribute>*>>{{"keep_once_per_case",&call.options.keep_once_per_case},{"stream_filter_key1",&call.options.stream_filter_key1},{"stream_filter_value1",&call.options.stream_filter_value1},{"stream_filter_key2",&call.options.stream_filter_key2},{"stream_filter_value2",&call.options.stream_filter_value2}})if(auto v=get(name))*target=*v;
  }
  if(!statistics(op)) {
    // Round DB: a key list the native selector cannot model is refused only
    // after the literals Python builds with it (set bounds and values).
    // Round DD: filter_df_on_attribute_values expands as the trace filter
    // does (probe dd/av1: the is_in once per column, no sign, at the join).
    // Round DD: a list or tuple of names selects as a set does (a missing
    // name by name, a repeated one once, one name that column; probe
    // set-ddsc-5).
    const bool selecting=numeric(op)||op==Op::kTraces||op==Op::kEvents||op==Op::kOnValues;
    // Round DP: pl.col(dict) selects the dict's names as a list of them does,
    // so several existing names expand the predicate (probe dp/tp3).
    if(selecting&&mapping(call.options.attribute_key)&&!call.options.attribute_key.children.empty()) {
      EventAttribute names{call.options.attribute_key.key,""};names.container=AttributeContainerKind::kList;
      for(const auto& item:call.options.attribute_key.children)names.children.push_back(dict_entry_key(item));
      call.options.attribute_key=names;
    }
    const bool listed=selecting&&name_list(call.options.attribute_key);
    const bool expanded=selecting&&expanded_key(call.options.attribute_key,columns);
    if(expanded)call.options.attribute_key=distinct_names(call.options.attribute_key);
    bool refused=!expanded&&!listed&&col_selector_unmodelled(call.options.attribute_key);
    if(!refused&&!expanded) {
      auto key=keys::col_key(call.options.attribute_key,columns);
      refused=collection(key)&&!key.children.empty();
      if(!refused)call.options.attribute_key=key;
    }
    if(call.values)list_literal(*call.values);
    // Round DG: pl.lit refuses a scalar value past the Int128 range too.
    if(call.values&&!collection(*call.values))try{detail::polars_lit::scalar_int_range(*call.values);}catch(const PolarsSequenceFilterError& error){fail(error.type,"apply",error.message);}
    if(numeric(op)) {
      // Python builds the bound literals, then each stream filter's column and
      // literal; round CJ: a dict literal converts strictly (its TypeError).
      numeric_literal(*call.lower);numeric_literal(*call.upper);
      if(op==Op::kNumericTraces)for(auto [key,value]:std::vector<std::pair<std::optional<EventAttribute>*,const std::optional<EventAttribute>*>>{{&call.options.stream_filter_key1,&call.options.stream_filter_value1},{&call.options.stream_filter_key2,&call.options.stream_filter_value2}}) {
        if(!*key||null(**key))continue;
        // Round DB: a set stream key selects its names as pl.col does; round
        // DD: a list or tuple too (probe dd/sk2: one name is that column, a
        // repeated name counts once, a missing one fails by name, several
        // existing names expand the stream predicate, numeric_predicate).
        // Round DL: on an eager frame pl.col reads the stream key after the
        // filters below it ran (numeric_predicate; probe dl/e6).
        bool invalid=false;
        if(!eager)(void)col_selector_unmodelled(**key);
        else try{(void)col_selector_unmodelled(**key);}catch(const PolarsAttributesFilterError&){invalid=true;}
        if(!invalid&&collection(**key)&&!mapping(**key)) {
          auto selected=keys::col_key(**key,columns);
          if(collection(selected)&&!selected.children.empty())selected=distinct_names(selected);
          **key=selected;
        }
        // Round DL: on an eager frame the stream filters build their literal
        // after the filters below them ran (numeric_predicate).
        if(*value&&!eager)numeric_literal(**value);
      }
    }
    // Round DL: on an eager frame the trace filter reads its case key after
    // its filters ran (numeric_predicate).
    if(traced(op)&&!eager)case_key_arguments(call.options.case_id_key);
    if(refused)throw std::invalid_argument("Native Polars attribute selector accepts only literal String or captured empty list");
  }
  return call;
}
std::string source_dtype(const EventTable& table,std::size_t column) {
  if(table.dtypes.size()!=table.columns.size())throw std::invalid_argument("Native Polars attribute filtering requires explicit source dtypes");return table.dtypes[column];
}
EventAttribute cell(const EventTable& source,std::size_t row,std::size_t col) { return source.rows[row][col]?*source.rows[row][col]:nil(); }
bool has_present_cell(const EventTable& source,std::size_t col) {
  return std::any_of(source.rows.begin(),source.rows.end(),[&](const auto& row){return !detail::polars_lit::null_cell(row[col]);});
}
bool scalar_equal(const EventAttribute& a,const EventAttribute& b) {
  if(null(a)||null(b))return null(a)&&null(b);
  if((integer(a)||boolean(a))&&(integer(b)||boolean(b)))return exact(a)==exact(b);
  if((real(a)||integer(a)||boolean(a))&&(real(b)||integer(b)||boolean(b))) {
    if(real(a)!=real(b)) {
      const auto& f=real(a)?a:b;const auto& i=real(a)?b:a;const auto n=number(f);
      if(!std::isfinite(n)||std::floor(n)!=n)return false;
      char buffer[1024];const auto encoded=std::to_chars(buffer,buffer+sizeof(buffer),n,std::chars_format::fixed,0);
      if(encoded.ec!=std::errc{})return false;
      return exact(i)==TokenInteger(std::string_view(buffer,encoded.ptr-buffer));
    }
    const auto x=number(a),y=number(b);return x==y||(std::isnan(x)&&std::isnan(y));
  }
  return text(a)&&text(b)?a.value==b.value:date(a)&&date(b)&&a.value==b.value;
}
EventAttribute clean_value(EventAttribute v) {
  v.key.clear();v.first_class_role=FirstClassAttributeRole::kNone;v.first_class_state=FirstClassAttributeState::kMissing;v.first_class_source_key.clear();return v;
}
EventTable select_rows(const EventTable& source,const std::vector<bool>& selected) {
  EventTable out=source;out.rows.clear();if(out.index)out.index->labels.clear();
  for(std::size_t i=0;i<source.rows.size();++i)if(selected[i]){out.rows.push_back(source.rows[i]);if(out.index)out.index->labels.push_back(source.index->labels[i]);}return out;
}
struct Leaf { std::string column, op, dtype; EventAttribute value; std::vector<std::string> categories; bool present=true; };
struct Expr { std::optional<Leaf> leaf; std::string op; std::vector<Expr> kids; };
struct Predicate {
  PolarsAttributesFilterCall call;
  std::size_t column=0;
  std::optional<std::size_t> case_column, stream1, stream2;
  std::string dtype, case_dtype;
  bool literal_case=false;
  // Round CO: a non-str scalar or a non-empty list as the case key.
  std::optional<detail::polars_group_keys::Keys> keys;
  std::vector<EventAttribute> values;
  // Round CD: a list (tuple, dict keys) argument as pl.lit builds it.
  std::optional<detail::polars_lit::Literal> literal;
  std::vector<Expr> chain,merged;
  bool empty=false;
  // Round CQ: the rows the numeric filters keep (every node, in order).
  std::vector<bool> keep;
  // Round CH: a str value naming a column (is_in(col(value).implode())).
  std::optional<std::size_t> other;
  std::string other_dtype,other_super,other_plan;
  // Round CH: an error the plan raises while collecting (a String column
  // strictly cast to the other column's Enum).
  std::string collect_error;
};
// Round CH: a str value that names a column of the frame is pl.col(value),
// and is_in reads that column imploded into one list (probed on 19 x 19
// column dtypes against Polars 1.44.1). Numbers meet at their supertype (a
// Float64 side wins; Float32 with ints of up to 16 bits stays Float32, else
// Float64; ints of one signedness the wider; a signed and an unsigned int
// the signed int of twice the unsigned width, Int128 with UInt64), an int
// side cast to a float with strict_cast, others with cast. A Null side casts
// to the other's type; String meets Categorical or Enum by a strict cast to
// it; a Datetime column reads another Datetime column's physical values
// unless the other is finer (an error). Any other pair raises "'is_in'
// cannot check for List(Z) values in X data".
int integer_bits(const std::string& d){return std::stoi(d.substr(d.rfind("UInt",0)==0?4:3));}
std::string numeric_supertype(const std::string& a,const std::string& b) {
  if(a==b)return a;
  if(a=="Float64"||b=="Float64")return "Float64";
  if(a=="Float32"||b=="Float32")return integer_bits(a=="Float32"?b:a)<=16?"Float32":"Float64";
  const bool ua=a.rfind("UInt",0)==0,ub=b.rfind("UInt",0)==0;const int ba=integer_bits(a),bb=integer_bits(b);
  if(ua==ub)return ba>=bb?a:b;
  const int sb=ua?bb:ba,ubits=ua?ba:bb;
  if(ubits==64)return "Int128";
  return "Int"+std::to_string(std::max(sb,2*ubits));
}
std::string unit_word(std::int64_t unit){return unit==1?"Nanoseconds":unit==1000?"Microseconds":"Milliseconds";}
struct ColumnIn{std::string error,lhs,rhs,super;};
ColumnIn column_is_in(const std::string& key,const std::string& x,const std::string& name,const std::string& z);
bool numeric_column(const std::string& dtype);
// An Enum column's categories in order.
std::vector<std::string> enum_category_list(const EventTable& table,std::size_t column) {
  std::vector<std::string> out;
  if(column<table.categorical_dtypes.size()&&table.categorical_dtypes[column]){for(const auto& c:table.categorical_dtypes[column]->categories)out.push_back(c.value);return out;}
  const auto& dtype=table.dtypes[column];
  for(auto at=dtype.find('\'');at!=std::string::npos;) {
    const auto end=dtype.find('\'',at+1);if(end==std::string::npos)break;
    out.push_back(dtype.substr(at+1,end-at-1));at=dtype.find('\'',end+1);
  }
  return out;
}
// col(key).is_in(literal) as a plan prints it: before resolution with the
// literal as built, once resolved with its coercion to the column (round CD);
// a positive membership in an empty list folds to a false literal.
std::string list_membership(const std::string& key,const std::string& dtype,const detail::polars_lit::Literal& literal,bool positive,bool coerced,bool empty_argument) {
  if(positive&&empty_argument)return "false.alias("+quote(key)+")";
  const auto text=coerced?detail::polars_lit::coerced_is_in(key,dtype,literal):"col("+quote(key)+").is_in("+detail::polars_lit::literal_text(literal)+")";
  return text+(positive?"":".not()");
}
bool numeric_column(const std::string& dtype) {
  return detail::polars_lit::integer_dtype(dtype)||dtype=="Float64"||dtype=="Float32";
}
ColumnIn column_is_in(const std::string& key,const std::string& x,const std::string& name,const std::string& z) {
  namespace lit=detail::polars_lit;
  ColumnIn out{{},"col("+quote(key)+")","col("+quote(name)+").implode()",x};
  if(x==z)return out;
  if(x=="Null"){out.lhs+=".cast("+lit::is_in_dtype_name(z)+")";out.super=z;return out;}
  if(z=="Null"){out.rhs+=".cast(List("+lit::is_in_dtype_name(x)+"))";return out;}
  if(numeric_column(x)&&numeric_column(z)) {
    const auto s=numeric_supertype(x,z);out.super=s;
    const auto cast=[&](const std::string& from){return std::string(lit::float_dtype(s)&&!lit::float_dtype(from)?".strict_cast(":".cast(");};
    if(x!=s)out.lhs+=cast(x)+s+")";
    if(z!=s)out.rhs+=cast(z)+"List("+s+"))";
    return out;
  }
  const bool cx=lit::categorical_dtype(x)||lit::enum_dtype(x),cz=lit::categorical_dtype(z)||lit::enum_dtype(z);
  if(x=="String"&&cz){out.lhs+=".strict_cast("+lit::is_in_dtype_name(z)+")";out.super=z;return out;}
  if(cx&&z=="String"){out.rhs+=".strict_cast(List("+lit::is_in_dtype_name(x)+"))";return out;}
  if(lit::datetime_dtype(x)&&lit::datetime_dtype(z)) {
    const auto ux=lit::unit_nanoseconds(x),uz=lit::unit_nanoseconds(z);
    if(uz<ux)out.error="'is_in' cannot check for "+unit_word(uz)+" precision values in "+unit_word(ux)+" Datetime data";
    return out;
  }
  out.error="'is_in' cannot check for List("+lit::is_in_dtype_name(z)+") values in "+lit::is_in_dtype_name(x)+" data";
  return out;
}
// A present cell of x is in the other column (present cells of z).
bool column_has(const EventAttribute& v,const std::string& x,const std::vector<EventAttribute>& others,const std::string& z,const std::string& s) {
  namespace lit=detail::polars_lit;
  if(x=="Null"||z=="Null")return false;
  for(const auto& w:others) {
    if(numeric_column(x)&&numeric_column(z)) {
      if(lit::integer_dtype(s)){if(exact(v)==exact(w))return true;continue;}
      const double a=s=="Float32"?static_cast<double>(static_cast<float>(number(v))):number(v);
      const double b=s=="Float32"?static_cast<double>(static_cast<float>(number(w))):number(w);
      if(a==b||(std::isnan(a)&&std::isnan(b)))return true;
      continue;
    }
    if(x=="Date"||lit::datetime_dtype(x)) {
      const auto a=lit::physical_of(v,x),b=lit::physical_of(w,z);
      if(a&&b&&*a==*b)return true;
      continue;
    }
    if(scalar_equal(v,w))return true;
  }
  return false;
}
std::string list_dtype(const EventAttribute& query) {
  if(!collection(query)) {
    if(boolean(query))return "Boolean";
    if(integer(query))return "Unknown(Int("+exact(query).decimal()+"))";
    if(real(query))return "Unknown(Float)";
    if(null(query))return "Null";
    if(date(query))return detail::polars_lit::debug_name(detail::polars_lit::lit_value(detail::polars_lit::value_of(query,true)).type);
    return "String";
  }
  if(query.container==AttributeContainerKind::kContainer)return "String";
  // Round CE: the element type as pl.lit builds the list.
  try{return detail::polars_lit::debug_name(detail::polars_lit::argument_literal(query,true).type);}catch(const PolarsSequenceFilterError&){}
  for(const auto& v:query.children)if(!null(v)) {
    if(collection(v))return "List("+list_dtype(v)+")";
    if(date(v))return detail::polars_lit::debug_name(detail::polars_lit::lit_value(detail::polars_lit::value_of(v,true)).type);
    return detail::polars_literal_dtype(v);
  }
  return "Null";
}
std::string membership_type(const std::string& dtype) { return detail::polars_lit::is_in_dtype_name(dtype); }
int total_compare(double a,double b) {
  if(std::isnan(a))return std::isnan(b)?0:1;if(std::isnan(b))return -1;return a<b?-1:a>b?1:0;
}
// Numeric filters: Python builds the bound (and, for traces, stream equality)
// filters, Polars resolves them bottom-up, then evaluates the predicate
// pushdown merge of the chain.
Expr leaf_expr(const std::string& column,const std::string& op,const EventAttribute& value) { return Expr{Leaf{column,op,"",value},"",{}}; }
Expr binary(Expr a,const std::string& op,Expr b) { Expr out;out.op=op;out.kids.push_back(std::move(a));out.kids.push_back(std::move(b));return out; }
template<class F> void each_leaf(Expr& e,F&& f) { if(e.leaf)f(*e.leaf);else for(auto& k:e.kids)each_leaf(k,f); }
template<class F> void each_leaf(const Expr& e,F&& f) { if(e.leaf)f(*e.leaf);else for(const auto& k:e.kids)each_leaf(k,f); }
using detail::polars_dyn_float;
using detail::polars_plan_float;
std::string date_text(const EventAttribute& v) { const auto* native=std::get_if<NativeDate>(&v.typed_value);return native?native->value:v.value; }
std::int64_t date_micros(const EventAttribute& v) {
  const auto parsed=parse_timestamp_microseconds(date_text(v));
  if(!parsed)throw std::invalid_argument("Native Polars numeric bound requires a valid datetime");return *parsed;
}
std::string datetime_literal(const EventAttribute& v) {
  auto text=date_text(v);
  if(text.size()==19){text[10]=' ';return text;}
  if(text.size()==25&&text.ends_with("+00:00")){text[10]=' ';return text.substr(0,19)+" UTC";}
  throw std::invalid_argument("Native Polars numeric bound datetime outside observed domain");
}
bool integer_dtype(const std::string& dtype) { return dtype=="Int64"||dtype=="UInt64"; }
bool numeric_dtype(const std::string& dtype) { return integer_dtype(dtype)||dtype=="Float64"; }
// Columns Polars compares with a numeric literal through a physical integer:
// Boolean as 0/1 (cast to Int32), Date as days and Datetime as ticks of its
// unit since the epoch (round BW), Null as null.
bool physical_dtype(const std::string& dtype) {
  return dtype=="Boolean"||dtype=="Date"||dtype=="Null"||polars_datetime::datetime(dtype);
}
std::int64_t datetime_ticks(const EventAttribute& v,const std::string& dtype) {
  const auto parsed=polars_datetime::ticks(date_text(v),polars_datetime::column_unit(dtype));
  if(!parsed)throw std::invalid_argument("Native Polars numeric filter requires valid declared temporal cells");return *parsed;
}
bool plain_number(const EventAttribute& v) { return (integer(v)&&!boolean(v)&&!date(v))||real(v); }
// Days since 1970-01-01 of a Polars Date cell ("YYYY-MM-DD...").
std::int64_t epoch_days(const EventAttribute& v) {
  const auto text=date_text(v);
  int y=0;unsigned m=0,d=0;char a=0,b=0;std::istringstream in(text.substr(0,10));
  if(!(in>>y>>a>>m>>b>>d)||a!='-'||b!='-')throw std::invalid_argument("Native Polars Date cell is not a date");
  return std::chrono::sys_days{std::chrono::year{y}/std::chrono::month{m}/std::chrono::day{d}}.time_since_epoch().count();
}
bool null_leaf(const Leaf& l) { return null(l.value); }
// Round CD: an integer literal above the Int64 range, which Polars types
// UInt64 (the literal model holds signed 64-bit integers, so these take
// their own path): a UInt64 column compares it exactly, a Boolean one cast
// to UInt64; float columns and signed integer columns (cast to Float64)
// compare it as a float; a narrower unsigned column folds it to a
// constant; temporal columns keep it as a dyn int that matches nothing;
// String and categorical columns refuse it (u64).
std::optional<std::uint64_t> wide_literal(const EventAttribute& v) {
  constexpr auto top=static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max());
  if(const auto* u=std::get_if<std::uint64_t>(&v.typed_value))return *u>top?std::optional<std::uint64_t>(*u):std::nullopt;
  if(collection(v)||!integer(v)||!std::holds_alternative<std::monostate>(v.typed_value))return {};
  std::uint64_t u=0;const auto r=std::from_chars(v.value.data(),v.value.data()+v.value.size(),u);
  if(r.ec==std::errc{}&&r.ptr==v.value.data()+v.value.size()&&u>top)return u;
  return {};
}
std::optional<detail::polars_lit::Operands> wide_operands(const Leaf& l) {
  namespace lit=detail::polars_lit;
  const auto u=wide_literal(l.value);if(!u)return {};
  const auto c="col("+quote(l.column)+")";const auto decimal=std::to_string(*u);const double d=static_cast<double>(*u);
  if(l.dtype=="UInt64")return lit::Operands{c,decimal,{}};
  if(l.dtype=="Boolean")return lit::Operands{c+".cast(UInt64)",decimal,{}};
  // Round CH: an int rounds to Float32 straight from its digits.
  if(l.dtype=="Float32")return lit::Operands{c,lit::polars_frame_float(lit::float32_of_u64(*u)),{}};
  if(l.dtype=="Float64")return lit::Operands{c,lit::polars_frame_float(d),{}};
  if(l.dtype.starts_with("UInt"))return lit::Operands{{},{},"when("+c+".is_not_null()).then("+(lit::apply_order(-1,lit::compare_op(l.op))?"true":"false")+").otherwise(null)"};
  if(lit::integer_dtype(l.dtype))return lit::Operands{c+".cast(Float64)",lit::polars_frame_float(d),{}};
  return lit::Operands{c,"dyn int: "+decimal,{}};
}
int wide_truth(const Leaf& l,const EventAttribute& v,std::uint64_t u) {
  namespace lit=detail::polars_lit;
  const auto op=lit::compare_op(l.op);const double d=static_cast<double>(u);
  if(l.dtype=="UInt64")return lit::apply_order(lit::order_of(lit::wide_of(v),lit::Wide(u)),op);
  if(l.dtype=="Float32")return lit::apply_order(lit::total_order(static_cast<double>(static_cast<float>(number(v))),lit::float32_of_u64(u)),op);
  if(l.dtype=="Float64"||(lit::integer_dtype(l.dtype)&&!l.dtype.starts_with("UInt")))return lit::apply_order(lit::total_order(number(v),d),op);
  if(l.dtype=="Boolean"||lit::integer_dtype(l.dtype))return lit::apply_order(-1,op);
  return -1;
}
// Round DD: a dict holding a set (a struct with an Object field, at any
// depth). Polars resolves its comparison uncast (the plan prints the struct
// as written, `{{1, 2}}`) and panics once the literal is materialised while
// collecting ("nested objects are not allowed"); later plan errors come
// first (probe set-ddsc-5).
bool object_fields(const std::vector<detail::polars_lit::StructField>& fields) {
  for(const auto& f:fields)if(f.nested?object_fields(f.fields):f.type.kind==detail::polars_lit::LitType::K::kObject)return true;
  return false;
}
bool object_struct(const EventAttribute& v) {
  if(!mapping(v))return false;
  try{return object_fields(detail::polars_lit::struct_fields(v));}catch(const PolarsSequenceFilterError&){return false;}
}
const char* const kObjectPanic="called `Result::unwrap()` on an `Err` value: Context { error: InvalidOperation(ErrString(\"nested objects are not allowed\")), msg: ErrString(\"while constructing Series 'literal'\") }";
// The (lhs, rhs) operands Polars prints once the literal is coerced to the
// column; a None literal folds the comparison to a null column.
// Round CD: scalars as detail::polars_lit types them for any column dtype
// (uncoerced when the comparison fails); lists as built.
detail::polars_lit::Operands operands(const Leaf& l,bool cast_list=false) {
  namespace lit=detail::polars_lit;
  const auto column="col("+quote(l.column)+")";
  const auto& v=l.value;
  if(object_struct(v))return {column,lit::struct_display(lit::StructModel{lit::struct_fields(v),false}),{}};
  // Round CJ: a dict compares as a struct (cast column, String cast).
  if(mapping(v))return lit::struct_operands(l.column,l.dtype,lit::struct_model(v,l.dtype));
  if(collection(v)) {
    if(l.dtype=="String"||l.dtype.starts_with("Categorical")||l.dtype.starts_with("Enum("))return {column,expression_literal(v)+(cast_list?".cast(String)":""),{}};
    // Round CE: a Null column casts to the list's type.
    if(l.dtype=="Null"&&v.container!=AttributeContainerKind::kContainer)
      try{return {column+".cast("+lit::debug_name(lit::list_of(lit::argument_literal(v,true).type))+")",expression_literal(v),{}};}catch(const PolarsSequenceFilterError&){}
    return {column,expression_literal(v),{}};
  }
  if(auto wide=wide_operands(l))return *wide;
  const auto value=lit::value_of(v,true);const auto op=lit::compare_op(l.op);
  if(!lit::check_scalar(l.column,l.dtype,value,op,l.categories.empty()?nullptr:&l.categories).ok())return {column,lit::scalar_display(value),{}};
  return lit::coerced_operands(l.column,l.dtype,value,op);
}
std::string null_text(const Leaf& l) { return "null.repeat([col("+quote(l.column)+").len()])"; }
// cast: the leaf whose resolution failed. Round CE: its node prints the
// comparisons before it coerced, the ones after it as written.
std::string plan_text_at(const Expr& e,const Leaf* cast,bool& past) {
  if(e.leaf) {
    const auto& l=*e.leaf;
    if(&l==cast){past=true;return operands(l,true).text(detail::polars_lit::compare_op(l.op));}
    // Round CJ: a dict as written is its struct ({null,false}).
    if(past&&mapping(l.value))return "col("+quote(l.column)+") "+l.op+" "+detail::polars_lit::struct_display(detail::polars_lit::StructModel{detail::polars_lit::struct_fields(l.value),false});
    if(past)return "col("+quote(l.column)+") "+l.op+" "+(null_leaf(l)?std::string("null"):collection(l.value)?expression_literal(l.value):detail::polars_lit::scalar_display(detail::polars_lit::value_of(l.value,true)));
    if(null_leaf(l))return null_text(l);
    return operands(l).text(detail::polars_lit::compare_op(l.op));
  }
  auto wrap=[&](const Expr& k){const bool folded=k.leaf&&null_leaf(*k.leaf)&&!past&&&*k.leaf!=cast;const auto t=plan_text_at(k,cast,past);return folded?t:"("+t+")";};
  const auto left=wrap(e.kids[0]);
  return left+" "+e.op+" "+wrap(e.kids[1]);
}
std::string plan_text(const Expr& e,const Leaf* cast=nullptr) { bool past=false;return plan_text_at(e,cast,past); }
// Round CD: an evaluated folded form prints bare, a when-then with a leading
// dot (as filter_traces_attribute_in_timeframe prints it).
std::string error_text(const Expr& e,const std::string& parent="") {
  // Round CJ: a dict that casts to a null str on a String column compares
  // with that null; under an OR it folds to a null column (probe/cj/q4.py).
  if(e.leaf&&mapping(e.leaf->value)&&e.leaf->op!="=="&&e.leaf->dtype=="String"&&!detail::polars_lit::struct_text(detail::polars_lit::struct_model(e.leaf->value,e.leaf->dtype)))
    return parent=="|"?null_text(*e.leaf):"[(col("+quote(e.leaf->column)+")) "+e.leaf->op+" (null)]";
  if(e.leaf){if(null_leaf(*e.leaf))return null_text(*e.leaf);const auto o=operands(*e.leaf);return o.whole.empty()?"[("+o.lhs+") "+e.leaf->op+" ("+o.rhs+")]":o.whole.starts_with("when(")?"."+o.whole:o.whole;}
  return "[("+error_text(e.kids[0],e.op)+") "+e.op+" ("+error_text(e.kids[1],e.op)+")]";
}
std::string chain_plan(const EventTable& table,const std::vector<std::string>& filters) {
  std::string out,indent;
  for(auto p=filters.rbegin();p!=filters.rend();++p){out+=indent+"FILTER "+*p+"\n"+indent+"FROM\n";indent+="  ";}
  return out+indent+frame_plan(table);
}
const Expr* leaf_node(const Expr& e) { return e.leaf?&e:nullptr; }
// Predicate pushdown (round CE, modelled on 12,000 random chains in Polars
// 1.44.1): walking down, a filter joins the pending predicates, keyed by its
// column; a predicate equal to one already under its key is dropped, else it
// is combined in front of them (lower filters to the left). A filter on a
// null column (null.repeat) stays in place: the pending predicates join it.
// A node folds its keys left to right in bytewise order, the null filter
// right after the predicates of its own column.
std::string predicate_column(const Expr& e) { std::string out;each_leaf(e,[&](const Leaf& l){if(out.empty())out=l.column;});return out; }
void conjuncts(const Expr& e,std::vector<const Expr*>& out) {
  if(!e.leaf&&e.op=="&"){conjuncts(e.kids[0],out);conjuncts(e.kids[1],out);}else out.push_back(&e);
}
Expr fold_left(std::vector<Expr> items) {
  Expr acc=std::move(items.front());
  for(std::size_t i=1;i<items.size();++i)acc=binary(std::move(acc),"&",std::move(items[i]));
  return acc;
}
// Round CD: Polars merges the comparisons of one operand with typed
// literals into an interval, in the order the filters apply: a tighter bound
// replaces the current one, an equality bounds both sides, and a literal
// without an order against the current bound (another type, NaN) leaves it.
// The merge replaces the comparisons only when it leaves fewer of them: an
// empty interval empties the frame, a point becomes ==, else the bounds.
// hi: the upper key of an == on a nanosecond column, which Polars prints as
// is_between([v, v + 999 ns]) and merges as both bounds (round CE).
struct MergeKey { int tag=0; detail::polars_lit::Wide i; double d=0; std::string s; std::optional<detail::polars_lit::Wide> hi; };
std::optional<MergeKey> merge_key(const Leaf& l) {
  namespace lit=detail::polars_lit;
  if(null(l.value))return {};
  if(l.op!=">="&&l.op!="<="&&l.op!=">"&&l.op!="<"&&l.op!="==")return {};
  const auto o=operands(l);
  // Round CE: only comparisons on the bare column merge (a cast operand
  // never does; probed on Boolean, integer and temporal columns).
  // Round CJ: a dict merges as the str it casts to on a String column.
  // Round CJ: on any other column a dict merges when the column is not cast
  // (Boolean, temporal, a field without a supertype), and only with an equal
  // dict: any other literal leaves the bound as it is (probe/cj/m1.py).
  if(object_struct(l.value))return {};
  if(mapping(l.value)) {
    if(l.dtype!="String") {
      if(o.lhs!="col("+quote(l.column)+")")return {};
      MergeKey k;k.tag=21;k.s=lit::struct_key(lit::struct_model(l.value,l.dtype));return k;
    }
    const auto text=lit::struct_text(lit::struct_model(l.value,l.dtype));
    if(!text)return {};
    auto as_str=l;as_str.value=EventAttribute{l.value.key,*text};
    return merge_key(as_str);
  }
  const bool ns_point=l.op=="=="&&o.whole.starts_with("col("+quote(l.column)+").is_between([");
  if(!ns_point&&o.lhs!="col("+quote(l.column)+")")return {};
  // Round CF: list literals only compare equal or not at all (probed: [1]
  // and [3] never merge or fold, [1] and [1.0] neither).
  if(collection(l.value)) {
    MergeKey k;k.tag=20;
    try{k.s=lit::literal_list_key(lit::argument_literal(l.value,true));}catch(const PolarsSequenceFilterError&){return {};}
    return k;
  }
  if((!o.whole.empty()&&!ns_point)||o.rhs.rfind("dyn ",0)==0)return {};
  if(const auto u=wide_literal(l.value)) {
    MergeKey k;
    if(l.dtype=="UInt64"||l.dtype=="Boolean"){k.i=lit::Wide(*u);return k;}
    if(!lit::float_dtype(l.dtype)&&!lit::integer_dtype(l.dtype))return {};
    k.tag=1;k.d=l.dtype=="Float32"?lit::float32_of_u64(*u):static_cast<double>(*u);return k;
  }
  const auto v=lit::value_of(l.value,true);const auto op=lit::compare_op(l.op);
  const auto check=lit::check_scalar(l.column,l.dtype,v,op,l.categories.empty()?nullptr:&l.categories);
  MergeKey k;
  // Round CE: str literals on an Enum column merge as text, members or not.
  if(lit::enum_dtype(l.dtype)&&v.kind==lit::Kind::kString){k.tag=2;k.s=v.text;return k;}
  if(!check.ok()) {
    // A typed literal the comparison cannot coerce keeps its own type.
    switch(v.kind){
      case lit::Kind::kString:k.tag=10;k.s=v.text;break;
      case lit::Kind::kDate:k.tag=11;k.i=v.integer;break;
      case lit::Kind::kDatetime:k.tag=12;k.i=lit::literal_micros(v);k.s=lit::lit_value(v).type.zone;break;
      case lit::Kind::kBool:k.tag=13;k.i=v.boolean;break;
      default:return {};
    }
    return k;
  }
  const auto& d=l.dtype;
  if(d=="String"||d.starts_with("Categorical")||d.starts_with("Enum(")){k.tag=2;k.s=v.kind==lit::Kind::kBool?(v.boolean?"true":"false"):v.text;return k;}
  if(d=="Boolean"){if(v.kind==lit::Kind::kString){k.tag=2;k.s=v.text;}else{k.tag=0;k.i=v.kind==lit::Kind::kBool?v.boolean:v.integer;}return k;}
  const auto micros=[&]{return lit::Wide(lit::literal_micros(v));};
  if(lit::integer_dtype(d)) {
    switch(v.kind){
      case lit::Kind::kFloat:k.tag=1;k.d=v.real;break;
      case lit::Kind::kBool:k.i=v.boolean;break;
      case lit::Kind::kDatetime:k.i=micros();break;
      default:k.i=v.integer;break;
    }
    return k;
  }
  if(lit::float_dtype(d)) {
    const bool f32=d=="Float32";const auto narrow=[&](double y){return f32?static_cast<double>(static_cast<float>(y)):y;};
    k.tag=1;
    switch(v.kind){
      case lit::Kind::kFloat:k.d=narrow(v.real);break;
      case lit::Kind::kInt:k.d=f32?lit::float32_of_int(v):lit::integer_real(v);break;
      case lit::Kind::kBool:k.d=v.boolean?1.0:0.0;break;
      case lit::Kind::kDate:k.d=static_cast<double>(v.integer);break;
      default:k.d=static_cast<double>(lit::literal_micros(v));break;
    }
    return k;
  }
  if(d=="Date"){k.i=v.kind==lit::Kind::kDate?lit::Wide(v.integer):micros();return k;}
  if(d.starts_with("Datetime")) {
    const auto unit=lit::unit_nanoseconds(d);
    if(v.kind==lit::Kind::kDate){k.i=lit::wide_mul(v.integer,86'400'000'000'000LL/unit);return k;}
    const auto m=lit::literal_micros(v);
    k.i=unit==1?lit::wide_add(lit::wide_mul(m,1000),op==lit::CompareOp::kLe?999:0):lit::Wide(unit==1000?m:m/1000);
    if(ns_point&&unit==1)k.hi=lit::wide_add(lit::wide_mul(m,1000),999);
    if(ns_point&&!k.hi)return {};
    return k;
  }
  return {};
}
std::optional<int> merge_order(const MergeKey& a,const MergeKey& b) {
  if(a.tag!=b.tag)return {};
  // Round CF: floats in their total order, NaN above every number and
  // equal to itself (probed: >= NaN with <= -1000.0 empties the frame,
  // >= NaN with <= NaN merges into == NaN).
  if(a.tag==1) {
    const bool x=std::isnan(a.d),y=std::isnan(b.d);
    if(x||y)return x&&y?0:x?1:-1;
    return a.d<b.d?-1:a.d>b.d?1:0;
  }
  if(a.tag==20||a.tag==21){if(a.s==b.s)return 0;return {};}
  if(a.tag==2||a.tag==10)return a.s<b.s?-1:a.s>b.s?1:0;
  if(a.tag==12&&a.s!=b.s)return {};
  return a.i<b.i?-1:a.i>b.i?1:0;
}
struct Bound { MergeKey key; bool inclusive=true; Leaf leaf; };
// Merges one operand's comparisons (application order) into its bounds; an
// empty vector: an empty interval.
std::vector<Leaf> merge_interval(const std::vector<std::pair<Leaf,MergeKey>>& items) {
  std::optional<Bound> lower,upper;
  const auto tighten=[](std::optional<Bound>& bound,const Bound& next,int direction) {
    if(!bound){bound=next;return;}
    const auto c=merge_order(next.key,bound->key);
    if(!c)return;
    if(*c*direction>0||(*c==0&&!next.inclusive&&bound->inclusive))bound=next;
  };
  for(const auto& [leaf,key]:items) {
    const bool strict=leaf.op==">"||leaf.op=="<";
    if(leaf.op==">="||leaf.op==">"||leaf.op=="==")tighten(lower,Bound{key,!strict,leaf},1);
    if(leaf.op=="<="||leaf.op=="<"||leaf.op=="=="){auto up=key;if(key.hi)up.i=*key.hi;tighten(upper,Bound{up,!strict,leaf},-1);}
  }
  std::vector<Leaf> out;
  const auto bound_leaf=[](const Bound& b,bool low){auto l=b.leaf;l.op=low?(b.inclusive?">=":">"):(b.inclusive?"<=":"<");return l;};
  if(lower&&upper) {
    const auto c=merge_order(lower->key,upper->key);
    if(c&&(*c>0||(*c==0&&!(lower->inclusive&&upper->inclusive))))return out;
    if(c&&*c==0){auto l=lower->leaf;l.op="==";out.push_back(l);}
    else{out.push_back(bound_leaf(*lower,true));out.push_back(bound_leaf(*upper,false));}
  } else out.push_back(bound_leaf(lower?*lower:*upper,lower.has_value()));
  return out;
}
// Round CE: the interval merge runs on a node's whole conjunction. It changes
// the node only when it leaves fewer comparisons in all: then the node is
// rebuilt as the comparisons it did not merge, in order, followed by each
// operand's bounds (lower, upper; operands in order of first appearance),
// folded left. An empty interval empties the frame below the lowest filter
// (scan = true); in a null filter's node it leaves the node unchanged.
Expr merge_node(Expr node,bool scan,bool& empty) {
  std::vector<const Expr*> leaves;conjuncts(node,leaves);
  std::vector<std::string> order;std::map<std::string,std::vector<std::size_t>> by_operand;
  for(std::size_t i=0;i<leaves.size();++i)if(leaves[i]->leaf&&merge_key(*leaves[i]->leaf)) {
    const auto o=operands(*leaves[i]->leaf);
    const auto lhs=o.whole.empty()?o.lhs:"col("+quote(leaves[i]->leaf->column)+")";  // an == range on ns
    if(!by_operand.count(lhs))order.push_back(lhs);
    by_operand[lhs].push_back(i);
  }
  if(order.empty())return node;
  std::vector<bool> merged(leaves.size(),false);std::vector<Expr> bounds;std::size_t before=0;
  for(const auto& lhs:order) {
    const auto& positions=by_operand[lhs];
    std::vector<std::pair<Leaf,MergeKey>> list;
    for(const auto i:positions){list.emplace_back(*leaves[i]->leaf,*merge_key(*leaves[i]->leaf));merged[i]=true;}
    const auto out=merge_interval(list);
    if(out.empty()){if(scan)empty=true;return node;}
    before+=positions.size();
    for(const auto& l:out)bounds.push_back(Expr{l,"",{}});
  }
  if(bounds.size()>=before)return node;
  std::vector<Expr> items;
  for(std::size_t i=0;i<leaves.size();++i)if(!merged[i])items.push_back(*leaves[i]);
  items.insert(items.end(),bounds.begin(),bounds.end());
  return fold_left(std::move(items));
}
// pending: the predicates above the node, topmost first.
Expr build_node(const std::vector<Expr>& pending,const Expr* own,bool scan,bool& empty) {
  std::map<std::string,Expr> groups;
  for(const auto& item:pending) {
    const auto key=predicate_column(item);
    const auto found=groups.find(key);
    if(found==groups.end()){groups.emplace(key,item);continue;}
    std::vector<const Expr*> present;conjuncts(found->second,present);
    const auto text=plan_text(item);
    // Round CZ (fresh CI 2026112316 case 82): Polars drops a repeated
    // comparison by its literal's value, so two floats printed alike stay
    // two comparisons (whose interval can then be empty). A comparison
    // folded to a form without the literal (CF bank case 795) and datetimes
    // of one instant in other zones (fresh CK 2026112313 case 627) repeat
    // by their display.
    const auto distinct_floats=[](const EventAttribute& a,const EventAttribute& b){
      if(collection(a)||collection(b)||!real(a)||!real(b)||integer(a)||integer(b))return false;
      const double x=number(a),y=number(b);
      if(std::isnan(x)&&std::isnan(y))return false;
      return std::bit_cast<std::uint64_t>(x)!=std::bit_cast<std::uint64_t>(y);
    };
    const auto repeated=[&](const Expr* e){
      if(!e->leaf||plan_text(*e)!=text)return false;
      return null_leaf(*e->leaf)||!operands(*e->leaf).whole.empty()||!distinct_floats(e->leaf->value,item.leaf->value);
    };
    if(item.leaf&&std::any_of(present.begin(),present.end(),repeated))continue;
    found->second=binary(item,"&",std::move(found->second));
  }
  std::vector<Expr> entries;bool placed=own==nullptr;
  const auto own_key=own?predicate_column(*own):std::string();
  for(auto& [key,expr]:groups) {
    if(!placed&&key>own_key){entries.push_back(*own);placed=true;}
    entries.push_back(std::move(expr));
  }
  if(!placed)entries.push_back(*own);
  return merge_node(fold_left(std::move(entries)),scan,empty);
}
// Nodes bottom first; `empty`: the lowest node's interval is empty, so the
// frame is empty below every node (the lowest node is dropped).
std::vector<Expr> pushdown(const std::vector<Expr>& chain,bool& empty) {
  std::vector<Expr> nodes,pending;
  for(auto p=chain.rbegin();p!=chain.rend();++p) {
    if(p->leaf&&null_leaf(*p->leaf)){bool unused=false;nodes.push_back(build_node(pending,&*p,false,unused));pending.clear();}
    else pending.push_back(*p);
  }
  if(!pending.empty()) {
    auto node=build_node(pending,nullptr,true,empty);
    if(!empty)nodes.push_back(std::move(node));
  }
  std::reverse(nodes.begin(),nodes.end());return nodes;
}
struct LeafError { std::string first,second,expression; };
std::optional<LeafError> leaf_error(const Leaf& l) {
  namespace lit=detail::polars_lit;
  const auto& v=l.value;
  if(null(v)||object_struct(v))return {};
  if(mapping(v)) {
    const auto f=lit::struct_failure(l.column,l.dtype,lit::struct_model(v,l.dtype),l.present,lit::compare_op(l.op));
    if(!f)return {};
    return LeafError{f->type,f->message,f->larger.empty()?std::string():f->expression};
  }
  if(collection(v)) {
    // Round CE: a Null column compares a list (cast to its type). Round CF:
    // but cannot order lists.
    if(l.dtype=="Null"&&l.op!="=="&&l.op!="!=") {
      try {
        const auto name=lit::physical_name(lit::list_of(lit::literal_of(lit::value_of(v,true)).type));
        return LeafError{"InvalidOperationError","cannot perform '"+l.op+"' comparison between series '"+l.column+"' of dtype: "+name+" and series 'literal' of dtype: "+name};
      } catch(const PolarsSequenceFilterError&) {return {};}
    }
    if(l.dtype=="String"||l.dtype=="Null")return {};
    if(l.dtype.starts_with("Categorical")||l.dtype.starts_with("Enum(")) {
      // Round CD: a list never compares with a categorical column.
      try {
        const auto list=detail::polars_lit::literal_of(detail::polars_lit::value_of(v,true));
        return LeafError{"ComputeError","cannot compare categorical with "+detail::polars_lit::short_name(detail::polars_lit::list_of(list.type))};
      } catch(const PolarsSequenceFilterError&) {return {};}
    }
    return LeafError{"SchemaError","could not evaluate "+(l.op=="=="?std::string():"'"+l.op+"' ")+"comparison between series '"+l.column+"' of dtype: "+detail::polars_lit::is_in_dtype_name(l.dtype)+" and series 'literal' of dtype: List("+list_dtype(v)+")"};
  }
  if(wide_literal(v)) {
    if(l.dtype=="String")return LeafError{"ComputeError","cannot compare string with numeric type (u64)"};
    if(l.dtype.starts_with("Categorical")||l.dtype.starts_with("Enum("))return LeafError{"ComputeError","cannot compare categorical with u64"};
    return {};
  }
  const auto check=lit::check_scalar(l.column,l.dtype,lit::value_of(v,true),lit::compare_op(l.op),l.categories.empty()?nullptr:&l.categories);
  if(check.stage==lit::ScalarCheck::Stage::kCompute)return LeafError{check.type,check.message};
  return {};
}
std::optional<LeafError> first_error(const Expr& e,const Expr*& at) {
  if(e.leaf){auto error=leaf_error(*e.leaf);if(error)at=&e;return error;}
  for(const auto& k:e.kids)if(auto error=first_error(k,at))return error;
  return {};
}
// Kleene truth of a comparison: -1 null, 0 false, 1 true.
int leaf_truth(const Leaf& l,const EventAttribute& v) {
  if(object_struct(l.value))fail("PanicException","collect",kObjectPanic);
  if(mapping(l.value)) {
    namespace lit=detail::polars_lit;
    return lit::struct_truth(null(v)?lit::Cell{}:lit::Cell(v),l.dtype,lit::struct_model(l.value,l.dtype),lit::compare_op(l.op),l.present);
  }
  if(null(v)||null(l.value))return -1;
  if(const auto u=wide_literal(l.value))return wide_truth(l,v,*u);
  namespace lit=detail::polars_lit;
  return lit::compare_scalar(std::optional<EventAttribute>(v),l.dtype,lit::value_of(l.value,true),lit::compare_op(l.op),l.categories.empty()?nullptr:&l.categories);
}
int truth_of(const Expr& e,const EventTable& source,std::size_t row) {
  if(e.leaf)return leaf_truth(*e.leaf,cell(source,row,*index_of(source,e.leaf->column)));
  const int a=truth_of(e.kids[0],source,row),b=truth_of(e.kids[1],source,row);
  if(e.op=="&")return a==0||b==0?0:a<0||b<0?-1:1;
  return a==1||b==1?1:a<0||b<0?-1:0;
}
namespace groups=detail::polars_group_keys;
// Round CO: the case keys of the join (polars_group_keys.hpp); a missing
// column or a repeated output name fails at the join over the filtered
// frame's plan (`plan()`), the duplicate as the unique's projections.
template<typename Plan>
groups::Keys case_keys(const EventTable& source,const EventAttribute& role,bool eager,Plan&& plan) {
  try {
    return groups::resolve(role,source.columns,source.dtypes,
                           [&](const std::string& name){fail("ColumnNotFoundError",phase(eager),column_prefix(source,name)+plan());},
                           [&](const std::string& name){fail("DuplicateError",phase(eager),groups::duplicate_message(name,"projections")+plan());});
  } catch(const PolarsSequenceFilterError& error){fail(error.type,phase(eager),error.message);}
}
std::string join_cell_key(const std::optional<EventAttribute>& cell,const std::string& dtype);
Predicate numeric_predicate(const EventTable& source,const PolarsAttributesFilterCall& call,bool eager) {
  const auto op=call.operation;const bool trace=op==Op::kNumericTraces;const auto& attr=call.options.attribute_key;
  // One level per Python filter call: the bounds, then each stream filter.
  std::vector<std::vector<Expr>> levels;std::vector<const EventAttribute*> keys{&attr};std::vector<EventAttribute> compared{nil()};
  if(trace||truth(call.options.positive))levels.push_back({leaf_expr(attr.value,">=",*call.lower),leaf_expr(attr.value,"<=",*call.upper)});
  else levels.push_back({binary(leaf_expr(attr.value,"<",*call.lower),"|",leaf_expr(attr.value,">",*call.upper))});
  if(trace)for(auto [key,value]:std::vector<std::pair<const std::optional<EventAttribute>*,const std::optional<EventAttribute>*>>{{&call.options.stream_filter_key1,&call.options.stream_filter_value1},{&call.options.stream_filter_key2,&call.options.stream_filter_value2}}) {
    if(!*key||null(**key))continue;
    levels.push_back({leaf_expr((**key).value,"==",*value?**value:nil())});keys.push_back(&**key);compared.push_back(*value?**value:nil());
  }
  const auto fail_at=[&](std::size_t level,bool typed,const std::string& type,const std::string& message,const std::string& plan) {
    std::string suffix;
    if(!eager) {
      std::vector<std::string> nodes;if(typed)nodes.push_back("'filter' failed");
      if(trace) {
        for(std::size_t i=level+1;i<levels.size();++i)nodes.push_back("'filter'");
        nodes.insert(nodes.end(),{"'select'","'unique'","'join right'","'join'"});suffix=resolved("'join'",plan,nodes);
      } else suffix=resolved(typed?"'filter' failed":"THIS_NODE",plan,nodes);
    }
    fail(type,phase(eager),message+suffix);
  };
  Predicate p{call,0};std::vector<std::string> resolved_filters;
  // Round CQ: the nodes run bottom-up, each on the rows the nodes below it
  // keep (a null filter keeps none, so the nodes above it run on an empty
  // frame). Polars filters a frame with an elementwise predicate in row
  // partitions when the frame has at least as many columns as Polars has
  // threads (4 on the host the reference banks were captured on): the first
  // three hold n/4 rows each (none below 4 rows), the last the rest, and the
  // errors race (round DN, below). A struct cast fails only on a
  // partition with a present cell, so on a partition without one a
  // comparison error anywhere in the node wins over a cast left of it; a
  // cast column's null structs are per partition too. A null filter
  // (null.repeat) is not elementwise and filters the whole frame. The trace
  // filters read only the projected case key and filter columns.
  constexpr std::size_t kReferenceThreads=4;
  std::vector<std::size_t> rows;
  for(std::size_t i=0;i<source.size();++i)rows.push_back(i);
  const auto run=[&](Expr node,std::size_t width) {
    bool streamable=true;each_leaf(node,[&](const Leaf& l){if(null_leaf(l))streamable=false;});
    std::vector<std::pair<std::size_t,std::size_t>> parts;
    if(rows.empty()||!streamable||width<kReferenceThreads)parts.emplace_back(0,rows.size());
    else {
      const auto size=rows.size()/kReferenceThreads;
      for(std::size_t i=0;i+1<kReferenceThreads;++i)parts.emplace_back(i*size,(i+1)*size);
      parts.emplace_back((kReferenceThreads-1)*size,rows.size());
    }
    const auto mark=[&](std::size_t begin,std::size_t end) {
      each_leaf(node,[&](Leaf& l) {
        const auto c=index_of(source,l.column);
        l.present=c&&std::any_of(rows.begin()+static_cast<std::ptrdiff_t>(begin),rows.begin()+static_cast<std::ptrdiff_t>(end),
                                 [&](std::size_t r){return !detail::polars_lit::null_cell(source.rows[r][*c]);});
      });
    };
    // Round DN: the partitions run at once and the error Polars raises is the
    // first in time (DF1-7). Over the reference's runs (probes dn/s2.py,
    // dn/s3.py: 617 row layouts, 20-30 runs each) a struct cast error wins
    // over the other partitions' comparison error when at least two
    // partitions fail the cast or one of them holds four present cells of
    // the cast column; otherwise the comparison error wins (a single cast
    // partition with fewer present cells loses in most runs).
    struct PartError{LeafError error;const Expr* at;std::size_t present;};
    std::vector<PartError> errors;
    for(const auto& [begin,end]:parts) {
      mark(begin,end);
      const Expr* at=nullptr;
      if(const auto error=first_error(node,at)) {
        std::size_t present=0;
        if(const auto c=index_of(source,at->leaf->column))
          for(std::size_t i=begin;i<end;++i)if(!detail::polars_lit::null_cell(source.rows[rows[i]][*c]))++present;
        errors.push_back({*error,at,present});
      }
    }
    if(!errors.empty()) {
      const auto cast=[](const PartError& e){return !e.error.expression.empty();};
      const PartError* pick=&errors.front();
      const auto casts=static_cast<std::size_t>(std::count_if(errors.begin(),errors.end(),cast));
      if(casts&&casts<errors.size()) {
        const bool big=std::any_of(errors.begin(),errors.end(),[&](const PartError& e){return cast(e)&&e.present>=4;});
        const bool want=casts>=2||big;
        pick=&*std::find_if(errors.begin(),errors.end(),[&](const PartError& e){return cast(e)==want;});
      }
      const auto& error=pick->error;
      // Round CJ: a failing struct cast names the cast, inside the node.
      if(!error.expression.empty())fail(error.first,phase(eager),error.second+"\n\nThis error occurred in the following expression:\n\t"+error.expression+"\nwhile evaluating this larger expression:\n\t"+error_text(node)+"\n");
      fail(error.first,phase(eager),error.second+"\n\nThis error occurred in the following expression:\n\t"+error_text(*pick->at)+(node.leaf?"\n":"\nwhile evaluating this larger expression:\n\t"+error_text(node)+"\n"));
    }
    std::vector<std::size_t> kept;
    for(const auto& [begin,end]:parts) {
      mark(begin,end);
      for(std::size_t i=begin;i<end;++i)if(truth_of(node,source,rows[i])==1)kept.push_back(rows[i]);
    }
    rows=std::move(kept);
  };
  for(std::size_t i=0;i<levels.size();++i) {
    const auto& key=*keys[i];
    if(eager&&i>0){(void)col_selector_unmodelled(key);numeric_literal(compared[i]);}
    if(i==0&&collection(key)&&!key.children.empty()) {
      // Round DC: the bound predicate as Python wrote it, once per column.
      // Round DD: any bound as Python wrote its literal (probe set-ddsc-5).
      const auto bound=[&](const EventAttribute& v){return dsl_literal(v);};
      const bool both=trace||truth(call.options.positive);
      std::string message="The predicate passed to 'LazyFrame.filter' expanded to multiple expressions: \n\n";
      for(const auto& item:key.children) {
        const auto c="col("+quote(item.value)+")";
        message+=both?"\t[([("+c+") >= ("+bound(*call.lower)+")]) & ([("+c+") <= ("+bound(*call.upper)+")])],\n"
                     :"\t[([("+c+") < ("+bound(*call.lower)+")]) | ([("+c+") > ("+bound(*call.upper)+")])],\n";
      }
      fail_at(0,false,"ComputeError",message+"This is ambiguous. Try to combine the predicates with the 'all_horizontal' or `any_horizontal' expression.",chain_plan(source,resolved_filters));
    }
    if(i>0&&collection(key)&&!key.children.empty()) {
      // Round DD: a stream key naming several columns (its distinct names,
      // prepare) expands its equality once per column, as Python wrote it
      // (probes dd/sk1, dd/sk2), after the filters below it resolved.
      const auto shown=dsl_literal(compared[i]);
      std::string message="The predicate passed to 'LazyFrame.filter' expanded to multiple expressions: \n\n";
      for(const auto& item:key.children)message+="\t[(col("+quote(item.value)+")) == ("+shown+")],\n";
      fail_at(i,false,"ComputeError",message+"This is ambiguous. Try to combine the predicates with the 'all_horizontal' or `any_horizontal' expression.",chain_plan(source,resolved_filters));
    }
    if(collection(key))fail_at(i,false,"ComputeError","The predicate expanded to zero expressions. This may for example be caused by a regex not matching column names or a column dtype match not hitting any dtypes in the DataFrame",chain_plan(source,resolved_filters));
    const auto column=index_of(source,key.value);
    if(!column)fail_at(i,false,"ColumnNotFoundError",column_prefix(source,key.value),chain_plan(source,resolved_filters));
    if(i==0){p.column=*column;p.dtype=source_dtype(source,*column);}
    for(auto node:levels[i]) {
      const auto dtype=source_dtype(source,*column);
      const auto categories=enum_category_list(source,*column);
      const bool present=has_present_cell(source,*column);
      each_leaf(node,[&](Leaf& l){l.dtype=dtype;l.categories=categories;l.present=present;});
      // Round DN: on an eager frame a dict bound whose String cast is null
      // (a None field) against a String column is a null bound, a null
      // column in place (t9 probes, apply_numeric_events).
      if(eager)each_leaf(node,[&](Leaf& l){
        if(mapping(l.value)&&l.op!="=="&&l.dtype=="String"&&!detail::polars_lit::struct_text(detail::polars_lit::struct_model(l.value,"String")))l.value=nil();
      });
      const Leaf* bad=nullptr;std::string message;
      each_leaf(node,[&](const Leaf& l) {
        if(bad||null(l.value))return;
        if(mapping(l.value))return;
        if(collection(l.value)) {
          if(l.dtype!="String")return;
          bad=&l;message="cannot cast List type (inner: '"+list_dtype(l.value)+"', to: 'String')";
          return;
        }
        if(wide_literal(l.value))return;
        namespace lit=detail::polars_lit;
        const auto check=lit::check_scalar(l.column,l.dtype,lit::value_of(l.value,true),lit::compare_op(l.op),l.categories.empty()?nullptr:&l.categories);
        if(check.stage==lit::ScalarCheck::Stage::kResolve){bad=&l;message=check.message;}
      });
      if(bad){auto with=resolved_filters;with.push_back(plan_text(node,bad));fail_at(i,true,"InvalidOperationError",message,chain_plan(source,with));}
      resolved_filters.push_back(plan_text(node));p.chain.push_back(std::move(node));
    }
    // Round DL: on an eager DataFrame each Python filter call runs as it is
    // called, on the whole frame, its errors before the next call builds its
    // literal and resolves (probes dl/n1-n3). The bounds simplify as one
    // lazy node does (equal literals to ==, an empty interval empties the
    // frame; not a dyn int); with a null bound they stay as written.
    if(eager) {
      const auto first=p.chain.size()-levels[i].size();
      std::vector<Expr> items(p.chain.begin()+static_cast<std::ptrdiff_t>(first),p.chain.end());
      bool nulls=false;for(const auto& item:items)each_leaf(item,[&](const Leaf& l){if(null_leaf(l))nulls=true;});
      std::vector<Expr> nodes;
      if(nulls) {
        Expr node=items[0];
        for(std::size_t k=1;k<items.size();++k)node=binary(std::move(node),"&",items[k]);
        nodes.push_back(std::move(node));
      } else {
        bool empty=false;
        nodes=pushdown(items,empty);
        if(empty)rows.clear();
      }
      for(auto& node:nodes){p.merged.push_back(node);run(std::move(node),source.columns.size());}
    }
  }
  if(trace) {
    const auto& role=call.options.case_id_key;
    if(eager)case_key_arguments(role);
    if(collection(role)&&role.children.empty())fail("InvalidOperationError",phase(eager),"expected join keys/predicates"+(eager?"":resolved("'join'","UNIQUE[maintain_order: false, keep_strategy: Any] BY None\n  DF []; PROJECT */0 COLUMNS",{"'join'"})));
    const auto plan=[&]{return eager?std::string():resolved("'join'",chain_plan(source,resolved_filters),join_stack());};
    if(detail::polars_group_keys::modelled(role))p.keys=case_keys(source,role,eager,plan);
    else {
      const auto c=index_of(source,role.value);
      if(!c)fail("ColumnNotFoundError",phase(eager),column_prefix(source,role.value)+plan());
      p.case_column=c;p.case_dtype=source_dtype(source,*c);
    }
  }
  if(!eager) {
    bool empty=false;
    p.merged=pushdown(p.chain,empty);
    // Round CE: an empty interval in the lowest node empties the frame; the
    // filters above it still run (and raise) on the empty frame.
    if(empty){p.empty=true;rows.clear();}
    std::size_t width=source.columns.size();
    if(trace) {
      std::set<std::string> used;
      for(const auto& node:p.merged)each_leaf(node,[&](const Leaf& l){used.insert(l.column);});
      if(p.keys){for(const auto& item:p.keys->items)if(!item.literal)used.insert(source.columns[item.column]);}
      else if(p.case_column)used.insert(source.columns[*p.case_column]);
      width=used.size();
    }
    for(const auto& node:p.merged)run(node,width);
  }
  p.keep.assign(source.size(),false);
  for(const auto r:rows)p.keep[r]=true;
  return p;
}
Predicate predicate(const EventTable& source,const PolarsAttributesFilterCall& call,bool eager,const std::vector<EventAttribute>* cells=nullptr) {
  if(numeric(call.operation))return numeric_predicate(source,call,eager);
  const auto op=call.operation;const bool trace=traced(op);const auto& attr=call.options.attribute_key;
  const auto suffix=[&](const std::string& plan,bool failed=false) {
    if(eager)return std::string{};
    return resolved(trace?"'join'":failed?"'filter' failed":"THIS_NODE",plan,trace?join_stack(failed):failed?std::vector<std::string>{"'filter' failed"}:std::vector<std::string>{});
  };
  if(collection(attr)&&!attr.children.empty()) {
    // Round DC: the membership as Python wrote it, once per column (CK set
    // probe case 295, probe dc/ap1); the trace filter's sign is applied by
    // its join.
    const auto& query=*call.values;
    std::string operand;
    // Round DD: None is an empty list in the trace filters, a null literal
    // in the events filter; any other scalar its literal (probe set-ddsc-5).
    if(text(query))operand="col("+quote(query.value)+")";
    else if(null(query))operand=op==Op::kEvents?"null":"[]";
    else if(query.container==AttributeContainerKind::kContainer) {
      EventAttribute keys=query;keys.container=AttributeContainerKind::kList;keys.children.clear();
      for(const auto& v:query.children)
        if(std::none_of(keys.children.begin(),keys.children.end(),[&](const EventAttribute& k){return k==dict_entry_key(v);}))keys.children.push_back(dict_entry_key(v));
      operand=expression_literal(keys);
    } else if(collection(query)) {
      auto listed=query;listed.container=AttributeContainerKind::kList;operand=expression_literal(listed);
    } else operand=dsl_literal(query);
    const auto negation=op==Op::kEvents&&!truth(call.options.positive)?".not()":"";
    std::string message="The predicate passed to 'LazyFrame.filter' expanded to multiple expressions: \n\n";
    for(const auto& item:attr.children)message+="\tcol("+quote(item.value)+").is_in(["+operand+"])"+negation+",\n";
    fail("ComputeError",phase(eager),message+"This is ambiguous. Try to combine the predicates with the 'all_horizontal' or `any_horizontal' expression."+suffix(frame_plan(source)));
  }
  if(collection(attr))fail("ComputeError",phase(eager),"The predicate expanded to zero expressions. This may for example be caused by a regex not matching column names or a column dtype match not hitting any dtypes in the DataFrame"+suffix(frame_plan(source)));
  const auto column=index_of(source,attr.value);
  if(!column)fail("ColumnNotFoundError",phase(eager),column_prefix(source,attr.value)+suffix(frame_plan(source)));
  Predicate p{call,*column};p.dtype=source_dtype(source,p.column);
  {
    const auto& query=*call.values;
    if(text(query)&&!index_of(source,query.value))fail("ColumnNotFoundError",phase(eager),column_prefix(source,query.value)+suffix(frame_plan(source)));
    const bool positive_now=trace||truth(call.options.positive);
    if(cells||collection(query)) {
      // Statistics filter on the column's own values as Python reads them.
      const auto value=cells?detail::polars_lit::Value::list(detail::polars_lit::python_values(*cells,p.dtype)):detail::polars_lit::value_of(query,true);
      // Round DQ: a dict's keys that pl.Series cannot build strictly (a str
      // beside an int) fail that build on an eager frame too (probe dq/tq1).
      try{p.literal=detail::polars_lit::literal_of(value);}
      catch(const PolarsSequenceFilterError& error){fail(error.type,phase(eager),error.message);}
      const bool empty_argument=cells?cells->empty():query.children.empty();
      if(!(positive_now&&empty_argument)) {
        try {
          detail::polars_lit::check_is_in(p.dtype,detail::polars_lit::enum_dtype(p.dtype)?enum_category_list(source,p.column):std::vector<std::string>{},*p.literal,
                                          suffix(filter_plan(source,list_membership(attr.value,p.dtype,*p.literal,positive_now,false,empty_argument)),true));
        } catch(const PolarsSequenceFilterError& error) {fail(error.type,phase(eager),error.message);}
      }
    } else if(text(query)) {
      // Round CH: the str names a column (checked above).
      const auto z=*index_of(source,query.value);
      const auto in=column_is_in(attr.value,p.dtype,query.value,source_dtype(source,z));
      if(!in.error.empty())fail("InvalidOperationError",phase(eager),in.error+suffix(filter_plan(source,membership_expr(attr.value,query,positive_now)),true));
      p.other=z;p.other_dtype=source_dtype(source,z);p.other_super=in.super;p.other_plan=in.lhs+".is_in(["+in.rhs+"])";
      // Round CH: a String side cast strictly to the other side's Enum fails
      // on a str outside its categories (the String column's name; the
      // imploded column has none).
      const bool cast_left=p.dtype=="String"&&detail::polars_lit::enum_dtype(p.other_dtype);
      const bool cast_right=detail::polars_lit::enum_dtype(p.dtype)&&p.other_dtype=="String";
      if(cast_left||cast_right) {
        const auto categories=enum_category_list(source,cast_left?z:p.column);
        const std::set<std::string> known(categories.begin(),categories.end());
        std::vector<std::string> failed;
        for(std::size_t i=0;i<source.size();++i){const auto w=cell(source,i,cast_left?p.column:z);if(!null(w)&&!known.count(w.value))failed.push_back(w.value);}
        if(!failed.empty())
          p.collect_error=detail::polars_lit::enum_conversion_message(cast_left?attr.value:std::string(),failed,source.size())+
                          "\n\nThis error occurred in the following expression:\n\t"+(cast_left?in.lhs:in.rhs)+
                          "\nwhile evaluating this larger expression:\n\t"+p.other_plan+(positive_now?"":".not()")+"\n";
      }
    } else {
    const auto qdtype=list_dtype(query);bool compatible=qdtype=="Null"||p.dtype=="Null";
    if(qdtype=="String")compatible=p.dtype=="String"||p.dtype.starts_with("Categorical")||p.dtype.starts_with("Enum(");
    else if(qdtype=="Int64"||qdtype=="Float64"||qdtype.starts_with("Unknown("))compatible=numeric_column(p.dtype)||p.dtype=="Null";
    else if(qdtype=="Boolean")compatible=p.dtype=="Boolean"||p.dtype=="Null";
    else if(qdtype=="Date")compatible=p.dtype=="Date"||p.dtype=="Null";
    else if(qdtype.starts_with("Datetime("))compatible=p.dtype.starts_with("Datetime(")||p.dtype=="Null";
    if(!compatible)fail("InvalidOperationError",phase(eager),"'is_in' cannot check for List("+qdtype+") values in "+membership_type(p.dtype)+" data"+suffix(filter_plan(source,membership_expr(attr.value,query,trace||truth(call.options.positive))),true));
    // Round CD: a datetime scalar checks its unit and zone like a list.
    if(qdtype.starts_with("Datetime(")&&p.dtype.starts_with("Datetime(")) {
      try {
        detail::polars_lit::check_is_in(p.dtype,{},detail::polars_lit::literal_of(detail::polars_lit::Value::list({detail::polars_lit::value_of(query,true)})),
                                        suffix(filter_plan(source,membership_expr(attr.value,query,trace||truth(call.options.positive))),true));
      } catch(const PolarsSequenceFilterError& error) {fail(error.type,phase(eager),error.message);}
    }
    if(!null(query))p.values.push_back(query);
    }
  }
  // Round DL: on an eager frame the filter runs (and raises) before the
  // trace filter selects its case key (probe dl/e7).
  if(eager&&!p.collect_error.empty())fail("InvalidOperationError",phase(eager),p.collect_error);
  if(trace) {
    const auto& role=call.options.case_id_key;
    if(eager)case_key_arguments(role);
    if(collection(role)&&role.children.empty())fail("InvalidOperationError",phase(eager),"expected join keys/predicates"+(eager?"":resolved("'join'","UNIQUE[maintain_order: false, keep_strategy: Any] BY None\n  DF []; PROJECT */0 COLUMNS",{"'join'"})));
    // Round CE: a scalar value as the resolved plan coerces it.
    std::optional<std::string> scalar;
    if(!p.literal&&!null(*call.values)&&!collection(*call.values))scalar=detail::polars_lit::coerced_scalar_is_in(attr.value,p.dtype,detail::polars_lit::value_of(*call.values,true));
    const auto plan=filter_plan(source,p.literal?list_membership(attr.value,p.dtype,*p.literal,true,true,cells?cells->empty():call.values->children.empty()):scalar?*scalar:p.other?p.other_plan:membership_expr(attr.value,*call.values,true));
    if(detail::polars_group_keys::modelled(role))p.keys=case_keys(source,role,eager,[&]{return suffix(plan);});
    else {
      const auto c=index_of(source,role.value);
      if(!c)fail("ColumnNotFoundError",phase(eager),column_prefix(source,role.value)+suffix(plan));
      p.case_column=c;p.case_dtype=source_dtype(source,*c);
    }
  }
  if(!p.collect_error.empty())fail("InvalidOperationError",phase(eager),p.collect_error);
  return p;
}
std::vector<bool> matching(const EventTable& source,const Predicate& p) {
  const auto op=p.call.operation;const bool positive=truth(p.call.options.positive);std::vector<bool> flags(source.size(),false);
  std::vector<EventAttribute> others;
  if(p.other)for(std::size_t j=0;j<source.size();++j){const auto w=cell(source,j,*p.other);if(!null(w))others.push_back(w);}
  for(std::size_t i=0;i<source.size();++i) {
    const auto v=cell(source,i,p.column);bool yes=false;
    if(numeric(op))yes=p.keep[i];
    else {
      if(!null(v)) {
        if(p.other)yes=column_has(v,p.dtype,others,p.other_dtype,p.other_super);
        else if(p.literal)yes=detail::polars_lit::literal_has(*p.literal,v,p.dtype);
        else for(const auto& q:p.values) {
          if(null(q))continue;
          // Round CD: a datetime on a Datetime column is looked up as is_in
          // looks it up, by its microseconds whatever the zones.
          if(p.dtype.starts_with("Datetime(")&&date(q)&&!collection(q)) {
            namespace lit=detail::polars_lit;
            if(lit::literal_has(lit::literal_of(lit::Value::list({lit::value_of(q,true)})),v,p.dtype)){yes=true;break;}
            continue;
          }
          // Round CH: a number meets a Float32 column cast to Float32
          // (is_in([[v].cast(List(Float32))])), so 1e-5 finds the cell
          // 1e-5 rounded to Float32.
          if(p.dtype=="Float32"&&(real(q)||integer(q))&&!boolean(q)&&real(v)) {
            const double x=integer(q)?detail::polars_lit::float32_of_int(detail::polars_lit::value_of(q,true)):static_cast<double>(static_cast<float>(number(q))),y=number(v);
            if(x==y||(std::isnan(x)&&std::isnan(y))){yes=true;break;}
            continue;
          }
          if(scalar_equal(v,q)){yes=true;break;}
        }
        if(!positive&&!traced(op))yes=!yes;
      }
      else if(p.literal&&p.literal->values.empty()&&!positive&&!traced(op))yes=true;
    }
    flags[i]=yes;
  }
  if(!traced(op))return flags;
  if(p.keys) {
    // Literal keys only select one row whatever matched; a Null literal or a
    // null cell never joins.
    const auto& keys=*p.keys;std::unordered_set<std::string> kept;
    for(std::size_t i=0;i<flags.size();++i)if(flags[i])if(const auto k=groups::row_key(keys,source.rows[i],join_cell_key))kept.insert(*k);
    // Round CT: a one-row NaN float key joins nothing (probe ct/j1).
    if(positive&&groups::one_row_nan_join(source,keys,kept.size()))return std::vector<bool>(source.size(),false);
    for(std::size_t i=0;i<flags.size();++i) {
      const auto k=groups::row_key(keys,source.rows[i],join_cell_key);
      const bool found=k&&(keys.all_literal()||kept.contains(*k));
      flags[i]=positive?found:!found;
    }
    return flags;
  }
  std::unordered_set<std::string> cases;
  for(std::size_t i=0;i<flags.size();++i)if(flags[i]){const auto v=cell(source,i,*p.case_column);if(!null(v))cases.insert(group_key(v,p.case_dtype));}
  if(positive&&groups::one_row_nan_join(source,*p.case_column,cases.size()))return std::vector<bool>(source.size(),false);
  for(std::size_t i=0;i<flags.size();++i){const auto v=cell(source,i,*p.case_column);const bool found=!null(v)&&cases.contains(group_key(v,p.case_dtype));flags[i]=positive?found:!found;}
  return flags;
}
std::string join_cell_key(const std::optional<EventAttribute>& cell,const std::string& dtype){return cell&&!null(*cell)?group_key(*cell,dtype):std::string("n");}
// The right keys an inner join on case keys holding a literal appends (the
// anti join of a negative filter appends nothing).
EventTable case_projection(EventTable source,const PolarsAttributesFilterCall& call,const groups::Keys* given=nullptr) {
  if(!traced(call.operation)||!groups::modelled(call.options.case_id_key)||!truth(call.options.positive))return source;
  std::optional<groups::Keys> keys;
  if(given)keys=*given;
  else {
    // The lazy schema: keys that fail to resolve fail collect.
    struct Unresolved{};
    try{keys=groups::resolve(call.options.case_id_key,source.columns,source.dtypes,[](const std::string&){throw Unresolved{};},[](const std::string&){throw Unresolved{};});}
    catch(const Unresolved&){return source;}
    catch(const PolarsSequenceFilterError&){return source;}
  }
  auto out=source;out.rows.clear();
  groups::append_schema(out,*keys,source);
  for(const auto& row:source.rows){auto kept=row;groups::append_cells(kept,*keys,row);out.rows.push_back(std::move(kept));}
  return out;
}
EventTable filtered(const EventTable& source,const Predicate& query) {
  return case_projection(select_rows(source,matching(source,query)),query.call,query.keys?&*query.keys:nullptr);
}
// Round DC: `pairs` holds several keys of get_attribute_values, whose dict
// maps each group's first key value to its second (probe dc/ga1).
bool plain_list_key(const EventAttribute& attr);
struct CountColumn { std::optional<std::size_t> column, cases;EventAttribute literal;std::string dtype;bool once=false,literal_case=false;std::vector<EventAttribute> pairs; };
std::size_t distinct_case_count(const EventTable& source,const EventAttribute& raw);
// Round DN: a list or tuple of str items naming one existing column (pl.col
// reads it as that column).
bool one_name_list(const EventTable& source,const EventAttribute& key){
  if((key.container!=AttributeContainerKind::kList&&key.container!=AttributeContainerKind::kTuple)||key.children.empty())return false;
  if(!std::all_of(key.children.begin(),key.children.end(),[](const EventAttribute& v){return keys::plain_text(v);}))return false;
  const auto name=keys::col_key(key,source.columns);
  return text(name)&&index_of(source,name.value).has_value();
}
// Round DC: the plain keys of several items get_attribute_values groups by
// (a str a column, a scalar a literal named `literal`); other items stay
// outside the model.
bool pair_item(const EventAttribute& item){
  if(item.container!=AttributeContainerKind::kScalar)return false;
  return text(item)||null(item)||integer(item)||boolean(item)||real(item)||date(item);
}
bool sequence_item(const EventAttribute& item){return item.container==AttributeContainerKind::kList||item.container==AttributeContainerKind::kTuple;}
// Round DN: a dict of plain fields as a group key is one struct literal whose
// Python value is the dict again (probe dn/a1).
bool plain_struct(const EventAttribute& v){
  if(!mapping(v)||v.children.empty())return false;
  return std::all_of(v.children.begin(),v.children.end(),[](const EventAttribute& f){
    if(f.container!=AttributeContainerKind::kScalar)return false;
    if(integer(f))return !(exact(f)<TokenInteger(std::numeric_limits<std::int64_t>::min()))&&!(TokenInteger(std::numeric_limits<std::int64_t>::max())<exact(f));
    return null(f)||text(f)||boolean(f)||(real(f)&&std::isfinite(number(f)));
  });
}
// The keys resolve in order: a missing name fails at its place, a second
// literal or a repeated name repeats its output name there.
void resolve_pair_keys(const EventTable& source,const std::vector<EventAttribute>& items,const std::vector<std::string>& groupnodes){
  std::vector<std::string> names;
  for(const auto& item:items) {
    const auto name=text(item)?item.value:std::string("literal");
    if(text(item)&&!index_of(source,item.value))fail("ColumnNotFoundError","apply",column_prefix(source,item.value)+resolved("'group_by'",frame_plan(source),groupnodes));
    if(std::find(names.begin(),names.end(),name)!=names.end())fail("DuplicateError","apply","group_by keys contained duplicate output name '"+name+"'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+resolved("'group_by'",frame_plan(source),groupnodes));
    names.push_back(name);
  }
}
CountColumn counts_schema(const EventTable& source,const EventAttribute& attr,const PolarsAttributesFilterOptions& options,bool relative=false,bool pairs=false,bool eager=false) {
  CountColumn result;result.literal=attr;result.once=options.keep_once_per_case&&truth(*options.keep_once_per_case);
  // Round DG: an int key (or key item) past the Int128 range fails its
  // pl.lit while the plan is built (probe big-pltblcj).
  if(detail::polars_lit::scalar_too_large(attr))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
  if(attr.container==AttributeContainerKind::kList||attr.container==AttributeContainerKind::kTuple)
    for(const auto& item:attr.children){if(mapping(item)||detail::polars_lit::set_argument(item))break;
      if(detail::polars_lit::scalar_too_large(item))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);}
  const auto groupnodes=result.once?std::vector<std::string>{"'group_by'","'group_by'"}:std::vector<std::string>{"'group_by'"};
  // Per-case counts group by [case, attribute]: the case key resolves first.
  const auto case_column=[&]{
    // Round DB: group_by([case, attribute]) builds a set case key's literal,
    // which pl.lit refuses while the plan is built.
    if(detail::polars_lit::set_argument(options.case_id_key))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
    // Round CM: group_by([case, attribute]) reads a dict case key as a
    // struct literal, so the denominator's pl.col(dict) fails first.
    if(mapping(options.case_id_key)){
      // Round DN: on an eager frame the group_by runs with the struct
      // literal and the counts' .collect() fails before the denominator
      // (t9 probes).
      if(eager)if(const auto error=detail::polars_lit::dict_literal_error(options.case_id_key))fail("TypeError","apply",*error);
      if(text(attr)&&!index_of(source,attr.value))fail("ColumnNotFoundError","apply",column_prefix(source,attr.value)+resolved("'group_by'",frame_plan(source),groupnodes));
      if(eager){result.literal_case=true;return std::optional<std::size_t>{};}
      (void)distinct_case_count(source,options.case_id_key);
      if(detail::polars_lit::dict_literal_error(options.case_id_key))
        throw std::invalid_argument("Native Polars per-case counts grouped by a struct literal case key are outside the modelled domain");
      // Round CR: the literal is one case, so each value counts once (fresh
      // CK bank 2026111631 case 138).
      result.literal_case=true;
      return std::optional<std::size_t>{};
    }
    // Round CP: a list case key is the group_by's Series literal, built
    // strictly before pl.col reads it (CK bank 2026111590 case 212).
    if(options.case_id_key.container==AttributeContainerKind::kList||options.case_id_key.container==AttributeContainerKind::kTuple) {
      if(const auto error=detail::polars_lit::argument_literal_error(options.case_id_key))fail("TypeError","apply",*error);
      // Round CR: the literal joins no column, so a missing attribute fails
      // the group_by before pl.col reads the case key (fresh CK bank
      // 2026111631 case 373).
      if(text(attr)&&!index_of(source,attr.value))fail("ColumnNotFoundError","apply",column_prefix(source,attr.value)+resolved("'group_by'",frame_plan(source),groupnodes));
      // Round DN: on an eager frame the group_by takes the list (empty or
      // not) as one literal group and the counts' .collect() fails (probe
      // dn/a1).
      if(eager){result.literal_case=true;return std::optional<std::size_t>{};}
      // Round DN: lazily the group_by counts each value once beside the List
      // literal, and the denominator's pl.col reads a one-name list as that
      // column (probe dn/a1). Round DY: any list of names, which the
      // denominator reads in order (distinct_case_count; probe dx/p2).
      if(name_list(options.case_id_key)){result.literal_case=true;return std::optional<std::size_t>{};}
    }
    // Round DN: a None case key is pl.lit(None) in the eager group_by too.
    if(eager&&null(options.case_id_key)){result.literal_case=true;return std::optional<std::size_t>{};}
    // Round DN: a scalar case key is pl.lit's literal in group_by([case,
    // attribute]): one past the Int128 range fails it; on an eager frame the
    // group_by runs and the counts' .collect() fails before the denominator
    // reads the key (probe dn/a1, t9 probes).
    if(detail::polars_lit::scalar_too_large(options.case_id_key))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
    if(eager&&!text(options.case_id_key)&&!collection(options.case_id_key)&&!null(options.case_id_key)){result.literal_case=true;return std::optional<std::size_t>{};}
    const auto key=col_key(options.case_id_key,source.columns);
    if(collection(key))fail("IndexError","apply","index 0 is out of bounds for sequence of length 0");
    const auto at=index_of(source,key.value);
    if(!at)fail("ColumnNotFoundError","apply",column_prefix(source,key.value)+resolved("'group_by'",frame_plan(source),groupnodes));
    return at;
  };
  // Round DB: group_by(set) takes the set's items as keys, so one str item
  // counts that column; per case, group_by([case, set]) builds the set's
  // literal, which pl.lit refuses.
  if(detail::polars_lit::set_argument(attr)) {
    if(result.once)fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
    // Each item that is no str is a literal built with the plan: a nested set
    // is refused, a tuple builds its Series (probe set-pltblck-2).
    for(const auto& item:attr.children) {
      if(detail::polars_lit::set_argument(item))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
      if(item.container==AttributeContainerKind::kList||item.container==AttributeContainerKind::kTuple)
        if(const auto error=detail::polars_lit::argument_literal_fault(item))fail(error->type,"apply",error->message);
      // Round DH: an int item past the Int128 range fails its pl.lit (probe dh/a2).
      if(detail::polars_lit::scalar_too_large(item))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
    }
    // The keys resolve in order: a missing name fails at its place, a second
    // item that is no str repeats the name `literal` there.
    std::size_t literals=0;
    for(const auto& item:attr.children) {
      if(text(item)){if(!index_of(source,item.value))fail("ColumnNotFoundError","apply",column_prefix(source,item.value)+resolved("'group_by'",frame_plan(source),groupnodes));continue;}
      if(++literals==2)fail("DuplicateError","apply","group_by keys contained duplicate output name 'literal'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+resolved("'group_by'",frame_plan(source),groupnodes));
    }
    // One tuple item groups as a List literal, which the counts dict cannot
    // take as a key, with or without rows (set-pltblck-2 case 119).
    // Round DN: on an eager frame the counts' .collect() fails first (t9
    // probes, probe dn/a1).
    if(attr.children.size()==1&&collection(attr.children.front())){if(eager)return result;fail("TypeError","apply","unhashable type: 'list'");}
    if(attr.children.size()==1)return counts_schema(source,attr.children.front(),options,relative,false,eager);
    // Round DN: on an eager frame the group_by by several items ran and the
    // counts' .collect() fails (t9 probes).
    if(eager)return result;
    // Several items: the relative filter reads the pairs (stats).
    if(relative&&attr.children.size()>=2)return result;
    // Round DC: get_attribute_values maps the first key to the second.
    if(pairs&&attr.children.size()>=2&&std::all_of(attr.children.begin(),attr.children.end(),pair_item)){result.pairs=attr.children;return result;}
    // Round DE: a list or tuple first key groups as a List literal, which the
    // dict cannot take as a key once a group exists (set probe pltblcj-6
    // case 49, probe de/ga2).
    if(pairs&&attr.children.size()>=2&&sequence_item(attr.children.front())&&std::all_of(attr.children.begin()+1,attr.children.end(),pair_item)){result.pairs=attr.children;return result;}
  }
  if(collection(attr)) {
    // Round CH: an empty key list fails on its first item only after the
    // per-case group_by resolved (a missing case key fails first).
    // Round DL: on an eager frame the counts' .collect() fails first (probe
    // dl/e3).
    if(attr.children.empty()){if(result.once)(void)case_column();if(eager)return result;fail("IndexError","apply","tuple index out of range");}
    // A key list groups by each of its items; round CM: a dict item is
    // refused as unhashable first.
    // Round DN: several items holding a dict resolve in order as the
    // group_by keys (a dict, list or scalar item a literal named `literal`)
    // before the counts are read (probe dn/a1).
    if(!result.once&&attr.children.size()>=2&&std::any_of(attr.children.begin(),attr.children.end(),[](const EventAttribute& v){return mapping(v);})) {
      for(const auto& item:attr.children)if(mapping(item))if(const auto error=detail::polars_lit::dict_literal_error(item))fail("TypeError","apply",*error);
      resolve_pair_keys(source,attr.children,groupnodes);
      // get_attribute_values maps the first key to the second, a dict there
      // being its struct literal's value (probe dn/a1).
      if(pairs&&pair_item(attr.children.front())&&std::all_of(attr.children.begin()+1,attr.children.end(),[](const EventAttribute& v){return pair_item(v)||plain_struct(v);})){result.pairs=attr.children;return result;}
    }
    if(!result.once&&!attr.children.empty()&&mapping(attr.children.front())){if(eager&&attr.children.size()==1)return result;fail("TypeError","apply","unhashable type: 'dict'");}
    // Round DB: a set item is refused as group_by builds its literal.
    if(!result.once)for(const auto& item:attr.children){if(mapping(item))break;if(detail::polars_lit::set_argument(item))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);}
    if(result.once)if(const auto error=detail::polars_lit::argument_literal_error(attr))fail("TypeError","apply",*error);
    // Round CQ: per case, a one-item key list holding a dict or a list counts
    // that value, which the counts dict cannot take as a key.
    if(result.once&&attr.children.size()==1&&!attr.children[0].is_null&&
       (mapping(attr.children[0])||attr.children[0].container==AttributeContainerKind::kList)) {
      (void)case_column();
      if(eager)return result;
      fail("TypeError","apply",std::string("unhashable type: '")+(mapping(attr.children[0])?"dict":"list")+"'");
    }
    // Round DE: a list or tuple first key builds its Series literal, the
    // keys resolve, and the dict refuses the List key once a group exists
    // (probe de/ga2).
    if(pairs&&!result.once&&attr.children.size()>=2&&sequence_item(attr.children.front())&&std::all_of(attr.children.begin()+1,attr.children.end(),pair_item)){
      if(const auto error=detail::polars_lit::argument_literal_error(attr.children.front()))fail("TypeError","apply",*error);
      resolve_pair_keys(source,attr.children,groupnodes);
      result.pairs=attr.children;return result;
    }
    // Round DI: get_attribute_values over one key item counts that item; a
    // list or tuple item is a List literal, which the dict cannot take as a
    // key (probe dh/specs/a1.py).
    if(pairs&&!result.once&&attr.children.size()==1&&!mapping(attr.children.front())&&!detail::polars_lit::set_argument(attr.children.front())) {
      const auto& item=attr.children.front();
      if(sequence_item(item)){if(const auto error=detail::polars_lit::argument_literal_fault(item))fail(error->type,"apply",error->message);if(eager)return result;fail("TypeError","apply","unhashable type: 'list'");}
      return counts_schema(source,item,options,relative,pairs,eager);
    }
    // Round DC: get_attribute_values with several plain keys (probe dc/ga1).
    if(pairs&&!result.once&&attr.children.size()>=2&&std::all_of(attr.children.begin(),attr.children.end(),pair_item)){
      resolve_pair_keys(source,attr.children,groupnodes);result.pairs=attr.children;return result;
    }
    // Round DI: several items with a list or tuple after the first: its
    // List literal is a key like any other (probe di/specs/a3.py).
    if(pairs&&!result.once&&attr.children.size()>=2&&plain_list_key(attr)) {
      for(const auto& item:attr.children)if(sequence_item(item))if(const auto error=detail::polars_lit::argument_literal_fault(item))fail(error->type,"apply",error->message);
      resolve_pair_keys(source,attr.children,groupnodes);result.pairs=attr.children;return result;
    }
    for(const auto& item:attr.children)if(text(item)&&!index_of(source,item.value))
      if(!result.once)fail("ColumnNotFoundError","apply",column_prefix(source,item.value)+resolved("'group_by'",frame_plan(source),groupnodes));
    throw std::invalid_argument("Native Polars attribute counts accept a single key");
  }
  if(result.once)result.cases=case_column();
  if(text(attr)) {
    result.column=index_of(source,attr.value);
    if(!result.column)fail("ColumnNotFoundError","apply",column_prefix(source,attr.value)+resolved("'group_by'",frame_plan(source),groupnodes));
    result.dtype=source_dtype(source,*result.column);
  }
  if(result.once) {
    // Round DA: two literal keys (a None attribute beside a literal case key)
    // share the name `literal` (fresh CK bank 2026112413 case 442).
    if(result.column==result.cases)fail("DuplicateError","apply","group_by keys contained duplicate output name '"+(result.column?attr.value:std::string("literal"))+"'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+resolved("'group_by'",frame_plan(source),groupnodes));
  }
  return result;
}
// Round DC: the dict {first: second} over the groups of several keys. The
// groups come in no fixed order and a later one replaces an earlier entry,
// so a first value paired with several second values is outside the model;
// each NaN is a key of its own.
PolarsAttributeCounts pair_counts(const EventTable& source,const CountColumn& col) {
  // Round DE: a List literal first key cannot key the dict (probe de/ga2).
  if(sequence_item(col.pairs.front())){if(source.size())fail("TypeError","apply","unhashable type: 'list'");return {};}
  std::vector<std::optional<std::size_t>> at;
  for(const auto& item:col.pairs)at.push_back(text(item)?index_of(source,item.value):std::nullopt);
  const auto value=[&](std::size_t i,std::size_t row){
    auto v=at[i]?clean_value(cell(source,row,*at[i])):clean_value(col.pairs[i]);
    // Round DI: a tuple literal comes back as a Python list.
    if(v.container==AttributeContainerKind::kTuple)v.container=AttributeContainerKind::kList;
    return v;
  };
  std::unordered_set<std::string> seen;PolarsAttributeCounts out;
  const auto nan=[](const EventAttribute& v){return !null(v)&&real(v)&&std::isnan(number(v));};
  for(std::size_t row=0;row<source.size();++row) {
    std::string key;
    for(std::size_t i=0;i<at.size();++i)if(at[i]){const auto k=group_key(cell(source,row,*at[i]),source_dtype(source,*at[i]));key+=std::to_string(k.size())+":"+k;}
    if(!seen.insert(key).second)continue;
    PolarsAttributeCount entry{value(0,row),value(1,row)};
    const auto found=nan(entry.value)?out.end():std::find_if(out.begin(),out.end(),[&](const auto& old){return !nan(old.value)&&scalar_equal(old.value,entry.value);});
    if(found==out.end()){out.push_back(std::move(entry));continue;}
    const auto& a=found->count;const auto& b=entry.count;
    if(!(a.kind==b.kind&&a.is_null==b.is_null&&(a.value==b.value||(nan(a)&&nan(b)))))
      throw std::invalid_argument("Native Polars attribute counts on several keys: a first value paired with several second values");
  }
  return out;
}
PolarsAttributeCounts counts_from(const EventTable& source,const CountColumn& col) {
  if(!col.pairs.empty())return pair_counts(source,col);
  PolarsAttributeCounts out;std::unordered_map<std::string,std::size_t> positions;std::unordered_set<std::string> pairs;
  for(std::size_t row=0;row<source.size();++row) {
    auto v=col.column?cell(source,row,*col.column):col.literal;
    const auto key=col.column?group_key(v,col.dtype):"literal";
    if(col.once) {
      const auto k=col.literal_case?std::string("literal"):group_key(cell(source,row,*col.cases),source_dtype(source,*col.cases));
      if(!pairs.insert(std::to_string(k.size())+":"+k+key).second)continue;
    }
    auto [it,inserted]=positions.emplace(key,out.size());if(inserted)out.push_back({clean_value(v),count_value(0)});
    auto& n=out[it->second].count;const auto count=static_cast<std::uint64_t>(exact(n));n=count_value(count+1);
  }
  // Grouping an empty frame by a literal still yields the literal's group;
  // round DB: per case too (the stake then multiplies; probe set-pltbl-1
  // case 294).
  if(!col.column&&out.empty())out.push_back({clean_value(col.literal),count_value(0)});
  return out;
}
std::size_t distinct_case_count(const EventTable& source,const EventAttribute& raw) {
  // Round DY: select(pl.col(names).n_unique())[0, 0] over a list or tuple of
  // str names, or a dict of str keys (its names), reads each distinct name in
  // order (the first missing one fails by name) and counts the first one's
  // values (probe dx/p2).
  const bool names=((raw.container==AttributeContainerKind::kList||raw.container==AttributeContainerKind::kTuple)&&name_list(raw))||
                   (mapping(raw)&&!raw.children.empty()&&!keys::typed_dict(raw));
  auto key=names||one_name_list(source,raw)?keys::col_key(raw,source.columns):col_key(raw,source.columns);
  if(names&&collection(key)&&!key.children.empty())key=EventAttribute{"",distinct_names(key).children.front().value};
  if(collection(key))fail("IndexError","apply","index 0 is out of bounds for sequence of length 0");
  const auto column=index_of(source,key.value);if(!column)fail("ColumnNotFoundError","apply",column_prefix(source,key.value)+resolved("'select'",frame_plan(source),{"'select'"}));
  std::unordered_set<std::string> keys;for(std::size_t i=0;i<source.size();++i)keys.insert(group_key(cell(source,i,*column),source_dtype(source,*column)));return keys.size();
}
PolarsAttributeCounts cache_counts(const PolarsAttributeCountCache& cache) {
  if(auto p=std::get_if<PolarsAttributeCounts>(&cache)) {
    PolarsAttributeCounts normalized;
    for(const auto& entry:*p) {
      auto position=std::find_if(normalized.begin(),normalized.end(),[&](const auto& old){
        if(real(old.value)&&real(entry.value)&&std::isnan(number(old.value))&&std::isnan(number(entry.value)))return false;
        return scalar_equal(old.value,entry.value);
      });
      if(position==normalized.end())normalized.push_back(entry);else position->count=entry.count;
    }
    return normalized;
  }
  const auto& v=std::get<EventAttribute>(cache);if(!collection(v)||v.container!=AttributeContainerKind::kContainer)fail("AttributeError","apply","'"+core_type(v)+"' object has no attribute 'items'");
  PolarsAttributeCounts out;for(const auto& child:v.children)out.push_back({dict_entry_key(child),child});return out;
}
bool python_ge(const EventAttribute& a,const EventAttribute& b) {
  const bool an=integer(a)||boolean(a)||real(a),bn=integer(b)||boolean(b)||real(b);
  if(an&&bn) {
    if(!real(a)&&!real(b))return exact(a)>=exact(b);
    return number(a)>=number(b);
  }
  if(text(a)&&text(b))return a.value>=b.value;
  fail("TypeError","apply","'>=' not supported between instances of '"+core_type(a)+"' and '"+core_type(b)+"'");
}
bool variant_contains(const EventAttribute& variant,const EventAttribute& key) {
  if(collection(variant)) {
    if(variant.container==AttributeContainerKind::kContainer){for(const auto& child:variant.children)if(child.typed_key?scalar_equal(dict_entry_key(child),key):text(key)&&key.value==child.key)return true;return false;}
    for(const auto& child:variant.children)if(scalar_equal(child,key))return true;return false;
  }
  if(text(variant)) {
    if(!text(key))fail("TypeError","apply","'in <string>' requires string as left operand, not "+core_type(key));
    return variant.value.find(key.value)!=std::string::npos;
  }
  fail("TypeError","apply","argument of type '"+core_type(variant)+"' is not iterable");
}
struct StatisticalSelection { EventAttribute attribute,values; bool unchanged=false,from_cache=false; };
// Round DI: a list or tuple key of plain items (no dict, no set item) as the
// statistics filters group by it (probes di/k8-k15, dh/specs/a1.py): a str
// item is that column, any other item a literal named `literal`; the counts
// dict maps each group's first key to its second (to the group's count for one
// key), a later group replacing an earlier one.
bool plain_list_key(const EventAttribute& attr) {
  if((attr.container!=AttributeContainerKind::kList&&attr.container!=AttributeContainerKind::kTuple)||attr.children.empty())return false;
  return std::none_of(attr.children.begin(),attr.children.end(),[](const EventAttribute& item){return mapping(item)||detail::polars_lit::set_argument(item);});
}
std::string key_name(const EventAttribute& item){return text(item)?item.value:std::string("literal");}
[[noreturn]] void duplicate_key(const std::string& name,const std::string& node,const std::string& plan,const std::vector<std::string>& nodes) {
  fail("DuplicateError","apply","group_by keys contained duplicate output name '"+name+"'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+resolved(node,plan,nodes));
}
// The keys resolve in order against `frame`: a missing name fails at its
// place, a repeated output name there.
void resolve_list_keys(const EventTable& frame,const std::vector<EventAttribute>& items,const std::string& node,const std::string& plan,const std::vector<std::string>& nodes) {
  std::vector<std::string> names;
  for(const auto& item:items) {
    if(text(item)&&!index_of(frame,item.value))fail("ColumnNotFoundError","apply",column_prefix(frame,item.value)+resolved(node,plan,nodes));
    const auto name=key_name(item);
    if(std::find(names.begin(),names.end(),name)!=names.end())duplicate_key(name,node,plan,nodes);
    names.push_back(name);
  }
}
// One dict entry: the key and every value a group gave it (several when
// groups share a first key; the groups come in no fixed order).
struct ListEntry { EventAttribute key; std::vector<EventAttribute> values; };
bool python_key_equal(const EventAttribute& a,const EventAttribute& b) {
  // Each NaN is a key of its own (Polars hands out distinct float objects).
  const auto nan=[](const EventAttribute& v){return !null(v)&&!collection(v)&&real(v)&&std::isnan(number(v));};
  if(nan(a)||nan(b))return false;
  if(collection(a)||collection(b))return false;
  return scalar_equal(a,b);
}
// The groups of `rows` by the key items in their first places: (first row,
// count); a key of literals only keeps its group on an empty frame (row
// npos).
using ListGroups=std::vector<std::pair<std::size_t,std::size_t>>;
constexpr std::size_t kNoRow=static_cast<std::size_t>(-1);
ListGroups list_groups(const EventTable& frame,const std::vector<std::size_t>& rows,const std::vector<EventAttribute>& items) {
  std::vector<std::optional<std::size_t>> at;
  for(const auto& item:items)at.push_back(text(item)?index_of(frame,item.value):std::nullopt);
  if(rows.empty()&&std::none_of(at.begin(),at.end(),[](const auto& a){return a.has_value();}))return {{kNoRow,0}};
  ListGroups out;std::unordered_map<std::string,std::size_t> position;
  for(const auto row:rows) {
    std::string key;
    for(std::size_t i=0;i<at.size();++i)if(at[i]){
      // The per-case frame's `literal` column holds one List value.
      const auto& dtype=source_dtype(frame,*at[i]);
      const auto k=dtype=="List"?std::string("L"):group_key(cell(frame,row,*at[i]),dtype);key+=std::to_string(k.size())+":"+k;
    }
    auto [it,inserted]=position.emplace(key,out.size());if(inserted)out.push_back({row,0});
    ++out[it->second].second;
  }
  return out;
}
// The dict entries of the groups.
std::vector<ListEntry> list_entries(const EventTable& frame,const ListGroups& groups,const std::vector<EventAttribute>& items) {
  // A list or tuple literal comes back as a Python list.
  const auto value=[&](std::size_t i,std::size_t row){
    auto v=text(items[i])&&row!=kNoRow?clean_value(cell(frame,row,*index_of(frame,items[i].value))):clean_value(items[i]);
    if(v.container==AttributeContainerKind::kTuple)v.container=AttributeContainerKind::kList;
    return v;
  };
  std::vector<ListEntry> out;
  for(const auto& [row,count]:groups) {
    auto first=value(0,row);
    if(collection(first))fail("TypeError","apply","unhashable type: 'list'");
    auto second=items.size()==1?count_value(count):value(1,row);
    const auto found=std::find_if(out.begin(),out.end(),[&](const ListEntry& e){return python_key_equal(e.key,first);});
    if(found==out.end())out.push_back(ListEntry{std::move(first),{std::move(second)}});
    else found->values.push_back(std::move(second));
  }
  return out;
}
// The AGGREGATE a per-case count groups by [case, key list] (a List literal)
// as its plan prints it.
std::string aggregate_plan(const EventTable& source,std::size_t case_column,const EventAttribute& attr) {
  std::string out="AGGREGATE[maintain_order: false]\n  [";bool first=true;
  // Round DJ: a frame's own `literal` column is the List key's name, left out (probe dj/lit1).
  for(std::size_t i=0;i<source.columns.size();++i){if(i==case_column||source.columns[i]=="literal")continue;if(!first)out+=", ";first=false;out+="col("+quote(source.columns[i])+").first()";}
  std::vector<detail::polars_lit::Value> values;for(const auto& item:attr.children)values.push_back(detail::polars_lit::value_of(item,true));
  const bool nested=std::any_of(attr.children.begin(),attr.children.end(),[](const EventAttribute& v){return collection(v);});
  out+="] BY [col("+quote(source.columns[case_column])+"), "+detail::polars_lit::literal_list_display(nested?detail::polars_lit::nested_list_literal(values):detail::polars_lit::list_literal(values))+"]\n  FROM\n  "+frame_plan(source);
  return out;
}
// Round DI: df[key list] on the collected counts frame (width keys + 1,
// `height` rows), as Polars 1.44.1 indexes a DataFrame by a list (probes
// di/k9-k11); a frame always comes back, which has no to_list.
[[noreturn]] void frame_list_index(const EventAttribute& attr,std::size_t height,const std::function<std::string()>& cell_type) {
  const auto& items=attr.children;
  const auto width=items.size()+1;const auto& first=items.front();
  if(boolean(first)&&!collection(first)&&!null(first))
    fail("ValueError","apply","expected "+std::to_string(width)+" values when selecting columns by boolean mask, got "+std::to_string(items.size()));
  // A pair (row, name) selects one cell: on an empty frame nothing is read,
  // so pl.col(key) fails next; else the cell, which has no to_list (probe
  // di/k16).
  if(attr.container==AttributeContainerKind::kTuple&&items.size()==2&&!text(first)) {
    if(height==0){(void)col_selector_unmodelled(attr);throw std::invalid_argument("Native Polars attribute counts: a tuple key selector");}
    if(!integer(first)||collection(first)){
      if(null(first)||real(first))fail("TypeError","apply","cannot select elements using key of type '"+python_type(first)+"': "+detail::polars_lit::object_repr(detail::polars_lit::value_of(first,true)));
      throw std::invalid_argument("Native Polars attribute counts: a tuple key selector");
    }
    const auto i=exact(first);
    if(i>TokenInteger(std::numeric_limits<std::int64_t>::max())||i<TokenInteger(std::numeric_limits<std::int64_t>::min()))fail("OverflowError","apply","Python int too large to convert to C long");
    const auto n=static_cast<std::int64_t>(i);const auto h=static_cast<std::int64_t>(height);
    if(n<-h||n>=h)fail("IndexError","apply","index "+i.decimal()+" is out of bounds for sequence of length "+std::to_string(height));
    fail("AttributeError","apply","'"+cell_type()+"' object has no attribute 'to_list'");
  }
  if(text(first)) {
    for(const auto& item:items)if(!text(item))fail("TypeError","apply",null(item)?"'None' is not an instance of 'str'":"'"+pyo3_type(item)+"' object is not an instance of 'str'");
    fail("AttributeError","apply","'DataFrame' object has no attribute 'to_list'");
  }
  if(integer(first)&&!collection(first)&&!null(first)) {
    const auto i=exact(first);
    if(i>TokenInteger(std::numeric_limits<std::int64_t>::max())||i<TokenInteger(std::numeric_limits<std::int64_t>::min()))fail("OverflowError","apply","Python int too large to convert to C long");
    const auto n=static_cast<std::int64_t>(i);
    if(items.size()>=2) {
      // Rows by position mixed with names: the position is checked against
      // the width, then the name fails as an index.
      if(n<-static_cast<std::int64_t>(width)||n>=static_cast<std::int64_t>(width))fail("IndexError","apply","index "+i.decimal()+" is out of bounds for sequence of length "+std::to_string(width));
      fail("TypeError","apply","'"+pyo3_type(items[1])+"' object cannot be interpreted as an integer");
    }
    if(n>=(std::int64_t{1}<<32))fail("ValueError","apply","index positions should be smaller than 2^32");
    if(n<=-(std::int64_t{1}<<32))fail("ValueError","apply","index positions should be greater than or equal to -2^32");
    const auto h=static_cast<std::int64_t>(height);
    if(n>=0){if(n>=h)fail("OutOfBoundsError","apply","gather indices are out of bounds");}
    else if(n+h<0)fail("InvalidOperationError","apply","conversion from `i64` to `u32` failed in column 'literal' for 1 out of 1 values: ["+std::to_string(n+h)+"]\n\nThis error occurred in the following expression:\n\t.when([(col(\"\")) < (0)]).then([("+std::to_string(h)+") + (col(\"\"))]).otherwise(col(\"\")).strict_cast(UInt32)\n");
    fail("AttributeError","apply","'DataFrame' object has no attribute 'to_list'");
  }
  fail("TypeError","apply","cannot select columns using Sequence with elements of type '"+python_type(first)+"'");
}
void check_head(const EventAttribute& maximum) {
  if(null(maximum))return;
  if((text(maximum)||collection(maximum))&&truth(maximum))fail("TypeError","apply","'<' not supported between instances of '"+core_type(maximum)+"' and 'int'");
  if(!integer(maximum)&&!boolean(maximum))fail("TypeError","apply","'"+core_type(maximum)+"' object cannot be interpreted as an integer");
  const auto n=exact(maximum);
  if(n<0)fail("ValueError","apply","negative slice lengths ("+n.decimal()+") are invalid for LazyFrame");
  if(n>TokenInteger(std::numeric_limits<std::int64_t>::max()))fail("OverflowError","apply","Python int too large to convert to C long");
  if(n>TokenInteger(std::numeric_limits<std::uint32_t>::max()))fail("OverflowError","apply","number too large to fit in target type");
}
// Round DM: on an eager frame filter_df_keeping_spno_activities calls
// DataFrame.head(n) on the sorted counts (after the group_by ran) before the
// missing collect(): Python compares n with 0 first (a value that is no
// number fails it, None too), a float fails the integer conversion unless a
// negative one keeps no row, an int past the UInt64 range overflows (probe
// dm/sp1.py; as polars_case_filter's eager_head).
std::size_t group_height(const EventTable& source,const EventAttribute& attr) {
  if(source.rows.empty())return 0;
  std::vector<std::size_t> columns;
  if(text(attr)){if(const auto at=index_of(source,attr.value))columns.push_back(*at);}
  else for(const auto& item:attr.children)if(text(item))if(const auto at=index_of(source,item.value))columns.push_back(*at);
  if(columns.empty())return 1;
  std::unordered_set<std::string> seen;
  for(const auto& row:source.rows){std::string key;for(const auto c:columns){const auto& cell=row[c];key+=(!cell||cell->is_null?std::string("\x01"):"v"+cell->value)+"\x02";}seen.insert(key);}
  return seen.size();
}
[[noreturn]] void eager_collect(const EventTable& source,const PolarsAttributesFilterCall& call,const EventAttribute& attr) {
  if(call.operation==Op::kTopActivities) {
    const auto n=call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt});
    if(!integer(n)&&!boolean(n)&&!real(n))fail("TypeError","apply","'<' not supported between instances of '"+(null(n)?std::string("NoneType"):core_type(n))+"' and 'int'");
    if(real(n)) {
      const auto value=number(n);
      if(!(value<0&&static_cast<double>(group_height(source,attr))+value<=0))fail("TypeError","apply","'float' object cannot be interpreted as an integer");
    } else if(integer(n)&&TokenInteger(std::numeric_limits<std::uint64_t>::max())<exact(n))fail("OverflowError","apply","int too big to convert");
  }
  fail("AttributeError","apply","'DataFrame' object has no attribute 'collect'");
}
// Per case, group_by([case, key list]) builds the list's Series (a List
// literal) and keeps each case's first row: the case column, the literal,
// then the other columns (no rows here).
EventTable once_frame(const EventTable& source,const EventAttribute& case_key,const EventAttribute& attr,std::size_t& case_column) {
  if(!text(case_key))throw std::invalid_argument("Native Polars per-case counts over a key list need a str case key");
  if(const auto error=detail::polars_lit::argument_literal_fault(attr))fail(error->type,"apply",error->message);
  const auto at=index_of(source,case_key.value);
  if(!at)fail("ColumnNotFoundError","apply",column_prefix(source,case_key.value)+resolved("'group_by'",frame_plan(source),{"'group_by'","'group_by'"}));
  case_column=*at;
  // A str item `literal` reads the List literal column (the key list).
  // Round DJ: a frame's own `literal` column is that group key's name, so
  // the aggregation leaves it out; an empty frame has no groups (probe
  // dj/lit1).
  EventTable frame=source;frame.rows.clear();frame.columns={source.columns[*at],"literal"};frame.dtypes={source.dtypes[*at],"List"};
  for(std::size_t i=0;i<source.columns.size();++i)if(i!=*at&&source.columns[i]!="literal"){frame.columns.push_back(source.columns[i]);frame.dtypes.push_back(source.dtypes[i]);}
  return frame;
}
StatisticalSelection list_key_stats(const EventTable& source,const PolarsAttributesFilterCall& call,const EventAttribute& attr,bool eager) {
  const auto op=call.operation;const auto& options=call.options;const auto& items=attr.children;
  const bool once=op==Op::kRelative&&options.keep_once_per_case&&truth(*options.keep_once_per_case);
  StatisticalSelection selection;selection.attribute=attr;selection.values.container=AttributeContainerKind::kList;
  const auto sequence=[](const EventAttribute& v){return v.container==AttributeContainerKind::kList||v.container==AttributeContainerKind::kTuple;};
  std::vector<std::size_t> rows;
  EventTable frame;
  if(!once) {
    // Each item that is no str is a literal built with the plan; a list or
    // tuple item builds its Series.
    for(const auto& item:items)if(sequence(item))if(const auto error=detail::polars_lit::argument_literal_fault(item))fail(error->type,"apply",error->message);
    if(op==Op::kTopActivities&&!eager)check_head(call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt}));
    const bool top=op==Op::kTopActivities&&!eager;
    resolve_list_keys(source,items,top?"'slice'":"'group_by'",frame_plan(source),top?std::vector<std::string>{"'group_by'","'select'","'slice'"}:std::vector<std::string>{"'group_by'"});
    if(eager)eager_collect(source,call,attr);
    for(std::size_t i=0;i<source.size();++i)rows.push_back(i);
    frame=source;
  } else {
    // Per case: group_by([case, key list]) builds the list's Series (a List
    // literal), keeps each case's first row, then groups those by the list.
    std::size_t at=0;
    frame=once_frame(source,options.case_id_key,attr,at);
    const auto case_column=std::optional<std::size_t>{at};
    const auto own=[&](std::size_t i){return i!=*case_column&&source.columns[i]!="literal";};
    // Round DN: on an eager frame the per-case group_by ran, so the second
    // reads its frame (t9 probes, relative occurrence).
    resolve_list_keys(frame,items,"'group_by'",eager?frame_plan(frame):aggregate_plan(source,*case_column,attr),{"'group_by'"});
    if(eager)eager_collect(source,call,attr);
    // The first row of each case (a null case is a group too), reindexed to
    // the aggregated columns.
    frame.rows.clear();std::unordered_set<std::string> seen;
    const auto case_dtype=source_dtype(source,*case_column);
    for(std::size_t i=0;i<source.size();++i) {
      if(!seen.insert(group_key(cell(source,i,*case_column),case_dtype)).second)continue;
      auto listed=attr;listed.container=AttributeContainerKind::kList;
      std::vector<std::optional<EventAttribute>> row{source.rows[i][*case_column],listed};
      for(std::size_t c=0;c<source.columns.size();++c)if(own(c))row.push_back(source.rows[i][c]);
      frame.rows.push_back(std::move(row));
    }
    for(std::size_t i=0;i<frame.size();++i)rows.push_back(i);
  }
  const auto groups=list_groups(frame,rows,items);
  if(op==Op::kTopActivities) {
    // The counts frame holds one row per group, cut by head(n).
    const auto maximum=call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt});
    std::size_t height=groups.size();
    if(!null(maximum)&&exact(maximum)<TokenInteger(height))height=static_cast<std::size_t>(static_cast<std::int64_t>(exact(maximum)));
    // A (row, name) pair reads one cell of that column: its Python type,
    // when every group agrees.
    const auto cell_type=[&]{
      const auto& name=items[1];
      if(!text(name))throw std::invalid_argument("Native Polars attribute counts: a tuple key selector");
      std::optional<std::string> type;
      for(const auto& [row,count]:groups) {
        const auto v=row==kNoRow?nil():cell(frame,row,*index_of(frame,name.value));
        const auto t=core_type(v);
        if(type&&*type!=t)throw std::invalid_argument("Native Polars attribute counts: a tuple key cell of mixed types");
        type=t;
      }
      return type.value_or("NoneType");
    };
    frame_list_index(attr,height,cell_type);
  }
  const auto entries=list_entries(frame,groups,items);
  EventAttribute threshold;
  if(op==Op::kRelative) {
    const bool case_denominator=!options.keep_once_per_case||truth(*options.keep_once_per_case);
    const std::size_t denominator=case_denominator?distinct_case_count(source,options.case_id_key):source.size();
    if(entries.empty())return selection;
    const auto& stake=*call.stake;
    if(null(stake)||date(stake)||mapping(stake)||stake.container==AttributeContainerKind::kSet||stake.container==AttributeContainerKind::kFrozenSet)fail("TypeError","apply","unsupported operand type(s) for *: '"+core_type(stake)+"' and 'int'");
    // The stake times the denominator: a str repeats, an int stays an int.
    if(text(stake)){std::string repeated;for(std::size_t i=0;i<denominator;++i)repeated+=stake.value;threshold=EventAttribute{"",repeated};}
    else if(collection(stake)){
      if(std::any_of(entries.begin(),entries.end(),[](const ListEntry& e){return std::any_of(e.values.begin(),e.values.end(),[](const EventAttribute& v){return collection(v);});}))
        throw std::invalid_argument("Native Polars relative occurrence over a key list: a list against a repeated list stake");
      threshold=stake;
    }
    else if(integer(stake)||boolean(stake))threshold=EventAttribute{"",(exact(stake)*TokenInteger(static_cast<std::int64_t>(denominator))).decimal(),AttributeKind::kInt};
    else {threshold=EventAttribute{"",real_text(number(stake)*static_cast<double>(denominator)),AttributeKind::kFloat};threshold.typed_value=number(stake)*static_cast<double>(denominator);}
  } else threshold=*call.threshold;
  // Each entry against the threshold: the dict holds one value per key, so a
  // key whose groups compare differently is outside the model; so are two
  // different errors (the first in dict order is raised).
  std::vector<std::string> errors;
  for(const auto& entry:entries) {
    std::optional<bool> admitted;std::optional<std::string> error;
    for(const auto& value:entry.values) {
      std::optional<bool> a;std::optional<std::string> e;
      try{a=python_ge(value,threshold);}catch(const PolarsAttributesFilterError& x){e=x.type+"\n"+x.message;}
      if((admitted||error)&&(a!=admitted||e!=error))throw std::invalid_argument("Native Polars attribute counts on a key list: groups sharing a first key compare differently");
      admitted=a;error=e;
    }
    if(error){if(std::find(errors.begin(),errors.end(),*error)==errors.end())errors.push_back(*error);continue;}
    bool keep=*admitted;
    if(!keep&&call.most_common_variant&&!null(*call.most_common_variant))keep=variant_contains(*call.most_common_variant,entry.key);
    if(keep)selection.values.children.push_back(entry.key);
  }
  if(errors.size()>1)throw std::invalid_argument("Native Polars attribute counts on a key list: several comparison errors in dict order");
  if(errors.size()==1){const auto cut=errors.front().find('\n');fail(errors.front().substr(0,cut),"apply",errors.front().substr(cut+1));}
  selection.unchanged=op==Op::kThreshold&&selection.values.children.size()==entries.size();
  return selection;
}
// Round DI: pl.col(key list) as the statistics filters select by it: an item
// that is no str fails pl.col; one name is that column; several names expand
// the predicate (refused by predicate()).
EventAttribute list_selector(const EventAttribute& attr) {
  (void)col_selector_unmodelled(attr);
  const auto names=distinct_names(attr);
  if(names.children.size()==1)return EventAttribute{"",names.children.front().value};
  return names;
}
StatisticalSelection stats(const EventTable& source,const PolarsAttributesFilterCall& call,bool eager) {
  const auto op=call.operation;const auto& options=call.options;const auto attr=op==Op::kRelative?options.attribute_key:options.activity_key;
  StatisticalSelection selection;selection.attribute=attr;selection.values.container=AttributeContainerKind::kList;
  PolarsAttributeCounts counts;
  const bool explicit_cache=op==Op::kThreshold&&call.count_cache&&!(std::holds_alternative<EventAttribute>(*call.count_cache)&&null(std::get<EventAttribute>(*call.count_cache)));
  CountColumn schema;
  if(!explicit_cache) {
    // Round DQ: per case, group_by([case, attribute]) builds both keys in
    // order (a dict's struct, a list's Series, a scalar's pl.lit), so two
    // keys that are no str repeat the name `literal` as the group_by
    // resolves, before the counts or the denominator read anything (fresh
    // CK bank 2026121001 case 608, probes dq/tq4 and dq/tq5). A dict case
    // key whose struct literal fails fails first, whatever the attribute.
    if(op==Op::kRelative&&options.keep_once_per_case&&truth(*options.keep_once_per_case)&&mapping(options.case_id_key))
      if(const auto error=detail::polars_lit::dict_literal_error(options.case_id_key))fail("TypeError","apply",*error);
    if(op==Op::kRelative&&options.keep_once_per_case&&truth(*options.keep_once_per_case)&&!text(options.case_id_key)&&!text(attr)&&
       !mapping(attr)&&!detail::polars_lit::set_argument(attr)&&!detail::polars_lit::set_argument(options.case_id_key)) {
      const auto built=[](const EventAttribute& key){
        if(mapping(key))if(const auto error=detail::polars_lit::dict_literal_error(key))fail("TypeError","apply",*error);
        if(key.container==AttributeContainerKind::kList||key.container==AttributeContainerKind::kTuple)
          if(const auto error=detail::polars_lit::argument_literal_error(key))fail("TypeError","apply",*error);
        if(detail::polars_lit::scalar_too_large(key))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
      };
      built(options.case_id_key);built(attr);
      fail("DuplicateError","apply","group_by keys contained duplicate output name 'literal'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+
           resolved("'group_by'",frame_plan(source),eager?std::vector<std::string>{"'group_by'"}:std::vector<std::string>{"'group_by'","'group_by'"}));
    }
    // Round DP: per case, group_by([case, dict]) builds the case key's
    // literal first, a set refused there; on an eager frame the group_by
    // runs with the dict's struct literal, so a missing case column fails
    // by name and a literal case key repeats the name `literal`, before the
    // dict is refused (probe dp/tp3).
    if(mapping(attr)&&op==Op::kRelative&&options.keep_once_per_case&&truth(*options.keep_once_per_case)) {
      const auto& key=options.case_id_key;
      if(detail::polars_lit::set_argument(key))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
      // Round DQ: lazily too the group_by builds the case key's literal (a
      // dict's struct, a list's Series), then the dict's struct literal,
      // which a key that is not a str refuses (probe dq/q2).
      if(mapping(key))if(const auto error=detail::polars_lit::dict_literal_error(key))fail("TypeError","apply",*error);
      if(key.container==AttributeContainerKind::kList||key.container==AttributeContainerKind::kTuple)
        if(const auto error=detail::polars_lit::argument_literal_error(key))fail("TypeError","apply",*error);
      if(detail::polars_lit::scalar_too_large(key))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
      if(const auto error=detail::polars_lit::dict_literal_error(attr))fail("TypeError","apply",*error);
      if(eager) {
        const std::vector<std::string> groupnodes{"'group_by'","'group_by'"};
        if(text(key)&&!index_of(source,key.value))fail("ColumnNotFoundError","apply",column_prefix(source,key.value)+resolved("'group_by'",frame_plan(source),groupnodes));
        if(!text(key))fail("DuplicateError","apply","group_by keys contained duplicate output name 'literal'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+resolved("'group_by'",frame_plan(source),groupnodes));
      }
    }
    // Round CM: group_by refuses a dict key while the plan is built.
    dict_argument(attr);
    // Round DG: group_by builds an int key as pl.lit, which refuses one past
    // the Int128 range (probe big-pltblcj).
    if(detail::polars_lit::scalar_too_large(attr))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
    auto countoptions=options;
    if(op!=Op::kRelative)countoptions.keep_once_per_case.reset();
    // Round DB: group_by builds each item of a key list that is no str as a
    // literal, so a set item is refused while the plan is built, before
    // head(n) checks its bound (probe set-pltblck-2 case 13).
    if((attr.container==AttributeContainerKind::kList||attr.container==AttributeContainerKind::kTuple)&&!(countoptions.keep_once_per_case&&truth(*countoptions.keep_once_per_case)))
      for(const auto& item:attr.children){if(mapping(item))break;if(detail::polars_lit::set_argument(item))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
        if(detail::polars_lit::scalar_too_large(item))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);}
    // Round DH: a set's items are built the same way, in the set's order (a
    // tuple item builds its Series; probe dh/a2).
    if(detail::polars_lit::set_argument(attr)&&!(countoptions.keep_once_per_case&&truth(*countoptions.keep_once_per_case)))
      for(const auto& item:attr.children){
        if(detail::polars_lit::set_argument(item))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
        if(item.container==AttributeContainerKind::kList||item.container==AttributeContainerKind::kTuple)
          if(const auto error=detail::polars_lit::argument_literal_fault(item))fail(error->type,"apply",error->message);
        if(detail::polars_lit::scalar_too_large(item))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
      }
    // Round CM: a key list holding a dict (black-box): a leading dict is
    // unhashable; after a name, the dict groups as a struct literal whose
    // value meets the threshold; df[list] names a dict item.
    const bool dict_items=(attr.container==AttributeContainerKind::kList||attr.container==AttributeContainerKind::kTuple)&&
        std::any_of(attr.children.begin(),attr.children.end(),[](const EventAttribute& v){return mapping(v);});
    // Round CP: head(n) is built (and checks n) before the collected
    // frame is indexed by the list (CK bank 2026111590 case 191).
    if(dict_items&&op==Op::kTopActivities&&!eager) {
      const auto maximum=call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt});
      if(!null(maximum)) {
        // Round DB: head(n) compares a truthy str or container with 0 first; an
        // empty one fails the integer conversion.
        if((text(maximum)||collection(maximum))&&truth(maximum))fail("TypeError","apply","'<' not supported between instances of '"+core_type(maximum)+"' and 'int'");
        if(!integer(maximum)&&!boolean(maximum))fail("TypeError","apply","'"+core_type(maximum)+"' object cannot be interpreted as an integer");
        const auto n=exact(maximum);
        if(n<0)fail("ValueError","apply","negative slice lengths ("+n.decimal()+") are invalid for LazyFrame");
        // Round DG: Python converts n to a C long, then Polars to its u32 index (probe dg/h1).
        if(n>TokenInteger(std::numeric_limits<std::int64_t>::max()))fail("OverflowError","apply","Python int too large to convert to C long");
        if(n>TokenInteger(std::numeric_limits<std::uint32_t>::max()))fail("OverflowError","apply","number too large to fit in target type");
      }
    }
    if(dict_items&&op==Op::kTopActivities&&!eager)
      fail("TypeError","apply",mapping(attr.children.front())?"cannot select columns using Sequence with elements of type 'dict'":"'dict' object is not an instance of 'str'");
    // Round DN: per case, several items holding a dict build the key list's
    // Series for group_by([case, list]), whose frame the counts then group
    // by each item (a second literal repeating `literal`; probe dn/a1).
    if(dict_items&&op==Op::kRelative&&attr.children.size()>=2&&countoptions.keep_once_per_case&&truth(*countoptions.keep_once_per_case)) {
      std::size_t at=0;
      const auto frame=once_frame(source,countoptions.case_id_key,attr,at);
      resolve_list_keys(frame,attr.children,"'group_by'",eager?frame_plan(frame):aggregate_plan(source,at,attr),{"'group_by'"});
      if(eager)eager_collect(source,call,attr);
      throw std::invalid_argument("Native Polars per-case counts over a key list holding a dict are outside the modelled domain");
    }
    if(dict_items&&op!=Op::kTopActivities&&!mapping(attr.children.front())&&!(countoptions.keep_once_per_case&&truth(*countoptions.keep_once_per_case))) {
      // Round DN: the items resolve in order, a second literal repeating the
      // name `literal` (probe dn/a1).
      for(const auto& item:attr.children)if(mapping(item))if(const auto error=detail::polars_lit::dict_literal_error(item))fail("TypeError","apply",*error);
      resolve_pair_keys(source,attr.children,{"'group_by'"});
      if(eager)eager_collect(source,call,attr);
      if(op==Op::kRelative) {
        // Round CR: the denominator, then the stake times it, then each
        // count against that threshold; no count leaves pl.col(attribute)
        // to fail (fresh CK bank 2026111631 cases 167 and 344).
        const bool case_denominator=!options.keep_once_per_case||truth(*options.keep_once_per_case);
        if(case_denominator)(void)distinct_case_count(source,options.case_id_key);
        if(source.rows.empty())return selection;
        const auto& stake=*call.stake;
        if(null(stake)||date(stake)||mapping(stake)||stake.container==AttributeContainerKind::kSet||stake.container==AttributeContainerKind::kFrozenSet)
          fail("TypeError","apply","unsupported operand type(s) for *: '"+core_type(stake)+"' and 'int'");
        const std::string product=text(stake)?"str":collection(stake)?core_type(stake):real(stake)?"float":"int";
        fail("TypeError","apply","'>=' not supported between instances of 'dict' and '"+product+"'");
      }
      if(!source.rows.empty())
        fail("TypeError","apply","'>=' not supported between instances of 'dict' and '"+core_type(*call.threshold)+"'");
      // Round DD: no count meets the threshold on an empty frame, so the
      // frame comes back as given (fresh CK bank 2026112701 case 237).
      if(op==Op::kThreshold){selection.unchanged=true;return selection;}
    }
    // Round DI: a list or tuple key of plain items (probe dh/specs/a1.py).
    if(!dict_items&&plain_list_key(attr))return list_key_stats(source,call,attr,eager);
    if(op==Op::kTopActivities) {
      // Round DB: group_by(set) takes the set's items as keys; head(n) checks
      // its bound while the plan is built, the slice resolves the columns,
      // then the collected frame refuses a set as a column selector.
      // Round DM: on an eager frame the group_by resolves the keys (its own
      // plan over the frame) before head(n) and the missing collect().
      if(detail::polars_lit::set_argument(attr)) {
        // Round DC: group_by builds each item that is no str as a literal
        // first: a nested set is refused, a tuple builds its Series.
        for(const auto& item:attr.children) {
          if(detail::polars_lit::set_argument(item))fail("TypeError","apply",detail::polars_lit::kSetLiteralError);
          if(item.container==AttributeContainerKind::kList||item.container==AttributeContainerKind::kTuple)
            if(const auto error=detail::polars_lit::argument_literal_fault(item))fail(error->type,"apply",error->message);
          if(detail::polars_lit::scalar_too_large(item))fail("InvalidOperationError","apply",detail::polars_lit::kIntegerTooLarge);
        }
        const auto maximum=call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt});
        if(!null(maximum)&&!eager) {
          if((text(maximum)||collection(maximum))&&truth(maximum))fail("TypeError","apply","'<' not supported between instances of '"+core_type(maximum)+"' and 'int'");
          if(!integer(maximum)&&!boolean(maximum))fail("TypeError","apply","'"+core_type(maximum)+"' object cannot be interpreted as an integer");
          const auto n=exact(maximum);
          if(n<0)fail("ValueError","apply","negative slice lengths ("+n.decimal()+") are invalid for LazyFrame");
        }
        // The keys resolve in order (probe dc/gb1): a missing name fails at
        // its place, a second item that is no str repeats the name `literal`
        // (CI set probe case 265).
        std::size_t literals=0;
        const auto nodes=eager?std::vector<std::string>{"'group_by'"}:std::vector<std::string>{"'group_by'","'select'","'slice'"};
        const std::string node=eager?"'group_by'":"'slice'";
        for(const auto& item:attr.children) {
          if(text(item)){if(!index_of(source,item.value))fail("ColumnNotFoundError","apply",column_prefix(source,item.value)+resolved(node,frame_plan(source),nodes));continue;}
          if(++literals==2)fail("DuplicateError","apply","group_by keys contained duplicate output name 'literal'. It's possible that multiple expressions are returning the same default column name. If this is the case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names."+resolved(node,frame_plan(source),nodes));
        }
        if(eager)eager_collect(source,call,attr);
        fail("TypeError","apply",detail::polars_lit::set_selector_error(attr));
      }
      if(collection(attr)) {if(eager)eager_collect(source,call,attr);fail("AttributeError","apply","'DataFrame' object has no attribute 'to_list'");}
      if(text(attr)&&!index_of(source,attr.value))fail("ColumnNotFoundError","apply",column_prefix(source,attr.value)+resolved(eager?"'group_by'":"'slice'",frame_plan(source),eager?std::vector<std::string>{"'group_by'"}:std::vector<std::string>{"'group_by'","'select'","'slice'"}));
      if(eager)eager_collect(source,call,attr);
      if(null(attr))fail("TypeError","apply","cannot select columns using key of type 'NoneType': None");
      if(integer(attr)) {
        // Round DG: the literal key's one group, unless head(0) or an empty
        // frame leaves none (probe big-pltblck case 52).
        const auto mx=call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt});
        const bool empty=source.rows.empty()||(!null(mx)&&(integer(mx)||boolean(mx))&&exact(mx)==TokenInteger(0));
        fail("IndexError","apply","index "+exact(attr).decimal()+" is out of bounds for DataFrame of height "+(empty?"0":"1"));
      }
    }
    schema=counts_schema(source,attr,countoptions,op==Op::kRelative,false,eager);
    if(eager)eager_collect(source,call,attr);
    // Round DB: grouped by several set items, the counts pair each group's
    // first key with its second, which the threshold compares; then
    // pl.col(set) checks its items (probe set-pltblck-2 case 201).
    if(op==Op::kRelative&&detail::polars_lit::set_argument(attr)&&attr.children.size()>=2) {
      const bool case_denominator=!options.keep_once_per_case||truth(*options.keep_once_per_case);
      if(case_denominator)(void)distinct_case_count(source,options.case_id_key);
      if(!source.rows.empty()) {
        const auto& stake=*call.stake;
        if(null(stake)||date(stake)||mapping(stake)||detail::polars_lit::set_argument(stake))
          fail("TypeError","apply","unsupported operand type(s) for *: '"+core_type(stake)+"' and 'int'");
        // The stake times the denominator: a str or a sequence repeats.
        const std::string product=text(stake)?"str":collection(stake)?core_type(stake):real(stake)?"float":"int";
        const auto& second=attr.children[1];
        std::string paired;
        if(text(second)) {
          const auto at=*index_of(source,second.value);const auto dtype=source_dtype(source,at);
          if(std::any_of(source.rows.begin(),source.rows.end(),[&](const auto& row){return detail::polars_lit::null_cell(row[at]);}))throw std::invalid_argument("Native Polars relative occurrence on several set keys: null paired values");
          if(dtype.starts_with("String")||dtype.starts_with("Categorical")||dtype.starts_with("Enum"))paired="str";
          else if(dtype.starts_with("Int")||dtype.starts_with("UInt"))paired="int";
          else if(dtype.starts_with("Float"))paired="float";
          else if(dtype=="Boolean")paired="bool";
          // Round DC: a temporal column pairs Python datetimes (probe
          // set-pltblci-3 case 191).
          else if(dtype.starts_with("Datetime"))paired="datetime.datetime";
          else if(dtype=="Date")paired="datetime.date";
          else throw std::invalid_argument("Native Polars relative occurrence on several set keys: the paired dtype");
        } else if(null(second))paired="NoneType";
        else if(collection(second))paired="list";
        else if(boolean(second))paired="bool";
        else if(integer(second))paired="int";
        else if(real(second))paired="float";
        else throw std::invalid_argument("Native Polars relative occurrence on several set keys: the paired literal");
        const auto number_type=[](const std::string& t){return t=="int"||t=="float"||t=="bool";};
        if(paired=="list"&&product=="list")throw std::invalid_argument("Native Polars relative occurrence on several set keys: list against list");
        if(!(number_type(paired)&&number_type(product))&&!(paired=="str"&&product=="str"))
          fail("TypeError","apply","'>=' not supported between instances of '"+paired+"' and '"+product+"'");
      }
      col_selector(attr);
      throw std::invalid_argument("Native Polars relative occurrence selects one set key only");
    }
    counts=counts_from(source,schema);
  } else {counts=cache_counts(*call.count_cache);selection.from_cache=true;}
  if(op==Op::kTopActivities) {
    const auto maximum=call.maximum.value_or(EventAttribute{"","25",AttributeKind::kInt});
    if(!null(maximum)) {
      // Round DB: head(n) compares a truthy str or container with 0 first; an
      // empty one fails the integer conversion.
      if((text(maximum)||collection(maximum))&&truth(maximum))fail("TypeError","apply","'<' not supported between instances of '"+core_type(maximum)+"' and 'int'");
      if(!integer(maximum)&&!boolean(maximum))fail("TypeError","apply","'"+core_type(maximum)+"' object cannot be interpreted as an integer");
      const auto n=exact(maximum);
      if(n<0)fail("ValueError","apply","negative slice lengths ("+n.decimal()+") are invalid for LazyFrame");
      // Round DG: Python converts n to a C long, then Polars to its u32 index (probe dg/h1).
        if(n>TokenInteger(std::numeric_limits<std::int64_t>::max()))fail("OverflowError","apply","Python int too large to convert to C long");
        if(n>TokenInteger(std::numeric_limits<std::uint32_t>::max()))fail("OverflowError","apply","number too large to fit in target type");
      std::stable_sort(counts.begin(),counts.end(),[](const auto& a,const auto& b){return exact(a.count)>exact(b.count);});
      if(n<TokenInteger(counts.size()))counts.resize(static_cast<std::size_t>(n));
    }
    for(const auto& c:counts)selection.values.children.push_back(c.value);
    // Public helper bypasses the predicate if all source activities survive.
    const auto original=counts_from(source,schema);selection.unchanged=counts.size()==original.size();return selection;
  }
  EventAttribute threshold;
  if(op==Op::kRelative) {
    const auto& stake=*call.stake;std::size_t denominator=0;
    const bool case_denominator=!options.keep_once_per_case||truth(*options.keep_once_per_case);
    denominator=case_denominator?distinct_case_count(source,options.case_id_key):source.size();
    // The stake multiplies the denominator once per counted value.
    if(counts.empty())return selection;
    // Round CJ: a dict (or set) stake cannot multiply either.
    if(null(stake)||date(stake)||mapping(stake)||stake.container==AttributeContainerKind::kSet||stake.container==AttributeContainerKind::kFrozenSet)fail("TypeError","apply","unsupported operand type(s) for *: '"+core_type(stake)+"' and 'int'");
    if(text(stake)||collection(stake))threshold=stake;
    else {threshold=EventAttribute{"",real_text(number(stake)*static_cast<double>(denominator)),AttributeKind::kFloat};threshold.typed_value=number(stake)*static_cast<double>(denominator);}
  } else threshold=*call.threshold;
  for(const auto& item:counts) {
    const bool admitted=python_ge(item.count,threshold);
    const bool variant=!admitted&&call.most_common_variant&&!null(*call.most_common_variant)&&variant_contains(*call.most_common_variant,item.value);
    if(admitted||variant)selection.values.children.push_back(item.value);
  }
  selection.unchanged=op==Op::kThreshold&&selection.values.children.size()==counts.size();return selection;
}
EventTable stats_output(const EventTable& source,const PolarsAttributesFilterCall& call,const StatisticalSelection& selection,bool eager) {
  if(selection.unchanged)return source;
  auto filtering=call;filtering.operation=Op::kEvents;filtering.values=selection.values;
  // Round DI: pl.col(key list): one name is that column, several expand the
  // predicate, which the filter refuses as ambiguous.
  if(plain_list_key(selection.attribute)) {
    filtering.options.attribute_key=list_selector(selection.attribute);
    // Round DJ: pl.col(names) finds each name in the frame first, in list
    // order, before it expands (probes dj/k8, dj/lit2).
    for(const auto& name:distinct_names(selection.attribute).children)
      if(!index_of(source,name.value))fail("ColumnNotFoundError",phase(eager),quote(name.value)+" not found"+(eager?std::string{}:resolved("THIS_NODE",frame_plan(source))));
  } else {
    if(call.operation==Op::kRelative)col_selector(selection.attribute);
    filtering.options.attribute_key=col_key(selection.attribute,source.columns);
  }
  if(call.operation!=Op::kRelative)filtering.options.positive=EventAttribute{"","true",AttributeKind::kBoolean};
  return select_rows(source,matching(source,predicate(source,filtering,eager,selection.from_cache?nullptr:&selection.values.children.get())));
}
EventTable metadata_table(const LazyEventTable& source) {
  EventTable out;out.columns=source.columns();out.dtypes=source.dtypes();out.categorical_dtypes=source.categorical_dtypes();out.attributes=source.attributes();out.metadata=source.metadata();return out;
}
LazyEventTable deferred(const LazyEventTable& source,std::function<EventTable(const EventTable&)> transform,const std::optional<EventTable>& output={}) {
  return LazyEventTable(output?output->columns:source.columns(),[source,transform=std::move(transform)](const auto& consume){const auto table=transform(source.materialize());for(const auto& row:table.rows)consume(row);},source.attributes(),source.metadata(),std::nullopt,output?output->dtypes:source.dtypes(),std::nullopt,output?output->categorical_dtypes:source.categorical_dtypes());
}
}  // namespace

PolarsAttributesFilterResult invoke_polars_attributes_filter(const EventTable& source,const PolarsAttributesFilterCall& input) {
  try {
    source.validate();const auto call=prepare(input,source.columns,true);
    // Round DP: get_attribute_values' group_by refuses a dict key at once
    // (probe dp/tp3).
    if(call.operation==Op::kCounts)dict_argument(*call.attribute);
    if(call.operation==Op::kCounts){const auto schema=counts_schema(source,*call.attribute,call.options,false,true,true);(void)schema;fail("AttributeError","apply","'DataFrame' object has no attribute 'collect'");}
    if(statistics(call.operation)){const auto selected=stats(source,call,true);return stats_output(source,call,selected,true);}
    const auto query=predicate(source,call,true);return filtered(source,query);
  } catch (const PolarsAttributesFilterError& error) {
    // Round DL: an eager frame's diagnostics (polars_eager_diagnostic.hpp).
    throw PolarsAttributesFilterError(error.type, error.phase, detail::polars_eager_diagnostic(error.message));
  }
}
LazyPolarsAttributesFilterResult invoke_polars_attributes_filter(const LazyEventTable& source,const PolarsAttributesFilterCall& input) {
  const auto call=prepare(input,source.columns());const auto meta=metadata_table(source);meta.validate();
  if(call.operation==Op::kCounts) {
    dict_argument(*call.attribute);
    const auto schema=counts_schema(meta,*call.attribute,call.options,false,true);
    return counts_from(source.materialize(),schema);
  }
  if(statistics(call.operation)) {
    // Statistics is an actual apply-time scan, followed by a restartable lazy
    // predicate over the original source. Diagnostics keep the source kind.
    const auto materialized=source.materialize();const auto selected=stats(materialized,call,false);
    // pl.col(attribute) is built while apply runs, so a bad selector fails there.
    if(call.operation==Op::kRelative&&!selected.unchanged){if(plain_list_key(selected.attribute))(void)list_selector(selected.attribute);else col_selector(selected.attribute);}
    return deferred(source,[call,selected](const auto& table){return stats_output(table,call,selected,false);});
  }
  return deferred(source,[call](const auto& table){const auto query=predicate(table,call,false);return filtered(table,query);},case_projection(meta,call));
}

EventTable filter_polars_attributes(const EventTable& source, const EventAttribute& value, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kTraces;call.options=options;call.values=value;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes(const LazyEventTable& source, const EventAttribute& value, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kTraces;call.options=options;call.values=value;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_events(const EventTable& source, const EventAttribute& value, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kEvents;call.options=options;call.values=value;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_events(const LazyEventTable& source, const EventAttribute& value, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kEvents;call.options=options;call.values=value;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_numeric(const EventTable& source, const EventAttribute& lower, const EventAttribute& upper, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kNumericTraces;call.options=options;call.lower=lower;call.upper=upper;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_numeric(const LazyEventTable& source, const EventAttribute& lower, const EventAttribute& upper, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kNumericTraces;call.options=options;call.lower=lower;call.upper=upper;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_numeric_events(const EventTable& source, const EventAttribute& lower, const EventAttribute& upper, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kNumericEvents;call.options=options;call.lower=lower;call.upper=upper;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_numeric_events(const LazyEventTable& source, const EventAttribute& lower, const EventAttribute& upper, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kNumericEvents;call.options=options;call.lower=lower;call.upper=upper;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_on_values(const EventTable& source, const EventAttribute& value, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kOnValues;call.options=options;call.values=value;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_on_values(const LazyEventTable& source, const EventAttribute& value, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kOnValues;call.options=options;call.values=value;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_relative(const EventTable& source, const EventAttribute& stake, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kRelative;call.options=options;call.stake=stake;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_relative(const LazyEventTable& source, const EventAttribute& stake, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kRelative;call.options=options;call.stake=stake;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_top_activities(const EventTable& source, const EventAttribute& maximum, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kTopActivities;call.options=options;call.maximum=maximum;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_top_activities(const LazyEventTable& source, const EventAttribute& maximum, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kTopActivities;call.options=options;call.maximum=maximum;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

EventTable filter_polars_attributes_threshold(const EventTable& source, const EventAttribute& threshold, const PolarsAttributesFilterOptions& options, const std::optional<PolarsAttributeCountCache>& cache, const std::optional<EventAttribute>& variant) {
  PolarsAttributesFilterCall call;call.operation=Op::kThreshold;call.options=options;call.threshold=threshold;call.count_cache=cache;call.most_common_variant=variant;
  return std::get<EventTable>(invoke_polars_attributes_filter(source,call));
}

LazyEventTable filter_polars_attributes_threshold(const LazyEventTable& source, const EventAttribute& threshold, const PolarsAttributesFilterOptions& options, const std::optional<PolarsAttributeCountCache>& cache, const std::optional<EventAttribute>& variant) {
  PolarsAttributesFilterCall call;call.operation=Op::kThreshold;call.options=options;call.threshold=threshold;call.count_cache=cache;call.most_common_variant=variant;
  return std::get<LazyEventTable>(invoke_polars_attributes_filter(source,call));
}

PolarsAttributeCounts get_polars_attribute_values(const EventTable& source, const EventAttribute& attribute, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kCounts;call.options=options;call.attribute=attribute;
  return std::get<PolarsAttributeCounts>(invoke_polars_attributes_filter(source,call));
}

PolarsAttributeCounts get_polars_attribute_values(const LazyEventTable& source, const EventAttribute& attribute, const PolarsAttributesFilterOptions& options) {
  PolarsAttributesFilterCall call;call.operation=Op::kCounts;call.options=options;call.attribute=attribute;
  return std::get<PolarsAttributeCounts>(invoke_polars_attributes_filter(source,call));
}
}  // namespace minera
