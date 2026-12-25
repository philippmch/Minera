#include "minera/log_query.hpp"
#include "minera/cancellation.hpp"
#include "minera/log_conversion.hpp"
#include "minera/event_table_json.hpp"
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cctype>
#include <iomanip>
#include <limits>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <stdexcept>
#if defined(MINERA_HAS_SQLITE)
#if defined(_WIN32)
#include <winsqlite/winsqlite3.h>
#else
#include <sqlite3.h>
#endif
#endif
#include "full_double.hpp"

namespace minera {
namespace {
std::string quote(std::string_view text) {
  std::string out="\"";constexpr char hex[]="0123456789abcdef";
  for(const unsigned char c:text){switch(c){case '"':out+="\\\"";break;case '\\':out+="\\\\";break;case '\n':out+="\\n";break;case '\r':out+="\\r";break;case '\t':out+="\\t";break;default:if(c<32){out+="\\u00";out+=hex[c>>4];out+=hex[c&15];}else out+=static_cast<char>(c);}}
  return out+'"';
}
std::string identifier(std::string_view name) {
  if(name.find('\0')!=std::string_view::npos)throw std::invalid_argument("SQL identifiers must not contain NUL");
  std::string out="\"";for(char c:name){out+=c;if(c=='"')out+='"';}return out+'"';
}
std::string lower(std::string text){for(char& c:text)c=static_cast<char>(std::tolower(static_cast<unsigned char>(c)));return text;}
QueryValue scalar(const std::optional<EventAttribute>& cell) {
  if(!cell||cell->is_null||cell->kind==AttributeKind::kNA)return std::monostate{};
  if(cell->container!=AttributeContainerKind::kScalar){
    EventTable one;one.columns={cell->key};one.rows={{cell}};
    return serialize_event_table_json(one);
  }
  if(auto p=std::get_if<std::int64_t>(&cell->typed_value))return *p;
  if(auto p=std::get_if<std::uint64_t>(&cell->typed_value))return *p<=static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max())?QueryValue(static_cast<std::int64_t>(*p)):QueryValue(std::to_string(*p));
  if(auto p=std::get_if<double>(&cell->typed_value))return *p;
  if(auto p=std::get_if<bool>(&cell->typed_value))return static_cast<std::int64_t>(*p);
  if(auto p=std::get_if<NativeDate>(&cell->typed_value))return p->value;
  if(cell->kind==AttributeKind::kInt){std::int64_t value=0;auto parsed=std::from_chars(cell->value.data(),cell->value.data()+cell->value.size(),value);if(parsed.ec==std::errc{}&&parsed.ptr==cell->value.data()+cell->value.size())return value;}
  if(cell->kind==AttributeKind::kBoolean){const auto text=lower(cell->value);if(text=="true"||text=="1")return std::int64_t{1};if(text=="false"||text=="0")return std::int64_t{0};throw std::invalid_argument("invalid boolean query cell");}
  if(cell->kind==AttributeKind::kFloat){std::size_t used=0;const auto value=::minera::detail::stod(cell->value,&used);if(used==cell->value.size())return value;}
  return cell->value;
}
void write_value(std::ostream& output,const QueryValue& value){
  if(std::holds_alternative<std::monostate>(value)){output<<"null";return;}
  if(auto p=std::get_if<std::int64_t>(&value)){if(*p>=-9007199254740991LL&&*p<=9007199254740991LL)output<<*p;else output<<"{\"type\":\"integer\",\"value\":"<<quote(std::to_string(*p))<<'}';return;}
  if(auto p=std::get_if<double>(&value)){if(std::isfinite(*p))output<<std::setprecision(17)<<*p;else output<<"{\"type\":\"float\",\"value\":"<<quote(std::isnan(*p)?"NaN":*p<0?"-Infinity":"Infinity")<<'}';return;}
  if(auto p=std::get_if<std::string>(&value)){output<<quote(*p);return;}
  output<<"{\"type\":\"blob\",\"value\":"<<quote(std::get<QueryBlob>(value).hex)<<'}';
}
#if defined(MINERA_HAS_SQLITE)
// Round MH: the connection takes no lock of its own on each call (binding a
// cell locked and unlocked it: a third of Road Traffic Fines' 1 s load); a
// LogQueryDatabase answers one query at a time under its own mutex, and a
// one-off database is the calling thread's alone.
struct Database {sqlite3* value=nullptr;Database(){if(sqlite3_open_v2(":memory:",&value,SQLITE_OPEN_READWRITE|SQLITE_OPEN_CREATE|SQLITE_OPEN_MEMORY|SQLITE_OPEN_NOMUTEX,nullptr)!=SQLITE_OK){sqlite3_close(value);value=nullptr;throw std::runtime_error("could not create SQLite query database");}}~Database(){sqlite3_close(value);}};
struct Statement {sqlite3_stmt* value=nullptr;~Statement(){sqlite3_finalize(value);}};
void require_ok(sqlite3* database,int status){if(status!=SQLITE_OK)throw std::runtime_error(sqlite3_errmsg(database));}
void bind_query_value(sqlite3_stmt* statement,int index,const QueryValue& value){
  int status=SQLITE_OK;
  if(std::holds_alternative<std::monostate>(value))status=sqlite3_bind_null(statement,index);
  else if(auto p=std::get_if<std::int64_t>(&value))status=sqlite3_bind_int64(statement,index,*p);
  else if(auto p=std::get_if<double>(&value))status=sqlite3_bind_double(statement,index,*p);
  else if(auto p=std::get_if<std::string>(&value))status=sqlite3_bind_text(statement,index,p->data(),static_cast<int>(p->size()),SQLITE_TRANSIENT);
  else throw std::invalid_argument("blob query parameters are not supported");
  if(status!=SQLITE_OK)throw std::runtime_error("could not bind query value");
}
// One cell bound as scalar() reads it, a text bound in place (it outlives
// the step that copies it), without the QueryValue scalar() builds (round
// MH: a string copied twice for each text cell).
void bind_cell(sqlite3_stmt* statement,int index,const std::optional<EventAttribute>& cell){
  if(!cell||cell->is_null||cell->kind==AttributeKind::kNA||cell->container!=AttributeContainerKind::kScalar){bind_query_value(statement,index,scalar(cell));return;}
  int status=SQLITE_OK;
  if(auto p=std::get_if<std::int64_t>(&cell->typed_value))status=sqlite3_bind_int64(statement,index,*p);
  else if(auto p=std::get_if<double>(&cell->typed_value))status=sqlite3_bind_double(statement,index,*p);
  else if(auto p=std::get_if<bool>(&cell->typed_value))status=sqlite3_bind_int64(statement,index,static_cast<std::int64_t>(*p));
  else if(auto p=std::get_if<NativeDate>(&cell->typed_value)){const std::string& text=p->value.str();status=sqlite3_bind_text(statement,index,text.data(),static_cast<int>(text.size()),SQLITE_STATIC);}
  else if(std::holds_alternative<std::uint64_t>(cell->typed_value)||cell->kind==AttributeKind::kInt||cell->kind==AttributeKind::kBoolean||cell->kind==AttributeKind::kFloat){bind_query_value(statement,index,scalar(cell));return;}
  else status=sqlite3_bind_text(statement,index,cell->value.data(),static_cast<int>(cell->value.size()),SQLITE_STATIC);
  if(status!=SQLITE_OK)throw std::runtime_error("could not bind query value");
}
int authorize(void*,int action,const char*,const char* function,const char*,const char*){
  if(action==SQLITE_SELECT||action==SQLITE_READ||action==SQLITE_RECURSIVE)return SQLITE_OK;
  if(action==SQLITE_FUNCTION)return function&&lower(function)=="load_extension"?SQLITE_DENY:SQLITE_OK;
  return SQLITE_DENY;
}
struct Budget {std::size_t used=0;std::size_t maximum=0;const std::function<bool()>* cancelled=nullptr;unsigned calls=0;bool gave_up=false;};
// Asks whether the client is still there every 64,000 steps: a system call.
int progress(void* value){
  auto* budget=static_cast<Budget*>(value);budget->used+=1000;
  if(*budget->cancelled&&(++budget->calls&63u)==1u&&(*budget->cancelled)()){budget->gave_up=true;return 1;}
  return budget->used>budget->maximum;
}
QueryValue value(sqlite3_stmt* statement,int column){
  switch(sqlite3_column_type(statement,column)){
   case SQLITE_NULL:return std::monostate{};
   case SQLITE_INTEGER:return static_cast<std::int64_t>(sqlite3_column_int64(statement,column));
   case SQLITE_FLOAT:return sqlite3_column_double(statement,column);
   case SQLITE_TEXT:{const auto* text=sqlite3_column_text(statement,column);return std::string(reinterpret_cast<const char*>(text),sqlite3_column_bytes(statement,column));}
   default:{constexpr char hex[]="0123456789abcdef";std::string out;const auto* data=static_cast<const unsigned char*>(sqlite3_column_blob(statement,column));for(int i=0;i<sqlite3_column_bytes(statement,column);++i){out+=hex[data[i]>>4];out+=hex[data[i]&15];}return QueryBlob{out};}
  }
}
#endif
} // namespace

