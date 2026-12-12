#pragma once
// Global includes are supplied by the integration snippet. Every original
// belongs to this request; no cached model or publication state is consulted.
// Round HV (observed black-box): pm4py's EventLog footprints keep the
// objects each relation meets first, so a class of equal objects printed
// apart (-0.0 beside 0.0, 1 beside 1.0) is named per relation: the DFG's
// Counter (and the sequence and parallel pairs read from its keys) by the
// first pair met in trace order, the start and end activities by the first
// trace's first or last event, the activities by the first event met.
// trace_by_trace does this per trace (traces [first, last)) and its trace
// tuple keeps each event's own object. `labels` are the events' activities
// as discovered, `shown` what each event's own object prints as (empty: keep
// the class name).
inline void name_footprint_as_met(minera::Footprint& fp,const std::vector<std::vector<std::string>>& labels,
                                  const std::vector<std::vector<std::string>>& shown,std::size_t first,std::size_t last){
 using minera::FootprintPair;
 std::map<std::string,std::string> acts,starts,ends;std::map<FootprintPair,FootprintPair> pairs;
 const auto show=[&](std::size_t t,std::size_t e){return t<shown.size()&&e<shown[t].size()&&!shown[t][e].empty()?shown[t][e]:labels[t][e];};
 for(std::size_t t=first;t<last&&t<labels.size();++t){
  const auto& row=labels[t];if(row.empty())continue;
  starts.try_emplace(row.front(),show(t,0));ends.try_emplace(row.back(),show(t,row.size()-1));
  for(std::size_t e=0;e<row.size();++e){acts.try_emplace(row[e],show(t,e));if(e)pairs.try_emplace({row[e-1],row[e]},FootprintPair{show(t,e-1),show(t,e)});}
 }
 const auto one=[](const std::map<std::string,std::string>& names,std::set<std::string>& set){std::set<std::string> out;for(const auto& x:set){const auto f=names.find(x);out.insert(f==names.end()?x:f->second);}set=std::move(out);};
 const auto two=[&](std::set<FootprintPair>& set){std::set<FootprintPair> out;for(const auto& x:set){const auto f=pairs.find(x);out.insert(f==pairs.end()?x:f->second);}set=std::move(out);};
 std::map<FootprintPair,std::uint64_t> dfg;for(const auto& [k,v]:fp.dfg){const auto f=pairs.find(k);dfg[f==pairs.end()?k:f->second]+=v;}fp.dfg=std::move(dfg);
 two(fp.sequence);two(fp.parallel);one(starts,fp.start_activities);one(ends,fp.end_activities);one(acts,fp.activities);
 if(fp.trace&&last==first+1&&first<labels.size()&&fp.trace->size()==labels[first].size())for(std::size_t e=0;e<fp.trace->size();++e)(*fp.trace)[e]=show(first,e);
}