bool sqlite_log_query_available(){
#if defined(MINERA_HAS_SQLITE)
 return true;
#else
 return false;
#endif
}

LogQueryTable log_query_table(const EventLog& log){
  LogConversionOptions options;options.variant=LogConversionVariant::kToDataFrame;
  LogQueryTable result;result.table=convert_event_log(log,options).table;
  result.event_index_column="__minera_event_index";
  const auto taken=[&]{return std::any_of(result.table.columns.begin(),result.table.columns.end(),[&](const auto& name){return lower(name)==lower(result.event_index_column);});};
  while(taken())result.event_index_column+='_';
  result.table.columns.push_back(result.event_index_column);
  if(!result.table.dtypes.empty())result.table.dtypes.push_back("int64");
  if(!result.table.categorical_dtypes.empty())result.table.categorical_dtypes.push_back(std::nullopt);
  for(std::size_t i=0;i<result.table.rows.size();++i){EventAttribute attribute;attribute.key=result.event_index_column;attribute.value=std::to_string(i);attribute.kind=AttributeKind::kInt;attribute.typed_value=static_cast<std::int64_t>(i);result.table.rows[i].push_back(attribute);}
  result.table.validate();return result;
}

#if defined(MINERA_HAS_SQLITE)
namespace {
void check_query_limits(std::string_view sql,const LogQueryOptions& options){
 if(sql.empty()||sql.find('\0')!=std::string_view::npos)throw std::invalid_argument("query SQL must be nonempty and contain no NUL");
 if(!options.max_rows||options.max_rows>1000000||!options.max_vm_steps||!options.max_output_bytes)throw std::invalid_argument("invalid SQL query limits");
}
// Creates `table_name` with `columns` and inserts the rows `scan` gives
// (each row's cells in column order, then `extra` cells: the row's position
// when `index` is set).
template<class Scan>
void load_rows(sqlite3* database,const std::string& table_name,const std::vector<std::string>& columns,bool index,const Scan& scan){
 std::string create="CREATE TABLE "+identifier(table_name)+" (";
 for(std::size_t c=0;c<columns.size();++c){if(c)create+=',';create+=identifier(columns[c]);}create+=')';
 require_ok(database,sqlite3_exec(database,create.c_str(),nullptr,nullptr,nullptr));
 std::string insert="INSERT INTO "+identifier(table_name)+" VALUES (";
 for(std::size_t c=0;c<columns.size();++c){if(c)insert+=',';insert+='?';}insert+=')';
 Statement write;require_ok(database,sqlite3_prepare_v2(database,insert.c_str(),-1,&write.value,nullptr));
 require_ok(database,sqlite3_exec(database,"BEGIN",nullptr,nullptr,nullptr));
 const std::size_t width=columns.size()-(index?1:0);std::int64_t position=0;
 scan([&](const EventTable::Row& row){
  if(row.size()!=width)throw std::invalid_argument("event table: row width does not match column count");
  // Every parameter is bound for each row, so none is cleared between rows.
  for(std::size_t c=0;c<row.size();++c)bind_cell(write.value,static_cast<int>(c+1),row[c]);
  if(index)require_ok(database,sqlite3_bind_int64(write.value,static_cast<int>(width+1),position));
  ++position;
  if(sqlite3_step(write.value)!=SQLITE_DONE)throw std::runtime_error(sqlite3_errmsg(database));
  sqlite3_reset(write.value);});
 require_ok(database,sqlite3_exec(database,"COMMIT",nullptr,nullptr,nullptr));
 sqlite3_set_authorizer(database,authorize,nullptr);
}
// One read-only query on a loaded database of `row_count` rows.
LogQueryResult run_query(sqlite3* database,std::size_t row_count,const std::string& event_index_column,std::string_view sql,const LogQueryOptions& options){
 const auto output_limit=[&]{return std::length_error("SQL query result exceeds the "+std::to_string(options.max_output_bytes)+"-byte output limit; select fewer rows or columns");};
 // Set after loading the source table: no single string or blob produced by
 // the query (zeroblob, randomblob, replace, group_concat...) may exceed the
 // output limit, so SQLite fails before allocating it.
 sqlite3_limit(database,SQLITE_LIMIT_LENGTH,static_cast<int>(std::min<std::size_t>(options.max_output_bytes,0x7fffffff)));
 Budget budget{0,options.max_vm_steps,&options.cancelled};sqlite3_progress_handler(database,1000,progress,&budget);
 struct ClearProgress{sqlite3* database;~ClearProgress(){sqlite3_progress_handler(database,0,nullptr,nullptr);}} clear{database};
 Statement statement;const char* tail=nullptr;const std::string text(sql);require_ok(database,sqlite3_prepare_v2(database,text.c_str(),-1,&statement.value,&tail));
 if(!statement.value||!sqlite3_stmt_readonly(statement.value)||sqlite3_column_count(statement.value)==0)throw std::invalid_argument("expected one read-only result query");
 Statement extra;require_ok(database,sqlite3_prepare_v2(database,tail,-1,&extra.value,nullptr));if(extra.value)throw std::invalid_argument("only one SQL query is accepted");
 if(static_cast<std::size_t>(sqlite3_bind_parameter_count(statement.value))!=options.parameters.size())throw std::invalid_argument("query parameter count does not match");
 for(std::size_t i=0;i<options.parameters.size();++i)bind_query_value(statement.value,static_cast<int>(i+1),options.parameters[i]);
 LogQueryResult result;result.sql=text;result.event_index_column=event_index_column;int index_column=-1,index_columns=0;
 for(int c=0;c<sqlite3_column_count(statement.value);++c){result.columns.emplace_back(sqlite3_column_name(statement.value,c));if(result.columns.back()==event_index_column){index_column=c;++index_columns;}}
 if(index_columns!=1)index_column=-1;
 result.can_filter=index_column>=0;std::set<std::size_t> selected;
 int status=SQLITE_ROW;std::size_t output_bytes=0;
 if(options.indices_only){
  std::vector<bool> chosen(row_count);
  while((status=sqlite3_step(statement.value))==SQLITE_ROW){
   if(index_column<0)break;
   if(sqlite3_column_type(statement.value,index_column)!=SQLITE_INTEGER){result.can_filter=false;break;}
   const auto index=sqlite3_column_int64(statement.value,index_column);
   if(index<0||static_cast<std::uint64_t>(index)>=row_count){result.can_filter=false;break;}
   chosen[static_cast<std::size_t>(index)]=true;
  }
  if(result.can_filter&&status==SQLITE_DONE)for(std::size_t i=0;i<row_count;++i)if(chosen[i])result.selected_event_indices.push_back(i);
 }else while((status=sqlite3_step(statement.value))==SQLITE_ROW){
  if(result.rows.size()>=options.max_rows){result.output_truncated=true;break;}
  std::vector<QueryValue> row;for(int c=0;c<sqlite3_column_count(statement.value);++c){row.push_back(value(statement.value,c));if(const auto* text=std::get_if<std::string>(&row.back()))output_bytes+=text->size();else if(const auto* blob=std::get_if<QueryBlob>(&row.back()))output_bytes+=blob->hex.size();else output_bytes+=8;}
  if(output_bytes>options.max_output_bytes)throw output_limit();
  if(index_column>=0){const auto* index=std::get_if<std::int64_t>(&row[index_column]);if(index&&*index>=0&&static_cast<std::uint64_t>(*index)<row_count)selected.insert(static_cast<std::size_t>(*index));else result.can_filter=false;}
  result.rows.push_back(std::move(row));
 }
 if(status==SQLITE_TOOBIG)throw output_limit();
 if(status==SQLITE_INTERRUPT&&budget.gave_up)throw OperationCancelled("the query was cancelled");
 if(status==SQLITE_INTERRUPT)throw std::runtime_error("the query was stopped after "+std::to_string(options.max_vm_steps)+" steps, the most it may take: it reads the table too many times over. Look at fewer rows (WHERE), or join on fewer of them");
 if(status!=SQLITE_DONE&&status!=SQLITE_ROW)throw std::runtime_error(sqlite3_errmsg(database));
 if(result.can_filter&&!result.output_truncated&&!options.indices_only)result.selected_event_indices.assign(selected.begin(),selected.end());
 return result;
}
} // namespace
#endif