void handle_original_footprints_workbench(const httplib::Request& request,httplib::Response& response) {
 using namespace minera;
 namespace fc=minera::footprints_conformance;
 try {
  if(!request.is_multipart_form_data())throw std::invalid_argument("footprints workbench requires multipart data");
  const auto supplied=[&](std::string_view n){return active_source_supplied(request,n);};
  const auto field=[&](std::string_view n){return active_source_field(request,n);};
  const std::vector<std::string> roles={"model_file","observed_file","conformance_file","source_file","tree_file"};
  using Upload=std::decay_t<decltype(request.get_file_value("model_file"))>;
  std::map<std::string,Upload> uploads;
  for(const auto& role:roles){if(request.params.count(role)+request.files.count(role)>1)throw std::invalid_argument("ambiguous duplicate footprints upload: "+role);if(request.has_file(role))uploads.emplace(role,request.get_file_value(role));}
  const auto q=active_source_quote;
  const auto flag=[](bool v){return v?"true":"false";};
  const auto quote=q;
  const auto nullable=[&](const std::string& v){return v.empty()?std::string("null"):q(v);};
  const auto exception_name=[](const std::exception& e){return dynamic_cast<const std::invalid_argument*>(&e)?"invalid_argument":dynamic_cast<const std::overflow_error*>(&e)?"overflow_error":dynamic_cast<const std::out_of_range*>(&e)?"out_of_range":dynamic_cast<const std::runtime_error*>(&e)?"runtime_error":"exception";};
  const auto error_value=[&](std::string_view type,const std::exception& e){return "{\"type\":"+q(type)+",\"message\":"+q(e.what())+",\"exception_type\":"+q(exception_name(e))+'}';};
  const auto encoded=[](std::string_view bytes){bool text=true;for(std::size_t i=0;i<bytes.size()&&text;){const auto a=static_cast<unsigned char>(bytes[i++]);if(a<128)continue;const int n=a>=0xc2&&a<=0xdf?1:a>=0xe0&&a<=0xef?2:a>=0xf0&&a<=0xf4?3:-1;if(n<0||i+static_cast<std::size_t>(n)>bytes.size()){text=false;break;}unsigned code=a&(n==1?31:n==2?15:7);for(int j=0;j<n;++j){const auto b=static_cast<unsigned char>(bytes[i++]);if((b&192)!=128){text=false;break;}code=(code<<6)|(b&63);}if((n==1&&code<128)||(n==2&&code<2048)||(n==3&&code<65536)||code>0x10ffff||(code>=0xd800&&code<=0xdfff))text=false;}std::string data(bytes);if(!text){constexpr char h[]="0123456789abcdef";data.clear();for(const unsigned char c:bytes){data+=h[c>>4];data+=h[c&15];}}return std::pair{text,std::move(data)};};
  const auto original=[&](std::string_view name,std::string_view bytes){const auto [text,data]=encoded(bytes);return "{\"dataset\":"+q(name)+",\"encoding\":"+q(text?"utf8":"hex")+",\"data\":"+q(data)+",\"bytes\":"+std::to_string(bytes.size())+",\"sha256\":"+q(footprints_workbench_sha256(bytes))+'}';};
  const auto source_original_bytes=[&](std::string_view bytes){const auto [text,data]=encoded(bytes);return "\"original_input_encoding\":"+q(text?"utf8":"hex")+",\"original_input\":"+q(data)+",\"original_input_bytes\":"+std::to_string(bytes.size());};
  std::string raw_controls="[";
  const auto raw_control=[&](const std::string& key,const std::string& value){if(raw_controls.size()>1)raw_controls+=',';raw_controls+="{\"name\":"+q(key)+",\"original\":"+original(key,value)+'}';};
  for(const auto& [key,value]:request.params)raw_control(key,value);
  for(const auto& [key,value]:request.files)if(std::find(roles.begin(),roles.end(),key)==roles.end())raw_control(key,value.content);
  raw_controls+=']';
  struct Spec {bool model=false;std::string observed,conformance,group,result;bool source=false,tree=false,diagnostics=false,metrics=false;};
  static const std::map<std::string,Spec> specs={
   {"log_model",{true,"footprint","","log_model","violations"}},
   {"log_model_traces",{true,"footprint_vector","","log_model","violations_vector",false,false,true}},
   {"log_extensive",{true,"footprint","","","extensive",false,false,false,true}},
   {"trace_extensive",{true,"footprint_vector","","trace_extensive","extensive_vector",false,false,true,true}},
   {"precision",{true,"footprint","","","double"}},
   {"fitness",{true,"footprint","extensive","","double"}},
   {"fitness_traces",{true,"footprint_vector","extensive_vector","","fitness_summary"}},
   {"diagnostics_log_model",{false,"","violations_vector","diagnostics","log_model_diagnostics",true}},
   {"diagnostics_trace_extensive",{false,"","extensive_vector","diagnostics","trace_extensive_diagnostics",true}},
   {"log_extensive_compare",{true,"footprint","","log_extensive_compare","extensive",false,false,false,true}},
   {"finalize_extensive",{false,"","extensive","","finalized_extensive"}},
   {"flatten",{false,"footprint_vector","","","footprint"}},
   {"flatten_conformance",{false,"","extensive_vector","","extensive"}},
   {"project",{false,"footprint","","","projection"}},
   {"relation_configurations",{false,"footprint","","","relations"}},
   {"relation_activities",{false,"","relations","","activities"}},
   {"tree_decorations",{false,"","decoration_sets","","tree_decorations",false,true}},
   {"tree_decorations_extensive",{false,"","extensive","","tree_decorations",false,true}}};
  const auto operation=supplied("operation")?field("operation"):"log_model";
  Spec spec;if(const auto found=specs.find(operation);found!=specs.end())spec=found->second;
  const auto observed_mode=supplied("observed_mode")?field("observed_mode"):"exact";
  const auto source_format=supplied("source_format")?field("source_format"):"import";
  const auto tree_format=supplied("tree_format")?field("tree_format"):"auto";
  const auto discovery_variant=supplied("discovery_variant")?field("discovery_variant"):spec.observed=="footprint_vector"?"trace_by_trace":"entire_event_log";
  bool include_diagnostics=false,include_metrics=false,executed=false;
  std::optional<Footprint> model,observed;
  std::optional<std::vector<Footprint>> observed_vector;
  std::optional<FootprintsExtensiveResult> extensive_input,primary_extensive;
  std::optional<std::vector<FootprintsExtensiveResult>> extensive_vector_input,primary_extensives;
  std::optional<FootprintViolations> relations_input;
  std::optional<std::vector<FootprintViolations>> violations_input,primary_violations;
  std::optional<FootprintsWorkbenchDecorationSets> decoration_input;
  std::optional<ProcessTree> tree;
  std::optional<EventLog> raw_log,prepared_log;
  std::optional<ActiveEventSource> active;
  std::optional<FootprintsLogModelOptions> log_options;
  std::optional<FootprintsTraceExtensiveOptions> trace_options;
  std::optional<FootprintsWorkbenchDiagnosticsOptions> diagnostics_options;
  std::optional<FootprintsWorkbenchCompareOptions> compare_options;
  std::optional<FootprintsDiscoveryOptions> discovery_options;
  std::map<std::string,std::string> options_json={{"log_model","null"},{"trace_extensive","null"},{"diagnostics","null"},{"log_extensive_compare","null"},{"discovery","null"}};
  std::map<std::string,std::set<std::string>> option_members,input_members;
  std::map<std::string,std::string> before,native_kind,formats;
  formats={{"model_file","footprint_json"},{"observed_file",spec.observed+"_json"},{"conformance_file",spec.conformance+"_json"},{"source_file",source_format},{"tree_file",tree_format}};
  std::string source_preparation_error;
  const auto table_json=[](const EventTable* v){return v?serialize_event_table_input_json(*v):std::string("null");};
  const auto log_json=[](const EventLog* v){return v?serialize_active_source_log_json(*v):std::string("null");};
    const auto active_snapshot = [&]() {
      if (!active) return std::string("null");
      const auto& s = active->selectors();
      const auto* lazy = active->checked_lazy_if_available();
      std::string lazy_table = "null", lazy_count = "null";
      if (lazy) {
        lazy_table = minera::serialize_event_table_input_json(lazy->materialize());
        if (const auto count = lazy->row_count()) lazy_count = std::to_string(*count);
      }
      return "{\"dataset\":" + quote(active->file().name) + ",\"format\":" + quote(active->file().format == "table" ? "table" : "auto") +
        ",\"detected_format\":" + quote(active->file().format) + ',' + source_original_bytes(active->file().bytes) +
        ",\"source_selectors\":{\"case_id_key\":" + quote(s.case_id_key) + ",\"activity_key\":" + quote(s.activity_key) +
        ",\"timestamp_key\":" + quote(s.timestamp_key) + ",\"resource_key\":" + quote(s.resource_key) +
        ",\"lifecycle_key\":" + quote(s.lifecycle_key) + "},\"input_before\":" + table_json(active->original_table_if_available()) +
        ",\"input_after\":" + table_json(active->original_table_if_available()) +
        ",\"checked_table\":" + table_json(active->checked_table_if_available()) +
        ",\"original_log\":" + log_json(active->original_log_if_available()) +
        ",\"prepared_log\":" + log_json(active->checked_log_if_available()) +
        ",\"log_preparation_error\":" + nullable(active->checked_log_preparation_error()) +
        ",\"flat_projection_error\":" + nullable(active->checked_flat_projection_error()) +
        ",\"selected_shape\":" + quote(active_source_shape(active->selected_kind())) +
        ",\"selected_kind_index\":" + std::to_string(static_cast<int>(active->selected_kind())) +
        ",\"prepared_stream\":" + (active->checked_stream_if_available() ? minera::serialize_active_source_stream_json(*active->checked_stream_if_available()) : "null") +
        ",\"prepared_lazy_table\":" + lazy_table + ",\"lazy_row_count\":" + lazy_count +
        ",\"lazy_valid\":" + (lazy ? std::string(flag(lazy->valid())) : std::string("null")) + '}';
    };

  const auto conformance_json=[&](){if(extensive_input)return serialize_footprints_workbench_json(*extensive_input);if(extensive_vector_input)return serialize_footprints_workbench_json(*extensive_vector_input);if(violations_input)return serialize_footprints_workbench_json(*violations_input);if(relations_input)return serialize_footprints_workbench_json(*relations_input);if(decoration_input)return serialize_footprints_workbench_json(*decoration_input);return std::string("null");};
  const auto observed_json=[&](){return observed?serialize_footprints_workbench_json(*observed):observed_vector?serialize_footprints_workbench_json(*observed_vector):std::string("null");};
  const auto source_state=[&](){return raw_log?serialize_footprints_workbench_raw_log_json(*raw_log):active_snapshot();};
  bool typed_labels=false;
  std::string calls="[",failure="null",diagnostics_error="null",metrics_error="null",diagnostics_json="null",metrics_json="null",result_value="null";
  const auto invoke=[&](std::string_view name,std::string_view stage,std::string_view kind,const auto& call){if(calls.size()>1)calls+=',';const auto prefix="{\"name\":"+q(name)+",\"stage\":"+q(stage)+",\"input_kind\":"+q(kind)+",\"returned\":";try{call();calls+=prefix+"true,\"error\":null}";}catch(const std::exception& e){calls+=prefix+"false,\"error\":"+error_value("native_error",e)+'}';throw;}};
  std::string phase="configuration_error";
  const auto remember=[&](const std::string& role,const std::string& state,std::string_view kind,bool json_input=true){before[role]=state;native_kind[role]=kind;if(json_input)input_members[role]=footprints_workbench_supplied_members(uploads.at(role).content);};
  const auto prepare_source=[&](std::string_view stage){if(raw_log||active)return;const auto& file=uploads.at("source_file");try{if(source_format=="raw_log"){raw_log=parse_footprints_workbench_raw_log_json(file.content);remember("source_file",source_state(),"EventLog");}else{auto params=parse_mine_params(field,supplied);invoke("prepare_active_event_source(request, bytes, dataset, imports)",stage,"original_source_file",[&]{active=prepare_active_event_source(request,file.content,file.filename,params,nullptr,false,true);});remember("source_file",source_state(),"ActiveEventSource",false);}}catch(const std::exception& e){source_preparation_error=e.what();throw;}};
  const auto diagnostic_log=[&](std::string_view stage)->const EventLog&{prepare_source(stage);try{if(!prepared_log){if(raw_log)prepared_log=*raw_log;else invoke("ActiveEventSource::checked_log()",stage,"ActiveEventSource",[&]{prepared_log=active->checked_log();});}return *prepared_log;}catch(const std::exception& e){source_preparation_error=e.what();throw;}};
  // A CSV source's case:concept:name is its case column (round BO, csv_frame_key).
  const auto diagnostics_case_key=[&]()->std::optional<std::string>{if(active&&diagnostics_options->case_id_key)return csv_frame_key(*active,FirstClassAttributeRole::kCaseId,*diagnostics_options->case_id_key);return diagnostics_options->case_id_key;};
  // pm4py's get_diagnostics_dataframe reads the input of the selected shape
  // (round HS): a raw log, the upload's log, stream or frame (a CSV upload's
  // table shapes as format_dataframe's frame, round BN).
  CsvFrameView diagnostics_frame;bool diagnostics_frame_ready=false;
  const auto diagnostics_view=[&](std::string_view stage)->EventDataView{if(raw_log)return EventDataView(*raw_log);(void)diagnostic_log(stage);if(raw_log)return EventDataView(*raw_log);if(!diagnostics_frame_ready){diagnostics_frame_ready=true;prepare_csv_frame_view(*active,diagnostics_frame);}return diagnostics_frame.view?*diagnostics_frame.view:active->selected_view();};
  // An XES upload's stream or frame: each record's trace (round HT).
  const auto diagnostics_traces=[&]()->std::vector<std::size_t>{if(raw_log||!active||diagnostics_frame.view)return {};return xes_record_traces(*active);};
  namespace fdf=minera::footprints_diagnostics_frame;
  try {
   static const std::set<std::string> source_controls={"mining_input_format","mining_input_shape","mining_selectors_json","case_column","activity_column","timestamp_column","resource_column","lifecycle_column","delimiter","xes_variant","xes_case_attribute","xes_activity_attribute","xes_timestamp_attribute","xes_resource_attribute","xes_lifecycle_attribute","xes_require_timestamp","xes_timestamp_sort","xes_reverse_sort","xes_max_traces","xes_attributes_to_read","xes_max_decompressed_bytes"};
   static const std::set<std::string> controls={"operation","observed_mode","source_format","tree_format","discovery_variant","include_diagnostics","include_metrics","log_model_options_json","trace_extensive_options_json","diagnostics_options_json","log_extensive_compare_options_json","discovery_options_json"};
   const auto check=[&](const std::string& key){if(request.params.count(key)+request.files.count(key)!=1)throw std::invalid_argument("duplicate footprints control: "+key);if(std::find(roles.begin(),roles.end(),key)!=roles.end()){if(!uploads.contains(key))throw std::invalid_argument("footprints upload must be a file: "+key);}else if(!controls.contains(key)&&!source_controls.contains(key))throw std::invalid_argument("unknown footprints control: "+key);};
   for(const auto& [key,value]:request.params){(void)value;check(key);}for(const auto& [key,value]:request.files){(void)value;check(key);}
   if(!specs.contains(operation))throw std::invalid_argument("unsupported footprints operation: "+operation);
   if(supplied("include_diagnostics")){if(!spec.diagnostics)throw std::invalid_argument("include_diagnostics is inapplicable to this operation");include_diagnostics=petri_anti_multi_boolean(field("include_diagnostics"),"include_diagnostics");}
   if(supplied("include_metrics")){if(!spec.metrics)throw std::invalid_argument("include_metrics is inapplicable to this operation");include_metrics=petri_anti_multi_boolean(field("include_metrics"),"include_metrics");}
   if(supplied("observed_mode")&&spec.observed.empty())throw std::invalid_argument("observed_mode requires an observed footprint operation");
   if(observed_mode!="exact"&&observed_mode!="source")throw std::invalid_argument("observed_mode must be exact or source");
   const bool discover=!spec.observed.empty()&&observed_mode=="source";
   const bool needs_source=spec.source||include_diagnostics||discover;
   std::set<std::string> required_roles;if(spec.model)required_roles.insert("model_file");if(!spec.observed.empty()&&!discover)required_roles.insert("observed_file");if(!spec.conformance.empty())required_roles.insert("conformance_file");if(spec.tree)required_roles.insert("tree_file");if(needs_source)required_roles.insert("source_file");
   for(const auto& role:roles)if(required_roles.contains(role)!=uploads.contains(role))throw std::invalid_argument((required_roles.contains(role)?"missing footprints upload: ":"inapplicable footprints upload: ")+role);
   if(supplied("source_format")&&!needs_source)throw std::invalid_argument("source_format requires source_file");
   if(needs_source&&source_format!="import"&&source_format!="raw_log")throw std::invalid_argument("source_format must be import or raw_log");
   if(supplied("tree_format")&&!spec.tree)throw std::invalid_argument("tree_format requires tree_file");
   if(spec.tree&&tree_format!="auto"&&tree_format!="ptml"&&tree_format!="tree_json")throw std::invalid_argument("tree_format must be auto, ptml or tree_json");
   for(const auto& name:source_controls)if(supplied(name)&&(!needs_source||source_format!="import"))throw std::invalid_argument("source import control is inapplicable: "+name);
   if(supplied("discovery_variant")&&!discover)throw std::invalid_argument("discovery_variant requires observed_mode=source");
   if(discover){if(discovery_variant!="entire_event_log"&&discovery_variant!="trace_by_trace"&&discovery_variant!="entire_dataframe"&&discovery_variant!="polars_lazyframes")throw std::invalid_argument("unsupported real footprints discovery adapter");if((discovery_variant=="trace_by_trace")!=(spec.observed=="footprint_vector"))throw std::invalid_argument("discovery adapter scalar/vector output does not match operation");}
   for(const auto& [group,unused]:options_json){(void)unused;const bool applicable=group==spec.group||(group=="discovery"&&discover)||(group=="diagnostics"&&include_diagnostics);if(supplied(group+"_options_json")&&!applicable)throw std::invalid_argument("inapplicable footprints option group: "+group);if(!applicable)continue;const auto text=supplied(group+"_options_json")?field(group+"_options_json"):"{}";auto* members=&option_members[group];
    if(group=="log_model"){log_options=parse_footprints_workbench_log_model_options(text,members);options_json[group]=serialize_footprints_workbench_options_json(*log_options);}
    else if(group=="trace_extensive"){trace_options=parse_footprints_workbench_trace_extensive_options(text,members);options_json[group]=serialize_footprints_workbench_options_json(*trace_options);}
    else if(group=="diagnostics"){diagnostics_options=parse_footprints_workbench_diagnostics_options(text,members);options_json[group]=serialize_footprints_workbench_options_json(*diagnostics_options);}
    else if(group=="log_extensive_compare"){compare_options=parse_footprints_workbench_compare_options(text,members);options_json[group]=serialize_footprints_workbench_options_json(*compare_options);}
    else {discovery_options=parse_footprints_workbench_discovery_options(text,members);options_json[group]=serialize_footprints_workbench_options_json(*discovery_options);}
   }
   if(needs_source&&source_format=="import"){auto imports=parse_mine_params(field,supplied);(void)imports;if(supplied("mining_input_shape")){const auto shape=field("mining_input_shape");if(shape!="log"&&shape!="stream"&&shape!="dataframe"&&shape!="lazyframe")throw std::invalid_argument("mining_input_shape must be log, stream, dataframe or lazyframe");}}
   phase="preparation_error";
   if(spec.model){model=parse_footprints_workbench_footprint_json(uploads.at("model_file").content);remember("model_file",serialize_footprints_workbench_json(*model),"Footprint");}
   if(!spec.observed.empty()&&!discover){const auto& bytes=uploads.at("observed_file").content;if(spec.observed=="footprint")observed=parse_footprints_workbench_footprint_json(bytes);else observed_vector=parse_footprints_workbench_footprints_json(bytes);remember("observed_file",observed_json(),spec.observed=="footprint"?"Footprint":"vector<Footprint>");}
   if(!spec.conformance.empty()){const auto& bytes=uploads.at("conformance_file").content;if(spec.conformance=="extensive")extensive_input=parse_footprints_workbench_extensive_json(bytes);else if(spec.conformance=="extensive_vector")extensive_vector_input=parse_footprints_workbench_extensives_json(bytes);else if(spec.conformance=="violations_vector")violations_input=parse_footprints_workbench_violations_json(bytes);else if(spec.conformance=="relations")relations_input=parse_footprints_workbench_relations_json(bytes);else decoration_input=parse_footprints_workbench_decoration_json(bytes);const auto kind=spec.conformance=="extensive"?"FootprintsExtensiveResult":spec.conformance=="extensive_vector"?"vector<FootprintsExtensiveResult>":spec.conformance=="violations_vector"?"vector<FootprintViolations>":spec.conformance=="relations"?"set<FootprintPair>":"FootprintsWorkbenchDecorationSets";remember("conformance_file",conformance_json(),kind);}
   if(spec.tree){const auto& bytes=uploads.at("tree_file").content;const auto pos=bytes.find_first_not_of(" \r\n\t");const bool ptml=tree_format=="ptml"||(tree_format=="auto"&&pos!=std::string::npos&&bytes[pos]=='<');tree=ptml?parse_ptml(bytes):parse_process_tree_alignment_input_json(bytes);remember("tree_file",serialize_process_tree_alignment_input_json(*tree),"ProcessTree",!ptml);}
   // pm4py's frame of a CSV upload holds the standard keys as copies of its
   // selected columns (round BO, csv_frame_key); the options echo keeps the
   // submitted keys.
   const auto frame_keys=[&]{
    if(!active)return;
    using Role=FirstClassAttributeRole;
    if(discovery_options){discovery_options->activity_attribute=csv_frame_key(*active,Role::kActivity,discovery_options->activity_attribute);discovery_options->case_id_attribute=csv_frame_key(*active,Role::kCaseId,discovery_options->case_id_attribute);discovery_options->timestamp_attribute=csv_frame_key(*active,Role::kTimestamp,discovery_options->timestamp_attribute);}
   };
   // A CSV upload's table shapes as format_dataframe's frame (round BO).
   std::optional<EventTable> frame_table;std::optional<LazyEventTable> frame_lazy;
   const auto csv_frame=[&]()->const EventTable*{if(!active)return nullptr;if(!frame_table){try{frame_table=csv_frame_table(*active,false);}catch(const std::exception&){return nullptr;}}return frame_table?&*frame_table:nullptr;};
   // A typed activity key on an XES upload (round HT, observed black-box):
   // pm4py's footprints hold the key's Python objects, which a text model's
   // labels equal only where they are str; each class of equal objects
   // prints as str() of its first. The labels of the non-str classes carry a
   // \x1e mark (classes that print alike are kept apart by \x1f) that the
   // response strips.
   std::optional<EventLog> typed_log;std::optional<EventTable> typed_table;std::optional<LazyEventTable> typed_lazy;std::optional<EventTable> csv_typed;
   // A frame's missing labels (pandas: also a held NaN, NaT or None) never
   // pair; pandas starts and ends a case at its first and last label, and
   // prints an all-missing case's as its column's NaN (nan in float64 and
   // str columns, NaT in datetime ones, None in object ones), Polars at its
   // first and last row, None. pandas' shifted int64 column pairs each
   // label with a float target.
   struct FrameFix{bool on=false;std::string null_label;std::map<std::string,std::string> target_float;std::map<std::string,std::string> source_name,target_name,start_name,end_name;};
   FrameFix frame_fix;
   const auto fix_frame_footprint=[&](Footprint& fp){
    if(!frame_fix.on)return;
    // Round HV: pandas' DFG groups the successive rows by the activity and
    // its shifted copy, each level factorized on its own, so a pair names
    // its source by the first object of its class among the rows followed
    // in their case and its target by the first among the rows that follow;
    // groupby's first() and last() name the start and end activities.
    if(!frame_fix.source_name.empty()||!frame_fix.target_name.empty()){
     const auto look=[](const std::map<std::string,std::string>& names,const std::string& x){const auto it=names.find(x);return it==names.end()?x:it->second;};
     const auto pair_of=[&](const FootprintPair& pair){return FootprintPair{look(frame_fix.source_name,pair.first),look(frame_fix.target_name,pair.second)};};
     std::map<FootprintPair,std::uint64_t> dfg;for(const auto& [pair,count]:fp.dfg)dfg[pair_of(pair)]+=count;fp.dfg=std::move(dfg);
     for(auto* pairs:{&fp.sequence,&fp.parallel}){std::set<FootprintPair> moved;for(const auto& pair:*pairs)moved.insert(pair_of(pair));*pairs=std::move(moved);}
    }
    for(auto [names,set]:{std::pair{&frame_fix.start_name,&fp.start_activities},std::pair{&frame_fix.end_name,&fp.end_activities}}){
     if(names->empty())continue;std::set<std::string> moved;for(const auto& x:*set){const auto it=names->find(x);moved.insert(it==names->end()?x:it->second);}*set=std::move(moved);
    }
    if(!frame_fix.target_float.empty()){
     const auto retarget=[&](const FootprintPair& pair){const auto it=frame_fix.target_float.find(pair.second);return it==frame_fix.target_float.end()?pair:FootprintPair{pair.first,it->second};};
     std::map<FootprintPair,std::uint64_t> dfg;for(const auto& [pair,count]:fp.dfg)dfg[retarget(pair)]+=count;fp.dfg=std::move(dfg);
     for(auto* pairs:{&fp.sequence,&fp.parallel}){std::set<FootprintPair> moved;for(const auto& pair:*pairs)moved.insert(retarget(pair));*pairs=std::move(moved);}
    }
   };
   // The observed footprint keeps its null flags; its conformance reads the
   // missing label as the column's NaN object.
   std::optional<Footprint> conformance_observed;
   const auto checked_observed=[&]()->const Footprint&{
    if(!frame_fix.on||!observed||!(observed->activities_include_null||observed->start_activities_include_null||observed->end_activities_include_null))return *observed;
    if(!conformance_observed){
     conformance_observed=*observed;auto& fp=*conformance_observed;
     const auto add=[&](bool& flag,std::set<std::string>& labels){if(!flag)return;labels.insert(frame_fix.null_label+'\x1e');flag=false;typed_labels=true;};
     add(fp.activities_include_null,fp.activities);add(fp.start_activities_include_null,fp.start_activities);add(fp.end_activities_include_null,fp.end_activities);
    }
    return *conformance_observed;
   };
   const auto typed_key=[&]{return !raw_log&&active&&(active->file().format=="xes"||active->file().format=="csv")&&discovery_options&&!discovery_options->activity_attribute.empty()&&discovery_options->activity_attribute!="concept:name";};
   const auto typed_frame=[&](const EventTable& table,bool polars)->const EventTable*{
    const auto& key=discovery_options->activity_attribute;
    const auto found=std::find(table.columns.begin(),table.columns.end(),key);
    const auto& case_key=discovery_options->case_id_attribute.empty()?std::string("case:concept:name"):discovery_options->case_id_attribute;
    // A key that is also the timestamp or start column keeps its cells, which
    // those reads need.
    if(key==case_key||found==table.columns.end()||key==discovery_options->timestamp_attribute||(discovery_options->start_timestamp_attribute&&key==*discovery_options->start_timestamp_attribute))return nullptr;
    const auto at=static_cast<std::size_t>(found-table.columns.begin());
    auto typed=minera::frame_typed_activities(table,at,polars,true);
    frame_fix=FrameFix{true,polars?"None":"nan",{}};
    if(!typed||typed->cells.size()!=table.rows.size())return nullptr;
    if(!polars&&typed->dict)throw std::invalid_argument("TypeError: unhashable type: 'dict'");
    // Round HU (observed black-box): pandas' footprints read the frame sorted
    // by case, start, timestamp and row, so a class of equal numbers (-0.0
    // and 0.0) is named by its first object in that order. Polars' unique
    // and group_by keep their own (declared).
    if(!polars){
     const auto column_at=[&](const std::string& name)->std::optional<std::size_t>{const auto it=std::find(table.columns.begin(),table.columns.end(),name);if(it==table.columns.end())return std::nullopt;return static_cast<std::size_t>(it-table.columns.begin());};
     const auto case_at=column_at(case_key);
     std::vector<std::optional<std::size_t>> time_ats;
     if(discovery_options->start_timestamp_attribute)time_ats.push_back(column_at(*discovery_options->start_timestamp_attribute));
     time_ats.push_back(column_at(discovery_options->timestamp_attribute.empty()?std::string("time:timestamp"):discovery_options->timestamp_attribute));
     if(case_at){
      const std::size_t n=table.rows.size();
      std::vector<minera::python::Scalar> cases(n);
      std::vector<std::vector<std::optional<minera::ParsedExactTimestamp>>> times(time_ats.size(),std::vector<std::optional<minera::ParsedExactTimestamp>>(n));
      for(std::size_t r=0;r<n;++r){
       const auto& row=table.rows[r];
       cases[r]=*case_at<row.size()&&row[*case_at]&&!row[*case_at]->is_null?minera::python::from_attribute(*row[*case_at]):minera::python::real(std::nan(""));
       for(std::size_t k=0;k<time_ats.size();++k)if(time_ats[k]&&*time_ats[k]<row.size()&&row[*time_ats[k]]&&!row[*time_ats[k]]->is_null)times[k][r]=minera::parse_timestamp_exact(row[*time_ats[k]]->value);
      }
      std::vector<std::size_t> order(n);for(std::size_t r=0;r<n;++r)order[r]=r;
      try{
       // The case level's order is pandas' safe_sort (numbers before text);
       // a missing case sorts last.
       std::vector<std::vector<minera::python::Scalar>> keys(n);for(std::size_t r=0;r<n;++r)keys[r]={cases[r]};
       std::vector<std::size_t> rank(n,std::numeric_limits<std::size_t>::max());
       {const auto groups=minera::python::groupby(keys);for(std::size_t g=0;g<groups.size();++g)for(const auto r:groups[g].rows)rank[r]=g;}
       std::stable_sort(order.begin(),order.end(),[&](std::size_t a,std::size_t b){
        if(rank[a]!=rank[b])return rank[a]<rank[b];
        for(const auto& t:times){
         if(!t[a]||!t[b]){if(t[a].has_value()!=t[b].has_value())return t[a].has_value();continue;}
         if(t[a]->seconds!=t[b]->seconds)return t[a]->seconds<t[b]->seconds;
         if(t[a]->nanoseconds!=t[b]->nanoseconds)return t[a]->nanoseconds<t[b]->nanoseconds;
        }
        return false;
       });
       std::map<std::string,std::size_t> first;for(const auto r:order)first.emplace(typed->cells[r].identity,r);
       const std::set<std::string> in_use(typed->names.begin(),typed->names.end());
       std::map<std::string,std::string> rename;
       for(const auto& [identity,row]:first){
        (void)identity;
        const auto& cell=typed->cells[row];
        if(cell.missing||cell.type=="str"||cell.label==typed->names[row]||in_use.count(cell.label))continue;
        rename.emplace(typed->names[row],cell.label);
       }
       for(auto& name:typed->names){const auto it=rename.find(name);if(it!=rename.end())name=it->second;}
       // Round HV: the names of each pair level and of groupby's first and
       // last rows (fix_frame_footprint); a missing case pairs with no row.
       const std::set<std::string> renamed_use(typed->names.begin(),typed->names.end());
       const auto plain=[&](std::size_t r){const auto& c=typed->cells[r];return !(c.missing||c.nan||c.type=="NaTType"||c.type=="NoneType");};
       const auto shown=[&](std::size_t r)->std::optional<std::string>{const auto& c=typed->cells[r];if(!plain(r)||c.type=="str"||c.type=="Timestamp"||c.type=="datetime.datetime"||c.label==typed->names[r]||renamed_use.count(c.label))return std::nullopt;return c.label;};
       const auto same_case=[&](std::size_t a,std::size_t b){return rank[a]==rank[b]&&rank[a]!=std::numeric_limits<std::size_t>::max()&&!minera::python::is_missing(cases[a]);};
       const auto note=[&](std::map<std::string,std::string>& names,std::size_t r){if(typed->cells[r].type=="str"||names.count(typed->names[r]+'\x1e'))return;names.emplace(typed->names[r]+'\x1e',shown(r)?*shown(r)+'\x1e':typed->names[r]+'\x1e');};
       std::optional<std::size_t> last_plain;
       for(std::size_t i=0;i<n;++i){
        const auto r=order[i];
        const bool next=i+1<n&&same_case(r,order[i+1]),prev=i>0&&same_case(order[i-1],r);
        if(plain(r)){if(next)note(frame_fix.source_name,r);if(prev)note(frame_fix.target_name,r);}
        const bool opens=!prev;
        if(opens)last_plain.reset();
        if(rank[r]==std::numeric_limits<std::size_t>::max()||minera::python::is_missing(cases[r]))continue;
        if(plain(r)){if(!last_plain)note(frame_fix.start_name,r);last_plain=r;}
        if(!next&&last_plain)note(frame_fix.end_name,*last_plain);
       }
       // Identity maps add nothing.
       for(auto* names:{&frame_fix.source_name,&frame_fix.target_name,&frame_fix.start_name,&frame_fix.end_name})
        for(auto it=names->begin();it!=names->end();)it=it->first==it->second?names->erase(it):std::next(it);
      }catch(const minera::python::TypeError&){}
     }
    }
    const auto null_cell=[](const minera::FrameActivityCell& cell){return cell.missing||cell.nan||cell.type=="NaTType"||cell.type=="NoneType";};
    if(!polars){
     bool dates=true,texts=true,floats=true,ints=true;
     for(const auto& cell:typed->cells){if(null_cell(cell)){ints=false;continue;}dates=dates&&cell.type=="Timestamp";texts=texts&&cell.type=="str";floats=floats&&cell.type=="float";ints=ints&&cell.type=="int";}
     frame_fix.null_label=dates&&!texts?"NaT":texts||floats?"nan":"None";
     // Round HV: an object column of Python ints (one past 64 bits, or one
     // past int64 beside a negative one) shifts as objects, ints kept.
     if(ints){
      const auto past=[](const std::string& label,const char* limit){const std::string digits=label[0]=='-'?label.substr(1):label;const std::string bound(limit);return digits.size()>bound.size()||(digits.size()==bound.size()&&digits>bound);};
      bool beyond=false,above=false,negative=false;
      for(const auto& cell:typed->cells){if(cell.type!="int"||cell.label.empty())continue;const bool minus=cell.label[0]=='-';negative=negative||minus;if(past(cell.label,"18446744073709551615"))beyond=true;else if(!minus&&past(cell.label,"9223372036854775807"))above=true;}
      if(beyond||(above&&negative))ints=false;
     }
     if(ints&&!typed->cells.empty())for(std::size_t row=0;row<typed->cells.size();++row)frame_fix.target_float.emplace(typed->names[row]+'\x1e',minera::python::float_repr(static_cast<double>(typed->cells[row].number))+'\x1e');
    }
    // A class of dates prints as its first cell's XES text, as the frame's
    // own path prints dates.
    std::map<std::string,std::string> date_text;
    for(std::size_t row=0;row<typed->cells.size();++row){const auto& cell=typed->cells[row];if(null_cell(cell)||(cell.type!="Timestamp"&&cell.type!="datetime.datetime"))continue;if(at<table.rows[row].size()&&table.rows[row][at]){auto text=table.rows[row][at]->value;if(text.size()>10&&text[10]==' ')text[10]='T';date_text.emplace(typed->names[row],std::move(text));}}
    typed_table=table;
    for(std::size_t row=0;row<typed_table->rows.size();++row){
     const auto& cell=typed->cells[row];
     auto& slot=typed_table->rows[row];if(slot.size()<=at)slot.resize(at+1);
     if(null_cell(cell)){slot[at].reset();continue;}
     const auto dated=date_text.find(typed->names[row]);
     EventAttribute text{key,cell.type=="str"?cell.label:(dated!=date_text.end()?dated->second:typed->names[row])+'\x1e',AttributeKind::kString};
     slot[at]=std::move(text);
    }
    if(!typed_table->dtypes.empty()&&at<typed_table->dtypes.size())typed_table->dtypes[at]=polars?"String":"object";
    typed_labels=true;return &*typed_table;
   };
   // The Polars copy of an object case column holds str() of each cell, so
   // cells that print alike (True and 'True') are one case (round HT).
   std::optional<EventTable> case_text;
   const auto polars_case_text=[&](const EventTable& table)->const EventTable*{
    const auto& case_key=discovery_options->case_id_attribute.empty()?std::string("case:concept:name"):discovery_options->case_id_attribute;
    const auto found=std::find(table.columns.begin(),table.columns.end(),case_key);
    if(found==table.columns.end())return nullptr;
    const auto at=static_cast<std::size_t>(found-table.columns.begin());
    const auto typed=minera::frame_typed_activities(table,at,true,false);
    if(!typed||typed->cells.size()!=table.rows.size())return nullptr;
    bool object=false;for(const auto& cell:typed->cells)if(!cell.missing&&cell.type=="str")object=true;
    if(!object)return nullptr;
    case_text=table;
    for(std::size_t row=0;row<case_text->rows.size();++row){
     const auto& cell=typed->cells[row];if(cell.missing)continue;
     auto& slot=case_text->rows[row];if(slot.size()<=at)slot.resize(at+1);
     slot[at]=EventAttribute{case_key,cell.label,AttributeKind::kString};
    }
    return &*case_text;
   };
   // Round HV: each event's class label and own printed object, for
   // name_footprint_as_met.
   std::vector<std::vector<std::string>> typed_names,typed_shown;std::optional<std::vector<std::vector<std::string>>> trace_classes;
   const auto typed_event_log=[&](const EventLog& log,bool polars_none=false)->const EventLog*{
    const auto& key=discovery_options->activity_attribute;
    // Round HU: a CSV upload's log shape reads convert_to_event_log's cells
    // of format_dataframe's frame (csv_keyed_family).
    auto keyed=active->file().format=="csv"?csv_keyed_family(log,key):legacy_keyed_family(log,key,true);
    if(!keyed)return nullptr;
    if(keyed->any_absent)throw std::invalid_argument("KeyError: "+minera::detail::frame_python_str_repr(key));
    if(keyed->any_dict)throw std::invalid_argument("TypeError: unhashable type: 'dict'");
    typed_names.assign(keyed->log.traces.size(),{});typed_shown.assign(keyed->log.traces.size(),{});
    // Round HV: the Polars copy of a CSV frame holds str() of an object
    // column's cells (Python ints, booleans beside a gap), as
    // typed_csv_frame_table.
    bool polars_text=false;
    if(polars_none&&log.dataframe_columns)if(const auto column=csv_frame_column(*log.dataframe_columns,key))
     polars_text=column->role!=FirstClassAttributeRole::kCaseId&&(column->type==DataFrameColumnType::kObject||(column->type==DataFrameColumnType::kBool&&column->missing_cell));
    for(std::size_t t=0;t<keyed->log.traces.size();++t)for(std::size_t e=0;e<keyed->log.traces[t].events.size();++e){
     auto& event=keyed->log.traces[t].events[e];
     const bool text=t<keyed->types.size()&&e<keyed->types[t].size()&&keyed->types[t][e].empty();
     const std::string printed=t<keyed->printed.size()&&e<keyed->printed[t].size()?keyed->printed[t][e]:event.activity;
     const bool missing=t<keyed->missing.size()&&e<keyed->missing[t].size()&&keyed->missing[t][e];
     event.activity=text?printed:event.activity+'\x1e';
     std::string own=text||missing?std::string():printed+'\x1e';
     // Round HU: a CSV log's dates (str() of a Timestamp) print as the
     // frame paths print dates, ISO text.
     if(!text&&t<keyed->types.size()&&e<keyed->types[t].size()&&(keyed->types[t][e]=="Timestamp"||keyed->types[t][e]=="datetime.datetime")){if(event.activity.size()>10&&event.activity[10]==' ')event.activity[10]='T';if(own.size()>10&&own[10]==' ')own[10]='T';}
     // Round HV: a Polars frame's records hold None for every gap, one object.
     if(polars_none&&missing){event.activity="None\x1e";own.clear();}
     else if(polars_text&&!text){event.activity=printed;own.clear();}
     if(own==event.activity)own.clear();
     typed_names[t].push_back(event.activity);typed_shown[t].push_back(std::move(own));
     if(event.activity_attribute){event.activity_attribute->value=event.activity;event.activity_attribute->kind=AttributeKind::kString;event.activity_attribute->typed_value={};}
    }
    typed_log=std::move(keyed->log);
    discovery_options->activity_attribute="concept:name";
    typed_labels=true;return &*typed_log;
   };
   // Round HU (observed black-box): trace_by_trace on a frame converts it
   // to an EventLog first (to_event_log of its records): one trace per case
   // object in order of first appearance, the rows in frame order. pandas'
   // records box a float64 column's NaN per row and an object column's held
   // NaN per source trace (pandas_nan_identities); Polars' copy groups by its
   // cells (str() of an object column's, null one case).
   std::optional<EventLog> frame_log;
   const auto frame_traces_log=[&]()->const EventLog*{
    if(raw_log||!active||active->file().format!="xes")return nullptr;
    const auto kind=active->selected_kind();
    const bool polars=kind==EventDataKind::kLazyEventTable;
    if(!polars&&kind!=EventDataKind::kEventTable)return nullptr;
    const std::string case_key=discovery_options->case_id_attribute.empty()?std::string("case:concept:name"):discovery_options->case_id_attribute;
    std::optional<EventTable> materialized,present;
    if(polars)materialized=active->checked_lazy().materialize();
    const auto& table=minera::detail::xes_frame_present_columns(polars?*materialized:active->checked_table(),present);
    const auto found=std::find(table.columns.begin(),table.columns.end(),case_key);
    if(found==table.columns.end())return nullptr;
    const auto at=static_cast<std::size_t>(found-table.columns.begin());
    auto records=minera::detail::diagnostics_records(table.columns,table.rows);
    minera::detail::pandas_frame_records(records);
    if(polars)minera::detail::polars_copy_records(records);
    std::vector<std::string> identities;
    if(!polars){
     std::vector<bool> absent(table.rows.size(),false);
     for(std::size_t r=0;r<table.rows.size();++r)absent[r]=at>=table.rows[r].size()||!table.rows[r][at]||table.rows[r][at]->is_null;
     const auto traces=xes_record_traces(*active);
     identities=minera::detail::pandas_nan_identities(records,table.columns,case_key,absent,traces.empty()?nullptr:&traces);
    }
    std::vector<std::vector<std::size_t>> groups;std::map<std::string,std::size_t> group_of;
    for(std::size_t r=0;r<records.size();++r){
     const EventAttribute* glue=nullptr;
     for(const auto& field:records[r])if(field.key==case_key){glue=&field;break;}
     if(!glue)return nullptr;
     std::string identity;
     if(r<identities.size()&&!identities[r].empty())identity=identities[r];
     else if(polars&&glue->is_null)identity="\x01null";
     else identity=minera::python::identity(minera::python::from_attribute(minera::detail::diagnostics_present_cell(*glue)));
     const auto [it,added]=group_of.emplace(identity,groups.size());
     if(added)groups.emplace_back();
     groups[it->second].push_back(r);
    }
    const auto regrouped=frame_case_groups_detail::regroup_rows(table,at,case_key,groups);
    LogConversionOptions conversion;conversion.case_id_key=case_key;
    frame_log=minera::event_data_to_event_log(EventDataView(regrouped),conversion);
    if(!typed_key())return &*frame_log;
    // A typed key reads each record's object: the case columns are trace
    // attributes (KeyError), each other cell as the frame types it.
    const auto& key=discovery_options->activity_attribute;
    const auto key_at=std::find(regrouped.columns.begin(),regrouped.columns.end(),key);
    if(key.rfind("case:",0)==0||key_at==regrouped.columns.end())throw std::invalid_argument("KeyError: "+minera::detail::frame_python_str_repr(key));
    const auto typed=minera::frame_typed_activities(regrouped,static_cast<std::size_t>(key_at-regrouped.columns.begin()),polars,true);
    std::size_t events=0;for(const auto& trace:frame_log->traces)events+=trace.events.size();
    if(!typed||typed->cells.size()!=events)return &*frame_log;
    if(!polars&&typed->dict)throw std::invalid_argument("TypeError: unhashable type: 'dict'");
    std::size_t row=0;
    for(auto& trace:frame_log->traces)for(auto& event:trace.events){
     const auto& cell=typed->cells[row];
     event.activity=cell.type=="str"?cell.label:typed->names[row]+'\x1e';
     ++row;
     if(event.activity_attribute){event.activity_attribute->value=event.activity;event.activity_attribute->kind=AttributeKind::kString;event.activity_attribute->typed_value={};}
     else event.activity_attribute=EventAttribute{"concept:name",event.activity,AttributeKind::kString};
    }
    discovery_options->activity_attribute="concept:name";
    typed_labels=true;
    return &*frame_log;
   };
   // pandas' Categorical of the case column (round HT, observed black-box):
   // a date beside a number has no order.
   const auto pandas_case_order=[&](const EventTable& table){
    const auto found=std::find(table.columns.begin(),table.columns.end(),discovery_options->case_id_attribute.empty()?std::string("case:concept:name"):discovery_options->case_id_attribute);
    // An activity key naming the case column fails on its duplicate label first.
    if(found==table.columns.end()||*found==discovery_options->activity_attribute)return;
    const auto at=static_cast<std::size_t>(found-table.columns.begin());
    bool date=false,number=false;
    for(const auto& row:table.rows){if(at>=row.size()||!row[at]||row[at]->is_null)continue;const auto value=minera::python::from_attribute(*row[at]);if(minera::python::is_missing(value))continue;if(value.kind==minera::python::Scalar::Kind::kDate)date=true;else if(value.kind==minera::python::Scalar::Kind::kInt||value.kind==minera::python::Scalar::Kind::kFloat||value.kind==minera::python::Scalar::Kind::kBool)number=true;}
    if(date&&number)throw std::invalid_argument("TypeError: 'values' is not ordered, please explicitly specify the categories order by passing in a categories argument.");
   };
   if(discover){
    prepare_source("preparation");
    frame_keys();
    if(discovery_variant=="entire_event_log"){const EventLog* typed=typed_key()?typed_event_log(diagnostic_log("preparation")):nullptr;const auto& log=typed?*typed:diagnostic_log("preparation");invoke("discover_footprints(log, discovery_options)","preparation","EventLog",[&]{observed=discover_footprints(log,*discovery_options);if(typed)name_footprint_as_met(*observed,typed_names,typed_shown,0,typed_names.size());});}
    else if(discovery_variant=="trace_by_trace"){const auto& session_log=diagnostic_log("preparation");const EventLog* converted=frame_traces_log();const auto& base=converted?*converted:session_log;const bool polars_none=active&&active->file().format=="csv"&&active->selected_kind()==EventDataKind::kLazyEventTable;const EventLog* typed=!converted&&typed_key()?typed_event_log(base,polars_none):nullptr;const auto& log=typed?*typed:base;invoke("discover_trace_footprints(log, discovery_options)","preparation","EventLog",[&]{observed_vector=discover_trace_footprints(log,*discovery_options);if(typed){trace_classes=typed_names;trace_classes->resize(observed_vector->size());}if(typed)for(std::size_t t=0;t<observed_vector->size();++t)name_footprint_as_met((*observed_vector)[t],typed_names,typed_shown,t,t+1);});}
    else if(discovery_variant=="entire_dataframe"){std::optional<EventTable> converted;const EventTable* table=nullptr;if(raw_log)invoke("prepare_footprints_event_table(log, discovery_options)","preparation","EventLog",[&]{converted=prepare_footprints_event_table(*raw_log,*discovery_options);table=&*converted;});else invoke("ActiveEventSource::checked_table()","preparation","ActiveEventSource",[&]{const auto* frame=csv_frame();table=frame?frame:&active->checked_table();if(!frame&&active->file().format=="xes")table=&minera::detail::xes_frame_present_columns(*table,converted);if(typed_key()){/* Round HU: a CSV upload's typed frame (read_csv's objects, its gaps NaN) */if(frame){csv_typed=typed_csv_frame_table(*active,false);if(csv_typed)if(const auto* typed=typed_frame(*csv_typed,false))table=typed;}else if(const auto* typed=typed_frame(*table,false))table=typed;}});invoke("discover_footprints(table, discovery_options)","preparation","EventTable",[&]{auto found=discover_footprints(*table,*discovery_options);/* pandas' own frame checks come first; unsorted frames fail on their own compare */if(!raw_log&&!csv_frame()&&active->file().format=="xes"&&discovery_options->sort_required)pandas_case_order(*table);observed=std::move(found);fix_frame_footprint(*observed);});}
    else{std::optional<LazyEventTable> converted;const LazyEventTable* lazy=nullptr;if(raw_log)invoke("prepare_footprints_lazy_table(log, discovery_options)","preparation","EventLog",[&]{converted=prepare_footprints_lazy_table(*raw_log,*discovery_options);lazy=&*converted;});else invoke("ActiveEventSource::checked_lazy()","preparation","ActiveEventSource",[&]{if(const auto* frame=csv_frame()){const EventTable* typed=nullptr;if(typed_key()){csv_typed=typed_csv_frame_table(*active,true);if(csv_typed)typed=typed_frame(*csv_typed,true);}if(typed){typed_lazy=LazyEventTable::from_table(*typed);lazy=&*typed_lazy;}else{frame_lazy=LazyEventTable::from_table(*frame);lazy=&*frame_lazy;}}else if(active->file().format=="xes"){std::optional<EventTable> present;const auto materialized=active->checked_lazy().materialize();const auto& present_kept=minera::detail::xes_frame_present_columns(materialized,present,true);const auto* cased=polars_case_text(present_kept);const auto& kept=cased?*cased:present_kept;const auto* typed=typed_key()?typed_frame(kept,true):nullptr;if(typed){typed_lazy=LazyEventTable::from_table(*typed);lazy=&*typed_lazy;}else if(present||cased){frame_lazy=LazyEventTable::from_table(kept);lazy=&*frame_lazy;}else lazy=&active->checked_lazy();}else lazy=&active->checked_lazy();});invoke("discover_footprints(lazy, discovery_options)","preparation","LazyEventTable",[&]{observed=discover_footprints(*lazy,*discovery_options);fix_frame_footprint(*observed);});}
   }
   if(spec.source)(void)diagnostic_log("preparation");
   phase="native_error";
   const auto primary=[&](std::string_view name,std::string_view kind,const auto& call){invoke(name,"primary",kind,call);};
   if(operation=="log_model")primary("check_footprints_log_model(observed, model, options)","Footprint",[&]{result_value=serialize_footprints_workbench_json(check_footprints_log_model(checked_observed(),*model,*log_options));});
   else if(operation=="log_model_traces")primary("check_footprints_log_model(observed_vector, model, options)","vector<Footprint>",[&]{primary_violations=check_footprints_log_model(*observed_vector,*model,*log_options);result_value=serialize_footprints_workbench_json(*primary_violations);});
   else if(operation=="log_extensive"||operation=="log_extensive_compare")primary(operation=="log_extensive"?"check_footprints_log_extensive(observed, model)":"LogExtensiveVariant::compare(observed, model, check_act_always_executed)","Footprint",[&]{primary_extensive=operation=="log_extensive"?check_footprints_log_extensive(checked_observed(),*model):fc::LogExtensiveVariant::compare(checked_observed(),*model,compare_options->check_act_always_executed);result_value=serialize_footprints_workbench_json(*primary_extensive);});
   else if(operation=="trace_extensive")primary("check_footprints_trace_extensive(observed_vector, model, options)","vector<Footprint>",[&]{primary_extensives=check_footprints_trace_extensive(*observed_vector,*model,*trace_options);/* Round HV: pm4py reuses the result of the first trace whose tuple of objects is equal (its conf_traces cache), named as that trace's */if(trace_classes){std::map<std::vector<std::string>,std::size_t> seen;for(std::size_t t=0;t<primary_extensives->size()&&t<trace_classes->size();++t){const auto [it,added]=seen.emplace((*trace_classes)[t],t);if(!added)(*primary_extensives)[t]=(*primary_extensives)[it->second];}}result_value=serialize_footprints_workbench_json(*primary_extensives);});
   else if(operation=="precision")primary("fp_precision(observed, model)","Footprint",[&]{result_value=serialize_footprints_workbench_json(fp_precision(checked_observed(),*model));});
   else if(operation=="fitness")primary("fp_fitness(observed, model, supplied_extensive)","Footprint",[&]{result_value=serialize_footprints_workbench_json(fp_fitness(checked_observed(),*model,*extensive_input));});
   else if(operation=="fitness_traces")primary("fp_fitness(observed_vector, model, supplied_extensive_vector)","vector<Footprint>",[&]{result_value=serialize_footprints_workbench_json(fp_fitness(*observed_vector,*model,*extensive_vector_input));});
   else if(operation=="diagnostics_log_model")primary("log_model.get_diagnostics_dataframe(source, supplied_violations, case_id_key)","EventDataView",[&]{result_value=serialize_event_table_input_json(fdf::log_model(diagnostics_view("primary"),*violations_input,diagnostics_case_key(),diagnostics_traces()));});
   else if(operation=="diagnostics_trace_extensive")primary("trace_extensive.get_diagnostics_dataframe(source, supplied_extensive_vector, case_id_key)","EventDataView",[&]{result_value=serialize_event_table_input_json(fdf::trace_extensive(diagnostics_view("primary"),*extensive_vector_input,diagnostics_case_key(),diagnostics_traces()));});
   else if(operation=="finalize_extensive")primary("LogExtensiveVariant::finalize(owned_copy)","FootprintsExtensiveResult",[&]{auto copy=*extensive_input;fc::LogExtensiveVariant::finalize(copy);result_value="{\"before\":"+serialize_footprints_workbench_json(*extensive_input)+",\"after\":"+serialize_footprints_workbench_json(copy)+'}';});
   else if(operation=="flatten")primary("EvaluationUtility::flatten(observed_vector)","vector<Footprint>",[&]{result_value=serialize_footprints_workbench_json(fc::EvaluationUtility::flatten(*observed_vector));});
   else if(operation=="flatten_conformance")primary("EvaluationUtility::flatten_conformance(supplied_extensive_vector)","vector<FootprintsExtensiveResult>",[&]{result_value=serialize_footprints_workbench_json(fc::EvaluationUtility::flatten_conformance(*extensive_vector_input));});
   else if(operation=="project")primary("FootprintRelationProjection::project(observed)","Footprint",[&]{result_value=serialize_footprints_workbench_json(fc::FootprintRelationProjection::project(*observed));});
   else if(operation=="relation_configurations")primary("FootprintRelationProjection::relation_configurations(observed)","Footprint",[&]{result_value=serialize_footprints_workbench_json(fc::FootprintRelationProjection::relation_configurations(*observed));});
   else if(operation=="relation_activities")primary("FootprintRelationProjection::relation_activities(relations)","set<FootprintPair>",[&]{result_value=serialize_footprints_workbench_json(fc::FootprintRelationProjection::relation_activities(*relations_input));});
   else if(operation=="tree_decorations")primary("TreeVisualizationProjection::decorate(tree, relations, start, end, always)","ProcessTree",[&]{result_value=serialize_footprints_workbench_json(fc::TreeVisualizationProjection::decorate(*tree,decoration_input->relations,decoration_input->start_activities,decoration_input->end_activities,decoration_input->activities_always_happening));});
   else primary("TreeVisualizationProjection::decorate(tree, supplied_extensive)","ProcessTree",[&]{result_value=serialize_footprints_workbench_json(fc::TreeVisualizationProjection::decorate(*tree,*extensive_input));});
   executed=true;
   if(include_diagnostics){try{const auto view=diagnostics_view("diagnostics");if(primary_violations)invoke("log_model.get_diagnostics_dataframe(source, primary_violations, case_id_key)","diagnostics","EventDataView",[&]{diagnostics_json="{\"type\":\"log_model_diagnostics\",\"value\":"+serialize_event_table_input_json(fdf::log_model(view,*primary_violations,diagnostics_case_key(),diagnostics_traces()))+'}';});else invoke("trace_extensive.get_diagnostics_dataframe(source, primary_extensive_vector, case_id_key)","diagnostics","EventDataView",[&]{diagnostics_json="{\"type\":\"trace_extensive_diagnostics\",\"value\":"+serialize_event_table_input_json(fdf::trace_extensive(view,*primary_extensives,diagnostics_case_key(),diagnostics_traces()))+'}';});}catch(const std::exception& e){diagnostics_error=error_value("native_error",e);}}
   if(include_metrics){
    std::string precision="null",fitness="null",precision_error="null",fitness_error="null",flattened="null";std::optional<Footprint> flat;
    try{const Footprint* scalar_observed=observed?&*observed:nullptr;if(!scalar_observed){invoke("EvaluationUtility::flatten(observed_vector)","metrics","vector<Footprint>",[&]{flat=fc::EvaluationUtility::flatten(*observed_vector);});flattened=serialize_footprints_workbench_json(*flat);scalar_observed=&*flat;}invoke("fp_precision(observed, model)","metrics","Footprint",[&]{precision=serialize_footprints_workbench_json(fp_precision(*scalar_observed,*model));});}catch(const std::exception& e){precision_error=error_value("native_error",e);metrics_error=precision_error;}
    try{if(primary_extensives)invoke("fp_fitness(observed_vector, model, primary_extensive_vector)","metrics","vector<Footprint>",[&]{fitness=serialize_footprints_workbench_json(fp_fitness(*observed_vector,*model,*primary_extensives));});else invoke("fp_fitness(observed, model, primary_extensive)","metrics","Footprint",[&]{fitness=serialize_footprints_workbench_json(fp_fitness(checked_observed(),*model,*primary_extensive));});}catch(const std::exception& e){fitness_error=error_value("native_error",e);if(metrics_error=="null")metrics_error=fitness_error;}
    metrics_json="{\"precision\":{\"value\":"+precision+",\"error\":"+precision_error+"},\"fitness\":{\"value\":"+fitness+",\"error\":"+fitness_error+"},\"flattened_observed\":"+flattened+'}';
   }
  }catch(const std::exception& e){failure=error_value(phase,e);}
  const auto result_json=executed?"{\"type\":"+q(spec.result)+",\"value\":"+result_value+'}':std::string("null");
  std::map<std::string,std::string> exports;
  const auto export_value=[&](const std::string& key,const auto& produce){try{exports[key]=produce();}catch(const std::exception& e){exports[key+"_error"]=e.what();}};
  if(model)export_value("model_json",[&]{return serialize_footprints_workbench_json(*model);});
  if(observed||observed_vector)export_value("observed_json",observed_json);
  if(conformance_json()!="null")export_value("conformance_json",conformance_json);
  if(executed)export_value("result_json",[&]{return result_value;});
  if(raw_log||prepared_log||(active&&active->checked_log_if_available()))export_value("source_xes",[&]{std::string result;const auto& log=raw_log?*raw_log:prepared_log?*prepared_log:active->checked_log();invoke("to_xes(source_log)","export","EventLog",[&]{result=to_xes(log,"Original footprints source");});return result;});
  if(tree){export_value("tree_json",[&]{return serialize_process_tree_alignment_input_json(*tree);});export_value("tree_ptml",[&]{if(!process_tree_alignment_export_indices_safe(*tree))throw std::invalid_argument("Model export is unavailable because an activity leaf index is outside the native activity registry.");std::string result;invoke("to_ptml(tree)","export","ProcessTree",[&]{result=to_ptml(*tree,"Original footprints tree");});return result;});}
  calls+=']';
  std::string exports_json="{";for(const auto& key:{"model_json","observed_json","conformance_json","source_xes","tree_ptml","tree_json","result_json"}){if(exports_json.size()>1)exports_json+=',';const auto value=[&](const std::string& n){const auto it=exports.find(n);return it==exports.end()?std::string("null"):q(it->second);};exports_json+=q(key)+':'+value(key)+','+q(std::string(key)+"_error")+':'+value(std::string(key)+"_error");}exports_json+='}';
  const auto map_members=[&](const std::set<std::string>& values){std::string r="[";for(const auto& v:values){if(r.size()>1)r+=',';r+=q(v);}return r+']';};
  std::string options="{",supplied_options="{";for(const auto& [group,value]:options_json){if(options.size()>1){options+=',';supplied_options+=',';}options+=q(group)+':'+value;supplied_options+=q(group)+':'+map_members(option_members[group]);}options+='}';supplied_options+='}';
  std::map<std::string,std::string> after;if(model)after["model_file"]=serialize_footprints_workbench_json(*model);if(observed||observed_vector)after["observed_file"]=observed_json();if(conformance_json()!="null")after["conformance_file"]=conformance_json();if(tree)after["tree_file"]=serialize_process_tree_alignment_input_json(*tree);if(raw_log||active)after["source_file"]=source_state();
  std::string context="{\"size_t_bytes\":"+std::to_string(sizeof(std::size_t))+",\"uploads\":{";
  for(const auto& role:roles){if(context.back()!='{')context+=',';context+=q(role)+':';const auto it=uploads.find(role);if(it==uploads.end()){context+="null";continue;}const auto& file=it->second;const auto [text,data]=encoded(file.content);(void)data;const auto kind=native_kind.find(role);context+="{\"dataset\":"+q(file.filename)+",\"bytes\":"+std::to_string(file.content.size())+",\"sha256\":"+q(footprints_workbench_sha256(file.content))+",\"encoding\":"+q(text?"utf8":"hex")+",\"format\":"+q(formats[role])+",\"native_kind\":"+(kind==native_kind.end()?std::string("null"):q(kind->second))+",\"supplied_members\":"+map_members(input_members[role])+",\"unchanged\":"+flag(!before.contains(role)||before[role]==after[role])+'}';}context+="}}";
  const auto role_original=[&](const std::string& role){const auto& file=uploads.at(role);return original(file.filename,file.content);};
  const std::string model_json=uploads.contains("model_file")?"{\"original\":"+role_original("model_file")+",\"footprint\":"+(model?serialize_footprints_workbench_json(*model):"null")+'}':"null";
  const std::string observed_role=(uploads.contains("observed_file")||(observed_mode=="source"&&!spec.observed.empty()))?"{\"original\":"+(uploads.contains("observed_file")?role_original("observed_file"):std::string("null"))+",\"mode\":"+q(observed_mode)+",\"type\":"+q(spec.observed.empty()?"footprint":spec.observed)+",\"value\":"+observed_json()+'}':"null";
  const std::string conformance_role=uploads.contains("conformance_file")?"{\"original\":"+role_original("conformance_file")+",\"type\":"+q(spec.conformance.empty()?"unknown":spec.conformance)+",\"value\":"+conformance_json()+'}':"null";
  const std::string source_role=uploads.contains("source_file")?"{\"original\":"+role_original("source_file")+",\"format\":"+q(source_format)+",\"raw_log\":"+(raw_log?serialize_footprints_workbench_raw_log_json(*raw_log):"null")+",\"active_source\":"+active_snapshot()+",\"prepared_log\":"+(prepared_log?serialize_footprints_workbench_raw_log_json(*prepared_log):"null")+",\"preparation_error\":"+nullable(source_preparation_error)+'}':"null";
  const std::string tree_role=uploads.contains("tree_file")?"{\"original\":"+role_original("tree_file")+",\"format\":"+q(tree_format)+",\"constructor_state\":"+(tree?serialize_process_tree_alignment_input_json(*tree):"null")+'}':"null";
  response.status=failure=="null"?200:400;
  // The marks may sit in JSON nested in JSON strings: an escape at depth n
  // carries 2^(n-1) backslashes before u001e.
  const auto unmark=[&](std::string body){if(!typed_labels)return body;std::string out;out.reserve(body.size());for(std::size_t at=0;at<body.size();){const char c=body[at];if(c=='\x1e'||c=='\x1f'){++at;continue;}if(c=='\\'){std::size_t end=at;while(end<body.size()&&body[end]=='\\')++end;const std::size_t run=end-at;if(end+5<=body.size()&&(run&(run-1))==0&&body.compare(end,4,"u001")==0&&(body[end+4]=='e'||body[end+4]=='E'||body[end+4]=='f'||body[end+4]=='F')){at=end+5;continue;}out.append(body,at,run);at=end;continue;}out+=c;++at;}return out;};
  response.set_content(unmark(active_source_safe_json("{\"family\":\"ORIGINAL_FOOTPRINTS_WORKBENCH\",\"operation\":"+q(operation)+",\"executed\":"+flag(executed)+",\"native_calls\":"+calls+",\"error\":"+failure+",\"diagnostics_error\":"+diagnostics_error+",\"metrics_error\":"+metrics_error+",\"requested\":{\"include_diagnostics\":"+flag(include_diagnostics)+",\"include_metrics\":"+flag(include_metrics)+"},\"input_context\":"+context+",\"model\":"+model_json+",\"observed\":"+observed_role+",\"conformance_input\":"+conformance_role+",\"source\":"+source_role+",\"tree\":"+tree_role+",\"submitted_options\":"+options+",\"configured_options\":"+options+",\"supplied_options\":"+supplied_options+",\"raw_controls\":"+raw_controls+",\"result\":"+result_json+",\"diagnostics\":"+diagnostics_json+",\"metrics\":"+metrics_json+",\"exports\":"+exports_json+'}')),"application/json");
 }catch(const std::exception& e){response.status=400;response.set_content(active_source_safe_json(error_json(e.what())),"application/json");}
}