LogQueryResult query_log_sqlite(const LogQueryTable& input,std::string_view sql,const LogQueryOptions& options){
#if !defined(MINERA_HAS_SQLITE)
 (void)input;(void)sql;(void)options;throw std::runtime_error("SQLite query support is unavailable in this build");
#else
 input.table.validate();check_query_limits(sql,options);
 Database database;
 load_rows(database.value,options.table_name,input.table.columns,false,[&](const auto& consume){for(const auto& row:input.table.rows)consume(row);});
 return run_query(database.value,input.table.rows.size(),input.event_index_column,sql,options);
#endif
}

struct LogQueryDatabase::Impl {
#if defined(MINERA_HAS_SQLITE)
 Database database;
#endif
 std::string table_name;
 std::string event_index_column;
 std::size_t row_count=0;
 std::mutex mutex;
};

LogQueryDatabase::LogQueryDatabase(const LogQueryRows& rows,std::string table_name):impl_(std::make_unique<Impl>()){
#if !defined(MINERA_HAS_SQLITE)
 (void)rows;(void)table_name;throw std::runtime_error("SQLite query support is unavailable in this build");
#else
 if(!rows.scan)throw std::invalid_argument("log query rows need a scan");
 impl_->table_name=std::move(table_name);impl_->event_index_column=rows.event_index_column;impl_->row_count=rows.row_count;
 auto columns=rows.columns;columns.push_back(rows.event_index_column);
 std::size_t scanned=0;
 load_rows(impl_->database.value,impl_->table_name,columns,true,[&](const auto& consume){rows.scan([&](const EventTable::Row& row){++scanned;consume(row);});});
 if(scanned!=rows.row_count)throw std::logic_error("log query rows: the scan gave "+std::to_string(scanned)+" rows, not "+std::to_string(rows.row_count));
#endif
}

LogQueryDatabase::~LogQueryDatabase()=default;

std::size_t LogQueryDatabase::row_count() const noexcept{return impl_->row_count;}
const std::string& LogQueryDatabase::event_index_column() const noexcept{return impl_->event_index_column;}

LogQueryResult LogQueryDatabase::query(std::string_view sql,const LogQueryOptions& options) const{
#if !defined(MINERA_HAS_SQLITE)
 (void)sql;(void)options;throw std::runtime_error("SQLite query support is unavailable in this build");
#else
 check_query_limits(sql,options);
 if(options.table_name!=impl_->table_name)throw std::invalid_argument("the query table is named "+impl_->table_name);
 std::lock_guard<std::mutex> lock(impl_->mutex);
 return run_query(impl_->database.value,impl_->row_count,impl_->event_index_column,sql,options);
#endif
}

EventLog filter_query_events(const EventLog& log,const std::vector<std::size_t>& indices,bool whole_cases){
 std::vector<bool> selected(log.event_count());
 for(auto index:indices){if(index>=selected.size())throw std::invalid_argument("selected event index is outside the source log");selected[index]=true;}
 EventLog result;copy_event_log_context(log,result);std::size_t first=0;
 for(const auto& trace:log.traces){
  const std::size_t begin=first;first+=trace.events.size();
  const auto from=selected.begin()+static_cast<std::ptrdiff_t>(begin),to=selected.begin()+static_cast<std::ptrdiff_t>(first);
  const auto matched=static_cast<std::size_t>(std::count(from,to,true));
  if(!matched)continue;
  auto& copy=result.traces.emplace_back(trace);
  if(whole_cases||matched==trace.events.size())continue;
  std::size_t kept=0;
  for(std::size_t e=0;e<copy.events.size();++e)if(selected[begin+e]){if(kept!=e)copy.events[kept]=std::move(copy.events[e]);++kept;}
  copy.events.erase(copy.events.begin()+static_cast<std::ptrdiff_t>(kept),copy.events.end());
 }
 return result;
}

std::string log_query_json(const LogQueryResult& result){
 std::ostringstream out;out<<"{\"family\":\"LOG_QUERY\",\"engine\":"<<quote(result.engine)<<",\"sql\":"<<quote(result.sql)<<",\"event_index_column\":"<<quote(result.event_index_column)<<",\"output_truncated\":"<<(result.output_truncated?"true":"false")<<",\"can_filter\":"<<(result.can_filter?"true":"false")<<",\"columns\":[";
 for(std::size_t i=0;i<result.columns.size();++i){if(i)out<<',';out<<quote(result.columns[i]);}out<<"],\"rows\":[";
 for(std::size_t r=0;r<result.rows.size();++r){if(r)out<<',';out<<'[';for(std::size_t c=0;c<result.rows[r].size();++c){if(c)out<<',';write_value(out,result.rows[r][c]);}out<<']';}out<<"],\"selected_event_indices\":[";
 for(std::size_t i=0;i<result.selected_event_indices.size();++i){if(i)out<<',';out<<result.selected_event_indices[i];}out<<"]}";return out.str();
}
std::string log_query_table_json(const LogQueryTable& input){return "{\"family\":\"LOG_QUERY_TABLE\",\"event_index_column\":"+quote(input.event_index_column)+",\"table\":"+serialize_event_table_json(input.table)+'}';}
} // namespace minera
