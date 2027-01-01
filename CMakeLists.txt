cmake_minimum_required(VERSION 3.20)

project(
  Minera
  VERSION 0.1.0
  DESCRIPTION "A fast C++ process mining core"
  LANGUAGES CXX
)

option(MINERA_BUILD_TESTS "Build Minera tests" ON)
# Round LM-C353: for a copy to pass on (`cmake --build build --target package`).
option(MINERA_PACKAGE "Link OpenSSL, SQLite, zlib and the C++ runtime into the programs, so that they run on computers without them" OFF)
set(MINERA_TEST_OPTIMIZATION "-O0" CACHE STRING
    "Optimization flag for test translation units (GCC/Clang); empty keeps the build type's")

if(MINERA_PACKAGE)
  set(OPENSSL_USE_STATIC_LIBS TRUE)
  if(MSVC)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
  elseif(NOT APPLE)
    # macOS has SQLite, zlib and the C++ runtime on every computer.
    set(CMAKE_FIND_LIBRARY_SUFFIXES .a .so)
    add_link_options(-static-libstdc++ -static-libgcc)
  endif()
endif()

# The reference rounds every multiply and add separately (CPython floats,
# NumPy's frozen 2.4.6 build), so fusing a*b+c into one FMA changes threshold
# decisions and parity bits. Clang contracts by default and GCC does wherever
# the target has FMA (every ARM64 Mac), so contraction is off everywhere;
# deliberate std::fma calls are unaffected. MSVC's default /fp:precise does
# not contract.
if(NOT MSVC)
  add_compile_options(-ffp-contract=off)
else()
  # Generated fixture tables exceed COFF's default 2^16 sections per object.
  # Sources are UTF-8 without a BOM and the core spells labels such as "▶",
  # "■" and "μs" literally; without /utf-8 MSVC reads them in the runner's
  # ANSI code page and re-encodes them (C4819), so read and emit UTF-8.
  add_compile_options(/bigobj /utf-8)
  # Linux and macOS give the main thread 8 MiB of stack and glibc threads
  # the same; Windows reserves the executable's /STACK for every thread,
  # 1 MiB by default. Reserve the POSIX size so recursion depth limits agree
  # (test executables reserve more below).
  add_link_options(/STACK:8388608)
endif()

# Reuse earlier compilations when ccache is installed; a rebuild after a small
# change then only recompiles what changed.
find_program(MINERA_CCACHE ccache)
if(MINERA_CCACHE AND NOT CMAKE_CXX_COMPILER_LAUNCHER)
  set(CMAKE_CXX_COMPILER_LAUNCHER "${MINERA_CCACHE}")
endif()

# A mining core lives or dies by codegen: an unoptimized build is 5-10x slower
# on real event logs. Default to Release when the user picks nothing (the
# usual `cmake -S . -B build` invocation), while leaving explicit choices and
# multi-config generators untouched.
if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
  set_property(CACHE CMAKE_BUILD_TYPE PROPERTY STRINGS
               Debug Release RelWithDebInfo MinSizeRel)
endif()

add_library(minera_core
  src/backend/alpha_miner.cpp
  src/backend/alpha_relations.cpp
  src/backend/alpha_event_data.cpp
  src/backend/alpha_result_json.cpp
  src/backend/activity_split.cpp
  src/backend/attribute_statistics.cpp
  src/backend/attribute_distribution.cpp
  src/backend/attribute_kde.cpp
  src/backend/boundary_activities.cpp
  src/backend/filtering_boundary_common.cpp
  src/backend/log_trace_filter.cpp
  src/backend/log_segments_filter.cpp
  src/backend/log_boundary_filter.cpp
  src/backend/log_rework_filter.cpp
  src/backend/log_attribute_repetition_filter.cpp
  src/backend/log_attribute_repetition_controls.cpp
  src/backend/log_between_filter.cpp
  src/backend/pandas_between_filter.cpp
  src/backend/polars_between_filter.cpp
  src/backend/table_between_filter_workbench.cpp
  src/backend/case_filter_controls.cpp
  src/backend/log_case_filter.cpp
  src/backend/pandas_case_filter.cpp
  src/backend/polars_case_filter.cpp
  src/backend/table_case_filter_workbench.cpp
  src/backend/paths_filter_controls.cpp
  src/backend/log_paths_filter.cpp
  src/backend/pandas_paths_filter.cpp
  src/backend/polars_paths_filter.cpp
  src/backend/table_paths_filter_workbench.cpp
  src/backend/attributes_filter_controls.cpp
  src/backend/log_attributes_filter.cpp
  src/backend/pandas_attributes_filter.cpp
  src/backend/polars_attributes_filter.cpp
  src/backend/log_attributes_filter_workbench.cpp
  src/backend/log_variants_filter_workbench.cpp
  src/backend/log_ltl_filter.cpp
  src/backend/pandas_ltl_filter.cpp
  src/backend/polars_ltl_filter.cpp
  src/backend/ltl_filter_workbench.cpp
  src/backend/table_attributes_filter_workbench.cpp
  src/backend/variants_filter_controls.cpp
  src/backend/log_variants_filter.cpp
  src/backend/pandas_variants_filter.cpp
  src/backend/polars_variants_filter.cpp
  src/backend/table_variants_filter_workbench.cpp
  src/backend/log_timestamp_filter_workbench.cpp
  src/backend/log_timestamp_filter.cpp
  src/backend/pandas_timestamp_filter.cpp
  src/backend/polars_timestamp_filter.cpp
  src/backend/table_timestamp_filter_workbench.cpp
  src/backend/pandas_attribute_repetition_filter.cpp
  src/backend/polars_attribute_repetition_filter.cpp
  src/backend/ocel_exact_filter_controls.cpp
  src/backend/reference_log_filter_workbench.cpp
  src/backend/table_attribute_repetition_workbench.cpp
  src/backend/pripel_trace_distance.cpp
  src/backend/attribute_value_repetition.cpp
  src/backend/case_grouping.cpp
  src/backend/chaotic_activities.cpp
  src/backend/bpmn.cpp
  src/backend/browser_history.cpp
  src/backend/source_acquisition.cpp
  src/backend/windows_event_source.cpp
  src/backend/database_history_source.cpp
  src/backend/sqlite_view.cpp
  src/backend/outlook_source.cpp
  src/backend/batches.cpp
  src/backend/batch_outline.cpp
  src/backend/batches/discovery_registry.cpp
  src/backend/case_relations.cpp
  src/backend/case_arrival.cpp
  src/backend/case_statistics.cpp
  src/backend/oc_causal_net.cpp
  src/backend/conformance.cpp
  src/backend/packed_alignment_search.cpp
  src/backend/tree_trace_alignment.cpp
  src/backend/marking_equation_bound.cpp
  src/backend/token_replay_duration.cpp
  src/backend/replay_duration_workbench_json.cpp
  src/backend/token_replay_event_data.cpp
  src/backend/communication_history.cpp
  src/backend/concept_drift.cpp
  src/backend/concept_drift_table.cpp
  src/backend/cycle_time.cpp
  src/backend/correlation_miner.cpp
  src/backend/temporal_profile_json.cpp
  src/backend/precomputed_replay_json.cpp
  src/backend/clustering.cpp
  src/backend/csv_event_log_importer.cpp
  src/backend/dataframe_validation.cpp
  src/backend/dataframe_format.cpp
  src/backend/dataframe_format_json.cpp
  src/backend/workflow_input_result_json.cpp
  src/backend/graph_alignment_workbench_json.cpp
  src/backend/knowledge_exact_json.cpp
  src/backend/tree_reduction_workbench_json.cpp
  src/backend/original_features_workbench_json.cpp
  src/backend/original_label_splitting_workbench_json.cpp
  src/backend/original_log_query_workbench_json.cpp
  src/backend/exact_log_query_json.cpp
  src/backend/original_model_context.cpp
  src/backend/case_description.cpp
  src/backend/case_description_workbench_json.cpp
  src/backend/original_model_context_workbench_json.cpp
  src/backend/otg_threshold_json.cpp
  src/backend/saved_dfg_projection_json.cpp
  src/backend/inductive_input_json.cpp
  src/backend/process_tree_alignment_workbench_json.cpp
  src/backend/petri_anti_multi_workbench_json.cpp
  src/backend/model_conversion_workbench_json.cpp
  src/backend/active_event_source.cpp
  src/backend/monte_carlo_workbench_json.cpp
  src/backend/playout_workbench_json.cpp
  src/backend/dfg_playout_input_json.cpp
  src/backend/decision_workbench_json.cpp
  src/backend/declare_workbench_json.cpp
  src/backend/log_skeleton_workbench_json.cpp
  src/backend/footprints_workbench_json.cpp
  src/backend/genetic_matrix_workbench_json.cpp
  src/backend/embedding_workbench_json.cpp
  src/backend/emd_workbench_json.cpp
  src/backend/object_centric_playout_workbench_json.cpp
  src/backend/literal_controls_json.cpp
  src/backend/edit_distance_workbench_json.cpp
  src/backend/bose_workbench_json.cpp
  src/backend/discovery_workbench_json.cpp
  src/backend/petri_analysis_workbench_json.cpp
  src/backend/root_cause_workbench_json.cpp
  src/backend/anonymization_workbench_json.cpp
  src/backend/quality_workbench_json.cpp
  src/backend/clustering_workbench_json.cpp
  src/backend/organizational_workbench_json.cpp
  src/backend/temporal_workbench_json.cpp
  src/backend/timing_workbench_json.cpp
  src/backend/time_analysis_workbench_json.cpp
  src/backend/structural_inputs_json.cpp
  src/backend/petri_net_literal_storage.cpp
  src/backend/data_petri_net.cpp
  src/backend/declare.cpp
  src/backend/declare_playout.cpp
  src/backend/declare_streaming.cpp
  src/backend/declare_streaming_io.cpp
  src/backend/decision_mining.cpp
  src/backend/root_cause.cpp
  src/backend/root_cause_trace_key.cpp
  src/backend/token_replay_root_cause.cpp
  src/backend/coded_columns.cpp
  src/backend/dataframe_columns.cpp
  src/backend/frame_keys.cpp
  src/backend/frame_dfg.cpp
  src/backend/frame_times.cpp
  src/backend/token_replay_result_json.cpp
  src/backend/decision_choices.cpp
  src/backend/decision_replay.cpp
  src/backend/decision_table.cpp
  src/backend/dfg_playout.cpp
  src/backend/dfg_alignment.cpp
  src/backend/dfg_filtering.cpp
  src/backend/filtering_common.cpp
  src/backend/pandas_sequence_filters.cpp
  src/backend/polars_sequence_filters.cpp
  src/backend/dfg_conversion.cpp
  src/backend/dfg_io.cpp
  src/backend/dfg_precision.cpp
  src/backend/decomposed_alignment.cpp
  src/backend/dfg_utils.cpp
  src/backend/dfg_variants.cpp
  src/backend/dfg_dataframe.cpp
  src/backend/dfg_dataframe_json.cpp
  src/backend/directly_follows_graph.cpp
  src/backend/embeddings.cpp
  src/backend/event_data.cpp
  src/backend/edit_distance_alignment.cpp
  src/backend/petri_trace_alignment.cpp
  src/backend/alignment_log_enrichment.cpp
  src/backend/evaluation.cpp
  src/backend/event_ordering.cpp
  src/backend/eventually_follows.cpp
  src/backend/enterprise_history.cpp
  src/backend/footprints.cpp
  src/backend/footprints/conformance_evaluation.cpp
  src/backend/footprints/conformance_log_extensive.cpp
  src/backend/footprints/conformance_log_model.cpp
  src/backend/footprints/conformance_trace_extensive.cpp
  src/backend/footprints/conformance_tree_visualization.cpp
  src/backend/footprints/discovery_log.cpp
  src/backend/footprints/discovery_models.cpp
  src/backend/footprints/discovery_registry.cpp
  src/backend/genetic_matrix_conversion.cpp
  src/backend/genetic_miner.cpp
  src/backend/gzip_codec.cpp
  src/backend/footprints_models.cpp
  src/backend/heuristic_miner.cpp
  src/backend/organizational_mining.cpp
  src/backend/network_analysis.cpp
  src/backend/inductive_miner.cpp
  src/backend/ilp_miner.cpp
  src/backend/ilp_reference.cpp
  src/backend/genetic_reference.cpp
  src/backend/interval_tree.cpp
  src/backend/overlap.cpp
  src/backend/label_splitting.cpp
  src/backend/llm_injection.cpp
  src/backend/llm_abstractions.cpp
  src/backend/llm_sql_utils.cpp
  src/backend/trace_variant_query_reference.cpp
  src/backend/pripel_reference.cpp
  src/backend/process_tree_search_graph_reference.cpp
  src/backend/process_tree_milp_reference.cpp
  src/backend/process_tree_approximated_reference.cpp
  src/backend/decomposed_reference.cpp
  src/backend/connector_reference.cpp
  src/backend/llm_connector_reference.cpp
  src/backend/embedding_reference.cpp
  src/backend/temporal_lazy_reference.cpp
  src/backend/lle_reference.cpp
  src/backend/trace_attribute_reference.cpp
  src/backend/live_stream.cpp
  src/backend/streaming_session.cpp
  src/backend/link_analysis.cpp
  src/backend/json_export.cpp
  src/backend/case_columns.cpp
  src/backend/log_reads.cpp
  src/backend/knowledge_injection.cpp
  src/backend/log_query.cpp
  src/backend/llm_context.cpp
  src/backend/log_filter.cpp
  src/backend/infix_to_regex.cpp
  src/backend/log_conversion.cpp
  src/backend/path_filter.cpp
  src/backend/passed_time.cpp
  src/backend/segment_filter.cpp
  src/backend/service_time.cpp
  src/backend/streaming_dfg.cpp
  src/backend/python_csv_stream.cpp
  src/backend/streaming_store.cpp
  src/backend/streaming_footprints.cpp
  src/backend/streaming_import.cpp
  src/backend/reader_stream_session.cpp
  src/backend/streaming_temporal.cpp
  src/backend/streaming_tbr.cpp
  src/backend/ltl_filter.cpp
  src/backend/log_to_features.cpp
  src/backend/log_util.cpp
  src/backend/log_util_json.cpp
  src/backend/log_to_target.cpp
  src/backend/local_diagnostics.cpp
  src/backend/log_skeleton.cpp
  src/backend/model_decoration.cpp
  src/backend/model_footprints.cpp
  src/backend/monte_carlo.cpp
  src/backend/monte_carlo_json.cpp
  src/backend/minimum_self_distance.cpp
  src/backend/ocel.cpp
  src/backend/ocdfg_edge_performance.cpp
  src/backend/ocdfg_performance_controls.cpp
  src/backend/ocdfg_edge_metrics.cpp
  src/backend/ocdfg_edge_metrics_json.cpp
  src/backend/ocel_csv.cpp
  src/backend/pandas_to_datetime.cpp
  src/backend/ocel_sqlite.cpp
  src/backend/ocel_filter.cpp
  src/backend/ocel_activity_type_matching.cpp
  src/backend/ocel_query.cpp
  src/backend/ocel_xml.cpp
  src/backend/ocel_features.cpp
  src/backend/ocel_statistics.cpp
  src/backend/ocel_playout.cpp
  src/backend/ocel_playout_pace.cpp
  src/backend/ocel_transform.cpp
  src/backend/ocel_under_way.cpp
  src/backend/ocel_value_history.cpp
  src/backend/ocel_value_reasons.cpp
  src/backend/performance.cpp
  src/backend/performance_spectrum.cpp
  src/backend/performance_spectrum/components.cpp
  src/backend/petri_anti_alignment.cpp
  src/backend/petri_analysis_json.cpp
  src/backend/petri_multi_alignment.cpp
  src/backend/petri_analysis.cpp
  src/backend/petri_net.cpp
  src/backend/petri_usage_comparison.cpp
  src/backend/petri_net_reduction.cpp
  src/backend/playout.cpp
  src/backend/stochastic_petri.cpp
  src/backend/stochastic_map.cpp
  src/backend/pripel.cpp
  src/backend/process_tree_alignment.cpp
  src/backend/random_tree.cpp
  src/backend/reference_tree_net.cpp
  src/backend/saw_nets.cpp
  src/backend/process_tree_playout.cpp
  src/backend/process_tree_reduction.cpp
  src/backend/powl.cpp
  src/backend/powl_conversion.cpp
  src/backend/powl_discovery.cpp
  src/backend/pnml.cpp
  src/backend/ptml.cpp
  src/backend/exact_filter_discovery_json.cpp
  src/backend/request_params.cpp
  src/backend/rework.cpp
  src/backend/repository_history.cpp
  src/backend/resource_analysis.cpp
  src/backend/resource_profiles.cpp
  src/backend/role_discovery.cpp
  src/backend/sampling.cpp
  src/backend/random.cpp
  src/backend/secure_random.cpp
  src/backend/timestamp.cpp
  src/backend/zone_database.cpp
  src/backend/local_time.cpp
  src/backend/step_times.cpp
  src/backend/waiting_work.cpp
  src/backend/temporal_profile.cpp
  src/backend/timestamp_interleavings.cpp
  src/backend/interleavings_merge.cpp
  src/backend/organizational_util.cpp
  src/backend/precision_utils.cpp
  src/backend/ocpn_reference_playout.cpp
  src/backend/oc_causal_net_reference_playout.cpp
  src/backend/process_tree_reference_alignment.cpp
  src/backend/transition_system.cpp
  src/backend/variant_statistics.cpp
  src/backend/trace_variant_query.cpp
  src/backend/trie.cpp
  src/backend/trie_conversion.cpp
  src/backend/process_cube.cpp
  src/backend/xes_event_log_importer.cpp
  src/backend/xes_export.cpp
  src/backend/windows_event_log.cpp
  src/backend/workflow_history.cpp
)

add_library(minera::core ALIAS minera_core)

# Named time zones need the C++20 time-zone database. libstdc++ and MSVC ship
# it; Apple's libc++ does not, so there the vendored date/tz library reads the
# operating system's zoneinfo instead. AUTO probes the standard library; ON
# forces the portable backend (useful to test it on any platform).
set(MINERA_PORTABLE_TZDB "AUTO" CACHE STRING
    "Time-zone database backend: AUTO, ON (vendored date/tz) or OFF (std::chrono)")
set_property(CACHE MINERA_PORTABLE_TZDB PROPERTY STRINGS AUTO ON OFF)
if(MINERA_PORTABLE_TZDB STREQUAL "AUTO")
  include(CheckCXXSourceCompiles)
  set(_minera_tz_required_flags "${CMAKE_REQUIRED_FLAGS}")
  set(CMAKE_REQUIRED_FLAGS "${CMAKE_REQUIRED_FLAGS} ${CMAKE_CXX20_STANDARD_COMPILE_OPTION}")
  check_cxx_source_compiles([[
    #include <chrono>
    int main() {
      const auto* zone = std::chrono::locate_zone("Europe/Berlin");
      const auto local = zone->get_info(std::chrono::local_seconds{});
      const auto sys = zone->get_info(std::chrono::sys_seconds{});
      return local.result == std::chrono::local_info::unique && sys.offset.count() ? 0 : 1;
    }
  ]] MINERA_HAS_STD_TZDB)
  set(CMAKE_REQUIRED_FLAGS "${_minera_tz_required_flags}")
  # Round DQ: POSIX systems read the OS zoneinfo, the TZif files Python's
  # zoneinfo (and so pandas and Polars' Python side) reads. libstdc++ 13's
  # database, parsed from tzdata.zi, disagreed with them in 217 of 599
  # zones (LMT offsets such as Europe/London's -0:01:15 read as positive,
  # the backzone data of the TZif build, DST periods such as
  # Asia/Nicosia's in 1998). Windows keeps MSVC's database.
  if(MINERA_HAS_STD_TZDB AND WIN32)
    set(_minera_use_portable_tzdb OFF)
  else()
    set(_minera_use_portable_tzdb ON)
  endif()
else()
  set(_minera_use_portable_tzdb ${MINERA_PORTABLE_TZDB})
endif()
if(_minera_use_portable_tzdb)
  if(WIN32)
    message(FATAL_ERROR "The portable time-zone database reads the OS zoneinfo and "
                        "needs a POSIX system; use a standard library with C++20 time zones")
  endif()
  add_library(minera_tzdb STATIC third_party/date/src/tz.cpp)
  target_include_directories(minera_tzdb PRIVATE third_party/date/include)
  target_compile_features(minera_tzdb PRIVATE cxx_std_20)
  target_compile_definitions(minera_tzdb PRIVATE USE_OS_TZDB=1 HAS_REMOTE_API=0)
  set_target_properties(minera_tzdb PROPERTIES POSITION_INDEPENDENT_CODE ON)
  target_link_libraries(minera_core PRIVATE minera_tzdb)
  # Only the seam sees date/tz, so the rest of the core keeps its flags.
  # A name the OS zoneinfo lacks (Ubuntu 24.04 moved backward links such as
  # US/Eastern to tzdata-legacy) resolves through the standard library's
  # links when it has a database, as Python falls back to the tzdata
  # package, whose backward links name the same targets.
  if(MINERA_HAS_STD_TZDB)
    set(_minera_tz_links 1)
  else()
    set(_minera_tz_links 0)
  endif()
  set_source_files_properties(src/backend/zone_database.cpp PROPERTIES
    INCLUDE_DIRECTORIES "${CMAKE_CURRENT_SOURCE_DIR}/third_party/date/include"
    COMPILE_DEFINITIONS "MINERA_PORTABLE_TZDB=1;MINERA_STD_TZDB_LINKS=${_minera_tz_links};USE_OS_TZDB=1;HAS_REMOTE_API=0")
  message(STATUS "Minera time zones: vendored date/tz over the OS zoneinfo")
else()
  set_source_files_properties(src/backend/zone_database.cpp PROPERTIES
                              COMPILE_DEFINITIONS MINERA_PORTABLE_TZDB=0)
  message(STATUS "Minera time zones: std::chrono time-zone database")
endif()

target_compile_features(minera_core PUBLIC cxx_std_20)
target_include_directories(minera_core
  PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)

if(WIN32)
  target_link_libraries(minera_core PRIVATE bcrypt winsqlite3 PUBLIC ws2_32)
  target_compile_definitions(minera_core PUBLIC MINERA_HAS_SQLITE=1)
else()
  find_package(SQLite3 QUIET)
  if(SQLite3_FOUND)
    target_link_libraries(minera_core PRIVATE SQLite::SQLite3)
    target_compile_definitions(minera_core PUBLIC MINERA_HAS_SQLITE=1)
  endif()
endif()

# zlib, when available, compresses gzip exports (level 9, as Python's gzip does);
# without it they are written as stored deflate blocks.
find_package(ZLIB QUIET)
if(ZLIB_FOUND)
  target_link_libraries(minera_core PRIVATE ZLIB::ZLIB)
  target_compile_definitions(minera_core PUBLIC MINERA_HAS_ZLIB=1)
endif()

if(MSVC)
  target_compile_options(minera_core PRIVATE /W4 /permissive-)
else()
  target_compile_options(minera_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

add_executable(minera_ltl_filter src/backend/tools/minera_ltl_filter.cpp)
target_link_libraries(minera_ltl_filter PRIVATE minera::core)
target_compile_features(minera_ltl_filter PRIVATE cxx_std_20)

add_executable(minera_export
  src/backend/tools/minera_export.cpp
)
target_link_libraries(minera_export PRIVATE minera::core)
target_include_directories(minera_export PRIVATE third_party)
target_compile_features(minera_export PRIVATE cxx_std_20)

add_executable(minera_ocel
  src/backend/tools/minera_ocel.cpp
)
target_link_libraries(minera_ocel PRIVATE minera::core)
target_compile_features(minera_ocel PRIVATE cxx_std_20)

add_executable(minera_process_cube
  src/backend/tools/minera_process_cube.cpp
)
target_link_libraries(minera_process_cube PRIVATE minera::core)
target_compile_features(minera_process_cube PRIVATE cxx_std_20)

add_executable(minera_log_util src/backend/tools/minera_log_util.cpp)
target_link_libraries(minera_log_util PRIVATE minera::core)
target_compile_features(minera_log_util PRIVATE cxx_std_20)

add_executable(minera_format_dataframe src/backend/tools/minera_format_dataframe.cpp)
target_link_libraries(minera_format_dataframe PRIVATE minera::core)
target_compile_features(minera_format_dataframe PRIVATE cxx_std_20)

add_executable(minera_repetition_batch src/backend/tools/minera_repetition_batch.cpp)
target_link_libraries(minera_repetition_batch PRIVATE minera::core)
target_compile_features(minera_repetition_batch PRIVATE cxx_std_20)

add_executable(minera_knowledge src/backend/tools/minera_knowledge.cpp)
add_executable(minera_model_context src/backend/tools/minera_model_context.cpp)
target_link_libraries(minera_model_context PRIVATE minera::core)
target_compile_features(minera_model_context PRIVATE cxx_std_20)
add_executable(minera_tree_reduction src/backend/tools/minera_tree_reduction.cpp)
target_link_libraries(minera_tree_reduction PRIVATE minera::core)
target_compile_features(minera_tree_reduction PRIVATE cxx_std_20)
add_executable(minera_label_splitting src/backend/tools/minera_label_splitting.cpp)
target_link_libraries(minera_label_splitting PRIVATE minera::core)
target_compile_features(minera_label_splitting PRIVATE cxx_std_20)
add_executable(minera_features src/backend/tools/minera_features.cpp)
target_link_libraries(minera_features PRIVATE minera::core)
target_compile_features(minera_features PRIVATE cxx_std_20)
add_executable(minera_query src/backend/tools/minera_query.cpp)
add_executable(minera_cluster src/backend/tools/minera_cluster.cpp)
add_executable(minera_context src/backend/tools/minera_context.cpp)
target_link_libraries(minera_context PRIVATE minera::core)
target_compile_features(minera_context PRIVATE cxx_std_20)
target_link_libraries(minera_cluster PRIVATE minera::core)
target_include_directories(minera_cluster PRIVATE third_party)
target_compile_features(minera_cluster PRIVATE cxx_std_20)
target_link_libraries(minera_query PRIVATE minera::core)
target_include_directories(minera_query PRIVATE third_party)
target_compile_features(minera_query PRIVATE cxx_std_20)
target_include_directories(minera_knowledge PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/third_party)
target_link_libraries(minera_knowledge PRIVATE minera::core)
target_compile_features(minera_knowledge PRIVATE cxx_std_20)

add_executable(minera_dfg
  src/backend/tools/minera_dfg.cpp
)
target_link_libraries(minera_dfg PRIVATE minera::core)
target_compile_features(minera_dfg PRIVATE cxx_std_20)

add_executable(minera_dfg_precision
  src/backend/tools/minera_dfg_precision.cpp
)
target_link_libraries(minera_dfg_precision PRIVATE minera::core)
target_compile_features(minera_dfg_precision PRIVATE cxx_std_20)

add_executable(minera_streaming_dfg
  src/backend/tools/minera_streaming_dfg.cpp
)
target_link_libraries(minera_streaming_dfg PRIVATE minera::core)
target_compile_features(minera_streaming_dfg PRIVATE cxx_std_20)
add_executable(minera_streaming_declare src/backend/tools/minera_streaming_declare.cpp)
target_link_libraries(minera_streaming_declare PRIVATE minera::core)
target_compile_features(minera_streaming_declare PRIVATE cxx_std_20)
add_executable(minera_reader_stream src/backend/tools/minera_reader_stream.cpp)
target_link_libraries(minera_reader_stream PRIVATE minera::core)
target_compile_features(minera_reader_stream PRIVATE cxx_std_20)

add_executable(minera_streaming_store
  src/backend/tools/minera_streaming_store.cpp
)
target_link_libraries(minera_streaming_store PRIVATE minera::core)
target_compile_features(minera_streaming_store PRIVATE cxx_std_20)

add_executable(minera_streaming_footprints
  src/backend/tools/minera_streaming_footprints.cpp
)
target_link_libraries(minera_streaming_footprints PRIVATE minera::core)
target_compile_features(minera_streaming_footprints PRIVATE cxx_std_20)

add_executable(minera_streaming_temporal
  src/backend/tools/minera_streaming_temporal.cpp
)
target_link_libraries(minera_streaming_temporal PRIVATE minera::core)
target_compile_features(minera_streaming_temporal PRIVATE cxx_std_20)

add_executable(minera_streaming_tbr
  src/backend/tools/minera_streaming_tbr.cpp
)
target_link_libraries(minera_streaming_tbr PRIVATE minera::core)
target_compile_features(minera_streaming_tbr PRIVATE cxx_std_20)

add_executable(minera_live_stream
  src/backend/tools/minera_live_stream.cpp
)
target_link_libraries(minera_live_stream PRIVATE minera::core)
target_compile_features(minera_live_stream PRIVATE cxx_std_20)

add_executable(minera_data_petri
  src/backend/tools/minera_data_petri.cpp
)
target_link_libraries(minera_data_petri PRIVATE minera::core)
target_compile_features(minera_data_petri PRIVATE cxx_std_20)

add_executable(minera_decision_table
  src/backend/tools/minera_decision_table.cpp
)
target_link_libraries(minera_decision_table PRIVATE minera::core)
target_compile_features(minera_decision_table PRIVATE cxx_std_20)

add_executable(minera_stream_import
  src/backend/tools/minera_stream_import.cpp
)
target_link_libraries(minera_stream_import PRIVATE minera::core)
target_compile_features(minera_stream_import PRIVATE cxx_std_20)

add_executable(minera_playout
  src/backend/tools/minera_playout.cpp
)
target_link_libraries(minera_playout PRIVATE minera::core)
target_compile_features(minera_playout PRIVATE cxx_std_20)

add_executable(minera_generate_sample
  src/backend/tools/minera_generate_sample.cpp
)
target_compile_features(minera_generate_sample PRIVATE cxx_std_20)

add_executable(minera_original_log_query src/backend/tools/minera_original_log_query.cpp)
target_link_libraries(minera_original_log_query PRIVATE minera::core)
target_compile_features(minera_original_log_query PRIVATE cxx_std_20)

find_package(Threads REQUIRED)

add_executable(minera_server
  src/backend/tools/minera_server.cpp
)
target_link_libraries(minera_server PRIVATE minera::core Threads::Threads)
target_include_directories(minera_server PRIVATE third_party)
target_compile_features(minera_server PRIVATE cxx_std_20)
# With zlib the server gzips text and JSON responses for clients that send
# Accept-Encoding: gzip (never a 206 range). Its httplib still refuses gzip
# request bodies and its outgoing client neither asks for nor inflates gzip,
# as without zlib (MINERA_HTTPLIB_COMPRESS_RESPONSES_ONLY, third_party/httplib.h).
if(ZLIB_FOUND)
  target_compile_definitions(minera_server PRIVATE
    CPPHTTPLIB_ZLIB_SUPPORT MINERA_HTTPLIB_COMPRESS_RESPONSES_ONLY)
  target_link_libraries(minera_server PRIVATE ZLIB::ZLIB)
endif()
if(MSVC)
  target_compile_options(minera_server PRIVATE /bigobj)
endif()
add_executable(minera_acquire_source src/backend/tools/minera_acquire_source.cpp)
target_link_libraries(minera_acquire_source PRIVATE minera::core Threads::Threads)
target_include_directories(minera_acquire_source PRIVATE third_party src/backend/tools)
target_compile_features(minera_acquire_source PRIVATE cxx_std_20)
if(WIN32)
  target_link_libraries(minera_core PUBLIC wevtapi)
  target_link_libraries(minera_core PUBLIC odbc32)
  target_link_libraries(minera_core PUBLIC ole32 oleaut32)
  target_link_libraries(minera_server PRIVATE winhttp)
  target_link_libraries(minera_export PRIVATE winhttp)
  target_link_libraries(minera_acquire_source PRIVATE winhttp)
else()
  find_package(OpenSSL QUIET)
  if(OpenSSL_FOUND)
    target_compile_definitions(minera_server PRIVATE CPPHTTPLIB_OPENSSL_SUPPORT)
    target_link_libraries(minera_server PRIVATE OpenSSL::SSL OpenSSL::Crypto)
    target_compile_definitions(minera_acquire_source PRIVATE CPPHTTPLIB_OPENSSL_SUPPORT)
    target_link_libraries(minera_acquire_source PRIVATE OpenSSL::SSL OpenSSL::Crypto)
  endif()
endif()

if(MINERA_BUILD_TESTS)
  enable_testing()

  # Generated fixture tables build their cases in one function; at /Od MSVC
  # keeps every temporary in that frame (the case-relations and token-replay
  # banks overflowed 8 MiB-class stacks on Windows), so test executables
  # reserve 256 MiB. Only touched pages are committed.
  if(MSVC)
    set_property(DIRECTORY PROPERTY LINK_OPTIONS /STACK:268435456)
  endif()

  # The tests are assert()-based; Release's -DNDEBUG would compile every
  # check away and leave the suite vacuously green. Re-enable assert for the
  # test translation units only.
  set(MINERA_TEST_OPTIONS $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-UNDEBUG>
                          $<$<CXX_COMPILER_ID:MSVC>:/UNDEBUG>)
  # The test sources embed megabytes of generated fixture code. Optimizing it
  # costs most of the build (one file takes over 30 minutes and 4 GB at -O3,
  # about a minute at -O0) and buys nothing: the code under test lives in
  # minera_core, which keeps the build type's optimization.
  if(MINERA_TEST_OPTIMIZATION)
    list(APPEND MINERA_TEST_OPTIONS
         $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:${MINERA_TEST_OPTIMIZATION}>
         $<$<CXX_COMPILER_ID:MSVC>:/Od>)
  endif()

  add_executable(minera_recheck_regression_tests src/backend/tests/test_recheck_regressions.cpp)
  target_link_libraries(minera_recheck_regression_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_regression_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_regression_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_regression_tests COMMAND minera_recheck_regression_tests)
  add_executable(minera_recheck_conformance_fixture_tests
    src/backend/tests/test_recheck_conformance_fixtures.cpp)
  target_link_libraries(minera_recheck_conformance_fixture_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_conformance_fixture_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_conformance_fixture_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_conformance_fixture_tests
           COMMAND minera_recheck_conformance_fixture_tests
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/recheck_61ebeee0")
  add_executable(minera_recheck_65572296_tests src/backend/tests/test_recheck_65572296.cpp)
  target_link_libraries(minera_recheck_65572296_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_65572296_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_65572296_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_65572296_tests
           COMMAND minera_recheck_65572296_tests
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/recheck_65572296")
  add_executable(minera_recheck_c8ee22d_tests src/backend/tests/test_recheck_c8ee22d.cpp)
  target_link_libraries(minera_recheck_c8ee22d_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_c8ee22d_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_c8ee22d_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_c8ee22d_tests
           COMMAND minera_recheck_c8ee22d_tests
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/recheck_c8ee22d")
  # A subnormal zeta is a finite threshold, not an out-of-range value.
  add_test(NAME minera_recheck_c8ee22d_zeta_cli
           COMMAND minera_streaming_temporal
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/recheck_c8ee22d/finite-zeta-5e-324.csv"
                   --profile "RegisterC8->CompleteC8:5:1" --zeta 5e-324
                   --case-id-column case:concept:name --activity-column concept:name
                   --timestamp-column time:timestamp)
  set_tests_properties(minera_recheck_c8ee22d_zeta_cli PROPERTIES
    PASS_REGULAR_EXPRESSION "\"elapsed_seconds\":3,\"standard_deviation_distance\":2")
  # CSV batch imports type case ids and activities like read_csv +
  # format_dataframe; relation keys joining them are typed the same way, and
  # the live-stream CLI keeps stream rows literally.
  set(MINERA_CSV_TYPING_FIXTURES "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/csv_reference_typing")
  add_test(NAME minera_csv_relations_merge_typed_cli
           COMMAND minera_export "${MINERA_CSV_TYPING_FIXTURES}/base.csv"
                   --merge-case-relations "${MINERA_CSV_TYPING_FIXTURES}/incoming.csv"
                   --case-relations "${MINERA_CSV_TYPING_FIXTURES}/relations.csv")
  set_tests_properties(minera_csv_relations_merge_typed_cli PROPERTIES
    PASS_REGULAR_EXPRESSION "\"traces\":\\[\\{\"case_id\":\"7\""
    FAIL_REGULAR_EXPRESSION "\"case_id\":\"007\"")
  add_test(NAME minera_csv_relations_interleavings_typed_cli
           COMMAND minera_export "${MINERA_CSV_TYPING_FIXTURES}/base.csv"
                   --timestamp-interleavings "${MINERA_CSV_TYPING_FIXTURES}/incoming.csv"
                   --case-relations "${MINERA_CSV_TYPING_FIXTURES}/relations.csv")
  # Round CX: interleavings run on format_dataframe frames, whose case
  # column is str, while read_csv types the relation ids as int64: pm4py's
  # merge raises ValueError (string and int64 columns), and so does Minera,
  # with pandas' message since round CZ.
  set_tests_properties(minera_csv_relations_interleavings_typed_cli PROPERTIES
    PASS_REGULAR_EXPRESSION "merge on string and int64 columns for key 'case:concept:name'")
  # An NA cell makes the LEFT column float64: its 7.0 still meets the int64
  # case 7, and the concatenated case column reads 7.0 for every row.
  add_test(NAME minera_csv_relations_merge_float_key_cli
           COMMAND minera_export "${MINERA_CSV_TYPING_FIXTURES}/base.csv"
                   --merge-case-relations "${MINERA_CSV_TYPING_FIXTURES}/incoming.csv"
                   --case-relations "${MINERA_CSV_TYPING_FIXTURES}/relations_na.csv")
  set_tests_properties(minera_csv_relations_merge_float_key_cli PROPERTIES
    PASS_REGULAR_EXPRESSION "\"traces\":\\[\\{\"case_id\":\"7\\.0\""
    FAIL_REGULAR_EXPRESSION "\"case_id\":\"7\"")
  add_test(NAME minera_csv_relations_interleavings_float_key_cli
           COMMAND minera_export "${MINERA_CSV_TYPING_FIXTURES}/base.csv"
                   --timestamp-interleavings "${MINERA_CSV_TYPING_FIXTURES}/incoming.csv"
                   --case-relations "${MINERA_CSV_TYPING_FIXTURES}/relations_na.csv")
  set_tests_properties(minera_csv_relations_interleavings_float_key_cli PROPERTIES
    PASS_REGULAR_EXPRESSION "merge on string and float64 columns for key 'case:concept:name'")
  add_test(NAME minera_csv_activity_typing_cli
           COMMAND minera_query "${MINERA_CSV_TYPING_FIXTURES}/activities.csv"
                   --sql "SELECT activity FROM dataframe")
  set_tests_properties(minera_csv_activity_typing_cli PROPERTIES
    PASS_REGULAR_EXPRESSION "\"rows\":\\[\\[\"10\"\\],\\[\"20\"\\],\\[\"10\"\\]\\]")
  add_test(NAME minera_live_stream_cli_keeps_stream_rows
           COMMAND minera_live_stream "${MINERA_CSV_TYPING_FIXTURES}/stream.csv")
  set_tests_properties(minera_live_stream_cli_keeps_stream_rows PROPERTIES
    PASS_REGULAR_EXPRESSION "\"events\":4")
  # POWL PTML converts the model itself, as pm4py's
  # convert_to_process_tree(powl): a one-activity log exports the leaf 'a'
  # (its one-transition workflow net would raise).
  add_test(NAME minera_export_powl_ptml_one_activity_cli
           COMMAND minera_export "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/one_activity.csv"
                   -o "${CMAKE_CURRENT_BINARY_DIR}/one_activity_powl.json"
                   --powl-ptml "${CMAKE_CURRENT_BINARY_DIR}/one_activity_powl.ptml")
  set_tests_properties(minera_export_powl_ptml_one_activity_cli PROPERTIES
    FAIL_REGULAR_EXPRESSION "error:")
  add_executable(minera_recheck_d5b33ef_tests src/backend/tests/test_recheck_d5b33ef.cpp)
  target_link_libraries(minera_recheck_d5b33ef_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_d5b33ef_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_d5b33ef_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_d5b33ef_tests
           COMMAND minera_recheck_d5b33ef_tests
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/recheck_d5b33ef")
  add_executable(minera_recheck_7270a1f_tests src/backend/tests/test_recheck_7270a1f.cpp)
  target_link_libraries(minera_recheck_7270a1f_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_7270a1f_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_7270a1f_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_7270a1f_tests
           COMMAND minera_recheck_7270a1f_tests
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/recheck_7270a1f")
  # MSVC has no 128-bit integer type or GCC builtins; core code stays portable.
  add_test(NAME minera_portable_integers
           COMMAND ${CMAKE_COMMAND} -DMINERA_SOURCE_DIR=${CMAKE_CURRENT_SOURCE_DIR}
                   -P "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/check_portable_integers.cmake")
  add_executable(minera_root_cause_tests src/backend/tests/test_root_cause.cpp)
  target_link_libraries(minera_root_cause_tests PRIVATE minera::core)
  target_compile_features(minera_root_cause_tests PRIVATE cxx_std_20)
  target_compile_options(minera_root_cause_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_root_cause_tests COMMAND minera_root_cause_tests)

  add_executable(minera_token_replay_root_cause_tests src/backend/tests/test_token_replay_root_cause.cpp)
  target_link_libraries(minera_token_replay_root_cause_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_root_cause_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_root_cause_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_root_cause_tests COMMAND minera_token_replay_root_cause_tests)

  add_executable(minera_core_tests
    src/backend/tests/test_core.cpp
  )
  target_link_libraries(minera_core_tests PRIVATE minera::core)
  target_compile_features(minera_core_tests PRIVATE cxx_std_20)
  target_compile_options(minera_core_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_core_tests COMMAND minera_core_tests)

  add_executable(minera_weighted_token_replay_tests src/backend/tests/test_weighted_token_replay.cpp)
  target_link_libraries(minera_weighted_token_replay_tests PRIVATE minera::core)
  target_compile_features(minera_weighted_token_replay_tests PRIVATE cxx_std_20)
  target_compile_options(minera_weighted_token_replay_tests PRIVATE ${MINERA_TEST_OPTIONS}
                         $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
  add_test(NAME minera_weighted_token_replay_tests COMMAND minera_weighted_token_replay_tests)

  add_executable(minera_token_replay_result_tests src/backend/tests/test_token_replay_result.cpp)
  target_link_libraries(minera_token_replay_result_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_result_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_result_tests PRIVATE ${MINERA_TEST_OPTIONS}
                         $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
  add_test(NAME minera_token_replay_result_tests COMMAND minera_token_replay_result_tests)

  add_executable(minera_token_replay_diagnostics_tests
    src/backend/tests/test_token_replay_diagnostics.cpp
  )
  target_link_libraries(minera_token_replay_diagnostics_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_diagnostics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_diagnostics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_diagnostics_tests COMMAND minera_token_replay_diagnostics_tests)

  add_executable(minera_alignment_free_runs_tests
    src/backend/tests/test_alignment_free_runs.cpp
  )
  target_link_libraries(minera_alignment_free_runs_tests PRIVATE minera::core)
  target_compile_features(minera_alignment_free_runs_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alignment_free_runs_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alignment_free_runs_tests COMMAND minera_alignment_free_runs_tests)

  add_executable(minera_alignment_set_aside_tests
    src/backend/tests/test_alignment_set_aside.cpp
  )
  target_link_libraries(minera_alignment_set_aside_tests PRIVATE minera::core)
  target_compile_features(minera_alignment_set_aside_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alignment_set_aside_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alignment_set_aside_tests COMMAND minera_alignment_set_aside_tests)

  add_executable(minera_review_lf_tests
    src/backend/tests/test_review_lf.cpp
  )
  target_link_libraries(minera_review_lf_tests PRIVATE minera::core)
  target_compile_features(minera_review_lf_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lf_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lf_tests COMMAND minera_review_lf_tests)

  add_executable(minera_review_lg_tests
    src/backend/tests/test_review_lg.cpp
  )
  target_link_libraries(minera_review_lg_tests PRIVATE minera::core)
  target_compile_features(minera_review_lg_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lg_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lg_tests COMMAND minera_review_lg_tests)

  add_executable(minera_review_lh_tests
    src/backend/tests/test_review_lh.cpp
  )
  target_link_libraries(minera_review_lh_tests PRIVATE minera::core)
  target_compile_features(minera_review_lh_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lh_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lh_tests COMMAND minera_review_lh_tests)

  add_executable(minera_review_li_tests
    src/backend/tests/test_review_li.cpp
  )
  target_link_libraries(minera_review_li_tests PRIVATE minera::core)
  target_compile_features(minera_review_li_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_li_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_li_tests COMMAND minera_review_li_tests)

  add_executable(minera_review_lj_tests
    src/backend/tests/test_review_lj.cpp
  )
  target_link_libraries(minera_review_lj_tests PRIVATE minera::core)
  target_compile_features(minera_review_lj_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lj_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lj_tests COMMAND minera_review_lj_tests)

  add_executable(minera_review_ll_tests
    src/backend/tests/test_review_ll.cpp
  )
  target_link_libraries(minera_review_ll_tests PRIVATE minera::core)
  target_compile_features(minera_review_ll_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ll_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ll_tests COMMAND minera_review_ll_tests)

  add_executable(minera_review_lw_tests
    src/backend/tests/test_review_lw.cpp
  )
  target_link_libraries(minera_review_lw_tests PRIVATE minera::core)
  target_compile_features(minera_review_lw_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lw_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lw_tests COMMAND minera_review_lw_tests)

  add_executable(minera_review_lx_tests
    src/backend/tests/test_review_lx.cpp
  )
  target_link_libraries(minera_review_lx_tests PRIVATE minera::core)
  target_compile_features(minera_review_lx_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lx_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lx_tests COMMAND minera_review_lx_tests)

  add_executable(minera_review_ly_tests
    src/backend/tests/test_review_ly.cpp
  )
  target_link_libraries(minera_review_ly_tests PRIVATE minera::core)
  target_compile_features(minera_review_ly_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ly_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ly_tests COMMAND minera_review_ly_tests)

  add_executable(minera_review_lz_tests
    src/backend/tests/test_review_lz.cpp
  )
  target_link_libraries(minera_review_lz_tests PRIVATE minera::core)
  target_compile_features(minera_review_lz_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lz_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lz_tests COMMAND minera_review_lz_tests)

  add_executable(minera_review_ma_tests
    src/backend/tests/test_review_ma.cpp
  )
  target_link_libraries(minera_review_ma_tests PRIVATE minera::core)
  target_compile_features(minera_review_ma_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ma_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ma_tests COMMAND minera_review_ma_tests)

  add_executable(minera_review_mb_tests
    src/backend/tests/test_review_mb.cpp
  )
  target_link_libraries(minera_review_mb_tests PRIVATE minera::core)
  target_compile_features(minera_review_mb_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mb_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mb_tests COMMAND minera_review_mb_tests)

  add_executable(minera_review_mc_tests
    src/backend/tests/test_review_mc.cpp
  )
  target_link_libraries(minera_review_mc_tests PRIVATE minera::core)
  target_compile_features(minera_review_mc_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mc_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mc_tests COMMAND minera_review_mc_tests)

  add_executable(minera_review_md_tests
    src/backend/tests/test_review_md.cpp
  )
  target_link_libraries(minera_review_md_tests PRIVATE minera::core)
  target_compile_features(minera_review_md_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_md_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_md_tests COMMAND minera_review_md_tests)

  add_executable(minera_review_me_tests
    src/backend/tests/test_review_me.cpp
  )
  target_link_libraries(minera_review_me_tests PRIVATE minera::core)
  target_compile_features(minera_review_me_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_me_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_me_tests COMMAND minera_review_me_tests)

  add_executable(minera_review_mf_tests
    src/backend/tests/test_review_mf.cpp
  )
  target_link_libraries(minera_review_mf_tests PRIVATE minera::core)
  target_compile_features(minera_review_mf_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mf_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mf_tests COMMAND minera_review_mf_tests)

  add_executable(minera_review_mg_tests
    src/backend/tests/test_review_mg.cpp
  )
  target_link_libraries(minera_review_mg_tests PRIVATE minera::core)
  target_compile_features(minera_review_mg_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mg_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mg_tests COMMAND minera_review_mg_tests)

  add_executable(minera_review_mh_tests
    src/backend/tests/test_review_mh.cpp
  )
  target_link_libraries(minera_review_mh_tests PRIVATE minera::core)
  target_compile_features(minera_review_mh_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mh_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mh_tests COMMAND minera_review_mh_tests)

  add_executable(minera_review_mi_tests
    src/backend/tests/test_review_mi.cpp
  )
  target_link_libraries(minera_review_mi_tests PRIVATE minera::core)
  target_compile_features(minera_review_mi_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mi_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mi_tests COMMAND minera_review_mi_tests)

  add_executable(minera_review_ml_tests
    src/backend/tests/test_review_ml.cpp
  )
  target_link_libraries(minera_review_ml_tests PRIVATE minera::core)
  target_compile_features(minera_review_ml_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ml_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ml_tests COMMAND minera_review_ml_tests)

  add_executable(minera_review_mm_tests
    src/backend/tests/test_review_mm.cpp
  )
  target_link_libraries(minera_review_mm_tests PRIVATE minera::core)
  target_compile_features(minera_review_mm_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mm_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mm_tests COMMAND minera_review_mm_tests)

  add_executable(minera_review_mq_tests
    src/backend/tests/test_review_mq.cpp
  )
  target_include_directories(minera_review_mq_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mq_tests PRIVATE minera::core)
  target_compile_features(minera_review_mq_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mq_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mq_tests COMMAND minera_review_mq_tests)

  add_executable(minera_recheck_precision_tests
    src/backend/tests/test_recheck_precision.cpp
  )
  target_include_directories(minera_recheck_precision_tests PRIVATE src/backend)
  target_link_libraries(minera_recheck_precision_tests PRIVATE minera::core)
  target_compile_features(minera_recheck_precision_tests PRIVATE cxx_std_20)
  target_compile_options(minera_recheck_precision_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_recheck_precision_tests COMMAND minera_recheck_precision_tests)

  add_executable(minera_review_my_tests
    src/backend/tests/test_review_my.cpp
  )
  target_include_directories(minera_review_my_tests PRIVATE src/backend)
  target_link_libraries(minera_review_my_tests PRIVATE minera::core)
  target_compile_features(minera_review_my_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_my_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_my_tests COMMAND minera_review_my_tests)

  add_executable(minera_review_mz_tests
    src/backend/tests/test_review_mz.cpp
  )
  target_include_directories(minera_review_mz_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mz_tests PRIVATE minera::core)
  target_compile_features(minera_review_mz_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mz_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mz_tests COMMAND minera_review_mz_tests)

  add_executable(minera_review_na_tests
    src/backend/tests/test_review_na.cpp
  )
  target_link_libraries(minera_review_na_tests PRIVATE minera::core)
  target_compile_features(minera_review_na_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_na_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_na_tests COMMAND minera_review_na_tests)

  add_executable(minera_review_lmc182_tests
    src/backend/tests/test_review_lmc182.cpp
  )
  target_link_libraries(minera_review_lmc182_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc182_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc182_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc182_tests COMMAND minera_review_lmc182_tests)

  add_executable(minera_review_lmc181_tests
    src/backend/tests/test_review_lmc181.cpp
  )
  target_link_libraries(minera_review_lmc181_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc181_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc181_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc181_tests COMMAND minera_review_lmc181_tests)

  add_executable(minera_review_ny_tests
    src/backend/tests/test_review_ny.cpp
  )
  target_include_directories(minera_review_ny_tests PRIVATE src/backend)
  target_link_libraries(minera_review_ny_tests PRIVATE minera::core)
  target_compile_features(minera_review_ny_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ny_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ny_tests COMMAND minera_review_ny_tests)
  add_executable(minera_review_nz_tests
    src/backend/tests/test_review_nz.cpp
  )
  target_include_directories(minera_review_nz_tests PRIVATE src/backend)
  target_link_libraries(minera_review_nz_tests PRIVATE minera::core)
  target_compile_features(minera_review_nz_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_nz_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_nz_tests COMMAND minera_review_nz_tests)
  add_executable(minera_review_od_tests
    src/backend/tests/test_review_od.cpp
  )
  target_link_libraries(minera_review_od_tests PRIVATE minera::core)
  target_compile_features(minera_review_od_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_od_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_od_tests COMMAND minera_review_od_tests)

  add_executable(minera_review_oe_tests
    src/backend/tests/test_review_oe.cpp
  )
  target_link_libraries(minera_review_oe_tests PRIVATE minera::core)
  target_compile_features(minera_review_oe_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_oe_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_oe_tests COMMAND minera_review_oe_tests)

  add_executable(minera_review_og_tests
    src/backend/tests/test_review_og.cpp
  )
  target_link_libraries(minera_review_og_tests PRIVATE minera::core)
  target_compile_features(minera_review_og_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_og_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_og_tests COMMAND minera_review_og_tests)

  add_executable(minera_review_oh_tests
    src/backend/tests/test_review_oh.cpp
  )
  target_link_libraries(minera_review_oh_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_oh_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_oh_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_oh_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_oh_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_oh_tests COMMAND minera_review_oh_tests)

  add_executable(minera_review_oi_tests
    src/backend/tests/test_review_oi.cpp
  )
  target_link_libraries(minera_review_oi_tests PRIVATE minera::core)
  target_compile_features(minera_review_oi_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_oi_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_oi_tests COMMAND minera_review_oi_tests)

  add_executable(minera_review_ok_tests
    src/backend/tests/test_review_ok.cpp
  )
  target_link_libraries(minera_review_ok_tests PRIVATE minera::core)
  target_compile_features(minera_review_ok_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ok_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ok_tests COMMAND minera_review_ok_tests)
  add_executable(minera_review_ol_tests
    src/backend/tests/test_review_ol.cpp
  )
  target_link_libraries(minera_review_ol_tests PRIVATE minera::core)
  target_compile_features(minera_review_ol_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ol_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ol_tests COMMAND minera_review_ol_tests)
  add_executable(minera_review_om_tests
    src/backend/tests/test_review_om.cpp
  )
  target_link_libraries(minera_review_om_tests PRIVATE minera::core)
  target_compile_features(minera_review_om_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_om_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_om_tests COMMAND minera_review_om_tests)
  add_executable(minera_review_on_tests
    src/backend/tests/test_review_on.cpp
  )
  target_link_libraries(minera_review_on_tests PRIVATE minera::core)
  target_compile_features(minera_review_on_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_on_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_on_tests COMMAND minera_review_on_tests)
  add_executable(minera_review_op_tests
    src/backend/tests/test_review_op.cpp
  )
  target_link_libraries(minera_review_op_tests PRIVATE minera::core)
  target_compile_features(minera_review_op_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_op_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_op_tests COMMAND minera_review_op_tests)

  add_executable(minera_review_ow_tests
    src/backend/tests/test_review_ow.cpp
  )
  target_link_libraries(minera_review_ow_tests PRIVATE minera::core)
  target_compile_features(minera_review_ow_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ow_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ow_tests COMMAND minera_review_ow_tests)

  add_executable(minera_review_ou_tests
    src/backend/tests/test_review_ou.cpp
  )
  target_link_libraries(minera_review_ou_tests PRIVATE minera::core)
  target_compile_features(minera_review_ou_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ou_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ou_tests COMMAND minera_review_ou_tests)

  add_executable(minera_review_oj_tests
    src/backend/tests/test_review_oj.cpp
  )
  target_link_libraries(minera_review_oj_tests PRIVATE minera::core)
  target_compile_features(minera_review_oj_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_oj_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_oj_tests COMMAND minera_review_oj_tests)

  add_executable(minera_review_of_tests
    src/backend/tests/test_review_of.cpp
  )
  target_include_directories(minera_review_of_tests PRIVATE src/backend)
  target_link_libraries(minera_review_of_tests PRIVATE minera::core)
  target_compile_features(minera_review_of_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_of_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_of_tests COMMAND minera_review_of_tests)

  add_executable(minera_review_oa_tests
    src/backend/tests/test_review_oa.cpp
  )
  target_include_directories(minera_review_oa_tests PRIVATE src/backend)
  target_link_libraries(minera_review_oa_tests PRIVATE minera::core)
  target_compile_features(minera_review_oa_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_oa_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_oa_tests COMMAND minera_review_oa_tests)

  add_executable(minera_review_nx_tests
    src/backend/tests/test_review_nx.cpp
  )
  target_include_directories(minera_review_nx_tests PRIVATE src/backend)
  target_link_libraries(minera_review_nx_tests PRIVATE minera::core)
  target_compile_features(minera_review_nx_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_nx_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_nx_tests COMMAND minera_review_nx_tests)

  add_executable(minera_review_nv_tests
    src/backend/tests/test_review_nv.cpp
  )
  target_include_directories(minera_review_nv_tests PRIVATE src/backend)
  target_link_libraries(minera_review_nv_tests PRIVATE minera::core)
  target_compile_features(minera_review_nv_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_nv_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_nv_tests COMMAND minera_review_nv_tests)

  add_executable(minera_review_nu_tests
    src/backend/tests/test_review_nu.cpp
  )
  target_include_directories(minera_review_nu_tests PRIVATE src/backend)
  target_link_libraries(minera_review_nu_tests PRIVATE minera::core)
  target_compile_features(minera_review_nu_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_nu_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_nu_tests COMMAND minera_review_nu_tests)

  add_executable(minera_review_nq_tests
    src/backend/tests/test_review_nq.cpp
  )
  target_link_libraries(minera_review_nq_tests PRIVATE minera::core)
  target_compile_features(minera_review_nq_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_nq_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_nq_tests COMMAND minera_review_nq_tests)

  add_executable(minera_review_nb_tests
    src/backend/tests/test_review_nb.cpp
  )
  target_include_directories(minera_review_nb_tests PRIVATE src/backend)
  target_link_libraries(minera_review_nb_tests PRIVATE minera::core)
  target_compile_features(minera_review_nb_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_nb_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_nb_tests COMMAND minera_review_nb_tests)

  add_executable(minera_review_mx_tests
    src/backend/tests/test_review_mx.cpp
  )
  target_include_directories(minera_review_mx_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mx_tests PRIVATE minera::core)
  target_compile_features(minera_review_mx_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mx_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mx_tests COMMAND minera_review_mx_tests)

  add_executable(minera_review_mw_tests
    src/backend/tests/test_review_mw.cpp
  )
  target_include_directories(minera_review_mw_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mw_tests PRIVATE minera::core)
  target_compile_features(minera_review_mw_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mw_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mw_tests COMMAND minera_review_mw_tests)

  add_executable(minera_review_mu_tests
    src/backend/tests/test_review_mu.cpp
  )
  target_include_directories(minera_review_mu_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mu_tests PRIVATE minera::core)
  target_compile_features(minera_review_mu_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mu_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mu_tests COMMAND minera_review_mu_tests)

  add_executable(minera_review_mt_tests
    src/backend/tests/test_review_mt.cpp
  )
  target_link_libraries(minera_review_mt_tests PRIVATE minera::core)
  target_compile_features(minera_review_mt_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mt_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mt_tests COMMAND minera_review_mt_tests)

  add_executable(minera_review_ms_tests
    src/backend/tests/test_review_ms.cpp
  )
  target_include_directories(minera_review_ms_tests PRIVATE src/backend)
  target_link_libraries(minera_review_ms_tests PRIVATE minera::core)
  target_compile_features(minera_review_ms_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ms_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ms_tests COMMAND minera_review_ms_tests)
  add_executable(minera_review_mr_tests
    src/backend/tests/test_review_mr.cpp
  )
  target_include_directories(minera_review_mr_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mr_tests PRIVATE minera::core)
  target_compile_features(minera_review_mr_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mr_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mr_tests COMMAND minera_review_mr_tests)

  add_executable(minera_review_mp_tests
    src/backend/tests/test_review_mp.cpp
  )
  target_include_directories(minera_review_mp_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mp_tests PRIVATE minera::core)
  target_compile_features(minera_review_mp_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mp_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mp_tests COMMAND minera_review_mp_tests)

  add_executable(minera_review_mo_tests
    src/backend/tests/test_review_mo.cpp
  )
  target_include_directories(minera_review_mo_tests PRIVATE src/backend)
  target_link_libraries(minera_review_mo_tests PRIVATE minera::core)
  target_compile_features(minera_review_mo_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mo_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mo_tests COMMAND minera_review_mo_tests)

  add_executable(minera_review_mn_tests
    src/backend/tests/test_review_mn.cpp
  )
  target_link_libraries(minera_review_mn_tests PRIVATE minera::core)
  target_compile_features(minera_review_mn_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mn_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mn_tests COMMAND minera_review_mn_tests)

  add_executable(minera_review_mk_tests
    src/backend/tests/test_review_mk.cpp
  )
  target_link_libraries(minera_review_mk_tests PRIVATE minera::core)
  target_compile_features(minera_review_mk_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mk_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mk_tests COMMAND minera_review_mk_tests)

  add_executable(minera_review_mj_tests
    src/backend/tests/test_review_mj.cpp
  )
  target_link_libraries(minera_review_mj_tests PRIVATE minera::core)
  target_compile_features(minera_review_mj_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_mj_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_mj_tests COMMAND minera_review_mj_tests)

  add_executable(minera_review_lmc2_tests
    src/backend/tests/test_review_lmc2.cpp
  )
  target_link_libraries(minera_review_lmc2_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc2_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc2_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc2_tests COMMAND minera_review_lmc2_tests)

  add_executable(minera_review_lmc3_tests
    src/backend/tests/test_review_lmc3.cpp
  )
  target_link_libraries(minera_review_lmc3_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc3_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc3_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc3_tests COMMAND minera_review_lmc3_tests)

  add_executable(minera_review_lmc4_tests
    src/backend/tests/test_review_lmc4.cpp
  )
  target_link_libraries(minera_review_lmc4_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc4_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc4_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc4_tests COMMAND minera_review_lmc4_tests)

  add_executable(minera_review_lmc5_tests
    src/backend/tests/test_review_lmc5.cpp
  )
  target_link_libraries(minera_review_lmc5_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc5_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc5_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc5_tests COMMAND minera_review_lmc5_tests)

  add_executable(minera_review_lm_b_tests
    src/backend/tests/test_review_lm_b.cpp
  )
  target_link_libraries(minera_review_lm_b_tests PRIVATE minera::core)
  target_compile_features(minera_review_lm_b_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lm_b_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lm_b_tests COMMAND minera_review_lm_b_tests)

  add_executable(minera_review_ln_tests
    src/backend/tests/test_review_ln.cpp
  )
  target_link_libraries(minera_review_ln_tests PRIVATE minera::core)
  target_compile_features(minera_review_ln_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ln_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ln_tests COMMAND minera_review_ln_tests)

  add_executable(minera_review_lo_tests
    src/backend/tests/test_review_lo.cpp
  )
  target_link_libraries(minera_review_lo_tests PRIVATE minera::core)
  target_compile_features(minera_review_lo_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lo_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lo_tests COMMAND minera_review_lo_tests)

  add_executable(minera_review_lp_tests
    src/backend/tests/test_review_lp.cpp
  )
  target_link_libraries(minera_review_lp_tests PRIVATE minera::core)
  target_compile_features(minera_review_lp_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lp_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lp_tests COMMAND minera_review_lp_tests)

  add_executable(minera_review_lq_tests
    src/backend/tests/test_review_lq.cpp
  )
  target_link_libraries(minera_review_lq_tests PRIVATE minera::core)
  target_compile_features(minera_review_lq_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lq_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lq_tests COMMAND minera_review_lq_tests)

  add_executable(minera_review_ne_tests
    src/backend/tests/test_review_ne.cpp
  )
  target_link_libraries(minera_review_ne_tests PRIVATE minera::core)
  target_compile_features(minera_review_ne_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ne_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ne_tests COMMAND minera_review_ne_tests)

  add_executable(minera_review_ng_tests
    src/backend/tests/test_review_ng.cpp
  )
  target_link_libraries(minera_review_ng_tests PRIVATE minera::core)
  target_compile_features(minera_review_ng_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ng_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ng_tests COMMAND minera_review_ng_tests)

  add_executable(minera_review_lr_tests
    src/backend/tests/test_review_lr.cpp
  )
  target_link_libraries(minera_review_lr_tests PRIVATE minera::core)
  target_compile_features(minera_review_lr_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lr_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lr_tests COMMAND minera_review_lr_tests)

  add_executable(minera_review_pg_tests
    src/backend/tests/test_review_pg.cpp
  )
  target_link_libraries(minera_review_pg_tests PRIVATE minera::core)
  target_compile_features(minera_review_pg_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pg_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pg_tests COMMAND minera_review_pg_tests)

  add_executable(minera_review_ph_tests
    src/backend/tests/test_review_ph.cpp
  )
  target_link_libraries(minera_review_ph_tests PRIVATE minera::core)
  target_compile_features(minera_review_ph_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ph_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ph_tests COMMAND minera_review_ph_tests)

  add_executable(minera_review_pk_tests
    src/backend/tests/test_review_pk.cpp
  )
  target_link_libraries(minera_review_pk_tests PRIVATE minera::core)
  target_compile_features(minera_review_pk_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pk_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pk_tests COMMAND minera_review_pk_tests)

  add_executable(minera_review_pl_tests
    src/backend/tests/test_review_pl.cpp
  )
  target_link_libraries(minera_review_pl_tests PRIVATE minera::core)
  target_compile_features(minera_review_pl_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pl_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pl_tests COMMAND minera_review_pl_tests)

  add_executable(minera_review_pm_tests
    src/backend/tests/test_review_pm.cpp
  )
  target_link_libraries(minera_review_pm_tests PRIVATE minera::core)
  target_compile_features(minera_review_pm_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pm_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pm_tests COMMAND minera_review_pm_tests)

  add_executable(minera_review_pn_tests
    src/backend/tests/test_review_pn.cpp
  )
  target_link_libraries(minera_review_pn_tests PRIVATE minera::core)
  target_compile_features(minera_review_pn_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pn_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pn_tests COMMAND minera_review_pn_tests)
  add_executable(minera_review_po_tests
    src/backend/tests/test_review_po.cpp
  )
  target_link_libraries(minera_review_po_tests PRIVATE minera::core)
  target_compile_features(minera_review_po_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_po_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_po_tests COMMAND minera_review_po_tests)
  add_executable(minera_review_pp_tests
    src/backend/tests/test_review_pp.cpp
  )
  target_link_libraries(minera_review_pp_tests PRIVATE minera::core)
  target_compile_features(minera_review_pp_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pp_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pp_tests COMMAND minera_review_pp_tests)
  add_executable(minera_review_pq_tests
    src/backend/tests/test_review_pq.cpp
  )
  target_link_libraries(minera_review_pq_tests PRIVATE minera::core)
  target_compile_features(minera_review_pq_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pq_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pq_tests COMMAND minera_review_pq_tests)

  add_executable(minera_review_pr_tests
    src/backend/tests/test_review_pr.cpp
  )
  target_link_libraries(minera_review_pr_tests PRIVATE minera::core)
  target_compile_features(minera_review_pr_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pr_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pr_tests COMMAND minera_review_pr_tests)

  add_executable(minera_review_ps_tests
    src/backend/tests/test_review_ps.cpp
  )
  target_link_libraries(minera_review_ps_tests PRIVATE minera::core)
  target_compile_features(minera_review_ps_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ps_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ps_tests COMMAND minera_review_ps_tests)
  add_executable(minera_review_pt_tests
    src/backend/tests/test_review_pt.cpp
  )
  target_link_libraries(minera_review_pt_tests PRIVATE minera::core)
  target_compile_features(minera_review_pt_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pt_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pt_tests COMMAND minera_review_pt_tests)
  add_executable(minera_review_pu_tests
    src/backend/tests/test_review_pu.cpp
  )
  target_link_libraries(minera_review_pu_tests PRIVATE minera::core)
  target_compile_features(minera_review_pu_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pu_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pu_tests COMMAND minera_review_pu_tests)
  add_executable(minera_review_pv_tests
    src/backend/tests/test_review_pv.cpp
  )
  target_link_libraries(minera_review_pv_tests PRIVATE minera::core)
  target_compile_features(minera_review_pv_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pv_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pv_tests COMMAND minera_review_pv_tests)
  add_executable(minera_review_pw_tests
    src/backend/tests/test_review_pw.cpp
  )
  target_link_libraries(minera_review_pw_tests PRIVATE minera::core)
  target_compile_features(minera_review_pw_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pw_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pw_tests COMMAND minera_review_pw_tests)
  add_executable(minera_review_px_tests
    src/backend/tests/test_review_px.cpp
  )
  target_include_directories(minera_review_px_tests PRIVATE src/backend)
  target_link_libraries(minera_review_px_tests PRIVATE minera::core)
  target_compile_features(minera_review_px_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_px_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_px_tests COMMAND minera_review_px_tests)
  add_executable(minera_review_py_tests
    src/backend/tests/test_review_py.cpp
  )
  target_link_libraries(minera_review_py_tests PRIVATE minera::core)
  target_compile_features(minera_review_py_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_py_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_py_tests COMMAND minera_review_py_tests)
  add_executable(minera_review_pz_tests
    src/backend/tests/test_review_pz.cpp
  )
  target_link_libraries(minera_review_pz_tests PRIVATE minera::core)
  target_compile_features(minera_review_pz_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_pz_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_pz_tests COMMAND minera_review_pz_tests)
  add_executable(minera_review_qa_tests
    src/backend/tests/test_review_qa.cpp
  )
  target_link_libraries(minera_review_qa_tests PRIVATE minera::core)
  target_compile_features(minera_review_qa_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_qa_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_qa_tests COMMAND minera_review_qa_tests)
  add_executable(minera_review_qb_tests
    src/backend/tests/test_review_qb.cpp
  )
  target_link_libraries(minera_review_qb_tests PRIVATE minera::core)
  target_compile_features(minera_review_qb_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_qb_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_qb_tests COMMAND minera_review_qb_tests)
  add_executable(minera_review_qc_tests
    src/backend/tests/test_review_qc.cpp
  )
  target_link_libraries(minera_review_qc_tests PRIVATE minera::core)
  target_compile_features(minera_review_qc_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_qc_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_qc_tests COMMAND minera_review_qc_tests)
  add_executable(minera_review_rg_tests
    src/backend/tests/test_review_rg.cpp
  )
  target_link_libraries(minera_review_rg_tests PRIVATE minera::core)
  target_compile_features(minera_review_rg_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_rg_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_rg_tests COMMAND minera_review_rg_tests)

  add_executable(minera_review_lmc313_tests
    src/backend/tests/test_review_lmc313.cpp
  )
  target_link_libraries(minera_review_lmc313_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc313_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc313_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc313_tests COMMAND minera_review_lmc313_tests)

  add_executable(minera_review_ls_tests
    src/backend/tests/test_review_ls.cpp
  )
  target_link_libraries(minera_review_ls_tests PRIVATE minera::core)
  target_compile_features(minera_review_ls_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ls_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ls_tests COMMAND minera_review_ls_tests)
  add_executable(minera_review_lmc10_tests
    src/backend/tests/test_review_lmc10.cpp
  )
  target_link_libraries(minera_review_lmc10_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc10_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc10_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc10_tests COMMAND minera_review_lmc10_tests)
  add_executable(minera_review_lmc128_tests
    src/backend/tests/test_review_lmc128.cpp
  )
  target_link_libraries(minera_review_lmc128_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc128_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc128_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc128_tests COMMAND minera_review_lmc128_tests)

  add_executable(minera_review_lmc11_tests
    src/backend/tests/test_review_lmc11.cpp
  )
  target_link_libraries(minera_review_lmc11_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc11_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc11_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc11_tests COMMAND minera_review_lmc11_tests)

  add_executable(minera_review_lt_tests
    src/backend/tests/test_review_lt.cpp
  )
  target_link_libraries(minera_review_lt_tests PRIVATE minera::core)
  target_compile_features(minera_review_lt_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lt_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lt_tests COMMAND minera_review_lt_tests)

  add_executable(minera_review_lmc12_tests
    src/backend/tests/test_review_lmc12.cpp
  )
  target_link_libraries(minera_review_lmc12_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc12_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc12_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc12_tests COMMAND minera_review_lmc12_tests)

  add_executable(minera_review_lmc17_tests
    src/backend/tests/test_review_lmc17.cpp
  )
  target_link_libraries(minera_review_lmc17_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc17_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc17_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc17_tests COMMAND minera_review_lmc17_tests)

  # Round LM-C35: a Keep or Leave out copies only the cases it keeps.
  add_executable(minera_review_lmc35_tests
    src/backend/tests/test_review_lmc35.cpp
  )
  target_link_libraries(minera_review_lmc35_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc35_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc35_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc35_tests COMMAND minera_review_lmc35_tests)
  # Round LM-C41: the case duration filter counts from the first step start.
  add_executable(minera_review_lmc41_tests
    src/backend/tests/test_review_lmc41.cpp
  )
  target_link_libraries(minera_review_lmc41_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc41_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc41_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc41_tests COMMAND minera_review_lmc41_tests)
  # Round LM-C42: the path wait filter counts to the next step's start.
  add_executable(minera_review_lmc42_tests
    src/backend/tests/test_review_lmc42.cpp
  )
  target_link_libraries(minera_review_lmc42_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc42_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc42_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc42_tests COMMAND minera_review_lmc42_tests)
  # Round LM-C43: steps renamed or merged before every other filter.
  add_executable(minera_review_lmc43_tests
    src/backend/tests/test_review_lmc43.cpp
  )
  target_link_libraries(minera_review_lmc43_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc43_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc43_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc43_tests COMMAND minera_review_lmc43_tests)
  # Round LM-C44: resources renamed or merged before every other filter.
  add_executable(minera_review_lmc44_tests
    src/backend/tests/test_review_lmc44.cpp
  )
  target_link_libraries(minera_review_lmc44_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc44_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc44_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc44_tests COMMAND minera_review_lmc44_tests)

  # Round LM-C45: other columns' values renamed or merged before the filters (rename_values_json).
  add_executable(minera_review_lmc45_tests
    src/backend/tests/test_review_lmc45.cpp
  )
  target_link_libraries(minera_review_lmc45_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc45_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc45_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc45_tests COMMAND minera_review_lmc45_tests)

  # Round LM-C46: cases kept or left out by a handover of work (keep_handovers_json).
  add_executable(minera_review_lmc46_tests
    src/backend/tests/test_review_lmc46.cpp
  )
  target_link_libraries(minera_review_lmc46_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc46_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc46_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc46_tests COMMAND minera_review_lmc46_tests)

  # Round LM-C55: more columns' values on whole cases (attribute_conditions_json).
  add_executable(minera_review_lmc55_tests
    src/backend/tests/test_review_lmc55.cpp
  )
  target_link_libraries(minera_review_lmc55_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc55_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc55_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc55_tests COMMAND minera_review_lmc55_tests)

  # Round LM-C56: the cases started or ended in a time frame (time_mode traces_starting / traces_completing).
  add_executable(minera_review_lmc56_tests
    src/backend/tests/test_review_lmc56.cpp
  )
  target_link_libraries(minera_review_lmc56_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc56_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc56_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc56_tests COMMAND minera_review_lmc56_tests)

  # Round LM-C150: case ids and activities as the file writes them (csv_ids_as_written.hpp).
  add_executable(minera_review_lmc150_tests
    src/backend/tests/test_review_lmc150.cpp
  )
  target_link_libraries(minera_review_lmc150_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc150_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc150_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc150_tests COMMAND minera_review_lmc150_tests)

  # Round LM-C258: a step without a start beside steps that have one (blank_starts.hpp).
  add_executable(minera_review_lmc258_tests
    src/backend/tests/test_review_lmc258.cpp
  )
  target_link_libraries(minera_review_lmc258_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc258_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc258_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc258_tests COMMAND minera_review_lmc258_tests)

  # Round LM-C233: conditions on whole cases combined with "and" and "or" (case_conditions_json).
  add_executable(minera_review_lmc233_tests
    src/backend/tests/test_review_lmc233.cpp
  )
  target_link_libraries(minera_review_lmc233_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc233_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc233_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc233_tests COMMAND minera_review_lmc233_tests)

  # Round LM-C234: two things of one case held against each other (a step against a date, column against column).
  add_executable(minera_review_lmc234_tests
    src/backend/tests/test_review_lmc234.cpp
  )
  target_link_libraries(minera_review_lmc234_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc234_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc234_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc234_tests COMMAND minera_review_lmc234_tests)

  # Round LM-C235: columns of the reader's own, worked out for every case (own_columns_json).
  add_executable(minera_review_lmc235_tests
    src/backend/tests/test_review_lmc235.cpp
  )
  target_link_libraries(minera_review_lmc235_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc235_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc235_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc235_tests COMMAND minera_review_lmc235_tests)

  # Round LM-C348: columns of the reader's own that look at the other cases of the same customer (own_columns_json, "earlier" and "since").
  add_executable(minera_review_lmc348_tests
    src/backend/tests/test_review_lmc348.cpp
  )
  target_link_libraries(minera_review_lmc348_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc348_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc348_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc348_tests COMMAND minera_review_lmc348_tests)

  # Round LM-C349: columns of the reader's own that say what the last case of the same customer was like (own_columns_json, "previous").
  add_executable(minera_review_lmc349_tests
    src/backend/tests/test_review_lmc349.cpp
  )
  target_link_libraries(minera_review_lmc349_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc349_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc349_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc349_tests COMMAND minera_review_lmc349_tests)

  # Round LM-C350: how long the last case of the same customer took, and how many in a row came to a step (own_columns_json, "took" and "streak").
  add_executable(minera_review_lmc350_tests
    src/backend/tests/test_review_lmc350.cpp
  )
  target_link_libraries(minera_review_lmc350_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc350_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc350_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc350_tests COMMAND minera_review_lmc350_tests)

  # Round LM-C237: conditions on the phases of the process (case_conditions_json, "phase").
  add_executable(minera_review_lmc237_tests
    src/backend/tests/test_review_lmc237.cpp
  )
  target_link_libraries(minera_review_lmc237_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc237_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc237_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc237_tests COMMAND minera_review_lmc237_tests)

  # Round LM-C238: columns of the reader's own that every step has for itself (own_columns_json, "step column").
  add_executable(minera_review_lmc238_tests
    src/backend/tests/test_review_lmc238.cpp
  )
  target_link_libraries(minera_review_lmc238_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc238_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc238_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc238_tests COMMAND minera_review_lmc238_tests)

  # Round LM-C239: columns of steps that look at the steps beside one (own_columns_json, "before" and "after").
  add_executable(minera_review_lmc239_tests
    src/backend/tests/test_review_lmc239.cpp
  )
  target_link_libraries(minera_review_lmc239_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc239_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc239_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc239_tests COMMAND minera_review_lmc239_tests)

  # Round LM-C240: the steps that count, by conditions on each step (step_conditions_json).
  add_executable(minera_review_lmc240_tests
    src/backend/tests/test_review_lmc240.cpp
  )
  target_link_libraries(minera_review_lmc240_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc240_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc240_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc240_tests COMMAND minera_review_lmc240_tests)

  # Round LM-C241: what a column adds up to in a case, and the steps of a table's row left out.
  add_executable(minera_review_lmc241_tests
    src/backend/tests/test_review_lmc241.cpp
  )
  target_link_libraries(minera_review_lmc241_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc241_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc241_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc241_tests COMMAND minera_review_lmc241_tests)

  # Round LM-C244: the open log's table with columns of the reader's own for every step.
  add_executable(minera_review_lmc244_tests
    src/backend/tests/test_review_lmc244.cpp
  )
  target_link_libraries(minera_review_lmc244_tests PRIVATE minera::core)
  target_compile_features(minera_review_lmc244_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lmc244_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lmc244_tests COMMAND minera_review_lmc244_tests)

  add_executable(minera_review_lu_tests
    src/backend/tests/test_review_lu.cpp
  )
  target_link_libraries(minera_review_lu_tests PRIVATE minera::core Threads::Threads)
  target_compile_features(minera_review_lu_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lu_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lu_tests COMMAND minera_review_lu_tests)

  add_executable(minera_token_replay_transport_tests
    src/backend/tests/test_token_replay_transport.cpp
  )
  target_link_libraries(minera_token_replay_transport_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_transport_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_transport_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_transport_tests COMMAND minera_token_replay_transport_tests)

  add_executable(minera_token_replay_duration_tests
    src/backend/tests/test_token_replay_duration.cpp
  )
  target_link_libraries(minera_token_replay_duration_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_duration_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_duration_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_duration_tests COMMAND minera_token_replay_duration_tests)

  add_executable(minera_token_replay_event_data_tests
    src/backend/tests/test_token_replay_event_data.cpp
  )
  target_link_libraries(minera_token_replay_event_data_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_event_data_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_event_data_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_event_data_tests COMMAND minera_token_replay_event_data_tests)

  add_executable(minera_alpha_miner_tests
    src/backend/tests/test_alpha_miner.cpp
  )
  target_link_libraries(minera_alpha_miner_tests PRIVATE minera::core)
  target_compile_features(minera_alpha_miner_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alpha_miner_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alpha_miner_tests COMMAND minera_alpha_miner_tests)

  add_executable(minera_alpha_event_data_tests
    src/backend/tests/test_alpha_event_data.cpp
  )
  target_link_libraries(minera_alpha_event_data_tests PRIVATE minera::core)
  target_compile_features(minera_alpha_event_data_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alpha_event_data_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alpha_event_data_tests COMMAND minera_alpha_event_data_tests)

  add_executable(minera_alpha_parity_contracts_tests
    src/backend/tests/test_alpha_parity_contracts.cpp
  )
  target_link_libraries(minera_alpha_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_alpha_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alpha_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alpha_parity_contracts_tests COMMAND minera_alpha_parity_contracts_tests)

  add_executable(minera_attribute_repetition_parity_contracts_tests
    src/backend/tests/test_attribute_repetition_parity_contracts.cpp
  )
  target_link_libraries(minera_attribute_repetition_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_attribute_repetition_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_attribute_repetition_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_attribute_repetition_parity_contracts_tests COMMAND minera_attribute_repetition_parity_contracts_tests)

  add_executable(minera_inductive_miner_tests
    src/backend/tests/test_inductive_miner.cpp
  )
  target_link_libraries(minera_inductive_miner_tests PRIVATE minera::core)
  target_compile_features(minera_inductive_miner_tests PRIVATE cxx_std_20)
  target_compile_options(minera_inductive_miner_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_inductive_miner_tests COMMAND minera_inductive_miner_tests)

  add_executable(minera_inductive_parity_contracts_tests
    src/backend/tests/test_inductive_parity_contracts.cpp
  )
  target_link_libraries(minera_inductive_parity_contracts_tests PRIVATE minera::core)
  target_include_directories(minera_inductive_parity_contracts_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/backend
  )
  target_compile_features(minera_inductive_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_inductive_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_inductive_parity_contracts_tests
           COMMAND minera_inductive_parity_contracts_tests)

  add_executable(minera_conformance_parity_contracts_tests
    src/backend/tests/test_conformance_parity_contracts.cpp
  )
  target_link_libraries(minera_conformance_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_conformance_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_conformance_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_conformance_parity_contracts_tests
           COMMAND minera_conformance_parity_contracts_tests)

  add_executable(minera_process_tree_alignment_parity_contracts_tests
    src/backend/tests/test_process_tree_alignment_parity_contracts.cpp
  )
  target_link_libraries(minera_process_tree_alignment_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_alignment_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_alignment_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_alignment_parity_contracts_tests
           COMMAND minera_process_tree_alignment_parity_contracts_tests)

  add_executable(minera_xes_io_tests
    src/backend/tests/test_xes_io.cpp
  )
  target_link_libraries(minera_xes_io_tests PRIVATE minera::core)
  target_compile_features(minera_xes_io_tests PRIVATE cxx_std_20)
  target_compile_options(minera_xes_io_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_xes_io_tests COMMAND minera_xes_io_tests)

  add_executable(minera_event_data_tests
    src/backend/tests/test_event_data.cpp
  )
  target_link_libraries(minera_event_data_tests PRIVATE minera::core)
  target_compile_features(minera_event_data_tests PRIVATE cxx_std_20)
  target_compile_options(minera_event_data_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_event_data_tests COMMAND minera_event_data_tests)

  add_executable(minera_native_na_tests
    src/backend/tests/test_native_na.cpp
  )
  target_link_libraries(minera_native_na_tests PRIVATE minera::core)
  target_compile_features(minera_native_na_tests PRIVATE cxx_std_20)
  target_compile_options(minera_native_na_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_native_na_tests COMMAND minera_native_na_tests)

  add_executable(minera_token_replay_dataframe_diagnostics_tests
    src/backend/tests/test_token_replay_dataframe_diagnostics.cpp
  )
  target_link_libraries(minera_token_replay_dataframe_diagnostics_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_dataframe_diagnostics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_dataframe_diagnostics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_dataframe_diagnostics_tests COMMAND minera_token_replay_dataframe_diagnostics_tests)

  add_executable(minera_dataframe_validation_tests
    src/backend/tests/test_dataframe_validation.cpp
  )
  target_link_libraries(minera_dataframe_validation_tests PRIVATE minera::core)
  target_compile_features(minera_dataframe_validation_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dataframe_validation_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dataframe_validation_tests COMMAND minera_dataframe_validation_tests)

  add_executable(minera_dataframe_format_tests
    src/backend/tests/test_dataframe_format.cpp
  )
  target_link_libraries(minera_dataframe_format_tests PRIVATE minera::core)
  target_compile_features(minera_dataframe_format_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dataframe_format_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dataframe_format_tests COMMAND minera_dataframe_format_tests)

  add_executable(minera_dataframe_format_json_tests src/backend/tests/test_dataframe_format_json.cpp)
  target_link_libraries(minera_dataframe_format_json_tests PRIVATE minera::core)
  target_compile_features(minera_dataframe_format_json_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dataframe_format_json_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dataframe_format_json_tests COMMAND minera_dataframe_format_json_tests)

  foreach(workflow_input_test original_log_query_workbench_json exact_log_query_json original_label_splitting_workbench_json original_features_workbench_json exact_filter_discovery_json tree_reduction_workbench_json knowledge_exact_json otg_threshold_json saved_dfg_projection_json replay_duration_workbench_json dfg_graph_input workflow_input_alpha_result workflow_discovery_input_json workflow_input_result_json graph_alignment_workbench_json inductive_input_json process_tree_alignment_workbench_json petri_anti_multi_workbench_json model_conversion_workbench_json active_event_source monte_carlo_workbench_json playout_workbench_json dfg_playout_input_json decision_workbench_json declare_workbench_json log_skeleton_workbench_json footprints_workbench_json genetic_matrix_workbench_json embedding_workbench_json emd_workbench_json object_centric_playout_workbench_json literal_controls_json edit_distance_workbench_json bose_workbench_json discovery_workbench_json petri_analysis_workbench_json root_cause_workbench_json anonymization_workbench_json quality_workbench_json clustering_workbench_json organizational_workbench_json temporal_workbench_json timing_workbench_json time_analysis_workbench_json structural_inputs_json)
    add_executable(minera_${workflow_input_test}_tests src/backend/tests/test_${workflow_input_test}.cpp)
    target_link_libraries(minera_${workflow_input_test}_tests PRIVATE minera::core)
    target_compile_features(minera_${workflow_input_test}_tests PRIVATE cxx_std_20)
    target_compile_options(minera_${workflow_input_test}_tests PRIVATE ${MINERA_TEST_OPTIONS})
    add_test(NAME minera_${workflow_input_test}_tests COMMAND minera_${workflow_input_test}_tests)
  endforeach()

  add_executable(minera_original_model_context_tests
    src/backend/tests/test_original_model_context.cpp
  )
  target_link_libraries(minera_original_model_context_tests PRIVATE minera::core)
  target_compile_features(minera_original_model_context_tests PRIVATE cxx_std_20)
  target_compile_options(minera_original_model_context_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_original_model_context_tests COMMAND minera_original_model_context_tests)
  target_include_directories(minera_knowledge_exact_json_tests PRIVATE third_party)

  add_executable(minera_ocel_tests
    src/backend/tests/test_ocel.cpp
  )
  target_link_libraries(minera_ocel_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_tests COMMAND minera_ocel_tests)

  add_executable(minera_ocel_csv_tests
    src/backend/tests/test_ocel_csv.cpp
  )
  target_link_libraries(minera_ocel_csv_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_csv_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_csv_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_csv_tests COMMAND minera_ocel_csv_tests)

  add_executable(minera_ocel_sqlite_tests
    src/backend/tests/test_ocel_sqlite.cpp
  )
  target_link_libraries(minera_ocel_sqlite_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_ocel_sqlite_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_ocel_sqlite_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_ocel_sqlite_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_sqlite_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_sqlite_tests COMMAND minera_ocel_sqlite_tests)

  add_executable(minera_ocel_xml_tests
    src/backend/tests/test_ocel_xml.cpp
  )
  target_link_libraries(minera_ocel_xml_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_xml_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_xml_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_xml_tests COMMAND minera_ocel_xml_tests)

  add_executable(minera_ocel_filter_tests
    src/backend/tests/test_ocel_filter.cpp
  )
  target_link_libraries(minera_ocel_filter_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_filter_tests COMMAND minera_ocel_filter_tests)

  add_executable(minera_ocel_query_tests
    src/backend/tests/test_ocel_query.cpp
  )
  target_link_libraries(minera_ocel_query_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_query_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_query_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_query_tests COMMAND minera_ocel_query_tests)

  add_executable(minera_ocel_statistics_tests
    src/backend/tests/test_ocel_statistics.cpp
  )
  target_link_libraries(minera_ocel_statistics_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_statistics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_statistics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_statistics_tests COMMAND minera_ocel_statistics_tests)

  add_executable(minera_dfg_conversion_tests
    src/backend/tests/test_dfg_conversion.cpp
  )
  target_link_libraries(minera_dfg_conversion_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_conversion_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_conversion_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_conversion_tests COMMAND minera_dfg_conversion_tests)

  add_executable(minera_activity_split_tests
    src/backend/tests/test_activity_split.cpp
  )
  target_link_libraries(minera_activity_split_tests PRIVATE minera::core)
  target_compile_features(minera_activity_split_tests PRIVATE cxx_std_20)
  target_compile_options(minera_activity_split_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_activity_split_tests COMMAND minera_activity_split_tests)

  add_executable(minera_attribute_value_repetition_tests
    src/backend/tests/test_attribute_value_repetition.cpp
  )
  target_link_libraries(minera_attribute_value_repetition_tests PRIVATE minera::core)
  target_compile_features(minera_attribute_value_repetition_tests PRIVATE cxx_std_20)
  target_compile_options(minera_attribute_value_repetition_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_attribute_value_repetition_tests COMMAND minera_attribute_value_repetition_tests)

  add_executable(minera_case_grouping_tests
    src/backend/tests/test_case_grouping.cpp
  )
  target_link_libraries(minera_case_grouping_tests PRIVATE minera::core)
  target_compile_features(minera_case_grouping_tests PRIVATE cxx_std_20)
  target_compile_options(minera_case_grouping_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_case_grouping_tests COMMAND minera_case_grouping_tests)

  add_executable(minera_ltl_filter_tests
    src/backend/tests/test_ltl_filter.cpp
  )
  target_link_libraries(minera_ltl_filter_tests PRIVATE minera::core)
  target_compile_features(minera_ltl_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ltl_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ltl_filter_tests COMMAND minera_ltl_filter_tests)

  add_executable(minera_path_filter_tests
    src/backend/tests/test_path_filter.cpp
  )
  target_link_libraries(minera_path_filter_tests PRIVATE minera::core)
  target_compile_features(minera_path_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_path_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_path_filter_tests COMMAND minera_path_filter_tests)

  add_executable(minera_segment_filter_tests
    src/backend/tests/test_segment_filter.cpp
  )
  target_link_libraries(minera_segment_filter_tests PRIVATE minera::core)
  target_compile_features(minera_segment_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_segment_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_segment_filter_tests COMMAND minera_segment_filter_tests)

  add_executable(minera_embeddings_tests
    src/backend/tests/test_embeddings.cpp
  )
  target_link_libraries(minera_embeddings_tests PRIVATE minera::core)
  target_compile_features(minera_embeddings_tests PRIVATE cxx_std_20)
  target_compile_options(minera_embeddings_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_embeddings_tests COMMAND minera_embeddings_tests)

  add_executable(minera_embedding_runtime_tests
    src/backend/tests/test_embedding_runtime.cpp
  )
  target_link_libraries(minera_embedding_runtime_tests PRIVATE minera::core)
  target_include_directories(minera_embedding_runtime_tests PRIVATE third_party src/backend/tools)
  target_compile_features(minera_embedding_runtime_tests PRIVATE cxx_std_20)
  target_compile_options(minera_embedding_runtime_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_embedding_runtime_tests COMMAND minera_embedding_runtime_tests)

  add_executable(minera_chaotic_activities_tests
    src/backend/tests/test_chaotic_activities.cpp
  )
  target_link_libraries(minera_chaotic_activities_tests PRIVATE minera::core)
  target_compile_features(minera_chaotic_activities_tests PRIVATE cxx_std_20)
  target_compile_options(minera_chaotic_activities_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_chaotic_activities_tests COMMAND minera_chaotic_activities_tests)

  add_executable(minera_passed_time_tests
    src/backend/tests/test_passed_time.cpp
  )
  target_link_libraries(minera_passed_time_tests PRIVATE minera::core)
  target_compile_features(minera_passed_time_tests PRIVATE cxx_std_20)
  target_compile_options(minera_passed_time_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_passed_time_tests COMMAND minera_passed_time_tests)

  add_executable(minera_service_time_tests
    src/backend/tests/test_service_time.cpp
  )
  target_link_libraries(minera_service_time_tests PRIVATE minera::core)
  target_compile_features(minera_service_time_tests PRIVATE cxx_std_20)
  target_compile_options(minera_service_time_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_service_time_tests COMMAND minera_service_time_tests)

  add_executable(minera_rework_tests
    src/backend/tests/test_rework.cpp
  )
  target_link_libraries(minera_rework_tests PRIVATE minera::core)
  target_compile_features(minera_rework_tests PRIVATE cxx_std_20)
  target_compile_options(minera_rework_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_rework_tests COMMAND minera_rework_tests)

  add_executable(minera_ilp_miner_tests
    src/backend/tests/test_ilp_miner.cpp
  )
  target_link_libraries(minera_ilp_miner_tests PRIVATE minera::core)
  target_compile_features(minera_ilp_miner_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ilp_miner_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ilp_miner_tests COMMAND minera_ilp_miner_tests)

  add_executable(minera_ilp_discovery_parity_tests
    src/backend/tests/test_ilp_discovery_parity.cpp
  )
  target_link_libraries(minera_ilp_discovery_parity_tests PRIVATE minera::core)
  target_compile_features(minera_ilp_discovery_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ilp_discovery_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ilp_discovery_parity_tests COMMAND minera_ilp_discovery_parity_tests)

  add_executable(minera_genetic_discovery_parity_tests
    src/backend/tests/test_genetic_discovery_parity.cpp
  )
  target_link_libraries(minera_genetic_discovery_parity_tests PRIVATE minera::core)
  target_compile_features(minera_genetic_discovery_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_genetic_discovery_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_genetic_discovery_parity_tests COMMAND minera_genetic_discovery_parity_tests)

  add_executable(minera_trace_variant_query_tests
    src/backend/tests/test_trace_variant_query.cpp
  )
  target_link_libraries(minera_trace_variant_query_tests PRIVATE minera::core)
  target_compile_features(minera_trace_variant_query_tests PRIVATE cxx_std_20)
  target_compile_options(minera_trace_variant_query_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_trace_variant_query_tests COMMAND minera_trace_variant_query_tests)

  add_executable(minera_pripel_tests
    src/backend/tests/test_pripel.cpp
  )
  target_link_libraries(minera_pripel_tests PRIVATE minera::core)
  target_compile_features(minera_pripel_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pripel_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pripel_tests COMMAND minera_pripel_tests)

  add_executable(minera_genetic_miner_tests
    src/backend/tests/test_genetic_miner.cpp
  )
  target_link_libraries(minera_genetic_miner_tests PRIVATE minera::core)
  target_compile_features(minera_genetic_miner_tests PRIVATE cxx_std_20)
  target_compile_options(minera_genetic_miner_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_genetic_miner_tests COMMAND minera_genetic_miner_tests)

  # Disconnect hooks of the long alignment, replay, drift and simulation calls.
  add_executable(minera_cancellation_hooks_tests
    src/backend/tests/test_cancellation_hooks.cpp
  )
  target_link_libraries(minera_cancellation_hooks_tests PRIVATE minera::core)
  target_compile_features(minera_cancellation_hooks_tests PRIVATE cxx_std_20)
  # Timed (a cancel must stop within a second): built at the build type's
  # optimization, so the log copies and destructors it instantiates run at the
  # core's speed (at -O0 they took most of the second on a CI runner).
  target_compile_options(minera_cancellation_hooks_tests PRIVATE
                         $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-UNDEBUG> $<$<CXX_COMPILER_ID:MSVC>:/UNDEBUG>)
  add_test(NAME minera_cancellation_hooks_tests COMMAND minera_cancellation_hooks_tests)

  add_executable(minera_genetic_matrix_conversion_tests
    src/backend/tests/test_genetic_matrix_conversion.cpp
  )
  target_link_libraries(minera_genetic_matrix_conversion_tests PRIVATE minera::core)
  target_compile_features(minera_genetic_matrix_conversion_tests PRIVATE cxx_std_20)
  target_compile_options(minera_genetic_matrix_conversion_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_genetic_matrix_conversion_tests COMMAND minera_genetic_matrix_conversion_tests)

  add_executable(minera_role_discovery_tests
    src/backend/tests/test_role_discovery.cpp
  )
  target_link_libraries(minera_role_discovery_tests PRIVATE minera::core)
  target_compile_features(minera_role_discovery_tests PRIVATE cxx_std_20)
  target_compile_options(minera_role_discovery_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_role_discovery_tests COMMAND minera_role_discovery_tests)

  add_executable(minera_organizational_mining_tests
    src/backend/tests/test_organizational_mining.cpp
  )
  target_link_libraries(minera_organizational_mining_tests PRIVATE minera::core)
  target_compile_features(minera_organizational_mining_tests PRIVATE cxx_std_20)
  target_compile_options(minera_organizational_mining_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_organizational_mining_tests COMMAND minera_organizational_mining_tests)
  add_executable(minera_network_analysis_tests
    src/backend/tests/test_network_analysis.cpp
  )
  target_link_libraries(minera_network_analysis_tests PRIVATE minera::core)
  target_compile_features(minera_network_analysis_tests PRIVATE cxx_std_20)
  target_compile_options(minera_network_analysis_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_network_analysis_tests COMMAND minera_network_analysis_tests)

  add_executable(minera_review_aw1_tests src/backend/tests/test_review_aw1.cpp)
  target_link_libraries(minera_review_aw1_tests PRIVATE minera::core)
  target_compile_features(minera_review_aw1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_aw1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_aw1_tests COMMAND minera_review_aw1_tests)

  add_executable(minera_review_ax1_tests src/backend/tests/test_review_ax1.cpp)
  target_link_libraries(minera_review_ax1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ax1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ax1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ax1_tests COMMAND minera_review_ax1_tests)
  add_executable(minera_review_ay1_tests src/backend/tests/test_review_ay1.cpp)
  target_link_libraries(minera_review_ay1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ay1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ay1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ay1_tests COMMAND minera_review_ay1_tests)
  add_executable(minera_review_az1_tests src/backend/tests/test_review_az1.cpp)
  target_link_libraries(minera_review_az1_tests PRIVATE minera::core)
  target_compile_features(minera_review_az1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_az1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_az1_tests COMMAND minera_review_az1_tests)
  add_executable(minera_review_ba1_tests src/backend/tests/test_review_ba1.cpp)
  target_link_libraries(minera_review_ba1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ba1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ba1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ba1_tests COMMAND minera_review_ba1_tests $<TARGET_FILE:minera_export>)
  add_executable(minera_review_bb1_tests src/backend/tests/test_review_bb1.cpp)
  target_link_libraries(minera_review_bb1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bb1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bb1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bb1_tests COMMAND minera_review_bb1_tests)
  add_executable(minera_review_bc1_tests src/backend/tests/test_review_bc1.cpp)
  target_link_libraries(minera_review_bc1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bc1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bc1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bc1_tests COMMAND minera_review_bc1_tests)
  add_executable(minera_review_bd1_tests src/backend/tests/test_review_bd1.cpp)
  target_link_libraries(minera_review_bd1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bd1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bd1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bd1_tests COMMAND minera_review_bd1_tests)
  add_executable(minera_review_be1_tests src/backend/tests/test_review_be1.cpp)
  target_link_libraries(minera_review_be1_tests PRIVATE minera::core)
  target_compile_features(minera_review_be1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_be1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_be1_tests COMMAND minera_review_be1_tests)
  add_executable(minera_review_bf1_tests src/backend/tests/test_review_bf1.cpp)
  target_link_libraries(minera_review_bf1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bf1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bf1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bf1_tests COMMAND minera_review_bf1_tests)
  add_executable(minera_review_bg1_tests src/backend/tests/test_review_bg1.cpp)
  target_link_libraries(minera_review_bg1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bg1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bg1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bg1_tests COMMAND minera_review_bg1_tests)
  add_executable(minera_review_bh1_tests src/backend/tests/test_review_bh1.cpp)
  target_link_libraries(minera_review_bh1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bh1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bh1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bh1_tests COMMAND minera_review_bh1_tests)
  add_executable(minera_review_bi1_tests src/backend/tests/test_review_bi1.cpp)
  target_link_libraries(minera_review_bi1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bi1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bi1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bi1_tests COMMAND minera_review_bi1_tests)
  add_executable(minera_review_bj1_tests src/backend/tests/test_review_bj1.cpp)
  target_link_libraries(minera_review_bj1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bj1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bj1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bj1_tests COMMAND minera_review_bj1_tests)
  add_executable(minera_review_bk1_tests src/backend/tests/test_review_bk1.cpp)
  target_link_libraries(minera_review_bk1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bk1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bk1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bk1_tests COMMAND minera_review_bk1_tests)
  add_executable(minera_review_bl1_tests src/backend/tests/test_review_bl1.cpp)
  target_link_libraries(minera_review_bl1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bl1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bl1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bl1_tests COMMAND minera_review_bl1_tests)
  add_executable(minera_review_bm1_tests src/backend/tests/test_review_bm1.cpp)
  target_link_libraries(minera_review_bm1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bm1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bm1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bm1_tests COMMAND minera_review_bm1_tests)
  add_executable(minera_review_bn1_tests src/backend/tests/test_review_bn1.cpp)
  target_link_libraries(minera_review_bn1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bn1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bn1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bn1_tests COMMAND minera_review_bn1_tests)
  add_executable(minera_review_bo1_tests src/backend/tests/test_review_bo1.cpp)
  target_link_libraries(minera_review_bo1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bo1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bo1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bo1_tests COMMAND minera_review_bo1_tests)
  add_executable(minera_review_bp1_tests src/backend/tests/test_review_bp1.cpp)
  target_link_libraries(minera_review_bp1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bp1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bp1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bp1_tests COMMAND minera_review_bp1_tests)
  add_executable(minera_review_bq1_tests src/backend/tests/test_review_bq1.cpp)
  target_link_libraries(minera_review_bq1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bq1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bq1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bq1_tests COMMAND minera_review_bq1_tests)
  add_executable(minera_review_br1_tests src/backend/tests/test_review_br1.cpp)
  target_link_libraries(minera_review_br1_tests PRIVATE minera::core)
  target_compile_features(minera_review_br1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_br1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_br1_tests COMMAND minera_review_br1_tests)
  add_executable(minera_review_bs1_tests src/backend/tests/test_review_bs1.cpp)
  target_link_libraries(minera_review_bs1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bs1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bs1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bs1_tests COMMAND minera_review_bs1_tests)
  add_executable(minera_review_bt1_tests src/backend/tests/test_review_bt1.cpp)
  target_link_libraries(minera_review_bt1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bt1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bt1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bt1_tests COMMAND minera_review_bt1_tests)
  add_executable(minera_review_bu1_tests src/backend/tests/test_review_bu1.cpp)
  target_link_libraries(minera_review_bu1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bu1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bu1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bu1_tests COMMAND minera_review_bu1_tests)
  add_executable(minera_review_bv1_tests src/backend/tests/test_review_bv1.cpp)
  target_link_libraries(minera_review_bv1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bv1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bv1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bv1_tests COMMAND minera_review_bv1_tests)
  add_executable(minera_review_bw1_tests src/backend/tests/test_review_bw1.cpp)
  target_link_libraries(minera_review_bw1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bw1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bw1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bw1_tests COMMAND minera_review_bw1_tests)
  add_executable(minera_review_bx1_tests src/backend/tests/test_review_bx1.cpp)
  target_link_libraries(minera_review_bx1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bx1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bx1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_bx1_tests COMMAND minera_review_bx1_tests)

  add_executable(minera_review_eb2_tests src/backend/tests/test_review_eb2.cpp)
  target_link_libraries(minera_review_eb2_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_eb2_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_eb2_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_eb2_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eb2_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eb2_tests
           COMMAND minera_review_eb2_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel2-sqlite-time-eb-bank.tsv.gz"
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel2-sqlite-time-ec-bank.tsv.gz")

  add_executable(minera_review_by1_tests src/backend/tests/test_review_by1.cpp)
  target_link_libraries(minera_review_by1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_by1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_by1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_by1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_by1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_by1_tests COMMAND minera_review_by1_tests)

  add_executable(minera_review_bz1_tests src/backend/tests/test_review_bz1.cpp)
  target_link_libraries(minera_review_bz1_tests PRIVATE minera::core)
  target_compile_features(minera_review_bz1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_bz1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_review_bz1_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_review_bz1_tests COMMAND minera_review_bz1_tests)

  add_executable(minera_review_ca1_tests src/backend/tests/test_review_ca1.cpp)
  target_link_libraries(minera_review_ca1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ca1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ca1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_review_ca1_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_review_ca1_tests COMMAND minera_review_ca1_tests)

  add_executable(minera_review_cb1_tests src/backend/tests/test_review_cb1.cpp)
  target_link_libraries(minera_review_cb1_tests PRIVATE minera::core)
  target_compile_features(minera_review_cb1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_cb1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_review_cb1_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_review_cb1_tests COMMAND minera_review_cb1_tests)

  add_executable(minera_review_cr1_tests src/backend/tests/test_review_cr1.cpp)
  target_link_libraries(minera_review_cr1_tests PRIVATE minera::core)
  target_compile_features(minera_review_cr1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_cr1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_review_cr1_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_review_cr1_tests COMMAND minera_review_cr1_tests)

  add_executable(minera_review_cs1_tests src/backend/tests/test_review_cs1.cpp)
  target_link_libraries(minera_review_cs1_tests PRIVATE minera::core)
  target_compile_features(minera_review_cs1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_cs1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_cs1_tests COMMAND minera_review_cs1_tests)

  add_executable(minera_review_dr2_tests src/backend/tests/test_review_dr2.cpp)
  target_link_libraries(minera_review_dr2_tests PRIVATE minera::core)
  target_compile_features(minera_review_dr2_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_dr2_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_dr2_tests COMMAND minera_review_dr2_tests)

  add_executable(minera_review_dt1_tests src/backend/tests/test_review_dt1.cpp)
  target_link_libraries(minera_review_dt1_tests PRIVATE minera::core)
  target_compile_features(minera_review_dt1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_dt1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_dt1_tests COMMAND minera_review_dt1_tests)

  add_executable(minera_review_du1_tests src/backend/tests/test_review_du1.cpp)
  target_link_libraries(minera_review_du1_tests PRIVATE minera::core)
  target_compile_features(minera_review_du1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_du1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_du1_tests COMMAND minera_review_du1_tests)

  add_executable(minera_review_dv1_tests src/backend/tests/test_review_dv1.cpp)
  target_link_libraries(minera_review_dv1_tests PRIVATE minera::core)
  target_compile_features(minera_review_dv1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_dv1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_dv1_tests
           COMMAND minera_review_dv1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-csv-timestamp-dv-bank.tsv.gz")

  add_executable(minera_review_dw1_tests src/backend/tests/test_review_dw1.cpp)
  target_link_libraries(minera_review_dw1_tests PRIVATE minera::core)
  target_compile_features(minera_review_dw1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_dw1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_dw1_tests COMMAND minera_review_dw1_tests)

  add_executable(minera_review_dx1_tests src/backend/tests/test_review_dx1.cpp)
  target_link_libraries(minera_review_dx1_tests PRIVATE minera::core)
  target_compile_features(minera_review_dx1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_dx1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_dx1_tests COMMAND minera_review_dx1_tests)
  set_tests_properties(minera_review_dx1_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_review_ea1_tests src/backend/tests/test_review_ea1.cpp)
  target_link_libraries(minera_review_ea1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ea1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ea1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ea1_tests
           COMMAND minera_review_ea1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-csv-timestamp-ea-bank.tsv.gz")

  add_executable(minera_review_eb1_tests src/backend/tests/test_review_eb1.cpp)
  target_link_libraries(minera_review_eb1_tests PRIVATE minera::core)
  target_compile_features(minera_review_eb1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eb1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eb1_tests
           COMMAND minera_review_eb1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-dateutil-eb-bank.tsv.gz"
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel2-dateutil-eb-bank.tsv.gz")

  add_executable(minera_review_ec1_tests src/backend/tests/test_review_ec1.cpp)
  target_link_libraries(minera_review_ec1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ec1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ec1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ec1_tests
           COMMAND minera_review_ec1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-csv-timestamp-ec-bank.tsv.gz")

  add_executable(minera_review_ed1_tests src/backend/tests/test_review_ed1.cpp)
  target_link_libraries(minera_review_ed1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ed1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ed1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ed1_tests
           COMMAND minera_review_ed1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-xml-reference-ed-bank.tsv.gz")

  add_executable(minera_review_ee1_tests src/backend/tests/test_review_ee1.cpp)
  target_link_libraries(minera_review_ee1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ee1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ee1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ee1_tests
           COMMAND minera_review_ee1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-json-reference-ee-bank.tsv.gz")

  add_executable(minera_review_ef1_tests src/backend/tests/test_review_ef1.cpp)
  target_link_libraries(minera_review_ef1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ef1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ef1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ef1_tests COMMAND minera_review_ef1_tests)

  add_executable(minera_review_eg1_tests src/backend/tests/test_review_eg1.cpp)
  target_link_libraries(minera_review_eg1_tests PRIVATE minera::core)
  target_compile_features(minera_review_eg1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eg1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eg1_tests COMMAND minera_review_eg1_tests)

  add_executable(minera_review_eh1_tests src/backend/tests/test_review_eh1.cpp)
  target_link_libraries(minera_review_eh1_tests PRIVATE minera::core)
  target_compile_features(minera_review_eh1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eh1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eh1_tests COMMAND minera_review_eh1_tests)

  add_executable(minera_review_ei1_tests src/backend/tests/test_review_ei1.cpp)
  target_link_libraries(minera_review_ei1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ei1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ei1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ei1_tests COMMAND minera_review_ei1_tests)

  add_executable(minera_review_ej1_tests src/backend/tests/test_review_ej1.cpp)
  target_link_libraries(minera_review_ej1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ej1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ej1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ej1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ej1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ej1_tests COMMAND minera_review_ej1_tests)

  add_executable(minera_review_ek1_tests src/backend/tests/test_review_ek1.cpp)
  target_link_libraries(minera_review_ek1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ek1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ek1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ek1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ek1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ek1_tests COMMAND minera_review_ek1_tests)

  add_executable(minera_review_el1_tests src/backend/tests/test_review_el1.cpp)
  target_link_libraries(minera_review_el1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_el1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_el1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_el1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_el1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_el1_tests COMMAND minera_review_el1_tests)

  add_executable(minera_review_em1_tests src/backend/tests/test_review_em1.cpp)
  target_link_libraries(minera_review_em1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_em1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_em1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_em1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_em1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_em1_tests COMMAND minera_review_em1_tests)

  add_executable(minera_review_en1_tests src/backend/tests/test_review_en1.cpp)
  target_link_libraries(minera_review_en1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_en1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_en1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_en1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_en1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_en1_tests COMMAND minera_review_en1_tests)

  add_executable(minera_review_eo1_tests src/backend/tests/test_review_eo1.cpp)
  target_link_libraries(minera_review_eo1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_eo1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_eo1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_eo1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eo1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eo1_tests COMMAND minera_review_eo1_tests)

  add_executable(minera_review_ep1_tests src/backend/tests/test_review_ep1.cpp)
  target_link_libraries(minera_review_ep1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ep1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ep1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ep1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ep1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ep1_tests COMMAND minera_review_ep1_tests)
  add_executable(minera_review_eq1_tests src/backend/tests/test_review_eq1.cpp)
  target_link_libraries(minera_review_eq1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_eq1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_eq1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_eq1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eq1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eq1_tests COMMAND minera_review_eq1_tests)
  add_executable(minera_review_er1_tests src/backend/tests/test_review_er1.cpp)
  target_link_libraries(minera_review_er1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_er1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_er1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_er1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_er1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_er1_tests COMMAND minera_review_er1_tests)
  add_executable(minera_review_es1_tests src/backend/tests/test_review_es1.cpp)
  target_link_libraries(minera_review_es1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_es1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_es1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_es1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_es1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_es1_tests COMMAND minera_review_es1_tests)
  add_executable(minera_review_et1_tests src/backend/tests/test_review_et1.cpp)
  target_link_libraries(minera_review_et1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_et1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_et1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_et1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_et1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_et1_tests COMMAND minera_review_et1_tests)
  add_executable(minera_review_eu1_tests src/backend/tests/test_review_eu1.cpp)
  target_link_libraries(minera_review_eu1_tests PRIVATE minera::core)
  target_compile_features(minera_review_eu1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_eu1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_eu1_tests COMMAND minera_review_eu1_tests)

  add_executable(minera_review_ew1_tests src/backend/tests/test_review_ew1.cpp)
  target_link_libraries(minera_review_ew1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ew1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ew1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ew1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ew1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ew1_tests COMMAND minera_review_ew1_tests)

  add_executable(minera_review_ex1_tests src/backend/tests/test_review_ex1.cpp)
  target_link_libraries(minera_review_ex1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ex1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ex1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ex1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ex1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ex1_tests COMMAND minera_review_ex1_tests)

  add_executable(minera_review_ey1_tests src/backend/tests/test_review_ey1.cpp)
  target_link_libraries(minera_review_ey1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ey1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ey1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ey1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ey1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ey1_tests COMMAND minera_review_ey1_tests)

  add_executable(minera_review_ez1_tests src/backend/tests/test_review_ez1.cpp)
  target_link_libraries(minera_review_ez1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ez1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ez1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ez1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ez1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ez1_tests COMMAND minera_review_ez1_tests)

  add_executable(minera_review_ez2_tests src/backend/tests/test_review_ez2.cpp)
  target_link_libraries(minera_review_ez2_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_ez2_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_ez2_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_ez2_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ez2_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ez2_tests COMMAND minera_review_ez2_tests)

  add_executable(minera_review_fa1_tests src/backend/tests/test_review_fa1.cpp)
  target_link_libraries(minera_review_fa1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_fa1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_fa1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_fa1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fa1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fa1_tests COMMAND minera_review_fa1_tests)

  add_executable(minera_review_fb1_tests src/backend/tests/test_review_fb1.cpp)
  target_link_libraries(minera_review_fb1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_fb1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_fb1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_fb1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fb1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fb1_tests COMMAND minera_review_fb1_tests)

  add_executable(minera_review_fc1_tests src/backend/tests/test_review_fc1.cpp)
  target_link_libraries(minera_review_fc1_tests PRIVATE minera::core)
  target_compile_features(minera_review_fc1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fc1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fc1_tests COMMAND minera_review_fc1_tests)
  add_executable(minera_review_fd1_tests src/backend/tests/test_review_fd1.cpp)
  target_link_libraries(minera_review_fd1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_fd1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_fd1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_fd1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fd1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fd1_tests COMMAND minera_review_fd1_tests)
  add_executable(minera_review_fe1_tests src/backend/tests/test_review_fe1.cpp)
  target_link_libraries(minera_review_fe1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_fe1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_fe1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_fe1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fe1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fe1_tests COMMAND minera_review_fe1_tests)
  add_executable(minera_review_ff1_tests src/backend/tests/test_review_ff1.cpp)
  target_link_libraries(minera_review_ff1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ff1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ff1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ff1_tests COMMAND minera_review_ff1_tests)

  add_executable(minera_review_fg1_tests src/backend/tests/test_review_fg1.cpp)
  target_link_libraries(minera_review_fg1_tests PRIVATE minera::core)
  target_compile_features(minera_review_fg1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fg1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fg1_tests COMMAND minera_review_fg1_tests)

  add_executable(minera_review_fh1_tests src/backend/tests/test_review_fh1.cpp)
  target_link_libraries(minera_review_fh1_tests PRIVATE minera::core)
  target_compile_features(minera_review_fh1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fh1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fh1_tests COMMAND minera_review_fh1_tests)

  add_executable(minera_review_fi1_tests src/backend/tests/test_review_fi1.cpp)
  target_link_libraries(minera_review_fi1_tests PRIVATE minera::core)
  target_compile_features(minera_review_fi1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fi1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fi1_tests COMMAND minera_review_fi1_tests)

  add_executable(minera_review_fj1_tests src/backend/tests/test_review_fj1.cpp)
  target_link_libraries(minera_review_fj1_tests PRIVATE minera::core)
  target_compile_features(minera_review_fj1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fj1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fj1_tests COMMAND minera_review_fj1_tests)

  add_executable(minera_review_fk1_tests src/backend/tests/test_review_fk1.cpp)
  target_link_libraries(minera_review_fk1_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_review_fk1_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_review_fk1_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_review_fk1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fk1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fk1_tests COMMAND minera_review_fk1_tests)

  add_executable(minera_review_fl1_tests src/backend/tests/test_review_fl1.cpp)
  target_link_libraries(minera_review_fl1_tests PRIVATE minera::core)
  target_compile_features(minera_review_fl1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_fl1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_fl1_tests COMMAND minera_review_fl1_tests)

  add_executable(minera_review_kh1_tests src/backend/tests/test_review_kh1.cpp)
  target_link_libraries(minera_review_kh1_tests PRIVATE minera::core)
  target_compile_features(minera_review_kh1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_kh1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_kh1_tests COMMAND minera_review_kh1_tests)

  add_executable(minera_review_kk1_tests src/backend/tests/test_review_kk1.cpp)
  target_link_libraries(minera_review_kk1_tests PRIVATE minera::core)
  target_compile_features(minera_review_kk1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_kk1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_kk1_tests COMMAND minera_review_kk1_tests)

  add_executable(minera_review_dz1_tests src/backend/tests/test_review_dz1.cpp)
  target_link_libraries(minera_review_dz1_tests PRIVATE minera::core)
  target_compile_features(minera_review_dz1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_dz1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_dz1_tests
           COMMAND minera_review_dz1_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocel-csv-timestamp-dz-bank.tsv.gz")

  add_executable(minera_review_ds1_tests src/backend/tests/test_review_ds1.cpp)
  target_link_libraries(minera_review_ds1_tests PRIVATE minera::core)
  target_compile_features(minera_review_ds1_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_ds1_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_ds1_tests COMMAND minera_review_ds1_tests)

  add_executable(minera_resource_profiles_tests
    src/backend/tests/test_resource_profiles.cpp
  )
  target_link_libraries(minera_resource_profiles_tests PRIVATE minera::core)
  target_compile_features(minera_resource_profiles_tests PRIVATE cxx_std_20)
  target_compile_options(minera_resource_profiles_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_resource_profiles_tests COMMAND minera_resource_profiles_tests)

  add_executable(minera_local_diagnostics_tests
    src/backend/tests/test_local_diagnostics.cpp
  )
  target_link_libraries(minera_local_diagnostics_tests PRIVATE minera::core)
  target_compile_features(minera_local_diagnostics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_local_diagnostics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_local_diagnostics_tests COMMAND minera_local_diagnostics_tests)

  add_executable(minera_clustering_tests src/backend/tests/test_clustering.cpp)
  target_link_libraries(minera_clustering_tests PRIVATE minera::core)
  target_compile_features(minera_clustering_tests PRIVATE cxx_std_20)
  target_compile_options(minera_clustering_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_clustering_tests COMMAND minera_clustering_tests)

  add_executable(minera_process_cube_tests src/backend/tests/test_process_cube.cpp)
  target_link_libraries(minera_process_cube_tests PRIVATE minera::core)
  target_compile_features(minera_process_cube_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_cube_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_cube_tests COMMAND minera_process_cube_tests)

  add_executable(minera_cycle_time_tests src/backend/tests/test_cycle_time.cpp)
  target_link_libraries(minera_cycle_time_tests PRIVATE minera::core)
  target_compile_features(minera_cycle_time_tests PRIVATE cxx_std_20)
  target_compile_options(minera_cycle_time_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_cycle_time_tests COMMAND minera_cycle_time_tests)

  add_executable(minera_case_arrival_tests src/backend/tests/test_case_arrival.cpp)
  target_link_libraries(minera_case_arrival_tests PRIVATE minera::core)
  target_compile_features(minera_case_arrival_tests PRIVATE cxx_std_20)
  target_compile_options(minera_case_arrival_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_case_arrival_tests COMMAND minera_case_arrival_tests)

  add_executable(minera_reference_audit_tables_tests src/backend/tests/test_reference_audit_tables.cpp)
  target_link_libraries(minera_reference_audit_tables_tests PRIVATE minera::core)
  target_compile_features(minera_reference_audit_tables_tests PRIVATE cxx_std_20)
  target_compile_options(minera_reference_audit_tables_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_reference_audit_tables_tests COMMAND minera_reference_audit_tables_tests)

  add_executable(minera_attribute_statistics_tests src/backend/tests/test_attribute_statistics.cpp)
  target_link_libraries(minera_attribute_statistics_tests PRIVATE minera::core)
  target_compile_features(minera_attribute_statistics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_attribute_statistics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_attribute_statistics_tests COMMAND minera_attribute_statistics_tests)

  add_executable(minera_attribute_distribution_tests src/backend/tests/test_attribute_distribution.cpp)
  target_link_libraries(minera_attribute_distribution_tests PRIVATE minera::core)
  target_compile_features(minera_attribute_distribution_tests PRIVATE cxx_std_20)
  target_compile_options(minera_attribute_distribution_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_attribute_distribution_tests COMMAND minera_attribute_distribution_tests)

  add_executable(minera_attribute_kde_tests src/backend/tests/test_attribute_kde.cpp)
  target_link_libraries(minera_attribute_kde_tests PRIVATE minera::core)
  target_compile_features(minera_attribute_kde_tests PRIVATE cxx_std_20)
  target_compile_options(minera_attribute_kde_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_attribute_kde_tests COMMAND minera_attribute_kde_tests)

  add_executable(minera_boundary_activities_tests src/backend/tests/test_boundary_activities.cpp)
  target_link_libraries(minera_boundary_activities_tests PRIVATE minera::core)
  target_compile_features(minera_boundary_activities_tests PRIVATE cxx_std_20)
  target_compile_options(minera_boundary_activities_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_boundary_activities_tests COMMAND minera_boundary_activities_tests)

  add_executable(minera_filtering_boundary_common_tests
    src/backend/tests/test_filtering_boundary_common.cpp
  )
  target_link_libraries(minera_filtering_boundary_common_tests PRIVATE minera::core)
  target_compile_features(minera_filtering_boundary_common_tests PRIVATE cxx_std_20)
  target_compile_options(minera_filtering_boundary_common_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_filtering_boundary_common_tests
           COMMAND minera_filtering_boundary_common_tests)

  add_executable(minera_infix_to_regex_tests src/backend/tests/test_infix_to_regex.cpp)
  target_link_libraries(minera_infix_to_regex_tests PRIVATE minera::core)
  target_compile_features(minera_infix_to_regex_tests PRIVATE cxx_std_20)
  target_compile_options(minera_infix_to_regex_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_infix_to_regex_tests COMMAND minera_infix_to_regex_tests)

  add_executable(minera_log_trace_filter_tests src/backend/tests/test_log_trace_filter.cpp)
  target_link_libraries(minera_log_trace_filter_tests PRIVATE minera::core)
  target_compile_features(minera_log_trace_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_trace_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_trace_filter_tests COMMAND minera_log_trace_filter_tests)

  add_executable(minera_log_segments_filter_tests src/backend/tests/test_log_segments_filter.cpp)
  target_link_libraries(minera_log_segments_filter_tests PRIVATE minera::core)
  target_compile_features(minera_log_segments_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_segments_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_segments_filter_tests COMMAND minera_log_segments_filter_tests)

  add_executable(minera_pripel_trace_distance_tests src/backend/tests/test_pripel_trace_distance.cpp)
  target_link_libraries(minera_pripel_trace_distance_tests PRIVATE minera::core)
  target_compile_features(minera_pripel_trace_distance_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pripel_trace_distance_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pripel_trace_distance_tests COMMAND minera_pripel_trace_distance_tests)

  add_executable(minera_log_boundary_filter_tests src/backend/tests/test_log_boundary_filter.cpp)
  target_link_libraries(minera_log_boundary_filter_tests PRIVATE minera::core)
  target_compile_features(minera_log_boundary_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_boundary_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_boundary_filter_tests COMMAND minera_log_boundary_filter_tests)

  add_executable(minera_polars_attribute_repetition_filter_tests src/backend/tests/test_polars_attribute_repetition_filter.cpp)
  target_link_libraries(minera_polars_attribute_repetition_filter_tests PRIVATE minera::core)
  target_compile_features(minera_polars_attribute_repetition_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_polars_attribute_repetition_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_polars_attribute_repetition_filter_tests COMMAND minera_polars_attribute_repetition_filter_tests)

  add_executable(minera_pandas_attribute_repetition_module_tests src/backend/tests/test_pandas_attribute_repetition_module.cpp)
  target_link_libraries(minera_pandas_attribute_repetition_module_tests PRIVATE minera::core)
  target_compile_features(minera_pandas_attribute_repetition_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pandas_attribute_repetition_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pandas_attribute_repetition_module_tests COMMAND minera_pandas_attribute_repetition_module_tests)

  add_executable(minera_pandas_between_filter_tests src/backend/tests/test_pandas_between_filter.cpp)
  target_link_libraries(minera_pandas_between_filter_tests PRIVATE minera::core)
  target_compile_features(minera_pandas_between_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pandas_between_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_pandas_between_filter_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_pandas_between_filter_tests COMMAND minera_pandas_between_filter_tests)

  add_executable(minera_pandas_between_ordinary_tests src/backend/tests/test_pandas_between_ordinary.cpp)
  target_link_libraries(minera_pandas_between_ordinary_tests PRIVATE minera::core)
  target_compile_features(minera_pandas_between_ordinary_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pandas_between_ordinary_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_pandas_between_ordinary_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_pandas_between_ordinary_tests COMMAND minera_pandas_between_ordinary_tests)

  add_executable(minera_polars_between_filter_tests src/backend/tests/test_polars_between_filter.cpp)
  target_link_libraries(minera_polars_between_filter_tests PRIVATE minera::core)
  target_compile_features(minera_polars_between_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_polars_between_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_polars_between_filter_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_polars_between_filter_tests COMMAND minera_polars_between_filter_tests)

  add_executable(minera_polars_categorical_table_metadata_tests src/backend/tests/test_polars_categorical_table_metadata.cpp)
  target_link_libraries(minera_polars_categorical_table_metadata_tests PRIVATE minera::core)
  target_compile_features(minera_polars_categorical_table_metadata_tests PRIVATE cxx_std_20)
  target_compile_options(minera_polars_categorical_table_metadata_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_polars_categorical_table_metadata_tests COMMAND minera_polars_categorical_table_metadata_tests)

  foreach(unit log_ltl_filter pandas_ltl_filter polars_ltl_filter log_ltl_workbench_public pandas_ltl_workbench_public ltl_filter_workbench ltl_filter_route log_attributes_filter pandas_attributes_filter polars_attributes_filter log_attributes_filter_workbench log_attributes_filter_route log_attributes_workbench_public table_attributes_filter_workbench table_attributes_filter_route pandas_attributes_workbench_public pandas_attributes_original_call_controls polars_attributes_original_call_controls polars_attributes_workbench_public log_variants_filter log_variants_filter_workbench log_variants_filter_route log_variants_original_call_controls log_variants_workbench_public pandas_variants_filter pandas_variants_original_call_controls pandas_variants_original_call_workbench pandas_variants_original_call_route pandas_variants_workbench_public polars_variants_filter polars_variants_original_call_controls polars_variants_original_call_workbench polars_variants_original_call_route polars_variants_workbench_public table_variants_filter_workbench table_variants_filter_route log_timestamp_filter log_timestamp_original_call_controls log_timestamp_filter_workbench log_timestamp_filter_route log_timestamp_workbench_public pandas_timestamp_filter pandas_timestamp_original_call_controls pandas_timestamp_workbench_public polars_timestamp_filter polars_timestamp_original_call_controls polars_timestamp_workbench_public table_timestamp_filter_workbench table_timestamp_filter_route log_paths_filter pandas_paths_filter polars_paths_filter table_paths_filter_workbench table_paths_filter_route log_case_filter pandas_case_filter polars_case_filter table_case_filter_workbench table_case_filter_route)
    add_executable(minera_${unit}_tests src/backend/tests/test_${unit}.cpp)
    target_link_libraries(minera_${unit}_tests PRIVATE minera::core Threads::Threads)
    target_include_directories(minera_${unit}_tests PRIVATE third_party)
    target_compile_features(minera_${unit}_tests PRIVATE cxx_std_20)
    target_compile_options(minera_${unit}_tests PRIVATE ${MINERA_TEST_OPTIONS})
    if(MSVC)
      target_compile_options(minera_${unit}_tests PRIVATE /bigobj)
    endif()
    if(MSVC AND unit MATCHES "^((log|pandas|polars)_ltl_filter|(log|pandas)_ltl_workbench_public|(log|pandas|polars)_attributes_workbench_public|(log|pandas|polars)_variants_workbench_public|(log|pandas|polars)_timestamp_workbench_public)$")
      target_compile_options(minera_${unit}_tests PRIVATE /Od)
    endif()
    add_test(NAME minera_${unit}_tests COMMAND minera_${unit}_tests)
  endforeach()

  add_executable(minera_table_between_filter_workbench_tests src/backend/tests/test_table_between_filter_workbench.cpp)
  target_link_libraries(minera_table_between_filter_workbench_tests PRIVATE minera::core)
  target_compile_features(minera_table_between_filter_workbench_tests PRIVATE cxx_std_20)
  target_compile_options(minera_table_between_filter_workbench_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_table_between_filter_workbench_tests COMMAND minera_table_between_filter_workbench_tests)

  add_executable(minera_table_between_filter_route_tests src/backend/tests/test_table_between_filter_route.cpp)
  target_link_libraries(minera_table_between_filter_route_tests PRIVATE minera::core Threads::Threads)
  target_include_directories(minera_table_between_filter_route_tests PRIVATE third_party)
  target_compile_features(minera_table_between_filter_route_tests PRIVATE cxx_std_20)
  target_compile_options(minera_table_between_filter_route_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_table_between_filter_route_tests COMMAND minera_table_between_filter_route_tests)

  add_executable(minera_log_between_filter_tests src/backend/tests/test_log_between_filter.cpp)
  target_link_libraries(minera_log_between_filter_tests PRIVATE minera::core)
  target_compile_features(minera_log_between_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_between_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_log_between_filter_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_log_between_filter_tests COMMAND minera_log_between_filter_tests)

  add_executable(minera_log_attribute_repetition_ordinary_tests src/backend/tests/test_log_attribute_repetition_ordinary.cpp)
  target_link_libraries(minera_log_attribute_repetition_ordinary_tests PRIVATE minera::core)
  target_compile_features(minera_log_attribute_repetition_ordinary_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_attribute_repetition_ordinary_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_attribute_repetition_ordinary_tests COMMAND minera_log_attribute_repetition_ordinary_tests)

  add_executable(minera_pandas_attribute_repetition_literal_errors_tests src/backend/tests/test_pandas_attribute_repetition_literal_errors.cpp)
  target_link_libraries(minera_pandas_attribute_repetition_literal_errors_tests PRIVATE minera::core)
  target_compile_features(minera_pandas_attribute_repetition_literal_errors_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pandas_attribute_repetition_literal_errors_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pandas_attribute_repetition_literal_errors_tests COMMAND minera_pandas_attribute_repetition_literal_errors_tests)

  add_executable(minera_log_attribute_repetition_module_tests src/backend/tests/test_log_attribute_repetition_module.cpp)
  target_link_libraries(minera_log_attribute_repetition_module_tests PRIVATE minera::core)
  target_compile_features(minera_log_attribute_repetition_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_attribute_repetition_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_attribute_repetition_module_tests COMMAND minera_log_attribute_repetition_module_tests)

  add_executable(minera_log_rework_filter_tests src/backend/tests/test_log_rework_filter.cpp)
  target_link_libraries(minera_log_rework_filter_tests PRIVATE minera::core)
  target_compile_features(minera_log_rework_filter_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_rework_filter_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_rework_filter_tests COMMAND minera_log_rework_filter_tests)

  add_executable(minera_case_description_tests src/backend/tests/test_case_description.cpp)
  target_link_libraries(minera_case_description_tests PRIVATE minera::core)
  target_compile_features(minera_case_description_tests PRIVATE cxx_std_20)
  target_compile_options(minera_case_description_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_case_description_tests COMMAND minera_case_description_tests)

  add_executable(minera_table_attribute_repetition_workbench_tests src/backend/tests/test_table_attribute_repetition_workbench.cpp)
  target_link_libraries(minera_table_attribute_repetition_workbench_tests PRIVATE minera::core)
  target_compile_features(minera_table_attribute_repetition_workbench_tests PRIVATE cxx_std_20)
  target_compile_options(minera_table_attribute_repetition_workbench_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_table_attribute_repetition_workbench_tests COMMAND minera_table_attribute_repetition_workbench_tests)

  add_executable(minera_table_attribute_repetition_route_tests src/backend/tests/test_table_attribute_repetition_route.cpp)
  target_link_libraries(minera_table_attribute_repetition_route_tests PRIVATE minera::core Threads::Threads)
  target_include_directories(minera_table_attribute_repetition_route_tests PRIVATE third_party)
  target_compile_features(minera_table_attribute_repetition_route_tests PRIVATE cxx_std_20)
  target_compile_options(minera_table_attribute_repetition_route_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_table_attribute_repetition_route_tests COMMAND minera_table_attribute_repetition_route_tests)

  add_executable(minera_reference_log_filter_workbench_tests src/backend/tests/test_reference_log_filter_workbench.cpp)
  target_link_libraries(minera_reference_log_filter_workbench_tests PRIVATE minera::core)
  target_compile_features(minera_reference_log_filter_workbench_tests PRIVATE cxx_std_20)
  target_compile_options(minera_reference_log_filter_workbench_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_reference_log_filter_workbench_tests COMMAND minera_reference_log_filter_workbench_tests)

  add_executable(minera_reference_log_filter_route_tests src/backend/tests/test_reference_log_filter_route.cpp)
  target_link_libraries(minera_reference_log_filter_route_tests PRIVATE minera::core Threads::Threads)
  target_include_directories(minera_reference_log_filter_route_tests PRIVATE third_party)
  target_compile_features(minera_reference_log_filter_route_tests PRIVATE cxx_std_20)
  target_compile_options(minera_reference_log_filter_route_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_reference_log_filter_route_tests COMMAND minera_reference_log_filter_route_tests)

  add_executable(minera_quality_json_numbers_tests src/backend/tests/test_quality_json_numbers.cpp)
  target_link_libraries(minera_quality_json_numbers_tests PRIVATE minera::core)
  target_compile_features(minera_quality_json_numbers_tests PRIVATE cxx_std_20)
  target_compile_options(minera_quality_json_numbers_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_quality_json_numbers_tests COMMAND minera_quality_json_numbers_tests)

  add_executable(minera_variant_statistics_tests src/backend/tests/test_variant_statistics.cpp)
  target_link_libraries(minera_variant_statistics_tests PRIVATE minera::core)
  target_compile_features(minera_variant_statistics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_variant_statistics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_variant_statistics_tests COMMAND minera_variant_statistics_tests)

  add_executable(minera_case_statistics_tests src/backend/tests/test_case_statistics.cpp)
  target_link_libraries(minera_case_statistics_tests PRIVATE minera::core)
  target_compile_features(minera_case_statistics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_case_statistics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_case_statistics_tests COMMAND minera_case_statistics_tests)

  add_executable(minera_streaming_dfg_tests src/backend/tests/test_streaming_dfg.cpp)
  target_link_libraries(minera_streaming_dfg_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_dfg_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_dfg_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_dfg_tests COMMAND minera_streaming_dfg_tests)

  add_executable(minera_python_csv_stream_tests src/backend/tests/test_python_csv_stream.cpp)
  target_link_libraries(minera_python_csv_stream_tests PRIVATE minera::core)
  target_compile_features(minera_python_csv_stream_tests PRIVATE cxx_std_20)
  target_compile_options(minera_python_csv_stream_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_python_csv_stream_tests COMMAND minera_python_csv_stream_tests)
  add_executable(minera_streaming_store_tests src/backend/tests/test_streaming_store.cpp)
  target_link_libraries(minera_streaming_store_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_store_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_store_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_store_tests COMMAND minera_streaming_store_tests)

  add_executable(minera_streaming_footprints_tests src/backend/tests/test_streaming_footprints.cpp)
  target_link_libraries(minera_streaming_footprints_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_footprints_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_footprints_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_footprints_tests COMMAND minera_streaming_footprints_tests)

  add_executable(minera_streaming_temporal_tests src/backend/tests/test_streaming_temporal.cpp)
  target_link_libraries(minera_streaming_temporal_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_temporal_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_temporal_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_temporal_tests COMMAND minera_streaming_temporal_tests)

  add_executable(minera_streaming_tbr_tests src/backend/tests/test_streaming_tbr.cpp)
  target_link_libraries(minera_streaming_tbr_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_tbr_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_tbr_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_tbr_tests COMMAND minera_streaming_tbr_tests)

  add_executable(minera_live_stream_tests src/backend/tests/test_live_stream.cpp)
  target_link_libraries(minera_live_stream_tests PRIVATE minera::core)
  target_compile_features(minera_live_stream_tests PRIVATE cxx_std_20)
  target_compile_options(minera_live_stream_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_live_stream_tests COMMAND minera_live_stream_tests)
  add_executable(minera_streaming_session_tests src/backend/tests/test_streaming_session.cpp)
  target_link_libraries(minera_streaming_session_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_session_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_session_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_session_tests COMMAND minera_streaming_session_tests)
  add_executable(minera_declare_streaming_io_tests src/backend/tests/test_declare_streaming_io.cpp)
  target_link_libraries(minera_declare_streaming_io_tests PRIVATE minera::core)
  target_compile_features(minera_declare_streaming_io_tests PRIVATE cxx_std_20)
  target_compile_options(minera_declare_streaming_io_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_declare_streaming_io_tests COMMAND minera_declare_streaming_io_tests)

  add_executable(minera_streaming_import_tests src/backend/tests/test_streaming_import.cpp)
  target_link_libraries(minera_streaming_import_tests PRIVATE minera::core)
  target_compile_features(minera_streaming_import_tests PRIVATE cxx_std_20)
  target_compile_options(minera_streaming_import_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_streaming_import_tests COMMAND minera_streaming_import_tests)
  add_executable(minera_reader_stream_session_tests src/backend/tests/test_reader_stream_session.cpp)
  target_link_libraries(minera_reader_stream_session_tests PRIVATE minera::core)
  target_compile_features(minera_reader_stream_session_tests PRIVATE cxx_std_20)
  target_compile_options(minera_reader_stream_session_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_reader_stream_session_tests COMMAND minera_reader_stream_session_tests)

  add_executable(minera_data_petri_net_tests src/backend/tests/test_data_petri_net.cpp)
  target_link_libraries(minera_data_petri_net_tests PRIVATE minera::core)
  target_compile_features(minera_data_petri_net_tests PRIVATE cxx_std_20)
  target_compile_options(minera_data_petri_net_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_data_petri_net_tests COMMAND minera_data_petri_net_tests)

  add_executable(minera_decision_table_tests src/backend/tests/test_decision_table.cpp)
  target_link_libraries(minera_decision_table_tests PRIVATE minera::core)
  target_compile_features(minera_decision_table_tests PRIVATE cxx_std_20)
  target_compile_options(minera_decision_table_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_decision_table_tests COMMAND minera_decision_table_tests)

  add_executable(minera_process_tree_playout_tests
    src/backend/tests/test_process_tree_playout.cpp
  )
  target_link_libraries(minera_process_tree_playout_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_playout_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_playout_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_playout_tests COMMAND minera_process_tree_playout_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/process_tree_basic_distribution.txt")

  add_executable(minera_process_tree_topbottom_parity_tests
    src/backend/tests/test_process_tree_topbottom_parity.cpp
  )
  target_link_libraries(minera_process_tree_topbottom_parity_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_topbottom_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_topbottom_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_topbottom_parity_tests COMMAND minera_process_tree_topbottom_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/process_tree_topbottom_bank.txt")

  add_executable(minera_playout_tests
    src/backend/tests/test_playout.cpp
  )
  target_link_libraries(minera_playout_tests PRIVATE minera::core)
  target_compile_features(minera_playout_tests PRIVATE cxx_std_20)
  target_compile_options(minera_playout_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_playout_tests COMMAND minera_playout_tests)

  add_executable(minera_stochastic_petri_tests
    src/backend/tests/test_stochastic_petri.cpp
  )
  target_link_libraries(minera_stochastic_petri_tests PRIVATE minera::core)
  target_compile_features(minera_stochastic_petri_tests PRIVATE cxx_std_20)
  target_compile_options(minera_stochastic_petri_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_stochastic_petri_tests COMMAND minera_stochastic_petri_tests)

  add_executable(minera_stochastic_map_tests
    src/backend/tests/test_stochastic_map.cpp
  )
  target_link_libraries(minera_stochastic_map_tests PRIVATE minera::core)
  target_compile_features(minera_stochastic_map_tests PRIVATE cxx_std_20)
  target_compile_options(minera_stochastic_map_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_stochastic_map_tests COMMAND minera_stochastic_map_tests)

  add_executable(minera_stochastic_fit_probe
    src/backend/tests/stochastic_fit_probe.cpp
  )
  target_link_libraries(minera_stochastic_fit_probe PRIVATE minera::core)
  target_compile_features(minera_stochastic_fit_probe PRIVATE cxx_std_20)

  add_executable(minera_monte_carlo_tests
    src/backend/tests/test_monte_carlo.cpp
  )
  target_link_libraries(minera_monte_carlo_tests PRIVATE minera::core)
  target_compile_features(minera_monte_carlo_tests PRIVATE cxx_std_20)
  target_compile_options(minera_monte_carlo_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_monte_carlo_tests COMMAND minera_monte_carlo_tests)

  add_executable(minera_correlation_miner_tests
    src/backend/tests/test_correlation_miner.cpp
  )
  target_link_libraries(minera_correlation_miner_tests PRIVATE minera::core)
  target_compile_features(minera_correlation_miner_tests PRIVATE cxx_std_20)
  target_compile_options(minera_correlation_miner_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_correlation_miner_tests COMMAND minera_correlation_miner_tests)

  add_executable(minera_correlation_mining_parity_contracts_tests
    src/backend/tests/correlation_mining_parity_contracts.cpp
  )
  target_link_libraries(minera_correlation_mining_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_correlation_mining_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_correlation_mining_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_correlation_mining_parity_contracts_tests
           COMMAND minera_correlation_mining_parity_contracts_tests)

  add_test(NAME minera_correlation_cli_projected_labels
           COMMAND minera_export
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/correlation_case_activity.csv"
                   --correlation-variants classic
                   --correlation-activity-attribute case:id)
  set_tests_properties(minera_correlation_cli_projected_labels PROPERTIES
    PASS_REGULAR_EXPRESSION "\"activity_counts\"")

  add_test(NAME minera_correlation_cli_custom_case
           COMMAND minera_export
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/correlation_custom_case.csv"
                   --correlation-variants trace_based
                   --correlation-case-id-attribute group)
  set_tests_properties(minera_correlation_cli_custom_case PROPERTIES
    PASS_REGULAR_EXPRESSION
      "\"precede_succeed_probability\".*\"source\": 0, \"target\": 1, \"value\": 1")

  add_test(NAME minera_correlation_cli_classic_split_source_order
           COMMAND minera_export
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/correlation_classic_split_source_order.csv"
                   --correlation-variants classic_split
                   --correlation-sample-size 2)
  set_tests_properties(minera_correlation_cli_classic_split_source_order PROPERTIES
    PASS_REGULAR_EXPRESSION
      "\"precede_succeed_probability\".*\"source\": 0, \"target\": 1, \"value\": 1")

  add_test(NAME minera_correlation_cli_blank_case
           COMMAND minera_export
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/correlation_blank_case.csv"
                   --correlation-variants trace_based
                   --correlation-case-id-attribute group)
  set_tests_properties(minera_correlation_cli_blank_case PROPERTIES
    PASS_REGULAR_EXPRESSION
      "\"precede_succeed_probability\".*\"source\": 0, \"target\": 1, \"value\": 1")

  add_test(NAME minera_dfg_causal_cli_custom_activity
           COMMAND minera_export
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/dfg_causal_custom_activity.csv"
                   --dfg-causal-variants alpha
                   --dfg-activity-attribute causal_label)
  set_tests_properties(minera_dfg_causal_cli_custom_activity PROPERTIES
    PASS_REGULAR_EXPRESSION "\"name\": \"begin\"")

  # A field literally named "activity" wins over the canonical concept:name
  # (PM4Py's activity_key), for every evaluator on an imported model.
  foreach(case IN ITEMS
      "precision_etconformance_token|--evaluation-family;precision;--precision-variant;etconformance_token|\"imported\": {\"precision\": {\"variant\": \"etconformance_token\", \"computed\": true, \"exhausted\": false, \"error\": null, \"precision\": 1}"
      "precision_align_etconformance|--evaluation-family;precision;--precision-variant;align_etconformance|\"imported\": {\"precision\": {\"variant\": \"align_etconformance\", \"computed\": true, \"exhausted\": false, \"error\": null, \"precision\": 1}"
      "fitness_alignment_based|--evaluation-family;replay_fitness;--fitness-variant;alignment_based|\"imported\": {\"replay_fitness\": {\"variant\": \"alignment_based\", \"computed\": true, \"exhausted\": false, \"error\": null, \"fitness\": 1,")
    string(REPLACE "|" ";" parts "${case}")
    list(GET parts 0 name)
    list(LENGTH parts count)
    math(EXPR last "${count} - 1")
    math(EXPR arg_count "${count} - 2")
    list(GET parts ${last} expected)
    list(SUBLIST parts 1 ${arg_count} args)
    string(REGEX REPLACE "([][{}()+*.?^$\\])" "\\\\\\1" expected_regex "${expected}")
    add_test(NAME minera_evaluation_cli_literal_activity_${name}
             COMMAND minera_export
                     "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/literal_activity_selector.csv"
                     --case-column case:concept:name --activity-column concept:name
                     --timestamp-column time:timestamp --no-alignments
                     --check-pnml "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/literal_activity_selector.pnml"
                     ${args} --evaluation-activity-attribute activity)
    set_tests_properties(minera_evaluation_cli_literal_activity_${name} PROPERTIES
      PASS_REGULAR_EXPRESSION "${expected_regex}")
  endforeach()

  # Attribute names are literal keys; " code " is not trimmed to "code".
  add_test(NAME minera_token_replay_cli_spaced_activity_key
           COMMAND minera_export
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/spaced_activity_key.xes"
                   --no-alignments
                   --check-pnml "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/literal_activity_selector.pnml"
                   --token-replay-activity-attribute " code ")
  set_tests_properties(minera_token_replay_cli_spaced_activity_key PROPERTIES
    PASS_REGULAR_EXPRESSION "\"imported\": {\"sound\": true, \"token_replay\": {\"fitness\": 1,")
  # Broad audit DC2: a present empty label is an activity; a missing key fails.
  set(MINERA_FIXTURES "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures")
  add_test(NAME minera_ilp_cli_empty_activity_label
           COMMAND minera_export "${MINERA_FIXTURES}/stage_code_empty.xes"
                   --ilp-mine --ilp-activity-key stage.code)
  set_tests_properties(minera_ilp_cli_empty_activity_label PROPERTIES
    PASS_REGULAR_EXPRESSION "\"activities\":\\[\"\",\"INTAKE\"\\]")
  add_test(NAME minera_ilp_cli_missing_activity_key
           COMMAND minera_export "${MINERA_FIXTURES}/stage_code_missing.xes"
                   --ilp-mine --ilp-activity-key stage.code)
  set_tests_properties(minera_ilp_cli_missing_activity_key PROPERTIES WILL_FAIL TRUE)
  add_test(NAME minera_genetic_cli_empty_activity_label
           COMMAND minera_export "${MINERA_FIXTURES}/stage_code_empty.xes"
                   --genetic-mine --genetic-activity-key stage.code
                   --genetic-seed 1 --genetic-population-size 4)
  set_tests_properties(minera_genetic_cli_empty_activity_label PROPERTIES
    PASS_REGULAR_EXPRESSION "\"activities\":\\[\"\",\"INTAKE\"\\]")
  add_test(NAME minera_genetic_cli_missing_activity_key
           COMMAND minera_export "${MINERA_FIXTURES}/stage_code_missing.xes"
                   --genetic-mine --genetic-activity-key stage.code)
  set_tests_properties(minera_genetic_cli_missing_activity_key PROPERTIES WILL_FAIL TRUE)
  # Broad audit DC3: one element-usage arc record per physical arc object.
  add_test(NAME minera_petri_usage_cli_weighted_arcs
           COMMAND minera_export "${MINERA_FIXTURES}/ab_two_cases.csv"
                   --compare-petri-reference "${MINERA_FIXTURES}/ab_two_cases.csv"
                   --compare-petri-model "${MINERA_FIXTURES}/weighted_sequence_w2.pnml")
  set_tests_properties(minera_petri_usage_cli_weighted_arcs PROPERTIES
    PASS_REGULAR_EXPRESSION "\"arcs\":\\[{\"id\":0,[^]]*{\"id\":3,[^]{}]*}\\]")
  add_test(NAME minera_petri_usage_cli_parallel_arcs
           COMMAND minera_export "${MINERA_FIXTURES}/ab_two_cases.csv"
                   --compare-petri-reference "${MINERA_FIXTURES}/ab_two_cases.csv"
                   --compare-petri-model "${MINERA_FIXTURES}/parallel_arc_sequence.pnml")
  set_tests_properties(minera_petri_usage_cli_parallel_arcs PROPERTIES
    PASS_REGULAR_EXPRESSION "\"arcs\":\\[{\"id\":0,[^]]*{\"id\":5,[^]{}]*}\\]")
  # Parameter review C3: rejected values exit cleanly with status 1 or 2
  # (never an abort), empty values are not defaults, unsigned flags reject
  # negatives, and the help lists the handled flags.
  set(MINERA_CLI_EXIT "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/check_cli_exit.cmake")
  set(MINERA_AB_CSV "${MINERA_FIXTURES}/ab_two_cases.csv")
  set(MINERA_SEQUENCE_PNML "${MINERA_FIXTURES}/literal_activity_selector.pnml")
  function(minera_cli_exit_test name expected_exit stderr_regex)
    list(JOIN ARGN "|" command)
    add_test(NAME ${name}
             COMMAND ${CMAKE_COMMAND} "-DCOMMAND=${command}"
                     -DEXPECT_EXIT=${expected_exit}
                     "-DEXPECT_STDERR=${stderr_regex}"
                     -P "${MINERA_CLI_EXIT}")
  endfunction()
  foreach(case
      "dependency_junk|--dependency-threshold|abc"
      "dependency_suffix|--dependency-threshold|0.5junk"
      "dependency_nan|--dependency-threshold|nan"
      "dependency_empty|--dependency-threshold|@EMPTY@"
      "and_threshold_empty|--and-threshold|@EMPTY@"
      "min_edge_negative|--min-edge-frequency|-1"
      "heuristic_activity_negative|--heuristic-min-activity-count|-1"
      "top_variants_suffix|--top-variants|1junk"
      "min_variant_negative|--min-variant-frequency|-2"
      "rework_negative|--rework-min|-5"
      "max_cases_junk|--max-cases|x"
      "case_duration_junk|--case-duration-min|x"
      "decision_depth_junk|--decision-max-depth|x"
      "batch_merge_empty|--batch-merge-distance-seconds|@EMPTY@"
      "batch_merge_space|--batch-merge-distance-seconds| 5"
      "delimiter_two_chars|--delimiter|ab")
    string(REPLACE "|" ";" parts "${case}")
    list(GET parts 0 label)
    list(GET parts 1 flag)
    list(GET parts 2 value)
    minera_cli_exit_test(minera_export_rejects_${label} 2 "error: "
                         $<TARGET_FILE:minera_export> "${MINERA_AB_CSV}" ${flag} "${value}")
  endforeach()
  minera_cli_exit_test(minera_export_rejects_pt_alignment_empty 2
                       "--pt-alignment-batch-size expects a non-empty value"
                       $<TARGET_FILE:minera_export> "${MINERA_AB_CSV}"
                       --align-process-tree --pt-alignment-batch-size @EMPTY@)
  minera_cli_exit_test(minera_export_help_lists_handled_flags 2
                       "repeated option keeps its last value.*--evaluation-alignment-theta.*--stochastic-start.*--stochastic-map-fit-timing.*--dfg-playout-max-steps.*--dfg-playout-return-only-if-complete.*--attribute-threshold-key"
                       $<TARGET_FILE:minera_export> --help)
  minera_cli_exit_test(minera_playout_rejects_negative_marking_occ 2
                       "--max-marking-occ: expected a non-negative integer"
                       $<TARGET_FILE:minera_playout> "${MINERA_SEQUENCE_PNML}"
                       --extensive --max-marking-occ -1)
  minera_cli_exit_test(minera_playout_rejects_junk_traces 2
                       "--traces: expected a non-negative integer"
                       $<TARGET_FILE:minera_playout> "${MINERA_SEQUENCE_PNML}" --traces 10x)
  # --traces and --seed are Petri playout options: with --dfg they are
  # refused whichever comes first, never ignored.
  minera_cli_exit_test(minera_playout_dfg_rejects_traces_before 2
                       "--dfg does not take --traces or --seed"
                       $<TARGET_FILE:minera_playout> "${MINERA_AB_CSV}" --traces 5 --dfg)
  minera_cli_exit_test(minera_playout_dfg_rejects_traces_after 2
                       "--dfg does not take --traces or --seed"
                       $<TARGET_FILE:minera_playout> "${MINERA_AB_CSV}" --dfg --traces 5)
  minera_cli_exit_test(minera_playout_dfg_rejects_seed_before 2
                       "--dfg does not take --traces or --seed"
                       $<TARGET_FILE:minera_playout> "${MINERA_AB_CSV}" --seed 3 --dfg)
  minera_cli_exit_test(minera_streaming_tbr_rejects_negative_invisible 1
                       "--max-invisible: expected a non-negative integer"
                       $<TARGET_FILE:minera_streaming_tbr> "${MINERA_SEQUENCE_PNML}"
                       "${MINERA_AB_CSV}" --max-invisible -1)
  minera_cli_exit_test(minera_query_legacy_rejects_duplicate_option 1
                       "duplicate query option: --sql"
                       $<TARGET_FILE:minera_query> "${MINERA_AB_CSV}"
                       --sql "SELECT 1" --sql "SELECT 2")
  minera_cli_exit_test(minera_server_rejects_port_suffix 2
                       "--port expects an integer"
                       $<TARGET_FILE:minera_server> --port 18732junk)
  minera_cli_exit_test(minera_live_stream_bounds_thread_pool 1
                       "thread pool size must be at most 256"
                       $<TARGET_FILE:minera_live_stream> "${MINERA_AB_CSV}" --thread-pool 100000)
  minera_cli_exit_test(minera_stream_import_rejects_zero_thread_pool 1
                       "thread pool size must be positive"
                       $<TARGET_FILE:minera_stream_import> "${MINERA_AB_CSV}" --thread-pool 0)
  add_test(NAME minera_query_help_lists_runtime_url
           COMMAND minera_query --help)
  set_tests_properties(minera_query_help_lists_runtime_url PROPERTIES
    PASS_REGULAR_EXPRESSION "--runtime-url URL.*--limit N")
  # pm4py.play_out on a Petri net returns 1000 traces by default.
  add_test(NAME minera_playout_default_traces
           COMMAND ${CMAKE_COMMAND}
                   "-DCOMMAND=$<TARGET_FILE:minera_playout>|${MINERA_SEQUENCE_PNML}"
                   -DEXPECT_EXIT=0 "-DEXPECT_STDOUT_COUNT=<trace>:1000"
                   -P "${MINERA_CLI_EXIT}")
  if(UNIX)
    add_executable(minera_server_parameter_contract_tests
      src/backend/tests/test_server_parameter_contract.cpp)
    target_include_directories(minera_server_parameter_contract_tests PRIVATE third_party)
    target_link_libraries(minera_server_parameter_contract_tests PRIVATE Threads::Threads)
    if(ZLIB_FOUND)
      # The server gzips responses; the test inflates them to compare bytes.
      target_link_libraries(minera_server_parameter_contract_tests PRIVATE ZLIB::ZLIB)
      target_compile_definitions(minera_server_parameter_contract_tests PRIVATE MINERA_TEST_HAS_ZLIB=1)
    endif()
    target_compile_features(minera_server_parameter_contract_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_parameter_contract_tests minera_server)
    add_test(NAME minera_server_parameter_contract_tests
             COMMAND minera_server_parameter_contract_tests
                     $<TARGET_FILE:minera_server> "${MINERA_AB_CSV}")
    # /api/mine?include_traces=false and GET /api/traces: the on-demand traces
    # are the inline "traces" bytes, and a stale source answers 409.
    add_executable(minera_server_traces_route_tests
      src/backend/tests/test_server_traces_route.cpp)
    target_include_directories(minera_server_traces_route_tests PRIVATE third_party)
    target_link_libraries(minera_server_traces_route_tests PRIVATE Threads::Threads)
    if(ZLIB_FOUND)
      # The client inflates the gzipped traces it asks for.
      target_compile_definitions(minera_server_traces_route_tests PRIVATE CPPHTTPLIB_ZLIB_SUPPORT)
      target_link_libraries(minera_server_traces_route_tests PRIVATE ZLIB::ZLIB)
    endif()
    target_compile_features(minera_server_traces_route_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_traces_route_tests minera_server)
    add_test(NAME minera_server_traces_route_tests
             COMMAND minera_server_traces_route_tests $<TARGET_FILE:minera_server>)
    # Review CV1: /api/concept-drift on CSV and XES uploads runs pm4py's BOSE
    # DataFrame adapter on the upload's frame.
    add_executable(minera_server_concept_drift_upload_tests
      src/backend/tests/test_server_concept_drift_upload.cpp)
    target_include_directories(minera_server_concept_drift_upload_tests PRIVATE third_party)
    target_link_libraries(minera_server_concept_drift_upload_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_concept_drift_upload_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_concept_drift_upload_tests minera_server)
    add_test(NAME minera_server_concept_drift_upload_tests
             COMMAND minera_server_concept_drift_upload_tests $<TARGET_FILE:minera_server>)
    # Review FX1: footprints discovery on the frame shapes of XES uploads
    # (missing columns, no events, unnamed traces and events).
    add_executable(minera_server_footprints_frames_tests
      src/backend/tests/test_server_footprints_frames.cpp)
    target_include_directories(minera_server_footprints_frames_tests PRIVATE third_party)
    target_link_libraries(minera_server_footprints_frames_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_footprints_frames_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_footprints_frames_tests minera_server)
    add_test(NAME minera_server_footprints_frames_tests
             COMMAND minera_server_footprints_frames_tests $<TARGET_FILE:minera_server>)
    # Review FY1: the /api/mine families on the frame shapes of XES uploads
    # (missing columns, unnamed traces and events).
    add_executable(minera_server_mine_xes_frames_tests
      src/backend/tests/test_server_mine_xes_frames.cpp)
    target_include_directories(minera_server_mine_xes_frames_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_tests
             COMMAND minera_server_mine_xes_frames_tests $<TARGET_FILE:minera_server>)
    # Review FZ1: Alpha, heuristics and the temporal profile on the same
    # frames; the Polars log skeleton's None label.
    # Round LM-C6: compressed CSV uploads and XES events without a readable time.
    add_executable(minera_server_review_lmc6_tests
      src/backend/tests/test_server_review_lmc6.cpp)
    target_include_directories(minera_server_review_lmc6_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc6_tests PRIVATE minera::core Threads::Threads)
    target_compile_features(minera_server_review_lmc6_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc6_tests minera_server)
    add_test(NAME minera_server_review_lmc6_tests
             COMMAND minera_server_review_lmc6_tests $<TARGET_FILE:minera_server>)
    # Round LM-C7: long text cells in the mine size plan.
    add_executable(minera_server_review_lmc7_tests
      src/backend/tests/test_server_review_lmc7.cpp)
    target_include_directories(minera_server_review_lmc7_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc7_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc7_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc7_tests minera_server)
    add_test(NAME minera_server_review_lmc7_tests
             COMMAND minera_server_review_lmc7_tests $<TARGET_FILE:minera_server>)
    # Round LM-C8: XES attribute values in the mine size plan.
    add_executable(minera_server_review_lmc8_tests
      src/backend/tests/test_server_review_lmc8.cpp)
    target_include_directories(minera_server_review_lmc8_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc8_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc8_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc8_tests minera_server)
    add_test(NAME minera_server_review_lmc8_tests
             COMMAND minera_server_review_lmc8_tests $<TARGET_FILE:minera_server>)
    # Round LM-C35: the XES download written on several threads, fast gzip.
    add_executable(minera_server_review_lmc35_tests
      src/backend/tests/test_server_review_lmc35.cpp)
    target_include_directories(minera_server_review_lmc35_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc35_tests PRIVATE Threads::Threads)
    if(ZLIB_FOUND)
      target_link_libraries(minera_server_review_lmc35_tests PRIVATE ZLIB::ZLIB)
      target_compile_definitions(minera_server_review_lmc35_tests PRIVATE MINERA_TEST_HAS_ZLIB=1)
    endif()
    target_compile_features(minera_server_review_lmc35_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc35_tests minera_server)
    add_test(NAME minera_server_review_lmc35_tests
             COMMAND minera_server_review_lmc35_tests $<TARGET_FILE:minera_server>)
    # Round LM-C40: the app's XES download of a log opened from XES.
    add_executable(minera_server_review_lmc40_tests
      src/backend/tests/test_server_review_lmc40.cpp)
    target_include_directories(minera_server_review_lmc40_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc40_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc40_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc40_tests minera_server)
    add_test(NAME minera_server_review_lmc40_tests
             COMMAND minera_server_review_lmc40_tests $<TARGET_FILE:minera_server>)
    # Round LM-C41: the app's case duration filter from a CSV log's step starts.
    add_executable(minera_server_review_lmc41_tests
      src/backend/tests/test_server_review_lmc41.cpp)
    target_include_directories(minera_server_review_lmc41_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc41_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc41_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc41_tests minera_server)
    add_test(NAME minera_server_review_lmc41_tests
             COMMAND minera_server_review_lmc41_tests $<TARGET_FILE:minera_server>)
    # Round LM-C42: the app's path wait filter to a CSV log's step starts.
    add_executable(minera_server_review_lmc42_tests
      src/backend/tests/test_server_review_lmc42.cpp)
    target_include_directories(minera_server_review_lmc42_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc42_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc42_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc42_tests minera_server)
    add_test(NAME minera_server_review_lmc42_tests
             COMMAND minera_server_review_lmc42_tests $<TARGET_FILE:minera_server>)
    # Round LM-C43: steps renamed or merged before the other filters (rename_activities_json).
    add_executable(minera_server_review_lmc43_tests
      src/backend/tests/test_server_review_lmc43.cpp)
    target_include_directories(minera_server_review_lmc43_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc43_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc43_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc43_tests minera_server)
    add_test(NAME minera_server_review_lmc43_tests
             COMMAND minera_server_review_lmc43_tests $<TARGET_FILE:minera_server>)
    # Round LM-C44: resources renamed or merged before the other filters (rename_resources_json).
    add_executable(minera_server_review_lmc44_tests
      src/backend/tests/test_server_review_lmc44.cpp)
    target_include_directories(minera_server_review_lmc44_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc44_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc44_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc44_tests minera_server)
    add_test(NAME minera_server_review_lmc44_tests
             COMMAND minera_server_review_lmc44_tests $<TARGET_FILE:minera_server>)
    # Round LM-C45: other columns' values renamed or merged (rename_values_json), a resource's cases kept.
    add_executable(minera_server_review_lmc45_tests
      src/backend/tests/test_server_review_lmc45.cpp)
    target_include_directories(minera_server_review_lmc45_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc45_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc45_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc45_tests minera_server)
    add_test(NAME minera_server_review_lmc45_tests
             COMMAND minera_server_review_lmc45_tests $<TARGET_FILE:minera_server>)
    # Round LM-C46: cases kept or left out by a handover of work, lookalike values from the Filters form.
    add_executable(minera_server_review_lmc46_tests
      src/backend/tests/test_server_review_lmc46.cpp)
    target_include_directories(minera_server_review_lmc46_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc46_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc46_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc46_tests minera_server)
    add_test(NAME minera_server_review_lmc46_tests
             COMMAND minera_server_review_lmc46_tests $<TARGET_FILE:minera_server>)
    # Round LM-C36: large answers as they are on this machine, gzipped on several threads behind a proxy.
    add_executable(minera_server_review_lmc36_tests
      src/backend/tests/test_server_review_lmc36.cpp)
    target_include_directories(minera_server_review_lmc36_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc36_tests PRIVATE Threads::Threads)
    if(ZLIB_FOUND)
      target_link_libraries(minera_server_review_lmc36_tests PRIVATE ZLIB::ZLIB)
      target_compile_definitions(minera_server_review_lmc36_tests PRIVATE MINERA_TEST_HAS_ZLIB=1)
    endif()
    target_compile_features(minera_server_review_lmc36_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc36_tests minera_server)
    add_test(NAME minera_server_review_lmc36_tests
             COMMAND minera_server_review_lmc36_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_mine_xes_frames_fz_tests
      src/backend/tests/test_server_mine_xes_frames_fz.cpp)
    target_include_directories(minera_server_mine_xes_frames_fz_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_fz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_fz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_fz_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_fz_tests
             COMMAND minera_server_mine_xes_frames_fz_tests $<TARGET_FILE:minera_server>)
    # Review GA1: the heuristics' node order, Alpha+ and the log skeleton's
    # conformance on the same frames.
    add_executable(minera_server_mine_xes_frames_ga_tests
      src/backend/tests/test_server_mine_xes_frames_ga.cpp)
    target_include_directories(minera_server_mine_xes_frames_ga_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_ga_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_ga_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_ga_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_ga_tests
             COMMAND minera_server_mine_xes_frames_ga_tests $<TARGET_FILE:minera_server>)
    # Review GB1: Heuristics++, the performance view, explicit start keys and
    # the workbench routes that re-discover on the same frames.
    add_executable(minera_server_mine_xes_frames_gb_tests
      src/backend/tests/test_server_mine_xes_frames_gb.cpp)
    target_include_directories(minera_server_mine_xes_frames_gb_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_gb_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_gb_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_gb_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_gb_tests
             COMMAND minera_server_mine_xes_frames_gb_tests $<TARGET_FILE:minera_server>)
    # Review GC: conversion labels, Heuristics++ intervals, start columns, frame replay.
    add_executable(minera_server_mine_xes_frames_gc_tests
      src/backend/tests/test_server_mine_xes_frames_gc.cpp)
    target_include_directories(minera_server_mine_xes_frames_gc_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_gc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_gc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_gc_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_gc_tests
             COMMAND minera_server_mine_xes_frames_gc_tests $<TARGET_FILE:minera_server>)
    # Round GD: token replay and footprints of the heuristics model on XES frames.
    add_executable(minera_server_mine_xes_frames_gd_tests
      src/backend/tests/test_server_mine_xes_frames_gd.cpp)
    target_include_directories(minera_server_mine_xes_frames_gd_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_gd_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_gd_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_gd_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_gd_tests
             COMMAND minera_server_mine_xes_frames_gd_tests $<TARGET_FILE:minera_server>)
    # Round GE: POWL token replay ties and Heuristics++ intervals on XES frames.
    add_executable(minera_server_mine_xes_frames_ge_tests
      src/backend/tests/test_server_mine_xes_frames_ge.cpp)
    target_include_directories(minera_server_mine_xes_frames_ge_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_xes_frames_ge_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_xes_frames_ge_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_xes_frames_ge_tests minera_server)
    add_test(NAME minera_server_mine_xes_frames_ge_tests
             COMMAND minera_server_mine_xes_frames_ge_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_cached_net_names_gf_tests
      src/backend/tests/test_server_cached_net_names_gf.cpp)
    target_include_directories(minera_server_cached_net_names_gf_tests PRIVATE third_party)
    target_link_libraries(minera_server_cached_net_names_gf_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_cached_net_names_gf_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_cached_net_names_gf_tests minera_server)
    add_test(NAME minera_server_cached_net_names_gf_tests
             COMMAND minera_server_cached_net_names_gf_tests $<TARGET_FILE:minera_server>)
    # Review GG: stochastic map service times (latest event, missing times),
    # Monte Carlo and stochastic playout fits on cached nets, Heuristics++
    # instance pairs by log shape and frame dtype.
    add_executable(minera_server_stochastic_fits_gg_tests
      src/backend/tests/test_server_stochastic_fits_gg.cpp)
    target_include_directories(minera_server_stochastic_fits_gg_tests PRIVATE third_party)
    target_link_libraries(minera_server_stochastic_fits_gg_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_stochastic_fits_gg_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_stochastic_fits_gg_tests minera_server)
    add_test(NAME minera_server_stochastic_fits_gg_tests
             COMMAND minera_server_stochastic_fits_gg_tests $<TARGET_FILE:minera_server>)
    # Review GH: Heuristics++ on a CSV upload's log shape (typed instances,
    # lifecycle and start columns as pm4py's converted frame holds them);
    # alignments of an empty log on a net that is not easy sound.
    add_executable(minera_server_review_gh_tests
      src/backend/tests/test_server_review_gh.cpp)
    target_include_directories(minera_server_review_gh_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gh_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gh_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gh_tests minera_server)
    add_test(NAME minera_server_review_gh_tests
             COMMAND minera_server_review_gh_tests $<TARGET_FILE:minera_server>)
    # Review GI: Heuristics++ on CSV uploads' int start columns and frame
    # shapes; empty-log alignments of supplied nets, the Petri alignment
    # workbench, the export and the decomposed fitness.
    add_executable(minera_server_review_gi_tests
      src/backend/tests/test_server_review_gi.cpp)
    target_include_directories(minera_server_review_gi_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gi_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gi_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gi_tests minera_server minera_export)
    add_test(NAME minera_server_review_gi_tests
             COMMAND minera_server_review_gi_tests $<TARGET_FILE:minera_server> $<TARGET_FILE:minera_export>)
    # Review GJ: Heuristics++ with a configured start key or business hours
    # on CSV uploads' shapes and XES uploads' frame shapes.
    add_executable(minera_server_review_gj_tests
      src/backend/tests/test_server_review_gj.cpp)
    target_include_directories(minera_server_review_gj_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gj_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gj_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gj_tests minera_server)
    add_test(NAME minera_server_review_gj_tests
             COMMAND minera_server_review_gj_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gk_tests
      src/backend/tests/test_server_review_gk.cpp)
    target_include_directories(minera_server_review_gk_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gk_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gk_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gk_tests minera_server)
    add_test(NAME minera_server_review_gk_tests
             COMMAND minera_server_review_gk_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gl_tests
      src/backend/tests/test_server_review_gl.cpp)
    target_include_directories(minera_server_review_gl_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gl_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gl_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gl_tests minera_server)
    add_test(NAME minera_server_review_gl_tests
             COMMAND minera_server_review_gl_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gm_tests
      src/backend/tests/test_server_review_gm.cpp)
    target_include_directories(minera_server_review_gm_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gm_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gm_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gm_tests minera_server)
    add_test(NAME minera_server_review_gm_tests
             COMMAND minera_server_review_gm_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gn_tests
      src/backend/tests/test_server_review_gn.cpp)
    target_include_directories(minera_server_review_gn_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gn_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gn_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gn_tests minera_server)
    add_test(NAME minera_server_review_gn_tests
             COMMAND minera_server_review_gn_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_go_tests
      src/backend/tests/test_server_review_go.cpp)
    target_include_directories(minera_server_review_go_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_go_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_go_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_go_tests minera_server)
    add_test(NAME minera_server_review_go_tests
             COMMAND minera_server_review_go_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gp_tests
      src/backend/tests/test_server_review_gp.cpp)
    target_include_directories(minera_server_review_gp_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gp_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gp_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gp_tests minera_server)
    add_test(NAME minera_server_review_gp_tests
             COMMAND minera_server_review_gp_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gq_tests
      src/backend/tests/test_server_review_gq.cpp)
    target_include_directories(minera_server_review_gq_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gq_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gq_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gq_tests minera_server)
    add_test(NAME minera_server_review_gq_tests
             COMMAND minera_server_review_gq_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gr_tests
      src/backend/tests/test_server_review_gr.cpp)
    target_include_directories(minera_server_review_gr_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gr_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gr_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gr_tests minera_server)
    add_test(NAME minera_server_review_gr_tests
             COMMAND minera_server_review_gr_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gs_tests
      src/backend/tests/test_server_review_gs.cpp)
    target_include_directories(minera_server_review_gs_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gs_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gs_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gs_tests minera_server)
    add_test(NAME minera_server_review_gs_tests
             COMMAND minera_server_review_gs_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gt_tests
      src/backend/tests/test_server_review_gt.cpp)
    target_include_directories(minera_server_review_gt_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gt_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gt_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gt_tests minera_server)
    add_test(NAME minera_server_review_gt_tests
             COMMAND minera_server_review_gt_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gu_tests
      src/backend/tests/test_server_review_gu.cpp)
    target_include_directories(minera_server_review_gu_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gu_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gu_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gu_tests minera_server)
    add_test(NAME minera_server_review_gu_tests
             COMMAND minera_server_review_gu_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gv_tests
      src/backend/tests/test_server_review_gv.cpp)
    target_include_directories(minera_server_review_gv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gv_tests minera_server)
    add_test(NAME minera_server_review_gv_tests
             COMMAND minera_server_review_gv_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_gw_tests
      src/backend/tests/test_server_review_gw.cpp)
    target_include_directories(minera_server_review_gw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gw_tests minera_server)
    add_test(NAME minera_server_review_gw_tests
             COMMAND minera_server_review_gw_tests $<TARGET_FILE:minera_server>)
    # Round GX: the eventually-follows graph with another timestamp key, an
    # explicit start key, or XES ints past int64.
    add_executable(minera_server_review_gx_tests
      src/backend/tests/test_server_review_gx.cpp)
    target_include_directories(minera_server_review_gx_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gx_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gx_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gx_tests minera_server)
    add_test(NAME minera_server_review_gx_tests
             COMMAND minera_server_review_gx_tests $<TARGET_FILE:minera_server>)
    # Round GY: XES ints past int64 in timestamp and start columns, and log
    # skeletons keyed by another column on the explicit frame shapes.
    add_executable(minera_server_review_gy_tests
      src/backend/tests/test_server_review_gy.cpp)
    target_include_directories(minera_server_review_gy_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gy_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gy_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gy_tests minera_server)
    add_test(NAME minera_server_review_gy_tests
             COMMAND minera_server_review_gy_tests $<TARGET_FILE:minera_server>)
    # Round GZ: activity keys over typed XES columns on the frame shapes.
    add_executable(minera_server_review_gz_tests
      src/backend/tests/test_server_review_gz.cpp)
    target_include_directories(minera_server_review_gz_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_gz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_gz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_gz_tests minera_server)
    add_test(NAME minera_server_review_gz_tests
             COMMAND minera_server_review_gz_tests $<TARGET_FILE:minera_server>)
    # Round HA: Declare and Heuristics++ keyed by typed XES columns on the frame shapes.
    add_executable(minera_server_review_ha_tests
      src/backend/tests/test_server_review_ha.cpp)
    target_include_directories(minera_server_review_ha_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ha_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ha_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ha_tests minera_server)
    add_test(NAME minera_server_review_ha_tests
             COMMAND minera_server_review_ha_tests $<TARGET_FILE:minera_server>)
    # Round HB: Declare keyed by typed CSV columns (log, DataFrame, LazyFrame) and its conformance on typed keys.
    add_executable(minera_server_review_hb_tests
      src/backend/tests/test_server_review_hb.cpp)
    target_include_directories(minera_server_review_hb_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hb_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hb_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hb_tests minera_server)
    add_test(NAME minera_server_review_hb_tests
             COMMAND minera_server_review_hb_tests $<TARGET_FILE:minera_server>)
    # Round HC: typed or gapped CSV columns as activity keys of Alpha, Inductive, LS, TP, Heuristics++ on frames.
    add_executable(minera_server_review_hc_tests
      src/backend/tests/test_server_review_hc.cpp)
    target_include_directories(minera_server_review_hc_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hc_tests minera_server)
    add_test(NAME minera_server_review_hc_tests
             COMMAND minera_server_review_hc_tests $<TARGET_FILE:minera_server>)
    # Round HD: Declare collapsed keys on CSV frames, Heuristics++ keyed by typed or gapped CSV columns on the log shape.
    add_executable(minera_server_review_hd_tests
      src/backend/tests/test_server_review_hd.cpp)
    target_include_directories(minera_server_review_hd_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hd_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hd_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hd_tests minera_server)
    add_test(NAME minera_server_review_hd_tests
             COMMAND minera_server_review_hd_tests $<TARGET_FILE:minera_server>)
    # Round HE: Declare keyed by typed XES attributes on the log shape, the copied activity set, Inductive on gaps only.
    add_executable(minera_server_review_he_tests
      src/backend/tests/test_server_review_he.cpp)
    target_include_directories(minera_server_review_he_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_he_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_he_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_he_tests minera_server)
    add_test(NAME minera_server_review_he_tests
             COMMAND minera_server_review_he_tests $<TARGET_FILE:minera_server>)
    # Round HF: the families keyed by typed XES attributes on the log shape (Alpha, Inductive, LS, TP, TS, HPP, Declare).
    add_executable(minera_server_review_hf_tests
      src/backend/tests/test_server_review_hf.cpp)
    target_include_directories(minera_server_review_hf_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hf_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hf_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hf_tests minera_server)
    add_test(NAME minera_server_review_hf_tests
             COMMAND minera_server_review_hf_tests $<TARGET_FILE:minera_server>)
    # Round HG: session routes, evaluate and explicit replay keys on typed XES/CSV keys of the log shape.
    add_executable(minera_server_review_hg_tests
      src/backend/tests/test_server_review_hg.cpp)
    target_include_directories(minera_server_review_hg_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hg_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hg_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hg_tests minera_server)
    add_test(NAME minera_server_review_hg_tests
             COMMAND minera_server_review_hg_tests $<TARGET_FILE:minera_server>)
    # Round HH: alignments, minimum self-distance, footprints and log skeleton conformance on typed keys of the log shape.
    add_executable(minera_server_review_hh_tests
      src/backend/tests/test_server_review_hh.cpp)
    target_include_directories(minera_server_review_hh_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hh_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hh_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hh_tests minera_server)
    add_test(NAME minera_server_review_hh_tests
             COMMAND minera_server_review_hh_tests $<TARGET_FILE:minera_server>)
    # Round HI: the correlation miner keyed by typed attributes and columns, /api/align with standard costs.
    add_executable(minera_server_review_hi_tests
      src/backend/tests/test_server_review_hi.cpp)
    target_include_directories(minera_server_review_hi_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hi_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hi_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hi_tests minera_server)
    add_test(NAME minera_server_review_hi_tests
             COMMAND minera_server_review_hi_tests $<TARGET_FILE:minera_server>)
    # Round HJ: /api/analyze-behavior's correlation on typed keys (four adapters), alignments' blank and None labels.
    add_executable(minera_server_review_hj_tests
      src/backend/tests/test_server_review_hj.cpp)
    target_include_directories(minera_server_review_hj_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hj_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hj_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hj_tests minera_server)
    add_test(NAME minera_server_review_hj_tests
             COMMAND minera_server_review_hj_tests $<TARGET_FILE:minera_server>)
    # Round HK: the Petri alignment workbench and the POWL net's replay keyed by typed attributes.
    add_executable(minera_server_review_hk_tests
      src/backend/tests/test_server_review_hk.cpp)
    target_include_directories(minera_server_review_hk_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hk_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hk_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hk_tests minera_server)
    add_test(NAME minera_server_review_hk_tests
             COMMAND minera_server_review_hk_tests $<TARGET_FILE:minera_server>)
    # Round HL: POWL session routes and temporal profile adapters keyed by typed attributes.
    add_executable(minera_server_review_hl_tests
      src/backend/tests/test_server_review_hl.cpp)
    target_include_directories(minera_server_review_hl_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hl_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hl_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hl_tests minera_server)
    add_test(NAME minera_server_review_hl_tests
             COMMAND minera_server_review_hl_tests $<TARGET_FILE:minera_server>)
    # Round HM: typed keys on stochastic maps, temporal/MSD frames, POWL precision and playout.
    add_executable(minera_server_review_hm_tests
      src/backend/tests/test_server_review_hm.cpp)
    target_include_directories(minera_server_review_hm_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hm_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hm_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hm_tests minera_server)
    add_test(NAME minera_server_review_hm_tests
             COMMAND minera_server_review_hm_tests $<TARGET_FILE:minera_server>)
    # Round HN: equal key objects printed apart, CSV "-0" cells, POWL stochastic playout fit.
    add_executable(minera_server_review_hn_tests
      src/backend/tests/test_server_review_hn.cpp)
    target_include_directories(minera_server_review_hn_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hn_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hn_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hn_tests minera_server)
    add_test(NAME minera_server_review_hn_tests
             COMMAND minera_server_review_hn_tests $<TARGET_FILE:minera_server>)
    # Round HO: transition systems and log skeletons keyed by equal objects printed apart.
    add_executable(minera_server_review_ho_tests
      src/backend/tests/test_server_review_ho.cpp)
    target_include_directories(minera_server_review_ho_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ho_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ho_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ho_tests minera_server)
    add_test(NAME minera_server_review_ho_tests
             COMMAND minera_server_review_ho_tests $<TARGET_FILE:minera_server>)
    # Round HP: discover-graph transition systems and the log skeleton workbench under typed keys.
    add_executable(minera_server_review_hp_tests
      src/backend/tests/test_server_review_hp.cpp)
    target_include_directories(minera_server_review_hp_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hp_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hp_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hp_tests minera_server)
    add_test(NAME minera_server_review_hp_tests
             COMMAND minera_server_review_hp_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_hq_tests
      src/backend/tests/test_server_review_hq.cpp)
    target_include_directories(minera_server_review_hq_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hq_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hq_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hq_tests minera_server)
    add_test(NAME minera_server_review_hq_tests
             COMMAND minera_server_review_hq_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_hr_tests
      src/backend/tests/test_server_review_hr.cpp)
    target_include_directories(minera_server_review_hr_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hr_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hr_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hr_tests minera_server)
    add_test(NAME minera_server_review_hr_tests
             COMMAND minera_server_review_hr_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_hs_tests
      src/backend/tests/test_server_review_hs.cpp)
    target_include_directories(minera_server_review_hs_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hs_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hs_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hs_tests minera_server)
    add_test(NAME minera_server_review_hs_tests
             COMMAND minera_server_review_hs_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ht_tests
      src/backend/tests/test_server_review_ht.cpp)
    target_include_directories(minera_server_review_ht_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ht_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ht_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ht_tests minera_server)
    add_test(NAME minera_server_review_ht_tests
             COMMAND minera_server_review_ht_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_hu_tests
      src/backend/tests/test_server_review_hu.cpp)
    target_include_directories(minera_server_review_hu_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hu_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hu_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hu_tests minera_server)
    add_test(NAME minera_server_review_hu_tests
             COMMAND minera_server_review_hu_tests $<TARGET_FILE:minera_server>)
    # Round HV: footprints naming on CSV uploads, trace_by_trace on CSV
    # frames, Declare on /api/discover-constraints' frame sessions.
    add_executable(minera_server_review_hv_tests
      src/backend/tests/test_server_review_hv.cpp)
    target_include_directories(minera_server_review_hv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hv_tests minera_server)
    add_test(NAME minera_server_review_hv_tests
             COMMAND minera_server_review_hv_tests $<TARGET_FILE:minera_server>)
    # Round HW: the log skeleton on /api/discover-constraints' frame
    # sessions, typed case ids and CSV keys of the frame log skeleton.
    add_executable(minera_server_review_hw_tests
      src/backend/tests/test_server_review_hw.cpp)
    target_include_directories(minera_server_review_hw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hw_tests minera_server)
    add_test(NAME minera_server_review_hw_tests
             COMMAND minera_server_review_hw_tests $<TARGET_FILE:minera_server>)
    # Round HX: /api/mine's families on CSV frames keyed by time:timestamp or
    # a missing column, the Polars transition system's case groups, the log
    # skeleton of /api/discover-constraints under another conformance key.
    add_executable(minera_server_review_hx_tests
      src/backend/tests/test_server_review_hx.cpp)
    target_include_directories(minera_server_review_hx_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hx_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hx_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hx_tests minera_server)
    add_test(NAME minera_server_review_hx_tests
             COMMAND minera_server_review_hx_tests $<TARGET_FILE:minera_server>)
    # Round HY: /api/mine's families on XES frames with typed trace ids and
    # CSV frames keyed by case:concept:name, the Declare of
    # /api/discover-constraints under another conformance key.
    add_executable(minera_server_review_hy_tests
      src/backend/tests/test_server_review_hy.cpp)
    target_include_directories(minera_server_review_hy_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hy_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hy_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hy_tests minera_server)
    add_test(NAME minera_server_review_hy_tests
             COMMAND minera_server_review_hy_tests $<TARGET_FILE:minera_server>)
    # Round HZ: the Declare and log skeleton workbenches under another key
    # on frames with typed trace ids, token replay case groups on frames.
    add_executable(minera_server_review_hz_tests
      src/backend/tests/test_server_review_hz.cpp)
    target_include_directories(minera_server_review_hz_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_hz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_hz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_hz_tests minera_server)
    add_test(NAME minera_server_review_hz_tests
             COMMAND minera_server_review_hz_tests $<TARGET_FILE:minera_server>)
    # Round IA: footprints and alignments on XES frame sessions (Alpha
    # without a prepared log, case-id gaps, get_traces' case groups).
    add_executable(minera_server_review_ia_tests
      src/backend/tests/test_server_review_ia.cpp)
    target_include_directories(minera_server_review_ia_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ia_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ia_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ia_tests minera_server)
    add_test(NAME minera_server_review_ia_tests
             COMMAND minera_server_review_ia_tests $<TARGET_FILE:minera_server>)
    # Round IB: POWL footprints, the frame discovery variants under a key,
    # the Polars variant's case keys.
    add_executable(minera_server_review_ib_tests
      src/backend/tests/test_server_review_ib.cpp)
    target_include_directories(minera_server_review_ib_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ib_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ib_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ib_tests minera_server)
    add_test(NAME minera_server_review_ib_tests
             COMMAND minera_server_review_ib_tests $<TARGET_FILE:minera_server>)
    # Round IC: the stochastic map and Monte Carlo on XES frame sessions,
    # typed labels of the frame discovery variants, keyed CSV-frame alignments.
    add_executable(minera_server_review_ic_tests
      src/backend/tests/test_server_review_ic.cpp)
    target_include_directories(minera_server_review_ic_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ic_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ic_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ic_tests minera_server)
    add_test(NAME minera_server_review_ic_tests
             COMMAND minera_server_review_ic_tests $<TARGET_FILE:minera_server>)
    # Round ID: the stochastic playout fitted on XES frame sessions, the frame
    # discovery variants under typed keys on CSV frames and keyed gaps.
    add_executable(minera_server_review_id_tests
      src/backend/tests/test_server_review_id.cpp)
    target_include_directories(minera_server_review_id_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_id_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_id_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_id_tests minera_server)
    add_test(NAME minera_server_review_id_tests
             COMMAND minera_server_review_id_tests $<TARGET_FILE:minera_server>)
    # Round IE: the DFG routes on XES frame sessions (pm4py's frame column
    # checks), valueless attributes and big-int case ids on the frame paths.
    add_executable(minera_server_review_ie_tests
      src/backend/tests/test_server_review_ie.cpp)
    target_include_directories(minera_server_review_ie_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ie_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ie_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ie_tests minera_server)
    add_test(NAME minera_server_review_ie_tests
             COMMAND minera_server_review_ie_tests $<TARGET_FILE:minera_server>)
    # Round IF: the frame DFG on XES sessions, keyed cycle time, alignments on
    # big-int case ids, valueless keys.
    add_executable(minera_server_review_if_tests
      src/backend/tests/test_server_review_if.cpp)
    target_include_directories(minera_server_review_if_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_if_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_if_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_if_tests minera_server)
    add_test(NAME minera_server_review_if_tests
             COMMAND minera_server_review_if_tests $<TARGET_FILE:minera_server>)
    # Round IG: the spectrum, dfg-dataframe, passed time, case statistics,
    # case arrival and eventually-follows graph on XES sessions' typed case ids.
    add_executable(minera_server_review_ig_tests
      src/backend/tests/test_server_review_ig.cpp)
    target_include_directories(minera_server_review_ig_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ig_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ig_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ig_tests minera_server)
    add_test(NAME minera_server_review_ig_tests
             COMMAND minera_server_review_ig_tests $<TARGET_FILE:minera_server>)
    # Round IH: rework, boundary activities, variant statistics, service time
    # and chaotic activities on XES sessions' typed frame columns.
    add_executable(minera_server_review_ih_tests
      src/backend/tests/test_server_review_ih.cpp)
    target_include_directories(minera_server_review_ih_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ih_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ih_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ih_tests minera_server)
    add_test(NAME minera_server_review_ih_tests
             COMMAND minera_server_review_ih_tests $<TARGET_FILE:minera_server>)
    # Round II: batches (log, pandas, Polars) on XES sessions read the way
    # pm4py reads read_xes; CSV variant statistics and rework cases keyed by
    # case: columns.
    add_executable(minera_server_review_ii_tests
      src/backend/tests/test_server_review_ii.cpp)
    target_include_directories(minera_server_review_ii_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ii_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ii_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ii_tests minera_server)
    add_test(NAME minera_server_review_ii_tests
             COMMAND minera_server_review_ii_tests $<TARGET_FILE:minera_server>)
    # Round IJ: batches on XES sessions (stream shape, event ids, typed
    # timestamp and start columns, pandas' column set order) and the events
    # distribution on XES date columns with valueless cells.
    add_executable(minera_server_review_ij_tests
      src/backend/tests/test_server_review_ij.cpp)
    target_include_directories(minera_server_review_ij_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ij_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ij_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ij_tests minera_server)
    add_test(NAME minera_server_review_ij_tests
             COMMAND minera_server_review_ij_tests $<TARGET_FILE:minera_server>)
    # Round IK: batches on CSV uploads keyed by typed completion or start
    # columns, NaN instants and the CPython set order of a batch's events.
    add_executable(minera_server_review_ik_tests
      src/backend/tests/test_server_review_ik.cpp)
    target_include_directories(minera_server_review_ik_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ik_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ik_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ik_tests minera_server)
    add_test(NAME minera_server_review_ik_tests
             COMMAND minera_server_review_ik_tests $<TARGET_FILE:minera_server>)
    # Round IL: batches on CSV uploads keyed by case:, @@ or typed columns
    # and the attribute KDE on an XES upload's typed columns.
    add_executable(minera_server_review_il_tests
      src/backend/tests/test_server_review_il.cpp)
    target_include_directories(minera_server_review_il_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_il_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_il_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_il_tests minera_server)
    add_test(NAME minera_server_review_il_tests
             COMMAND minera_server_review_il_tests $<TARGET_FILE:minera_server>)
    # Round IM: the session statistics routes on an XES upload mined as an
    # EventStream.
    add_executable(minera_server_review_im_tests
      src/backend/tests/test_server_review_im.cpp)
    target_include_directories(minera_server_review_im_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_im_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_im_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_im_tests minera_server)
    add_test(NAME minera_server_review_im_tests
             COMMAND minera_server_review_im_tests $<TARGET_FILE:minera_server>)
    # Round IN: frame families on read_xes' typed case column; the spectrum on
    # XES stream sessions and typed activity keys.
    add_executable(minera_server_review_in_tests
      src/backend/tests/test_server_review_in.cpp)
    target_include_directories(minera_server_review_in_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_in_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_in_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_in_tests minera_server)
    add_test(NAME minera_server_review_in_tests
             COMMAND minera_server_review_in_tests $<TARGET_FILE:minera_server>)
    # Round IO: passed time on XES stream sessions; the DFG table route on
    # XES uploads' typed activity keys and missing columns.
    add_executable(minera_server_review_io_tests
      src/backend/tests/test_server_review_io.cpp)
    target_include_directories(minera_server_review_io_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_io_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_io_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_io_tests minera_server)
    add_test(NAME minera_server_review_io_tests
             COMMAND minera_server_review_io_tests $<TARGET_FILE:minera_server>)
    # Round IP: the process map on XES stream sessions; the DFG table route
    # on CSV uploads (Polars copies, start keys of no dates, pandas' clamp).
    add_executable(minera_server_review_ip_tests
      src/backend/tests/test_server_review_ip.cpp)
    target_include_directories(minera_server_review_ip_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ip_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ip_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ip_tests minera_server)
    add_test(NAME minera_server_review_ip_tests
             COMMAND minera_server_review_ip_tests $<TARGET_FILE:minera_server>)
    # Round IQ: the DFG table route's cost measure over typed cost columns
    # and the backends' aggregation names, on CSV and XES uploads.
    add_executable(minera_server_review_iq_tests
      src/backend/tests/test_server_review_iq.cpp)
    target_include_directories(minera_server_review_iq_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_iq_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_iq_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_iq_tests minera_server)
    add_test(NAME minera_server_review_iq_tests
             COMMAND minera_server_review_iq_tests $<TARGET_FILE:minera_server>)
    # Round IR: the DFG performance variant's aggregation names on every
    # session shape, the table's partial order and concurrency on typed XES keys.
    add_executable(minera_server_review_ir_tests
      src/backend/tests/test_server_review_ir.cpp)
    target_include_directories(minera_server_review_ir_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ir_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ir_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ir_tests minera_server)
    add_test(NAME minera_server_review_ir_tests
             COMMAND minera_server_review_ir_tests $<TARGET_FILE:minera_server>)
    # Round IS: the DFG variants on XES stream sessions with typed keys, clean
    # and clean_time on read_xes' frame, the table on CSV uploads.
    add_executable(minera_server_review_is_tests
      src/backend/tests/test_server_review_is.cpp)
    target_include_directories(minera_server_review_is_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_is_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_is_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_is_tests minera_server)
    add_test(NAME minera_server_review_is_tests
             COMMAND minera_server_review_is_tests $<TARGET_FILE:minera_server>)
    # Round IT: typed non-date start keys on XES uploads (the table's partial
    # order, concurrency and graph), the DFG variants on XES log and frame
    # shapes, the performance variant with a start key.
    add_executable(minera_server_review_it_tests
      src/backend/tests/test_server_review_it.cpp)
    target_include_directories(minera_server_review_it_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_it_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_it_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_it_tests minera_server)
    add_test(NAME minera_server_review_it_tests
             COMMAND minera_server_review_it_tests $<TARGET_FILE:minera_server>)
    # Round IU: start keys naming typed columns on the temporal profile, its
    # conformance and cycle time; CSV columns read_csv keeps as written.
    add_executable(minera_server_review_iu_tests
      src/backend/tests/test_server_review_iu.cpp)
    target_include_directories(minera_server_review_iu_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_iu_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_iu_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_iu_tests minera_server)
    add_test(NAME minera_server_review_iu_tests
             COMMAND minera_server_review_iu_tests $<TARGET_FILE:minera_server>)
    # Round IV: CSV columns read_csv keeps as written on the frame routes,
    # Declare keys, the DFG table and empty text labels.
    add_executable(minera_server_review_iv_tests
      src/backend/tests/test_server_review_iv.cpp)
    target_include_directories(minera_server_review_iv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_iv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_iv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_iv_tests minera_server)
    add_test(NAME minera_server_review_iv_tests
             COMMAND minera_server_review_iv_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_iw_tests
      src/backend/tests/test_server_review_iw.cpp)
    target_include_directories(minera_server_review_iw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_iw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_iw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_iw_tests minera_server)
    add_test(NAME minera_server_review_iw_tests
             COMMAND minera_server_review_iw_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ix_tests
      src/backend/tests/test_server_review_ix.cpp)
    target_include_directories(minera_server_review_ix_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ix_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ix_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ix_tests minera_server)
    add_test(NAME minera_server_review_ix_tests
             COMMAND minera_server_review_ix_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_iy_tests
      src/backend/tests/test_server_review_iy.cpp)
    target_include_directories(minera_server_review_iy_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_iy_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_iy_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_iy_tests minera_server)
    add_test(NAME minera_server_review_iy_tests
             COMMAND minera_server_review_iy_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_iz_tests
      src/backend/tests/test_server_review_iz.cpp)
    target_include_directories(minera_server_review_iz_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_iz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_iz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_iz_tests minera_server)
    add_test(NAME minera_server_review_iz_tests
             COMMAND minera_server_review_iz_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ja_tests
      src/backend/tests/test_server_review_ja.cpp)
    target_include_directories(minera_server_review_ja_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ja_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ja_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ja_tests minera_server)
    add_test(NAME minera_server_review_ja_tests
             COMMAND minera_server_review_ja_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jb_tests
      src/backend/tests/test_server_review_jb.cpp)
    target_include_directories(minera_server_review_jb_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jb_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jb_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jb_tests minera_server)
    add_test(NAME minera_server_review_jb_tests
             COMMAND minera_server_review_jb_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jc_tests
      src/backend/tests/test_server_review_jc.cpp)
    target_include_directories(minera_server_review_jc_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jc_tests minera_server)
    add_test(NAME minera_server_review_jc_tests
             COMMAND minera_server_review_jc_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jd_tests
      src/backend/tests/test_server_review_jd.cpp)
    target_include_directories(minera_server_review_jd_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jd_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jd_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jd_tests minera_server)
    add_test(NAME minera_server_review_jd_tests
             COMMAND minera_server_review_jd_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_je_tests
      src/backend/tests/test_server_review_je.cpp)
    target_include_directories(minera_server_review_je_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_je_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_je_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_je_tests minera_server)
    add_test(NAME minera_server_review_je_tests
             COMMAND minera_server_review_je_tests $<TARGET_FILE:minera_server>)

    add_executable(minera_server_review_jf_tests
      src/backend/tests/test_server_review_jf.cpp)
    target_include_directories(minera_server_review_jf_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jf_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jf_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jf_tests minera_server)
    add_test(NAME minera_server_review_jf_tests
             COMMAND minera_server_review_jf_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jg_tests
      src/backend/tests/test_server_review_jg.cpp)
    target_include_directories(minera_server_review_jg_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jg_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jg_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jg_tests minera_server)
    add_test(NAME minera_server_review_jg_tests
             COMMAND minera_server_review_jg_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jh_tests
      src/backend/tests/test_server_review_jh.cpp)
    target_include_directories(minera_server_review_jh_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jh_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jh_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jh_tests minera_server)
    add_test(NAME minera_server_review_jh_tests
             COMMAND minera_server_review_jh_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ji_tests
      src/backend/tests/test_server_review_ji.cpp)
    target_include_directories(minera_server_review_ji_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ji_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ji_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ji_tests minera_server)
    add_test(NAME minera_server_review_ji_tests
             COMMAND minera_server_review_ji_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jj_tests
      src/backend/tests/test_server_review_jj.cpp)
    target_include_directories(minera_server_review_jj_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jj_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jj_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jj_tests minera_server)
    add_test(NAME minera_server_review_jj_tests
             COMMAND minera_server_review_jj_tests $<TARGET_FILE:minera_server>)
    # Round JK: constraints-route Declare on keyed log shapes, Declare text
    # keys with absent cells, minimum self-distance errors and zero naming,
    # features on datetime64 columns with NaT.
    add_executable(minera_server_review_jk_tests
      src/backend/tests/test_server_review_jk.cpp)
    target_include_directories(minera_server_review_jk_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jk_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jk_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jk_tests minera_server)
    add_test(NAME minera_server_review_jk_tests
             COMMAND minera_server_review_jk_tests $<TARGET_FILE:minera_server>)
    # Round JL: /api/evaluate on nets mined from CSV uploads keyed by typed
    # columns (Align-ETConformance soundness, flat input adapters, precision
    # without the variant sort).
    add_executable(minera_server_review_jl_tests
      src/backend/tests/test_server_review_jl.cpp)
    target_include_directories(minera_server_review_jl_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jl_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jl_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jl_tests minera_server)
    add_test(NAME minera_server_review_jl_tests
             COMMAND minera_server_review_jl_tests $<TARGET_FILE:minera_server>)
    # Round JM: /api/evaluate's flat input adapters on XES uploads (keyed by
    # typed attributes, unnamed traces) and keyed precision reads.
    add_executable(minera_server_review_jm_tests
      src/backend/tests/test_server_review_jm.cpp)
    target_include_directories(minera_server_review_jm_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jm_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jm_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jm_tests minera_server)
    add_test(NAME minera_server_review_jm_tests
             COMMAND minera_server_review_jm_tests $<TARGET_FILE:minera_server>)
    # Round JN: the token replay and alignment workbenches on XES and CSV
    # uploads (legacy log adapter, keyed objects, frame cases).
    add_executable(minera_server_review_jn_tests
      src/backend/tests/test_server_review_jn.cpp)
    target_include_directories(minera_server_review_jn_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jn_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jn_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jn_tests minera_server)
    add_test(NAME minera_server_review_jn_tests
             COMMAND minera_server_review_jn_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jo_tests
      src/backend/tests/test_server_review_jo.cpp)
    target_include_directories(minera_server_review_jo_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jo_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jo_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jo_tests minera_server)
    add_test(NAME minera_server_review_jo_tests
             COMMAND minera_server_review_jo_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jp_tests
      src/backend/tests/test_server_review_jp.cpp)
    target_include_directories(minera_server_review_jp_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jp_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jp_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jp_tests minera_server)
    add_test(NAME minera_server_review_jp_tests
             COMMAND minera_server_review_jp_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jq_tests
      src/backend/tests/test_server_review_jq.cpp)
    target_include_directories(minera_server_review_jq_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jq_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jq_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jq_tests minera_server)
    add_test(NAME minera_server_review_jq_tests
             COMMAND minera_server_review_jq_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jq_ev_tests
      src/backend/tests/test_server_review_jq_ev.cpp)
    target_include_directories(minera_server_review_jq_ev_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jq_ev_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jq_ev_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jq_ev_tests minera_server)
    add_test(NAME minera_server_review_jq_ev_tests
             COMMAND minera_server_review_jq_ev_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jr_tests
      src/backend/tests/test_server_review_jr.cpp)
    target_include_directories(minera_server_review_jr_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jr_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jr_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jr_tests minera_server)
    add_test(NAME minera_server_review_jr_tests
             COMMAND minera_server_review_jr_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_js_tests
      src/backend/tests/test_server_review_js.cpp)
    target_include_directories(minera_server_review_js_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_js_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_js_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_js_tests minera_server)
    add_test(NAME minera_server_review_js_tests
             COMMAND minera_server_review_js_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jt_tests
      src/backend/tests/test_server_review_jt.cpp)
    target_include_directories(minera_server_review_jt_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jt_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jt_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jt_tests minera_server)
    add_test(NAME minera_server_review_jt_tests
             COMMAND minera_server_review_jt_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ju_tests
      src/backend/tests/test_server_review_ju.cpp)
    target_include_directories(minera_server_review_ju_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ju_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ju_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ju_tests minera_server)
    add_test(NAME minera_server_review_ju_tests
             COMMAND minera_server_review_ju_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jv_tests
      src/backend/tests/test_server_review_jv.cpp)
    target_include_directories(minera_server_review_jv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jv_tests minera_server)
    add_test(NAME minera_server_review_jv_tests
             COMMAND minera_server_review_jv_tests $<TARGET_FILE:minera_server>)
    # Round JW: CSV uploads whose activity column under its own header holds
    # numbers in the input workbenches and /api/mine.
    add_executable(minera_server_review_jw_tests
      src/backend/tests/test_server_review_jw.cpp)
    target_include_directories(minera_server_review_jw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jw_tests minera_server)
    add_test(NAME minera_server_review_jw_tests
             COMMAND minera_server_review_jw_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jx_tests
      src/backend/tests/test_server_review_jx.cpp)
    target_include_directories(minera_server_review_jx_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jx_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jx_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jx_tests minera_server)
    add_test(NAME minera_server_review_jx_tests
             COMMAND minera_server_review_jx_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jy_tests
      src/backend/tests/test_server_review_jy.cpp)
    target_include_directories(minera_server_review_jy_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jy_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jy_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jy_tests minera_server)
    add_test(NAME minera_server_review_jy_tests
             COMMAND minera_server_review_jy_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_jz_tests
      src/backend/tests/test_server_review_jz.cpp)
    target_include_directories(minera_server_review_jz_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_jz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_jz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_jz_tests minera_server)
    add_test(NAME minera_server_review_jz_tests
             COMMAND minera_server_review_jz_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ka_tests
      src/backend/tests/test_server_review_ka.cpp)
    target_include_directories(minera_server_review_ka_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ka_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ka_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ka_tests minera_server)
    add_test(NAME minera_server_review_ka_tests
             COMMAND minera_server_review_ka_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kb_tests
      src/backend/tests/test_server_review_kb.cpp)
    target_include_directories(minera_server_review_kb_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kb_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kb_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kb_tests minera_server)
    add_test(NAME minera_server_review_kb_tests
             COMMAND minera_server_review_kb_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kc_tests
      src/backend/tests/test_server_review_kc.cpp)
    target_include_directories(minera_server_review_kc_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kc_tests minera_server)
    add_test(NAME minera_server_review_kc_tests
             COMMAND minera_server_review_kc_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kd_tests
      src/backend/tests/test_server_review_kd.cpp)
    target_include_directories(minera_server_review_kd_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kd_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kd_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kd_tests minera_server)
    add_test(NAME minera_server_review_kd_tests
             COMMAND minera_server_review_kd_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ke_tests
      src/backend/tests/test_server_review_ke.cpp)
    target_include_directories(minera_server_review_ke_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ke_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ke_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ke_tests minera_server)
    add_test(NAME minera_server_review_ke_tests
             COMMAND minera_server_review_ke_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kf_tests
      src/backend/tests/test_server_review_kf.cpp)
    target_include_directories(minera_server_review_kf_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kf_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kf_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kf_tests minera_server)
    add_test(NAME minera_server_review_kf_tests
             COMMAND minera_server_review_kf_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kl_tests
      src/backend/tests/test_server_review_kl.cpp)
    target_include_directories(minera_server_review_kl_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kl_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kl_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kl_tests minera_server)
    add_test(NAME minera_server_review_kl_tests
             COMMAND minera_server_review_kl_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ky_tests
      src/backend/tests/test_server_review_ky.cpp)
    target_include_directories(minera_server_review_ky_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ky_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ky_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ky_tests minera_server)
    add_test(NAME minera_server_review_ky_tests
             COMMAND minera_server_review_ky_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kz_tests
      src/backend/tests/test_server_review_kz.cpp)
    target_include_directories(minera_server_review_kz_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kz_tests minera_server)
    add_test(NAME minera_server_review_kz_tests
             COMMAND minera_server_review_kz_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_my_tests
      src/backend/tests/test_server_review_my.cpp)
    target_include_directories(minera_server_review_my_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_my_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_my_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_my_tests minera_server)
    add_test(NAME minera_server_review_my_tests
             COMMAND minera_server_review_my_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lmc148_tests
      src/backend/tests/test_server_review_lmc148.cpp)
    target_include_directories(minera_server_review_lmc148_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc148_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc148_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc148_tests minera_server)
    add_test(NAME minera_server_review_lmc148_tests
             COMMAND minera_server_review_lmc148_tests $<TARGET_FILE:minera_server>)

    # Round LM-C233: how many cases the filters of the form would keep, before they are applied.
    add_executable(minera_server_review_lmc233_tests
      src/backend/tests/test_server_review_lmc233.cpp)
    target_include_directories(minera_server_review_lmc233_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc233_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc233_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc233_tests minera_server)
    add_test(NAME minera_server_review_lmc233_tests
             COMMAND minera_server_review_lmc233_tests $<TARGET_FILE:minera_server>)
    # Round LM-C235: POST /api/own-columns, what the reader's own columns come to on the open log.
    add_executable(minera_server_review_lmc235_tests
      src/backend/tests/test_server_review_lmc235.cpp)
    target_include_directories(minera_server_review_lmc235_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc235_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc235_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc235_tests minera_server)
    add_test(NAME minera_server_review_lmc235_tests
             COMMAND minera_server_review_lmc235_tests $<TARGET_FILE:minera_server>)
    # Round LM-C258: a step without a start beside steps that have one.
    add_executable(minera_server_review_lmc258_tests
      src/backend/tests/test_server_review_lmc258.cpp)
    target_include_directories(minera_server_review_lmc258_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc258_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc258_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc258_tests minera_server)
    add_test(NAME minera_server_review_lmc258_tests
             COMMAND minera_server_review_lmc258_tests $<TARGET_FILE:minera_server>)
    # Round LM-C150: case ids and activities as the file writes them.
    add_executable(minera_server_review_lmc150_tests
      src/backend/tests/test_server_review_lmc150.cpp)
    target_include_directories(minera_server_review_lmc150_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc150_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc150_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc150_tests minera_server)
    add_test(NAME minera_server_review_lmc150_tests
             COMMAND minera_server_review_lmc150_tests $<TARGET_FILE:minera_server>)
    # Round PI: an earlier filter, or the whole log, answered from what was kept.
    add_executable(minera_server_review_pi_tests
      src/backend/tests/test_server_review_pi.cpp)
    target_include_directories(minera_server_review_pi_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pi_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pi_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pi_tests minera_server)
    add_test(NAME minera_server_review_pi_tests
             COMMAND minera_server_review_pi_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pk_tests
      src/backend/tests/test_server_review_pk.cpp)
    target_include_directories(minera_server_review_pk_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pk_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pk_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pk_tests minera_server)
    add_test(NAME minera_server_review_pk_tests
             COMMAND minera_server_review_pk_tests $<TARGET_FILE:minera_server>)

    add_executable(minera_server_review_ps_tests
      src/backend/tests/test_server_review_ps.cpp)
    target_include_directories(minera_server_review_ps_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ps_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ps_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ps_tests minera_server)
    add_test(NAME minera_server_review_ps_tests
             COMMAND minera_server_review_ps_tests $<TARGET_FILE:minera_server>)

    add_executable(minera_server_review_pl_tests
      src/backend/tests/test_server_review_pl.cpp)
    target_include_directories(minera_server_review_pl_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pl_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pl_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pl_tests minera_server)
    add_test(NAME minera_server_review_pl_tests
             COMMAND minera_server_review_pl_tests $<TARGET_FILE:minera_server>)

    add_executable(minera_server_review_pm_tests
      src/backend/tests/test_server_review_pm.cpp)
    target_include_directories(minera_server_review_pm_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pm_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pm_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pm_tests minera_server)
    add_test(NAME minera_server_review_pm_tests
             COMMAND minera_server_review_pm_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pn_tests
      src/backend/tests/test_server_review_pn.cpp)
    target_include_directories(minera_server_review_pn_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pn_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pn_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pn_tests minera_server)
    add_test(NAME minera_server_review_pn_tests
             COMMAND minera_server_review_pn_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_po_tests
      src/backend/tests/test_server_review_po.cpp)
    target_include_directories(minera_server_review_po_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_po_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_po_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_po_tests minera_server)
    add_test(NAME minera_server_review_po_tests
             COMMAND minera_server_review_po_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lmc351_tests
      src/backend/tests/test_server_review_lmc351.cpp)
    target_include_directories(minera_server_review_lmc351_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc351_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc351_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc351_tests minera_server)
    add_test(NAME minera_server_review_lmc351_tests
             COMMAND minera_server_review_lmc351_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pp_tests
      src/backend/tests/test_server_review_pp.cpp)
    target_include_directories(minera_server_review_pp_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pp_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pp_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pp_tests minera_server)
    add_test(NAME minera_server_review_pp_tests
             COMMAND minera_server_review_pp_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pq_tests
      src/backend/tests/test_server_review_pq.cpp)
    target_include_directories(minera_server_review_pq_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pq_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pq_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pq_tests minera_server)
    add_test(NAME minera_server_review_pq_tests
             COMMAND minera_server_review_pq_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pg_tests
      src/backend/tests/test_server_review_pg.cpp)
    target_include_directories(minera_server_review_pg_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pg_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pg_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pg_tests minera_server)
    add_test(NAME minera_server_review_pg_tests
             COMMAND minera_server_review_pg_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_no_tests
      src/backend/tests/test_server_review_no.cpp)
    target_include_directories(minera_server_review_no_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_no_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_no_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_no_tests minera_server)
    add_test(NAME minera_server_review_no_tests
             COMMAND minera_server_review_no_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_nc_tests
      src/backend/tests/test_server_review_nc.cpp)
    target_include_directories(minera_server_review_nc_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_nc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_nc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_nc_tests minera_server)
    add_test(NAME minera_server_review_nc_tests
             COMMAND minera_server_review_nc_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mw_tests
      src/backend/tests/test_server_review_mw.cpp)
    target_include_directories(minera_server_review_mw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mw_tests minera_server)
    add_test(NAME minera_server_review_mw_tests
             COMMAND minera_server_review_mw_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mu_tests
      src/backend/tests/test_server_review_mu.cpp)
    target_include_directories(minera_server_review_mu_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mu_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mu_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mu_tests minera_server)
    add_test(NAME minera_server_review_mu_tests
             COMMAND minera_server_review_mu_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mt_tests
      src/backend/tests/test_server_review_mt.cpp)
    target_include_directories(minera_server_review_mt_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mt_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mt_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mt_tests minera_server)
    add_test(NAME minera_server_review_mt_tests
             COMMAND minera_server_review_mt_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lmc_tests
      src/backend/tests/test_server_review_lmc.cpp)
    target_include_directories(minera_server_review_lmc_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lmc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lmc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lmc_tests minera_server)
    add_test(NAME minera_server_review_lmc_tests
             COMMAND minera_server_review_lmc_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_le_tests
      src/backend/tests/test_server_review_le.cpp)
    target_include_directories(minera_server_review_le_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_le_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_le_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_le_tests minera_server)
    add_test(NAME minera_server_review_le_tests
             COMMAND minera_server_review_le_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lf_tests
      src/backend/tests/test_server_review_lf.cpp)
    target_include_directories(minera_server_review_lf_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lf_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lf_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lf_tests minera_server)
    add_test(NAME minera_server_review_lf_tests
             COMMAND minera_server_review_lf_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lg_tests
      src/backend/tests/test_server_review_lg.cpp)
    target_include_directories(minera_server_review_lg_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lg_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lg_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lg_tests minera_server)
    add_test(NAME minera_server_review_lg_tests
             COMMAND minera_server_review_lg_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lr_tests
      src/backend/tests/test_server_review_lr.cpp)
    target_include_directories(minera_server_review_lr_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lr_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lr_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lr_tests minera_server)
    add_test(NAME minera_server_review_lr_tests
             COMMAND minera_server_review_lr_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ls_tests
      src/backend/tests/test_server_review_ls.cpp)
    target_include_directories(minera_server_review_ls_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ls_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ls_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ls_tests minera_server)
    add_test(NAME minera_server_review_ls_tests
             COMMAND minera_server_review_ls_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lt_tests
      src/backend/tests/test_server_review_lt.cpp)
    target_include_directories(minera_server_review_lt_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lt_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lt_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lt_tests minera_server)
    add_test(NAME minera_server_review_lt_tests
             COMMAND minera_server_review_lt_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lu_tests
      src/backend/tests/test_server_review_lu.cpp)
    target_include_directories(minera_server_review_lu_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lu_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lu_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lu_tests minera_server)
    add_test(NAME minera_server_review_lu_tests
             COMMAND minera_server_review_lu_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lv_tests
      src/backend/tests/test_server_review_lv.cpp)
    target_include_directories(minera_server_review_lv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lv_tests minera_server)
    add_test(NAME minera_server_review_lv_tests
             COMMAND minera_server_review_lv_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ln_tests
      src/backend/tests/test_server_review_ln.cpp)
    target_include_directories(minera_server_review_ln_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ln_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ln_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ln_tests minera_server)
    add_test(NAME minera_server_review_ln_tests
             COMMAND minera_server_review_ln_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lk_tests
      src/backend/tests/test_server_review_lk.cpp)
    target_include_directories(minera_server_review_lk_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lk_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lk_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lk_tests minera_server)
    add_test(NAME minera_server_review_lk_tests
             COMMAND minera_server_review_lk_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mb_tests
      src/backend/tests/test_server_review_mb.cpp)
    target_include_directories(minera_server_review_mb_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mb_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mb_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mb_tests minera_server)
    add_test(NAME minera_server_review_mb_tests
             COMMAND minera_server_review_mb_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mc_tests
      src/backend/tests/test_server_review_mc.cpp)
    target_include_directories(minera_server_review_mc_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mc_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mc_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mc_tests minera_server)
    add_test(NAME minera_server_review_mc_tests
             COMMAND minera_server_review_mc_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mf_tests
      src/backend/tests/test_server_review_mf.cpp)
    target_include_directories(minera_server_review_mf_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mf_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mf_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mf_tests minera_server)
    add_test(NAME minera_server_review_mf_tests
             COMMAND minera_server_review_mf_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mg_tests
      src/backend/tests/test_server_review_mg.cpp)
    target_include_directories(minera_server_review_mg_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mg_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mg_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mg_tests minera_server)
    add_test(NAME minera_server_review_mg_tests
             COMMAND minera_server_review_mg_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mh_tests
      src/backend/tests/test_server_review_mh.cpp)
    target_include_directories(minera_server_review_mh_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mh_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mh_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mh_tests minera_server)
    add_test(NAME minera_server_review_mh_tests
             COMMAND minera_server_review_mh_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mj_tests
      src/backend/tests/test_server_review_mj.cpp)
    target_include_directories(minera_server_review_mj_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mj_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mj_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mj_tests minera_server)
    add_test(NAME minera_server_review_mj_tests
             COMMAND minera_server_review_mj_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mk_tests
      src/backend/tests/test_server_review_mk.cpp)
    target_include_directories(minera_server_review_mk_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mk_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mk_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mk_tests minera_server)
    add_test(NAME minera_server_review_mk_tests
             COMMAND minera_server_review_mk_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mp_tests
      src/backend/tests/test_server_review_mp.cpp)
    target_include_directories(minera_server_review_mp_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mp_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mp_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mp_tests minera_server)
    add_test(NAME minera_server_review_mp_tests
             COMMAND minera_server_review_mp_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mo_tests
      src/backend/tests/test_server_review_mo.cpp)
    target_include_directories(minera_server_review_mo_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mo_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mo_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mo_tests minera_server)
    add_test(NAME minera_server_review_mo_tests
             COMMAND minera_server_review_mo_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_oh_tests
      src/backend/tests/test_server_review_oh.cpp)
    target_include_directories(minera_server_review_oh_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_oh_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_oh_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_oh_tests minera_server)
    add_test(NAME minera_server_review_oh_tests
             COMMAND minera_server_review_oh_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_oi_tests
      src/backend/tests/test_server_review_oi.cpp)
    target_include_directories(minera_server_review_oi_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_oi_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_oi_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_oi_tests minera_server)
    add_test(NAME minera_server_review_oi_tests
             COMMAND minera_server_review_oi_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pv_tests
      src/backend/tests/test_server_review_pv.cpp)
    target_include_directories(minera_server_review_pv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pv_tests minera_server)
    add_test(NAME minera_server_review_pv_tests
             COMMAND minera_server_review_pv_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_pw_tests
      src/backend/tests/test_server_review_pw.cpp)
    target_include_directories(minera_server_review_pw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_pw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_pw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_pw_tests minera_server)
    add_test(NAME minera_server_review_pw_tests
             COMMAND minera_server_review_pw_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_py_tests
      src/backend/tests/test_server_review_py.cpp)
    target_include_directories(minera_server_review_py_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_py_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_py_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_py_tests minera_server)
    add_test(NAME minera_server_review_py_tests
             COMMAND minera_server_review_py_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ok_tests
      src/backend/tests/test_server_review_ok.cpp)
    target_include_directories(minera_server_review_ok_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ok_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ok_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ok_tests minera_server)
    add_test(NAME minera_server_review_ok_tests
             COMMAND minera_server_review_ok_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ol_tests
      src/backend/tests/test_server_review_ol.cpp)
    target_include_directories(minera_server_review_ol_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ol_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ol_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ol_tests minera_server)
    add_test(NAME minera_server_review_ol_tests
             COMMAND minera_server_review_ol_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_om_tests
      src/backend/tests/test_server_review_om.cpp)
    target_include_directories(minera_server_review_om_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_om_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_om_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_om_tests minera_server)
    add_test(NAME minera_server_review_om_tests
             COMMAND minera_server_review_om_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_on_tests
      src/backend/tests/test_server_review_on.cpp)
    target_include_directories(minera_server_review_on_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_on_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_on_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_on_tests minera_server)
    add_test(NAME minera_server_review_on_tests
             COMMAND minera_server_review_on_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_oj_tests
      src/backend/tests/test_server_review_oj.cpp)
    target_include_directories(minera_server_review_oj_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_oj_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_oj_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_oj_tests minera_server)
    add_test(NAME minera_server_review_oj_tests
             COMMAND minera_server_review_oj_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_mn_tests
      src/backend/tests/test_server_review_mn.cpp)
    target_include_directories(minera_server_review_mn_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_mn_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_mn_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_mn_tests minera_server)
    add_test(NAME minera_server_review_mn_tests
             COMMAND minera_server_review_mn_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_lz_tests
      src/backend/tests/test_server_review_lz.cpp)
    target_include_directories(minera_server_review_lz_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_lz_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_lz_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_lz_tests minera_server)
    add_test(NAME minera_server_review_lz_tests
             COMMAND minera_server_review_lz_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kw_tests
      src/backend/tests/test_server_review_kw.cpp)
    target_include_directories(minera_server_review_kw_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kw_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kw_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kw_tests minera_server)
    add_test(NAME minera_server_review_kw_tests
             COMMAND minera_server_review_kw_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kv_tests
      src/backend/tests/test_server_review_kv.cpp)
    target_include_directories(minera_server_review_kv_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kv_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kv_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kv_tests minera_server)
    add_test(NAME minera_server_review_kv_tests
             COMMAND minera_server_review_kv_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kn_tests
      src/backend/tests/test_server_review_kn.cpp)
    target_include_directories(minera_server_review_kn_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kn_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kn_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kn_tests minera_server)
    add_test(NAME minera_server_review_kn_tests
             COMMAND minera_server_review_kn_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_ko_tests
      src/backend/tests/test_server_review_ko.cpp)
    target_include_directories(minera_server_review_ko_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_ko_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_ko_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_ko_tests minera_server)
    add_test(NAME minera_server_review_ko_tests
             COMMAND minera_server_review_ko_tests $<TARGET_FILE:minera_server>)
    add_executable(minera_server_review_kt_tests
      src/backend/tests/test_server_review_kt.cpp)
    target_include_directories(minera_server_review_kt_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_kt_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_kt_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_kt_tests minera_server)
    add_test(NAME minera_server_review_kt_tests
             COMMAND minera_server_review_kt_tests $<TARGET_FILE:minera_server>)
    # Round CW: rework, boundary activities and cycle time on upload frames.
    add_executable(minera_server_upload_frame_routes_tests
      src/backend/tests/test_server_upload_frame_routes.cpp)
    target_include_directories(minera_server_upload_frame_routes_tests PRIVATE third_party)
    target_link_libraries(minera_server_upload_frame_routes_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_upload_frame_routes_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_upload_frame_routes_tests minera_server)
    add_test(NAME minera_server_upload_frame_routes_tests
             COMMAND minera_server_upload_frame_routes_tests $<TARGET_FILE:minera_server>)
    # Round FS: upload footprints, Polars partial order, trace-based correlation keys.
    add_executable(minera_server_review_fs_tests
      src/backend/tests/test_server_review_fs.cpp)
    target_include_directories(minera_server_review_fs_tests PRIVATE third_party)
    target_link_libraries(minera_server_review_fs_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_review_fs_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_review_fs_tests minera_server)
    add_test(NAME minera_server_review_fs_tests
             COMMAND minera_server_review_fs_tests $<TARGET_FILE:minera_server>)
    # A long route whose client disconnects stops within a second.
    add_executable(minera_server_cancellation_tests
      src/backend/tests/test_server_cancellation.cpp)
    target_include_directories(minera_server_cancellation_tests PRIVATE third_party)
    target_link_libraries(minera_server_cancellation_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_cancellation_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_cancellation_tests minera_server)
    add_test(NAME minera_server_cancellation_tests
             COMMAND minera_server_cancellation_tests $<TARGET_FILE:minera_server>)
    # GET /api/mine-progress reports a running mine's stages to another
    # connection, and cancel-mine stops the work inside a long stage.
    add_executable(minera_server_mine_progress_tests
      src/backend/tests/test_server_mine_progress.cpp)
    target_include_directories(minera_server_mine_progress_tests PRIVATE third_party)
    target_link_libraries(minera_server_mine_progress_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_mine_progress_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_mine_progress_tests minera_server)
    add_test(NAME minera_server_mine_progress_tests
             COMMAND minera_server_mine_progress_tests $<TARGET_FILE:minera_server>)
    # A second server on a busy port exits with "port N is already in use"
    # instead of sharing the first server's connections.
    add_executable(minera_server_port_exclusive_tests
      src/backend/tests/test_server_port_exclusive.cpp)
    target_include_directories(minera_server_port_exclusive_tests PRIVATE third_party)
    target_link_libraries(minera_server_port_exclusive_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_port_exclusive_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_port_exclusive_tests minera_server)
    add_test(NAME minera_server_port_exclusive_tests
             COMMAND minera_server_port_exclusive_tests $<TARGET_FILE:minera_server>)
    # Round RU: the server finds the built app from any working directory, and
    # shows how to build it where there is none.
    add_executable(minera_server_app_folder_tests
      src/backend/tests/test_server_app_folder.cpp)
    target_include_directories(minera_server_app_folder_tests PRIVATE third_party src/backend/tools)
    target_link_libraries(minera_server_app_folder_tests PRIVATE Threads::Threads)
    target_compile_features(minera_server_app_folder_tests PRIVATE cxx_std_20)
    add_dependencies(minera_server_app_folder_tests minera_server)
    add_test(NAME minera_server_app_folder_tests
             COMMAND minera_server_app_folder_tests $<TARGET_FILE:minera_server>)
    # Review W2: GET /api/dfg and minera_dfg filter through the reference
    # port (algo.filtering.dfg.dfg_filtering); expected bodies are the
    # reference's results on the same logs and .dfg files.
    add_executable(minera_dfg_filter_route_tests
      src/backend/tests/test_dfg_filter_routes.cpp)
    target_include_directories(minera_dfg_filter_route_tests PRIVATE third_party)
    target_link_libraries(minera_dfg_filter_route_tests PRIVATE minera::core Threads::Threads)
    target_compile_features(minera_dfg_filter_route_tests PRIVATE cxx_std_20)
    target_compile_options(minera_dfg_filter_route_tests PRIVATE ${MINERA_TEST_OPTIONS})
    add_dependencies(minera_dfg_filter_route_tests minera_server minera_dfg)
    add_test(NAME minera_dfg_filter_route_tests
             COMMAND minera_dfg_filter_route_tests $<TARGET_FILE:minera_server>
                     $<TARGET_FILE:minera_dfg>)
  endif()
  # Recheck 61ebeee0 J2/J3: present empty resources are network nodes and
  # explicit empty profile selectors pick them (reference: edge ""->"" with
  # Review Ω and [7]; distinct_activities 2; interaction_two_resources 1).
  add_test(NAME minera_network_analysis_cli_empty_labels
           COMMAND minera_export "${MINERA_FIXTURES}/empty_resource_network.xes"
                   --network-analysis --network-analysis-include-performance true)
  set_tests_properties(minera_network_analysis_cli_empty_labels PROPERTIES
    PASS_REGULAR_EXPRESSION "\"edges\":\\[{\"source\":\"\",\"target\":\"\",\"activity\":\"Review Ω\",\"count\":1,\"performance\":\\[7\\]}\\]")
  add_test(NAME minera_resource_profiles_cli_empty_resource
           COMMAND minera_export "${MINERA_FIXTURES}/empty_resource_network.xes"
                   --resource-profiles --resource-profile-metric distinct_activities
                   --resource-profile-resource ""
                   --resource-profile-t1 2026-10-28T00:00:00Z --resource-profile-t2 2026-10-29T00:00:00Z)
  set_tests_properties(minera_resource_profiles_cli_empty_resource PROPERTIES
    PASS_REGULAR_EXPRESSION "\"rows\":\\[{\"resource\":\"\",\"activity\":\"\",\"resource2\":\"\",\"value\":2,")
  add_test(NAME minera_resource_profiles_cli_empty_resource_pair
           COMMAND minera_export "${MINERA_FIXTURES}/empty_resource_network.xes"
                   --resource-profiles --resource-profile-metric interaction_two_resources
                   --resource-profile-resource "" --resource-profile-resource2 ""
                   --resource-profile-t1 2026-10-28T00:00:00Z --resource-profile-t2 2026-10-29T00:00:00Z)
  set_tests_properties(minera_resource_profiles_cli_empty_resource_pair PROPERTIES
    PASS_REGULAR_EXPRESSION "\"rows\":\\[{\"resource\":\"\",\"activity\":\"\",\"resource2\":\"\",\"value\":1,")

  add_executable(minera_perspective_tests
    src/backend/tests/test_perspectives.cpp
  )
  target_link_libraries(minera_perspective_tests PRIVATE minera::core)
  target_compile_features(minera_perspective_tests PRIVATE cxx_std_20)
  target_compile_options(minera_perspective_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_perspective_tests COMMAND minera_perspective_tests)

  add_executable(minera_request_params_tests
    src/backend/tests/test_request_params.cpp
  )
  target_link_libraries(minera_request_params_tests PRIVATE minera::core)
  target_compile_features(minera_request_params_tests PRIVATE cxx_std_20)
  target_compile_options(minera_request_params_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_request_params_tests COMMAND minera_request_params_tests)

  add_executable(minera_powl_tests
    src/backend/tests/test_powl.cpp
  )
  target_link_libraries(minera_powl_tests PRIVATE minera::core)
  target_compile_features(minera_powl_tests PRIVATE cxx_std_20)
  target_compile_options(minera_powl_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_powl_tests COMMAND minera_powl_tests)

  add_executable(minera_powl_discovery_tests
    src/backend/tests/test_powl_discovery.cpp
  )
  target_link_libraries(minera_powl_discovery_tests PRIVATE minera::core)
  target_compile_features(minera_powl_discovery_tests PRIVATE cxx_std_20)
  target_compile_options(minera_powl_discovery_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_powl_discovery_tests COMMAND minera_powl_discovery_tests)

  add_executable(minera_powl_parity_contracts_tests
    src/backend/tests/test_powl_parity_contracts.cpp
  )
  target_link_libraries(minera_powl_parity_contracts_tests PRIVATE minera::core)
  target_include_directories(minera_powl_parity_contracts_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/backend
  )
  target_compile_features(minera_powl_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_powl_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_powl_parity_contracts_tests
           COMMAND minera_powl_parity_contracts_tests)

  add_executable(minera_powl_conversion_tests
    src/backend/tests/test_powl_conversion.cpp
  )
  target_link_libraries(minera_powl_conversion_tests PRIVATE minera::core)
  target_compile_features(minera_powl_conversion_tests PRIVATE cxx_std_20)
  target_compile_options(minera_powl_conversion_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_powl_conversion_tests COMMAND minera_powl_conversion_tests)

  add_executable(minera_log_skeleton_tests
    src/backend/tests/test_log_skeleton.cpp
  )
  target_link_libraries(minera_log_skeleton_tests PRIVATE minera::core)
  target_compile_features(minera_log_skeleton_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_skeleton_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_log_skeleton_tests COMMAND minera_log_skeleton_tests)

  add_executable(minera_log_to_target_tests
    src/backend/tests/test_log_to_target.cpp
  )
  target_link_libraries(minera_log_to_target_tests PRIVATE minera::core)
  target_compile_features(minera_log_to_target_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_to_target_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_to_target_tests COMMAND minera_log_to_target_tests)

  add_executable(minera_log_to_features_tests
    src/backend/tests/test_log_to_features.cpp
  )
  target_link_libraries(minera_log_to_features_tests PRIVATE minera::core)
  target_compile_features(minera_log_to_features_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_to_features_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_to_features_tests COMMAND minera_log_to_features_tests)

  add_executable(minera_log_util_tests src/backend/tests/test_log_util.cpp)
  target_link_libraries(minera_log_util_tests PRIVATE minera::core)
  target_compile_features(minera_log_util_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_util_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_util_tests COMMAND minera_log_util_tests)

  add_executable(minera_log_conversion_tests
    src/backend/tests/test_log_conversion.cpp
  )
  target_link_libraries(minera_log_conversion_tests PRIVATE minera::core)
  target_compile_features(minera_log_conversion_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_conversion_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_conversion_tests COMMAND minera_log_conversion_tests)

  add_executable(minera_label_splitting_tests
    src/backend/tests/test_label_splitting.cpp
  )
  target_link_libraries(minera_label_splitting_tests PRIVATE minera::core)
  target_compile_features(minera_label_splitting_tests PRIVATE cxx_std_20)
  target_compile_options(minera_label_splitting_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_label_splitting_tests COMMAND minera_label_splitting_tests)

  add_executable(minera_footprints_tests
    src/backend/tests/test_footprints.cpp
  )
  target_link_libraries(minera_footprints_tests PRIVATE minera::core)
  target_include_directories(minera_footprints_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/backend
  )
  target_compile_features(minera_footprints_tests PRIVATE cxx_std_20)
  target_compile_options(minera_footprints_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_footprints_tests COMMAND minera_footprints_tests)

  add_executable(minera_footprints_models_tests
    src/backend/tests/test_footprints_models.cpp
  )
  target_link_libraries(minera_footprints_models_tests PRIVATE minera::core)
  target_compile_features(minera_footprints_models_tests PRIVATE cxx_std_20)
  target_compile_options(minera_footprints_models_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_footprints_models_tests COMMAND minera_footprints_models_tests)

  add_executable(minera_footprints_discovery_parity_contracts_tests
    src/backend/tests/test_footprints_discovery_parity_contracts.cpp
  )
  target_link_libraries(minera_footprints_discovery_parity_contracts_tests PRIVATE minera::core)
  target_include_directories(minera_footprints_discovery_parity_contracts_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/backend
  )
  target_compile_features(minera_footprints_discovery_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_footprints_discovery_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_footprints_discovery_parity_contracts_tests
           COMMAND minera_footprints_discovery_parity_contracts_tests)

  add_executable(minera_footprints_conformance_parity_contracts_tests
    src/backend/tests/test_footprints_conformance_parity_contracts.cpp
  )
  target_link_libraries(minera_footprints_conformance_parity_contracts_tests PRIVATE minera::core)
  target_include_directories(minera_footprints_conformance_parity_contracts_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/backend
  )
  target_compile_features(minera_footprints_conformance_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_footprints_conformance_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_footprints_conformance_parity_contracts_tests
           COMMAND minera_footprints_conformance_parity_contracts_tests)

  add_executable(minera_declare_tests
    src/backend/tests/test_declare.cpp
  )
  target_link_libraries(minera_declare_tests PRIVATE minera::core)
  target_compile_features(minera_declare_tests PRIVATE cxx_std_20)
  target_compile_options(minera_declare_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_declare_tests COMMAND minera_declare_tests)

  add_executable(minera_declare_variants_tests
    src/backend/tests/test_declare_variants.cpp
  )
  target_link_libraries(minera_declare_variants_tests PRIVATE minera::core)
  target_compile_features(minera_declare_variants_tests PRIVATE cxx_std_20)
  target_compile_options(minera_declare_variants_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_declare_variants_tests COMMAND minera_declare_variants_tests)

  add_executable(minera_heuristic_variants_tests
    src/backend/tests/test_heuristic_variants.cpp
  )
  target_link_libraries(minera_heuristic_variants_tests PRIVATE minera::core)
  target_compile_features(minera_heuristic_variants_tests PRIVATE cxx_std_20)
  target_compile_options(minera_heuristic_variants_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_heuristic_variants_tests COMMAND minera_heuristic_variants_tests)

  add_executable(minera_dfg_variants_tests
    src/backend/tests/test_dfg_variants.cpp
  )
  target_link_libraries(minera_dfg_variants_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_variants_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_variants_tests PRIVATE ${MINERA_TEST_OPTIONS})

  add_test(NAME minera_dfg_variants_tests COMMAND minera_dfg_variants_tests)

  add_executable(minera_dfg_parity_contracts_tests
    src/backend/tests/test_dfg_parity_contracts.cpp
  )
  target_link_libraries(minera_dfg_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_parity_contracts_tests COMMAND minera_dfg_parity_contracts_tests)

  add_executable(minera_dfg_utils_tests
    src/backend/tests/test_dfg_utils.cpp
  )
  target_link_libraries(minera_dfg_utils_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_utils_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_utils_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_utils_tests COMMAND minera_dfg_utils_tests)

  add_executable(minera_dfg_dataframe_tests
    src/backend/tests/test_dfg_dataframe.cpp
  )
  target_link_libraries(minera_dfg_dataframe_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_dataframe_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_dataframe_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_dataframe_tests COMMAND minera_dfg_dataframe_tests)

  add_executable(minera_dfg_dataframe_json_tests
    src/backend/tests/test_dfg_dataframe_json.cpp
  )
  target_link_libraries(minera_dfg_dataframe_json_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_dataframe_json_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_dataframe_json_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_dataframe_json_tests
           COMMAND minera_dfg_dataframe_json_tests)

  add_executable(minera_dfg_playout_tests
    src/backend/tests/test_dfg_playout.cpp
  )
  target_link_libraries(minera_dfg_playout_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_playout_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_playout_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_playout_tests COMMAND minera_dfg_playout_tests)

  add_executable(minera_dfg_performance_playout_parity_tests
    src/backend/tests/test_dfg_performance_playout_parity.cpp
  )
  target_link_libraries(minera_dfg_performance_playout_parity_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_performance_playout_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_performance_playout_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_performance_playout_parity_tests COMMAND minera_dfg_performance_playout_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/dfg_performance_playout_bank.txt"
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/dfg_classic_playout_bank.txt")

  add_executable(minera_dfg_io_tests
    src/backend/tests/test_dfg_io.cpp
  )
  target_link_libraries(minera_dfg_io_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_io_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_io_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_io_tests COMMAND minera_dfg_io_tests)

  add_executable(minera_dfg_precision_tests src/backend/tests/test_dfg_precision.cpp)
  target_link_libraries(minera_dfg_precision_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_precision_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_precision_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_precision_tests COMMAND minera_dfg_precision_tests)

  add_executable(minera_temporal_behavioral_tests
    src/backend/tests/test_temporal_behavioral.cpp
  )
  target_link_libraries(minera_temporal_behavioral_tests PRIVATE minera::core)
  target_compile_features(minera_temporal_behavioral_tests PRIVATE cxx_std_20)
  target_compile_options(minera_temporal_behavioral_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_temporal_behavioral_tests COMMAND minera_temporal_behavioral_tests)

  add_executable(minera_temporal_profile_parity_contracts_tests
    src/backend/tests/test_temporal_profile_parity_contracts.cpp
  )
  target_link_libraries(minera_temporal_profile_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_temporal_profile_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_temporal_profile_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_temporal_profile_parity_contracts_tests
           COMMAND minera_temporal_profile_parity_contracts_tests)

  add_executable(minera_transition_system_parity_contracts_tests
    src/backend/tests/transition_system_parity_contracts.cpp
  )
  target_link_libraries(minera_transition_system_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_transition_system_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_transition_system_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_transition_system_parity_contracts_tests
           COMMAND minera_transition_system_parity_contracts_tests)

  add_executable(minera_minimum_self_distance_parity_contracts_tests
    src/backend/tests/minimum_self_distance_parity_contracts.cpp
  )
  target_link_libraries(minera_minimum_self_distance_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_minimum_self_distance_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_minimum_self_distance_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_minimum_self_distance_parity_contracts_tests
           COMMAND minera_minimum_self_distance_parity_contracts_tests)

  add_executable(minera_performance_spectrum_parity_contracts_tests
    src/backend/tests/test_performance_spectrum_parity_contracts.cpp
  )
  target_link_libraries(minera_performance_spectrum_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_performance_spectrum_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_performance_spectrum_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_performance_spectrum_parity_contracts_tests
           COMMAND minera_performance_spectrum_parity_contracts_tests)
  add_test(NAME minera_performance_spectrum_cli_missing_activity
           COMMAND minera_export "${MINERA_FIXTURES}/ab_two_cases.csv"
                   --spectrum A,Zeta)
  set_tests_properties(minera_performance_spectrum_cli_missing_activity PROPERTIES
    PASS_REGULAR_EXPRESSION "\"activities\": \\[\"A\", \"Zeta\"\\],[^}]*\"observations\": \\[\\]")

  add_executable(minera_sampling_tests
    src/backend/tests/test_sampling.cpp
  )
  target_link_libraries(minera_sampling_tests PRIVATE minera::core)
  target_compile_features(minera_sampling_tests PRIVATE cxx_std_20)
  target_compile_options(minera_sampling_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_sampling_tests COMMAND minera_sampling_tests)
  add_test(NAME minera_sampling_filters_cli_seeded_cases
           COMMAND minera_export "${MINERA_FIXTURES}/sampling_twelve_cases.csv"
                   --sample-cases 3 --sample-seed 0)
  set_tests_properties(minera_sampling_filters_cli_seeded_cases PROPERTIES
    PASS_REGULAR_EXPRESSION "\"trace_count\": 5,")

  add_executable(minera_bpmn_reference_parity_tests
    src/backend/tests/test_bpmn_reference_parity.cpp
  )
  target_link_libraries(minera_bpmn_reference_parity_tests PRIVATE minera::core)
  target_compile_features(minera_bpmn_reference_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_bpmn_reference_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_bpmn_reference_parity_tests COMMAND minera_bpmn_reference_parity_tests)

  add_executable(minera_batches_parity_contracts_tests
    src/backend/tests/test_batches_parity_contracts.cpp
  )
  target_link_libraries(minera_batches_parity_contracts_tests PRIVATE minera::core)
  target_include_directories(minera_batches_parity_contracts_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src/backend
  )
  target_compile_features(minera_batches_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_batches_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_batches_parity_contracts_tests
           COMMAND minera_batches_parity_contracts_tests)

  add_executable(minera_concept_drift_tests
    src/backend/tests/test_concept_drift.cpp
  )
  target_link_libraries(minera_concept_drift_tests PRIVATE minera::core)
  target_compile_features(minera_concept_drift_tests PRIVATE cxx_std_20)
  target_compile_options(minera_concept_drift_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_concept_drift_tests COMMAND minera_concept_drift_tests)

  add_executable(minera_bose_parity_contract_tests
    src/backend/tests/test_bose_parity_contracts.cpp
  )
  target_link_libraries(minera_bose_parity_contract_tests PRIVATE minera::core)
  target_compile_features(minera_bose_parity_contract_tests PRIVATE cxx_std_20)
  target_compile_options(minera_bose_parity_contract_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_bose_parity_contract_tests COMMAND minera_bose_parity_contract_tests)

  add_executable(minera_browser_history_tests
    src/backend/tests/test_browser_history.cpp
  )
  target_link_libraries(minera_browser_history_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_browser_history_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_browser_history_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_browser_history_tests PRIVATE cxx_std_20)
  target_compile_options(minera_browser_history_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_browser_history_tests COMMAND minera_browser_history_tests)

  # Round LM-C81: the rows of a database's views.
  add_executable(minera_sqlite_view_tests src/backend/tests/test_sqlite_view.cpp)
  target_link_libraries(minera_sqlite_view_tests PRIVATE minera::core)
  if(WIN32)
    target_link_libraries(minera_sqlite_view_tests PRIVATE winsqlite3)
  elseif(SQLite3_FOUND)
    target_link_libraries(minera_sqlite_view_tests PRIVATE SQLite::SQLite3)
  endif()
  target_compile_features(minera_sqlite_view_tests PRIVATE cxx_std_20)
  target_compile_options(minera_sqlite_view_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_sqlite_view_tests COMMAND minera_sqlite_view_tests)

  # Round LM-C82: a net of hundreds of steps does not hold the server for minutes.
  add_executable(minera_review_lm_c82_tests src/backend/tests/test_review_lm_c82.cpp)
  target_link_libraries(minera_review_lm_c82_tests PRIVATE minera::core)
  target_compile_features(minera_review_lm_c82_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lm_c82_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lm_c82_tests COMMAND minera_review_lm_c82_tests)

  # Round LM-C84: rows without a case or an activity are counted.
  add_executable(minera_review_lm_c84_tests src/backend/tests/test_review_lm_c84.cpp)
  target_link_libraries(minera_review_lm_c84_tests PRIVATE minera::core)
  target_compile_features(minera_review_lm_c84_tests PRIVATE cxx_std_20)
  target_compile_options(minera_review_lm_c84_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_review_lm_c84_tests COMMAND minera_review_lm_c84_tests)

  add_executable(minera_windows_event_log_tests
    src/backend/tests/test_windows_event_log.cpp
  )
  target_link_libraries(minera_windows_event_log_tests PRIVATE minera::core)
  target_compile_features(minera_windows_event_log_tests PRIVATE cxx_std_20)
  target_compile_options(minera_windows_event_log_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_windows_event_log_tests COMMAND minera_windows_event_log_tests)

  add_executable(minera_repository_history_tests
    src/backend/tests/test_repository_history.cpp
  )
  target_link_libraries(minera_repository_history_tests PRIVATE minera::core)
  target_compile_features(minera_repository_history_tests PRIVATE cxx_std_20)
  target_compile_options(minera_repository_history_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_repository_history_tests COMMAND minera_repository_history_tests)
  add_executable(minera_source_acquisition_tests src/backend/tests/test_source_acquisition.cpp)
  target_link_libraries(minera_source_acquisition_tests PRIVATE minera::core)
  target_compile_features(minera_source_acquisition_tests PRIVATE cxx_std_20)
  target_compile_options(minera_source_acquisition_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_source_acquisition_tests COMMAND minera_source_acquisition_tests)
  add_executable(minera_windows_event_source_tests src/backend/tests/test_windows_event_source.cpp)
  target_link_libraries(minera_windows_event_source_tests PRIVATE minera::core)
  target_compile_features(minera_windows_event_source_tests PRIVATE cxx_std_20)
  target_compile_options(minera_windows_event_source_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_windows_event_source_tests COMMAND minera_windows_event_source_tests)
  add_executable(minera_database_history_source_tests src/backend/tests/test_database_history_source.cpp)
  target_link_libraries(minera_database_history_source_tests PRIVATE minera::core)
  target_compile_features(minera_database_history_source_tests PRIVATE cxx_std_20)
  target_compile_options(minera_database_history_source_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_database_history_source_tests COMMAND minera_database_history_source_tests)
  add_executable(minera_outlook_source_tests src/backend/tests/test_outlook_source.cpp)
  target_link_libraries(minera_outlook_source_tests PRIVATE minera::core)
  target_compile_features(minera_outlook_source_tests PRIVATE cxx_std_20)
  target_compile_options(minera_outlook_source_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_outlook_source_tests COMMAND minera_outlook_source_tests)
  if(WIN32)
    add_executable(minera_outlook_workspace_fixture src/backend/tests/outlook_workspace_fixture.cpp)
    target_link_libraries(minera_outlook_workspace_fixture PRIVATE minera::core $<TARGET_PROPERTY:minera_server,LINK_LIBRARIES>)
    target_include_directories(minera_outlook_workspace_fixture PRIVATE $<TARGET_PROPERTY:minera_server,INCLUDE_DIRECTORIES>)
    target_compile_definitions(minera_outlook_workspace_fixture PRIVATE $<TARGET_PROPERTY:minera_server,COMPILE_DEFINITIONS>)
    target_compile_features(minera_outlook_workspace_fixture PRIVATE cxx_std_20)
    target_compile_options(minera_outlook_workspace_fixture PRIVATE ${MINERA_TEST_OPTIONS} $<TARGET_PROPERTY:minera_server,COMPILE_OPTIONS> $<$<CXX_COMPILER_ID:MSVC>:/bigobj>)
  endif()

  add_executable(minera_workflow_history_tests
    src/backend/tests/test_workflow_history.cpp
  )
  target_link_libraries(minera_workflow_history_tests PRIVATE minera::core)
  target_compile_features(minera_workflow_history_tests PRIVATE cxx_std_20)
  target_compile_options(minera_workflow_history_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_workflow_history_tests COMMAND minera_workflow_history_tests)

  add_executable(minera_enterprise_history_tests
    src/backend/tests/test_enterprise_history.cpp
  )
  target_link_libraries(minera_enterprise_history_tests PRIVATE minera::core)
  target_compile_features(minera_enterprise_history_tests PRIVATE cxx_std_20)
  target_compile_options(minera_enterprise_history_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_enterprise_history_tests COMMAND minera_enterprise_history_tests)

  add_executable(minera_communication_history_tests
    src/backend/tests/test_communication_history.cpp
  )
  target_link_libraries(minera_communication_history_tests PRIVATE minera::core)
  target_compile_features(minera_communication_history_tests PRIVATE cxx_std_20)
  target_compile_options(minera_communication_history_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_communication_history_tests COMMAND minera_communication_history_tests)

  add_executable(minera_alignment_variants_tests
    src/backend/tests/test_alignment_variants.cpp
  )
  target_link_libraries(minera_alignment_variants_tests PRIVATE minera::core)
  target_compile_features(minera_alignment_variants_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alignment_variants_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alignment_variants_tests COMMAND minera_alignment_variants_tests)

  add_executable(minera_process_tree_alignment_tests
    src/backend/tests/test_process_tree_alignment.cpp
  )
  target_link_libraries(minera_process_tree_alignment_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_alignment_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_alignment_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_alignment_tests COMMAND minera_process_tree_alignment_tests)

  add_executable(minera_process_tree_reduction_tests
    src/backend/tests/test_process_tree_reduction.cpp
  )
  target_link_libraries(minera_process_tree_reduction_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_reduction_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_reduction_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_reduction_tests COMMAND minera_process_tree_reduction_tests)

  add_executable(minera_precision_prefix_semantics_tests src/backend/tests/test_precision_prefix_semantics.cpp)
  target_link_libraries(minera_precision_prefix_semantics_tests PRIVATE minera::core)
  target_compile_features(minera_precision_prefix_semantics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_precision_prefix_semantics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_precision_prefix_semantics_tests COMMAND minera_precision_prefix_semantics_tests)
  add_executable(minera_tbr_precision_reference_repro_tests src/backend/tests/test_tbr_precision_reference_repros.cpp)
  target_link_libraries(minera_tbr_precision_reference_repro_tests PRIVATE minera::core)
  target_compile_features(minera_tbr_precision_reference_repro_tests PRIVATE cxx_std_20)
  target_compile_options(minera_tbr_precision_reference_repro_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_tbr_precision_reference_repro_tests COMMAND minera_tbr_precision_reference_repro_tests)
  add_executable(minera_token_precision_scaling_tests src/backend/tests/test_token_precision_scaling.cpp)
  target_link_libraries(minera_token_precision_scaling_tests PRIVATE minera::core)
  target_compile_features(minera_token_precision_scaling_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_precision_scaling_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_precision_scaling_tests COMMAND minera_token_precision_scaling_tests)
  set_tests_properties(minera_token_precision_scaling_tests PROPERTIES TIMEOUT 300)
  add_executable(minera_mining_fast_path_equivalence_tests src/backend/tests/test_mining_fast_path_equivalence.cpp)
  target_link_libraries(minera_mining_fast_path_equivalence_tests PRIVATE minera::core)
  target_compile_features(minera_mining_fast_path_equivalence_tests PRIVATE cxx_std_20)
  target_compile_options(minera_mining_fast_path_equivalence_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_mining_fast_path_equivalence_tests COMMAND minera_mining_fast_path_equivalence_tests)
  set_tests_properties(minera_mining_fast_path_equivalence_tests PROPERTIES TIMEOUT 600)
  add_executable(minera_token_integer_fast_path_tests src/backend/tests/test_token_integer_fast_path.cpp)
  target_link_libraries(minera_token_integer_fast_path_tests PRIVATE minera::core)
  target_compile_features(minera_token_integer_fast_path_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_integer_fast_path_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_integer_fast_path_tests COMMAND minera_token_integer_fast_path_tests)
  add_executable(minera_mining_fast_path_scaling_tests src/backend/tests/test_mining_fast_path_scaling.cpp)
  target_link_libraries(minera_mining_fast_path_scaling_tests PRIVATE minera::core)
  target_compile_features(minera_mining_fast_path_scaling_tests PRIVATE cxx_std_20)
  target_compile_options(minera_mining_fast_path_scaling_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_mining_fast_path_scaling_tests COMMAND minera_mining_fast_path_scaling_tests)
  set_tests_properties(minera_mining_fast_path_scaling_tests PROPERTIES TIMEOUT 900)

  add_executable(minera_zone_database_tests src/backend/tests/test_zone_database.cpp)
  target_link_libraries(minera_zone_database_tests PRIVATE minera::core)
  target_compile_features(minera_zone_database_tests PRIVATE cxx_std_20)
  target_compile_options(minera_zone_database_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_zone_database_tests COMMAND minera_zone_database_tests)

  add_executable(minera_petri_net_conversion_tests
    src/backend/tests/test_petri_net_conversion.cpp
  )
  target_link_libraries(minera_petri_net_conversion_tests PRIVATE minera::core)
  target_compile_features(minera_petri_net_conversion_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_net_conversion_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_net_conversion_tests COMMAND minera_petri_net_conversion_tests)

  add_executable(minera_petri_net_reduction_tests
    src/backend/tests/test_petri_net_reduction.cpp
  )
  target_link_libraries(minera_petri_net_reduction_tests PRIVATE minera::core)
  target_compile_features(minera_petri_net_reduction_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_net_reduction_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_net_reduction_tests COMMAND minera_petri_net_reduction_tests)

  add_executable(minera_dfg_alignment_tests
    src/backend/tests/test_dfg_alignment.cpp
  )
  target_link_libraries(minera_dfg_alignment_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_alignment_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_alignment_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_alignment_tests COMMAND minera_dfg_alignment_tests)

  # Line-oriented driver for the public/native DFG parity audit script.
  add_executable(minera_dfg_alignment_probe
    src/backend/tests/dfg_alignment_probe.cpp
  )
  target_link_libraries(minera_dfg_alignment_probe PRIVATE minera::core)
  target_compile_features(minera_dfg_alignment_probe PRIVATE cxx_std_20)

  add_executable(minera_alpha_result_json_tests src/backend/tests/test_alpha_result_json.cpp)
  target_link_libraries(minera_alpha_result_json_tests PRIVATE minera::core)
  target_compile_features(minera_alpha_result_json_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alpha_result_json_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alpha_result_json_tests COMMAND minera_alpha_result_json_tests)

  add_executable(minera_edit_distance_alignment_tests
    src/backend/tests/test_edit_distance_alignment.cpp
  )
  target_link_libraries(minera_edit_distance_alignment_tests PRIVATE minera::core)
  target_compile_features(minera_edit_distance_alignment_tests PRIVATE cxx_std_20)
  target_compile_options(minera_edit_distance_alignment_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_edit_distance_alignment_tests COMMAND minera_edit_distance_alignment_tests)

  add_executable(minera_decomposed_alignment_tests
    src/backend/tests/test_decomposed_alignment.cpp
  )
  target_link_libraries(minera_decomposed_alignment_tests PRIVATE minera::core)
  target_compile_features(minera_decomposed_alignment_tests PRIVATE cxx_std_20)
  target_compile_options(minera_decomposed_alignment_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_decomposed_alignment_tests COMMAND minera_decomposed_alignment_tests)

  add_executable(minera_petri_anti_multi_alignment_tests
    src/backend/tests/test_petri_anti_multi_alignment.cpp
  )
  target_link_libraries(minera_petri_anti_multi_alignment_tests PRIVATE minera::core)
  target_compile_features(minera_petri_anti_multi_alignment_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_anti_multi_alignment_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_anti_multi_alignment_tests COMMAND minera_petri_anti_multi_alignment_tests)

  add_executable(minera_evaluation_tests
    src/backend/tests/test_evaluation.cpp
  )
  target_link_libraries(minera_evaluation_tests PRIVATE minera::core)
  target_compile_features(minera_evaluation_tests PRIVATE cxx_std_20)
  target_compile_options(minera_evaluation_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_evaluation_tests COMMAND minera_evaluation_tests)
  add_executable(minera_evaluation_quality_regression_tests
    src/backend/tests/test_evaluation_quality_regressions.cpp
  )
  target_link_libraries(minera_evaluation_quality_regression_tests PRIVATE minera::core)
  target_compile_features(minera_evaluation_quality_regression_tests PRIVATE cxx_std_20)
  target_compile_options(minera_evaluation_quality_regression_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_evaluation_quality_regression_tests
           COMMAND minera_evaluation_quality_regression_tests
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/quality_reference"
                   $<TARGET_FILE:minera_export>)

  add_executable(minera_evaluation_parity_contracts_tests
    src/backend/tests/test_evaluation_parity_contracts.cpp
  )
  target_link_libraries(minera_evaluation_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_evaluation_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_evaluation_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_evaluation_parity_contracts_tests
           COMMAND minera_evaluation_parity_contracts_tests)

  add_executable(minera_evaluation_reference_equivalence_tests
    src/backend/tests/test_evaluation_reference_equivalence.cpp
  )
  target_link_libraries(minera_evaluation_reference_equivalence_tests PRIVATE minera::core)
  target_compile_features(minera_evaluation_reference_equivalence_tests PRIVATE cxx_std_20)
  target_compile_options(minera_evaluation_reference_equivalence_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_evaluation_reference_equivalence_tests
           COMMAND minera_evaluation_reference_equivalence_tests)

  add_executable(minera_token_replay_arc_order_parity_tests
    src/backend/tests/test_token_replay_arc_order_parity.cpp
  )
  target_link_libraries(minera_token_replay_arc_order_parity_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_arc_order_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_arc_order_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_arc_order_parity_tests
           COMMAND minera_token_replay_arc_order_parity_tests)

  add_executable(minera_dfg_alignment_dispatcher_parity_tests
    src/backend/tests/test_dfg_alignment_dispatcher_parity.cpp
  )
  target_link_libraries(minera_dfg_alignment_dispatcher_parity_tests PRIVATE minera::core)
  target_compile_features(minera_dfg_alignment_dispatcher_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_dfg_alignment_dispatcher_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_dfg_alignment_dispatcher_parity_tests
           COMMAND minera_dfg_alignment_dispatcher_parity_tests)

  add_executable(minera_alignment_log_enrichment_parity_tests
    src/backend/tests/test_alignment_log_enrichment_parity.cpp
  )
  target_link_libraries(minera_alignment_log_enrichment_parity_tests PRIVATE minera::core)
  target_compile_features(minera_alignment_log_enrichment_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_alignment_log_enrichment_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_alignment_log_enrichment_parity_tests
           COMMAND minera_alignment_log_enrichment_parity_tests)

  add_executable(minera_petri_alignment_dispatcher_parity_tests
    src/backend/tests/test_petri_alignment_dispatcher_parity.cpp
  )
  target_link_libraries(minera_petri_alignment_dispatcher_parity_tests PRIVATE minera::core)
  target_compile_features(minera_petri_alignment_dispatcher_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_alignment_dispatcher_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_alignment_dispatcher_parity_tests
           COMMAND minera_petri_alignment_dispatcher_parity_tests)

  add_executable(minera_token_replay_pltr_parity_tests
    src/backend/tests/test_token_replay_pltr_parity.cpp
  )
  target_link_libraries(minera_token_replay_pltr_parity_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_pltr_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_pltr_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_pltr_parity_tests
           COMMAND minera_token_replay_pltr_parity_tests)

  add_executable(minera_token_replay_root_cause_parity_tests
    src/backend/tests/test_token_replay_root_cause_parity.cpp
  )
  target_link_libraries(minera_token_replay_root_cause_parity_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_root_cause_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_root_cause_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_root_cause_parity_tests
           COMMAND minera_token_replay_root_cause_parity_tests)

  add_executable(minera_token_replay_dispatcher_parity_tests
    src/backend/tests/test_token_replay_dispatcher_parity.cpp
  )
  target_link_libraries(minera_token_replay_dispatcher_parity_tests PRIVATE minera::core)
  target_compile_features(minera_token_replay_dispatcher_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_token_replay_dispatcher_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_token_replay_dispatcher_parity_tests
           COMMAND minera_token_replay_dispatcher_parity_tests)

  add_executable(minera_heuristics_plusplus_parity_tests
    src/backend/tests/test_heuristics_plusplus_parity.cpp
  )
  target_link_libraries(minera_heuristics_plusplus_parity_tests PRIVATE minera::core)
  target_compile_features(minera_heuristics_plusplus_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_heuristics_plusplus_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_heuristics_plusplus_parity_tests
           COMMAND minera_heuristics_plusplus_parity_tests)

  add_executable(minera_ocel_graphs_parity_tests
    src/backend/tests/test_ocel_graphs_parity.cpp
  )
  target_link_libraries(minera_ocel_graphs_parity_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_graphs_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_graphs_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_graphs_parity_tests
           COMMAND minera_ocel_graphs_parity_tests)

  add_executable(minera_ocel_nets_parity_tests
    src/backend/tests/test_ocel_nets_parity.cpp
  )
  target_link_libraries(minera_ocel_nets_parity_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_nets_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_nets_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_nets_parity_tests
           COMMAND minera_ocel_nets_parity_tests)

  add_executable(minera_ocel_links_parity_tests
    src/backend/tests/test_ocel_links_parity.cpp
  )
  target_link_libraries(minera_ocel_links_parity_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_links_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_links_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_links_parity_tests
           COMMAND minera_ocel_links_parity_tests)

  add_executable(minera_extended_cardoso_module_tests
    src/backend/tests/test_extended_cardoso_module.cpp
  )
  target_link_libraries(minera_extended_cardoso_module_tests PRIVATE minera::core)
  target_compile_features(minera_extended_cardoso_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_extended_cardoso_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_extended_cardoso_module_tests
           COMMAND minera_extended_cardoso_module_tests)

  add_executable(minera_petri_analysis_tests
    src/backend/tests/test_petri_analysis.cpp
  )
  target_link_libraries(minera_petri_analysis_tests PRIVATE minera::core)
  target_compile_features(minera_petri_analysis_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_analysis_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_analysis_tests COMMAND minera_petri_analysis_tests)

  add_executable(minera_analysis_parity_contracts_tests
    src/backend/tests/test_analysis_parity_contracts.cpp
  )
  target_link_libraries(minera_analysis_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_analysis_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_analysis_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_analysis_parity_contracts_tests COMMAND minera_analysis_parity_contracts_tests)

  add_executable(minera_organizational_parity_contracts_tests
    src/backend/tests/test_organizational_parity_contracts.cpp
  )
  target_link_libraries(minera_organizational_parity_contracts_tests PRIVATE minera::core)
  target_compile_features(minera_organizational_parity_contracts_tests PRIVATE cxx_std_20)
  target_compile_options(minera_organizational_parity_contracts_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_organizational_parity_contracts_tests COMMAND minera_organizational_parity_contracts_tests)

  add_executable(minera_petri_extended_arcs_tests
    src/backend/tests/test_petri_extended_arcs.cpp
  )
  target_link_libraries(minera_petri_extended_arcs_tests PRIVATE minera::core)
  target_compile_features(minera_petri_extended_arcs_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_extended_arcs_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_extended_arcs_tests COMMAND minera_petri_extended_arcs_tests)

  add_executable(minera_petri_usage_comparison_tests
    src/backend/tests/test_petri_usage_comparison.cpp
  )
  target_link_libraries(minera_petri_usage_comparison_tests PRIVATE minera::core)
  target_compile_features(minera_petri_usage_comparison_tests PRIVATE cxx_std_20)
  target_compile_options(minera_petri_usage_comparison_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_petri_usage_comparison_tests COMMAND minera_petri_usage_comparison_tests)

  add_executable(minera_trie_tests
    src/backend/tests/test_trie.cpp
  )
  target_link_libraries(minera_trie_tests PRIVATE minera::core)
  target_compile_features(minera_trie_tests PRIVATE cxx_std_20)
  target_compile_options(minera_trie_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_trie_tests COMMAND minera_trie_tests)

  add_executable(minera_trie_conversion_tests
    src/backend/tests/test_trie_conversion.cpp
  )
  target_link_libraries(minera_trie_conversion_tests PRIVATE minera::core)
  target_compile_features(minera_trie_conversion_tests PRIVATE cxx_std_20)
  target_compile_options(minera_trie_conversion_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_trie_conversion_tests COMMAND minera_trie_conversion_tests)

  add_executable(minera_interval_tree_tests
    src/backend/tests/test_interval_tree.cpp
  )
  target_link_libraries(minera_interval_tree_tests PRIVATE minera::core)
  target_compile_features(minera_interval_tree_tests PRIVATE cxx_std_20)
  target_compile_options(minera_interval_tree_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_interval_tree_tests COMMAND minera_interval_tree_tests)

  add_executable(minera_case_relations_tests
    src/backend/tests/test_case_relations.cpp
  )
  target_link_libraries(minera_case_relations_tests PRIVATE minera::core)
  target_compile_features(minera_case_relations_tests PRIVATE cxx_std_20)
  target_compile_options(minera_case_relations_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    # The generated public dtype matrix contains hundreds of independent cases.
    target_compile_options(minera_case_relations_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_case_relations_tests COMMAND minera_case_relations_tests)

  add_executable(minera_case_relations_parity_tests
    src/backend/tests/test_case_relations_parity.cpp
  )
  target_link_libraries(minera_case_relations_parity_tests PRIVATE minera::core)
  target_compile_features(minera_case_relations_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_case_relations_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  if(MSVC)
    target_compile_options(minera_case_relations_parity_tests PRIVATE /bigobj)
  endif()
  add_test(NAME minera_case_relations_parity_tests COMMAND minera_case_relations_parity_tests)

  add_executable(minera_label_splitting_parity_tests
    src/backend/tests/test_label_splitting_parity.cpp
  )
  target_link_libraries(minera_label_splitting_parity_tests PRIVATE minera::core)
  target_compile_features(minera_label_splitting_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_label_splitting_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_label_splitting_parity_tests COMMAND minera_label_splitting_parity_tests)

  add_executable(minera_llm_injection_parity_tests
    src/backend/tests/test_llm_injection_parity.cpp
  )
  target_link_libraries(minera_llm_injection_parity_tests PRIVATE minera::core)
  target_compile_features(minera_llm_injection_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_injection_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_injection_parity_tests COMMAND minera_llm_injection_parity_tests)

  add_executable(minera_trace_attribute_clustering_parity_tests
    src/backend/tests/test_trace_attribute_clustering_parity.cpp
  )
  target_link_libraries(minera_trace_attribute_clustering_parity_tests PRIVATE minera::core)
  target_compile_features(minera_trace_attribute_clustering_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_trace_attribute_clustering_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_trace_attribute_clustering_parity_tests COMMAND minera_trace_attribute_clustering_parity_tests)

  add_executable(minera_decision_mining_parity_tests
    src/backend/tests/test_decision_mining_parity.cpp
  )
  target_link_libraries(minera_decision_mining_parity_tests PRIVATE minera::core)
  target_compile_features(minera_decision_mining_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_decision_mining_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_decision_mining_parity_tests COMMAND minera_decision_mining_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/decision_mining_bank.txt")

  add_executable(minera_log_to_features_parity_tests
    src/backend/tests/test_log_to_features_parity.cpp
  )
  target_link_libraries(minera_log_to_features_parity_tests PRIVATE minera::core)
  target_compile_features(minera_log_to_features_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_to_features_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_to_features_parity_tests COMMAND minera_log_to_features_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/log_to_features_bank.txt")

  add_executable(minera_profile_clustering_parity_tests
    src/backend/tests/test_profile_clustering_parity.cpp
  )
  target_link_libraries(minera_profile_clustering_parity_tests PRIVATE minera::core)
  target_compile_features(minera_profile_clustering_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_profile_clustering_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_profile_clustering_parity_tests COMMAND minera_profile_clustering_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/profile_clustering_bank.txt")

  add_executable(minera_log_filter_bank_parity_tests
    src/backend/tests/test_log_filter_bank_parity.cpp
  )
  target_link_libraries(minera_log_filter_bank_parity_tests PRIVATE minera::core)
  target_compile_features(minera_log_filter_bank_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_filter_bank_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_filter_bank_parity_tests COMMAND minera_log_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/log-filter-domain-bank.json.gz")
  set_tests_properties(minera_log_filter_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_llm_abstractions_parity_tests
    src/backend/tests/test_llm_abstractions_parity.cpp
  )
  target_link_libraries(minera_llm_abstractions_parity_tests PRIVATE minera::core)
  target_compile_features(minera_llm_abstractions_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_abstractions_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_abstractions_parity_tests COMMAND minera_llm_abstractions_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/llm_abstractions_bank.txt")

  add_executable(minera_llm_ocel_abstractions_parity_tests
    src/backend/tests/test_llm_ocel_abstractions_parity.cpp
  )
  target_link_libraries(minera_llm_ocel_abstractions_parity_tests PRIVATE minera::core)
  target_compile_features(minera_llm_ocel_abstractions_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_ocel_abstractions_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_ocel_abstractions_parity_tests COMMAND minera_llm_ocel_abstractions_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/llm_ocel_abstractions_bank.txt")

  add_executable(minera_filtering_common_bank_parity_tests
    src/backend/tests/test_filtering_common_bank_parity.cpp
  )
  target_link_libraries(minera_filtering_common_bank_parity_tests PRIVATE minera::core)
  target_compile_features(minera_filtering_common_bank_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_filtering_common_bank_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_filtering_common_bank_parity_tests COMMAND minera_filtering_common_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/filtering-common-bank.json.gz")
  set_tests_properties(minera_filtering_common_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_monte_carlo_numpy_parity_tests
    src/backend/tests/test_monte_carlo_numpy_parity.cpp
  )
  target_link_libraries(minera_monte_carlo_numpy_parity_tests PRIVATE minera::core)
  target_compile_features(minera_monte_carlo_numpy_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_monte_carlo_numpy_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_monte_carlo_numpy_parity_tests COMMAND minera_monte_carlo_numpy_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/monte_carlo_numpy_bank.txt")
  add_test(NAME minera_monte_carlo_empty_case_parity_tests COMMAND minera_monte_carlo_numpy_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/monte_carlo_empty_case_bank.txt" 360)

  add_executable(minera_pandas_sequence_filter_bank_parity_tests
    src/backend/tests/test_pandas_sequence_filter_bank_parity.cpp
  )
  target_link_libraries(minera_pandas_sequence_filter_bank_parity_tests PRIVATE minera::core)
  target_compile_features(minera_pandas_sequence_filter_bank_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pandas_sequence_filter_bank_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pandas_sequence_filter_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CA: the same replay on typed key columns (categorical, nullable,
  # boolean, string[python] cases and activities).
  add_test(NAME minera_pandas_sequence_filter_typed_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-typed-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_typed_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CB: datetime64 (naive s/ms/us/ns and aware) case and activity columns.
  add_test(NAME minera_pandas_sequence_filter_cb_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-cb-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_cb_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CC: datetime64 keys in s/ms/us/ns, Kolkata and New York zones,
  # epoch instants, object Timestamps, datetime activity arguments.
  add_test(NAME minera_pandas_sequence_filter_cc_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-cc-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_cc_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CL: dicts, lists holding dicts and dicts next to other values as
  # column keys, activity values and parameters (pandas sequence CK domain).
  add_test(NAME minera_pandas_sequence_filter_ck_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-ck-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CP: fresh CK seeds (2026111583, 2026111593): pd.NA activities
  # against a dict in activity_split, masked NA activities added to a
  # pandas string case column in the consecutive grouping.
  add_test(NAME minera_pandas_sequence_filter_cp_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-cp-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_cp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CS: a fresh CK seed (2026111680): str.join of a pattern item that
  # is not iterable.
  add_test(NAME minera_pandas_sequence_filter_cs_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-cs-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_cs_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CX: a fresh CK seed (2026112110 case 85): the trace filter fails on
  # an admitted trace that is not iterable.
  add_test(NAME minera_pandas_sequence_filter_cx_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-cx-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_cx_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CZ: a fresh CK seed (2026112322 case 339): on a datetime64
  # activity column the kept end activities convert to datetimes only when
  # one of them is a datetime, so a None alone matches no NaT boundary.
  add_test(NAME minera_pandas_sequence_filter_cz_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-cz-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_cz_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_pandas_sequence_filter_da_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-da-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_da_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_pandas_sequence_filter_dc_set_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-dc-set-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_dc_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DX: list case keys (columns, arrays, mappings, callables, nested
  # lists, empty keys) in every pandas sequence filter.
  add_test(NAME minera_pandas_sequence_filter_dx_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-dx-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_dx_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DZ: consecutive grouping with a list case key (df[key] + df[act]
  # alignment, union order, reindex dtypes, column-wise and blockwise adds).
  add_test(NAME minera_pandas_sequence_filter_dz_bank_parity_tests COMMAND minera_pandas_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-sequence-filter-dz-bank.json.gz")
  set_tests_properties(minera_pandas_sequence_filter_dz_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_polars_sequence_filter_bank_parity_tests
    src/backend/tests/test_polars_sequence_filter_bank_parity.cpp
  )
  target_link_libraries(minera_polars_sequence_filter_bank_parity_tests PRIVATE minera::core)
  target_compile_features(minera_polars_sequence_filter_bank_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_polars_sequence_filter_bank_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_polars_sequence_filter_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CA: Categorical/Enum activities and cases, UInt8/Boolean/Float64 cases.
  add_test(NAME minera_polars_sequence_filter_typed_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-typed-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_typed_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CB: Int64/UInt8, Date and Datetime (us/ns/ms, naive/UTC/Berlin) activities.
  add_test(NAME minera_polars_sequence_filter_cb_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cb-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cb_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CC: temporal and narrow numeric activity columns with Python
  # datetime, date, int, float and bool activity arguments.
  add_test(NAME minera_polars_sequence_filter_cc_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cc-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cc_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CH: Float32 and Float64 activities with odd values (1e-5, 1e-7,
  # 1e16, -0.0, NaN, infinities, subnormals) whose String casts differ from
  # Python's repr.
  add_test(NAME minera_polars_sequence_filter_ch_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-ch-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_ch_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CJ: dict activity values (a dict in place of the value, among the
  # items, nested in a list) in the value calls of the sequence filters.
  add_test(NAME minera_polars_sequence_filter_cj_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cj-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cj_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CL: Categorical/Enum activities, dicts and lists of dicts as case and
  # activity keys, dict and list MIN_OCCURRENCES (CK domain, seed 2026111532).
  # Round CN: lists holding dicts as case keys and dict timestamp keys in
  # the timestamp grouping. Round CP: the whole bank again (the 9 calls
  # carried from CN, lists holding dicts as case keys, pass).
  add_test(NAME minera_polars_sequence_filter_ck_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-ck-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CM: a fresh CK seed (2026111551; round CP restores the 17 calls
  # carried from CM: lists of dicts as case keys, dict timestamp keys in the
  # timestamp grouping) and a fresh CJ seed (2026111555): empty-dict trace
  # items, struct patterns over all-null slices, an activity key selecting
  # no column in ends_with, non-str subcase separators.
  add_test(NAME minera_polars_sequence_filter_cm_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cm-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cm_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CN: a fresh CK seed (2026111561; round CP restores the 5 calls
  # carried from CN): list and dict keys of the timestamp grouping, list
  # separators, PyO3's message for a None item in a pl.col list.
  add_test(NAME minera_polars_sequence_filter_cn_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cn-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cn_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CP: list and tuple case keys (polars_sequence_filter_cp_domain.py,
  # seed 2026111600: one list literal in the sort, items as keys in the
  # group_by and joins, literal-only keys as SELECT plans, one- and zero-row
  # cuts), and fresh CK (2026111581, 2026111591) and CH (2026111599) seeds;
  # one rework join of the CH seed keeps rows in no fixed order.
  add_test(NAME minera_polars_sequence_filter_cp_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cp-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_cp_fresh_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cp-fresh-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cp_fresh_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CQ: activity keys naming several columns (probes cq/q1-q3 and
  # cp/k6): the repeated aggregation alias, the expanded is_in predicate,
  # the duplicate split flag and the grouping selector counts.
  add_test(NAME minera_polars_sequence_filter_cq_probe_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cq-probe-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cq_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CR: a fresh CK seed (2026111636): struct prefixes cast to String
  # (null when the first field is null).
  add_test(NAME minera_polars_sequence_filter_cr_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cr-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cr_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CS: a fresh CK seed (2026111676); rework.apply of case 285 keeps
  # both row orders the reference's equal-size inner join gave.
  add_test(NAME minera_polars_sequence_filter_cs_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cs-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cs_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CT: fresh CP seeds (2026111700 case 466: the consecutive grouping
  # with an empty activity key against two case names; 2026111712 case 411:
  # one-row frames whose NaN case key matches nothing in a one-row join) and
  # probes s1 (key counts of 0, 1, 2 and 3 names) and s2 (one-row NaN joins
  # across the sequence filters).
  add_test(NAME minera_polars_sequence_filter_ct_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-ct-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_ct_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_cu_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cu-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cu_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CZ: a fresh CP seed (2026112312 case 950): activity_split's
  # resolved plan shows a scalar split activity imploded and cast to the
  # column's supertype.
  add_test(NAME minera_polars_sequence_filter_cz_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-cz-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_cz_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_da_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-da-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_da_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_db_set_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-db-set-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_db_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_db_set_cp_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-db-set-cp-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_db_set_cp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_dc_set_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dc-set-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dc_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DD: sets in the CH sequence domain (probe set-plseqch-4).
  add_test(NAME minera_polars_sequence_filter_dd_set_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dd-set-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dd_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DF: seed-7 set probes of the CP, CK and CJ sequence domains.
  add_test(NAME minera_polars_sequence_filter_df_set_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-df-set-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_df_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DH: Python ints past Int64 in the sequence filters (big-int probes
  # of the CH, CJ, CK and CP sequence domains, seed 1, less 161 carried calls).
  add_test(NAME minera_polars_sequence_filter_dh_big_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dh-big-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dh_big_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DI: the 161 big-int calls DH carried and int, float and bool keys
  # (probes scal-plseq{cp,ck,cj,ch}-1, less 122 carried calls).
  add_test(NAME minera_polars_sequence_filter_di_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-di-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_di_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DJ: the 113 scalar-key calls DI carried (datetime, None and NaN
  # case keys) and None/NaN/datetime case-key probes dj-plseq{cp,ck,cj,ch}-1.
  add_test(NAME minera_polars_sequence_filter_dj_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dj-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dj_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DK: the sequence filters on frames with their own `literal` column
  # (probes slit1-slit4 over the CK/CJ/CP scalar and CK None/NaN/datetime
  # domains).
  add_test(NAME minera_polars_sequence_filter_dk_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dk-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dk_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DM: every Polars sequence filter on eager DataFrames (cases marked
  # "eager"; probes q1b-q8 over the base, CP, CK, CJ, CH, typed, CB and CC
  # domains and the eager set/scalar/big-int/None probes).
  add_test(NAME minera_polars_sequence_filter_dm_eager_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dm-eager-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dm_eager_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DN: the Polars sequence filters on eager frames with their own
  # `literal` column and on frames of no row or one row (eager and lazy).
  add_test(NAME minera_polars_sequence_filter_dn_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dn-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dn_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DO: the variant filters' v1 shapes (literal, list, None and dict
  # case keys, dict activity keys, get_variants_df), str/dict/set/tuple
  # arguments Python iterates, scalar activities in activity_split, and
  # eager probes over the set, big-int and scalar domains on frames with a
  # `literal` column.
  add_test(NAME minera_polars_sequence_filter_do_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-do-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_do_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_sequence_filter_dp_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dp-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DQ: dicts with keys that are no str as case, activity and
  # timestamp keys in the sequence filters (eager and lazy; probe tq2).
  add_test(NAME minera_polars_sequence_filter_dq_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dq-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dq_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DX: list case keys holding dicts whose keys are no str (Polars
  # converts the whole list first; probe p1).
  add_test(NAME minera_polars_sequence_filter_dx_bank_parity_tests COMMAND minera_polars_sequence_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-sequence-filter-dx-bank.json.gz")
  set_tests_properties(minera_polars_sequence_filter_dx_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_polars_filter_bank_parity_tests
    src/backend/tests/test_polars_filter_bank_parity.cpp
  )
  target_link_libraries(minera_polars_filter_bank_parity_tests PRIVATE minera::core)
  target_compile_features(minera_polars_filter_bank_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_polars_filter_bank_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_polars_filter_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-bank.json.gz")
  set_tests_properties(minera_polars_filter_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CD: typed case and activity columns (Categorical, Enum, narrow
  # integers, Float32, Date, Datetime) with typed activity arguments.
  add_test(NAME minera_polars_filter_cc_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cc-bank.json.gz")
  set_tests_properties(minera_polars_filter_cc_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CE: Boolean and Null activity columns, edge arguments (ints past
  # 2**53 and the Int64 range, NaN, infinities, -0.0, datetimes before
  # 1970) and numeric filters on the activity column.
  add_test(NAME minera_polars_filter_ce_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-ce-bank.json.gz")
  set_tests_properties(minera_polars_filter_ce_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CF: scalar values and odd bounds in the attribute, numeric,
  # between, timeframe and paths filters (dicts, tuples, None, typed
  # anchors, lists as bounds, missing case keys).
  add_test(NAME minera_polars_filter_cf_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cf-bank.json.gz")
  set_tests_properties(minera_polars_filter_cf_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CG: dict (struct) values of the timeframe filter on every column,
  # list and str bounds of the case filters and str bounds of the paths
  # performance filter, attribute columns after the timestamp column.
  add_test(NAME minera_polars_filter_cg_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cg-bank.json.gz")
  set_tests_properties(minera_polars_filter_cg_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CH: odd float activity and case columns (Polars' Float to String
  # cast), struct texts, nested dict fields of the timeframe filter.
  add_test(NAME minera_polars_filter_ch_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-ch-bank.json.gz")
  set_tests_properties(minera_polars_filter_ch_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CI: dicts, lists of dicts and lists Polars cannot build as values
  # of the attribute, LTL, paths and timeframe filters, on missing columns
  # too (struct literals in pl.lit lists).
  add_test(NAME minera_polars_filter_ci_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-ci-bank.json.gz")
  set_tests_properties(minera_polars_filter_ci_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CJ: dict bounds and anchors of the numeric, relative occurrence,
  # between, case and paths performance filters, dict path items on typed
  # columns, and lists mixing plain lists, lists of dicts and scalars.
  add_test(NAME minera_polars_filter_cj_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cj-bank.json.gz")
  set_tests_properties(minera_polars_filter_cj_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CL: dicts where a column name goes and [{"a": 1}, [-1], 5]-style
  # lists in the attribute value calls (CK domain, seed 2026111533). Round
  # CM: dict column keys as pl.col reads them and group_by/sort/unique/over
  # refuse them. Round CN: list case keys built strictly, dict timestamp
  # keys as struct literals in the sorts. Round CO: the whole bank again
  # (the 40 calls carried from CN, lists holding dicts as join keys, pass).
  add_test(NAME minera_polars_filter_ck_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-ck-bank.json.gz")
  set_tests_properties(minera_polars_filter_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CN: explicit calls (polars_filter_cn_domain.py) with list and
  # tuple case keys, None items in pl.col lists and dict or list timestamp
  # keys as sort literals, and a fresh CK seed (2026111560; round CP binds
  # it whole, the two A_next_B_next_C calls with dict attribute keys pass).
  add_test(NAME minera_polars_filter_cn_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cn-bank.json.gz")
  set_tests_properties(minera_polars_filter_cn_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_cn_ck_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cn-ck-bank.json.gz")
  set_tests_properties(minera_polars_filter_cn_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CO: a fresh CK seed (2026111580) and explicit probes of literal and
  # one-item list case keys in the case, attributes, timestamp and LTL
  # filters (a struct or list cell outcome counts as unrepresentable).
  add_test(NAME minera_polars_filter_co_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-co-bank.json.gz")
  set_tests_properties(minera_polars_filter_co_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_co_probe_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-co-probe-bank.json.gz")
  set_tests_properties(minera_polars_filter_co_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CP: a fresh CK seed (2026111590) without one apply_numeric call
  # whose struct-cast error order is carried to round CQ.
  add_test(NAME minera_polars_filter_cp_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cp-bank.json.gz")
  set_tests_properties(minera_polars_filter_cp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CQ: a fresh CK seed (2026111611) and the struct-cast error order
  # CP carried (FilterExec's row partitions; one call races and is
  # observed), and LTL list case keys of several or str items with four or
  # more four_eyes activities (probes cq/q4, q5).
  add_test(NAME minera_polars_filter_cq_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cq-bank.json.gz")
  set_tests_properties(minera_polars_filter_cq_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_cq_probe_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cq-probe-bank.json.gz")
  set_tests_properties(minera_polars_filter_cq_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CR: a fresh CK seed (2026111631): relative occurrence with dict
  # items and literal case keys, cast timeframe columns keeping both bounds,
  # one-row A_next_B_next_C with a list case key.
  add_test(NAME minera_polars_filter_cr_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cr-bank.json.gz")
  set_tests_properties(minera_polars_filter_cr_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CS: fresh CK, CJ and CN seeds (2026111671, 2026111673,
  # 2026111672): eventually_follows filters resolved before the literal
  # join, literal list case keys in the variants filters, a by-name
  # timestamp key before a missing attribute, a struct-cast race kept with
  # both observed errors; CK 2026111691: folded int/datetime case ranges,
  # narrow path timestamp dtypes, list timestamp keys in the variants sort;
  # and probes n1, n2 (one-row A_next_B_next_C with
  # list, tuple, mask and name case keys).
  add_test(NAME minera_polars_filter_cs_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cs-bank.json.gz")
  set_tests_properties(minera_polars_filter_cs_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_cs_probe_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cs-probe-bank.json.gz")
  set_tests_properties(minera_polars_filter_cs_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CT: fresh CK seed cases (2026111701 cases 287, 756 and 2026111713
  # case 380: literal case keys in eventually_follows and the variants
  # filters) and probes f1, f2 (reversed and equal bounds across the range
  # filters, NaN in float timestamp groups, timeframe predicates on cast
  # columns), l1, l2 (list, int and None case keys in eventually_follows,
  # filter_variants_top_k and the variants joins) and j1 (one-row NaN joins
  # in the case, attribute, timestamp and variants filters).
  add_test(NAME minera_polars_filter_ct_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-ct-bank.json.gz")
  set_tests_properties(minera_polars_filter_ct_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_ct_probe_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-ct-probe-bank.json.gz")
  set_tests_properties(minera_polars_filter_ct_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_cu_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cu-bank.json.gz")
  set_tests_properties(minera_polars_filter_cu_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_cu_probe_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cu-probe-bank.json.gz")
  set_tests_properties(minera_polars_filter_cu_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CV: fresh CK seeds (2026111901 case 561: the A_next_B_next_C
  # dict-key message shows a datetime as datetime.datetime(...); 2026111913
  # case 509: a dict argument that repeats a key is built as dict(pairs)).
  add_test(NAME minera_polars_filter_cv_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cv-bank.json.gz")
  set_tests_properties(minera_polars_filter_cv_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CW: eventually_follows filter and literal-sort order as the Polars
  # plan runs it; the timeframe window folded into an equality on its own
  # column (with CK seed 2026111913 cases 117, 410 and 650).
  add_test(NAME minera_polars_filter_cw_probe_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cw-probe-bank.json.gz")
  set_tests_properties(minera_polars_filter_cw_probe_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CX: a fresh CH seed (2026112105 case 418: a pl.lit list of a
  # datetime, a UInt64 and a str item meets in String; case 312: four_eyes'
  # negative filter keeps rows in its equal-size join order, which varies
  # between runs, so the call is marked unordered).
  add_test(NAME minera_polars_filter_cx_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cx-bank.json.gz")
  set_tests_properties(minera_polars_filter_cx_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CZ: fresh CJ (2026112315 case 547: a null number field cast to a
  # struct of one field is {null}) and CI (2026112316 case 82: two equal-
  # looking float predicates on one column stay two, their interval empty).
  add_test(NAME minera_polars_filter_cz_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-cz-bank.json.gz")
  set_tests_properties(minera_polars_filter_cz_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_da_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-da-bank.json.gz")
  set_tests_properties(minera_polars_filter_da_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_da_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-da-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_da_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_db_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-db-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_db_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_db_set_ck_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-db-set-ck-bank.json.gz")
  set_tests_properties(minera_polars_filter_db_set_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_dc_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dc-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_dc_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DD: sets in the CJ, CF and CG table domains, several-column keys and
  # dicts holding sets (probes set-pltblcj-4, set-pltblcf-4, set-pltblcg-4,
  # set-ddsc-5) and fresh CK 2026112701 case 237.
  add_test(NAME minera_polars_filter_dd_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dd-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_dd_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DD: LTL list case keys naming the resource, count, the timestamp or
  # None beside a str item, and timestamp keys that are no str (probes lt1,
  # lt2).
  add_test(NAME minera_polars_filter_dd_ltl_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dd-ltl-bank.json.gz")
  set_tests_properties(minera_polars_filter_dd_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DE: LTL list case keys with None beside several names or the
  # resource, repeated resource names and literal case keys beside timestamp
  # keys that are no str (probes lt1-lt5).
  add_test(NAME minera_polars_filter_de_ltl_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-de-ltl-bank.json.gz")
  set_tests_properties(minera_polars_filter_de_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DE: second-seed set probes of the CJ, CI and CH table domains and
  # the timestamp filters with keys naming several columns (probe ts6).
  add_test(NAME minera_polars_filter_de_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-de-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_de_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DF: LTL list case keys with a `literal` item (probes lt5, lt6),
  # four_eyes failing joins after the filters they resolve (probe fe2) and
  # Python ints past the Int64 range (probe i1).
  add_test(NAME minera_polars_filter_df_ltl_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-df-ltl-bank.json.gz")
  set_tests_properties(minera_polars_filter_df_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DF: seed-7 set probes of the CK and CN table domains.
  add_test(NAME minera_polars_filter_df_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-df-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_df_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DG: Python ints in Polars' Int128/UInt128 ranges and past them in
  # the table filters (the five big-int probes, probe i1's 409 DF refusals,
  # fresh CJ, CK and CI cases with structs beside Int128 values).
  add_test(NAME minera_polars_filter_dg_int_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dg-int-bank.json.gz")
  set_tests_properties(minera_polars_filter_dg_int_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DG: seed-8 set probes of the CJ, CI and CH table domains.
  add_test(NAME minera_polars_filter_dg_set_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dg-set-bank.json.gz")
  set_tests_properties(minera_polars_filter_dg_set_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DH: the 896 big-int probe calls DG left to native refusals (LTL,
  # between, timestamp and variants ints past Int64), set keys of the
  # attribute counts (probe dh/a2) and fresh CK 2026120113 case 457.
  add_test(NAME minera_polars_filter_dh_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dh-bank.json.gz")
  set_tests_properties(minera_polars_filter_dh_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DI: list and tuple keys in the attribute counts (probes dh/a1 and
  # di/a3, less the calls that follow the reference's random group order).
  add_test(NAME minera_polars_filter_di_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-di-bank.json.gz")
  set_tests_properties(minera_polars_filter_di_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DJ: attribute counts over key lists on frames with a `literal`
  # column or no rows, and key lists naming a missing column (probes dj/lit1
  # and dj/lit2, less the calls that follow the reference's random group order).
  add_test(NAME minera_polars_filter_dj_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dj-bank.json.gz")
  set_tests_properties(minera_polars_filter_dj_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DJ: LTL filters with list and literal case keys on frames with
  # their own `literal` column (probe dj/lt7, less the calls still refused).
  add_test(NAME minera_polars_filter_dj_ltl_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dj-ltl-bank.json.gz")
  set_tests_properties(minera_polars_filter_dj_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DK: LTL filters on frames with their own `literal` column: the 917
  # probe dj/lt7 calls DJ left refused and probe dk/lt8 (literal, list and
  # `literal`-named case, resource and timestamp keys).
  add_test(NAME minera_polars_filter_dk_ltl_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dk-ltl-bank.json.gz")
  set_tests_properties(minera_polars_filter_dk_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DK: the LTL filters on eager DataFrames (cases marked "eager";
  # probes dk/le1 and dk/le2).
  add_test(NAME minera_polars_filter_dk_eager_ltl_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dk-eager-ltl-bank.json.gz")
  set_tests_properties(minera_polars_filter_dk_eager_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DL: the other Polars table filters on eager DataFrames (cases
  # marked "eager"; probes dl/e1-e7 over the base, CK, CN, CJ, CH and CI
  # table domains).
  add_test(NAME minera_polars_filter_dl_eager_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dl-eager-bank.json.gz")
  set_tests_properties(minera_polars_filter_dl_eager_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DN: eager table probes over the set, big-int, `literal`-column and
  # empty-frame domains, literal case keys in the variants filters and the
  # struct-cast partition race.
  add_test(NAME minera_polars_filter_dn_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dn-bank.json.gz")
  set_tests_properties(minera_polars_filter_dn_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DO: the struct-cast partition race in the case size and
  # performance filters and the paths performance filter (eager and lazy).
  add_test(NAME minera_polars_filter_do_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-do-bank.json.gz")
  set_tests_properties(minera_polars_filter_do_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_polars_filter_dp_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dp-bank.json.gz")
  set_tests_properties(minera_polars_filter_dp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DQ: dicts with keys that are no str as attribute, case, activity,
  # timestamp and resource keys in the table filters, tuple-keyed dicts in
  # paths.apply, and literal case keys beside literal attribute keys in the
  # keep-once relative occurrence counts (eager and lazy; probes tq1, tq3,
  # tq4, tq5).
  add_test(NAME minera_polars_filter_dq_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dq-bank.json.gz")
  set_tests_properties(minera_polars_filter_dq_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DT: the between filter's separator diagnostic with an empty anchor
  # list (FILTER folded to false; probe u1, eager and lazy).
  add_test(NAME minera_polars_filter_dt_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dt-bank.json.gz")
  set_tests_properties(minera_polars_filter_dt_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DY: list and dict case keys in the table filters (set and dict
  # items as literals, list literal items in the LTL filters, several listed
  # names in the relative occurrence denominator; eager and lazy probes).
  add_test(NAME minera_polars_filter_dy_bank_parity_tests COMMAND minera_polars_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/polars-filter-dy-bank.json.gz")
  set_tests_properties(minera_polars_filter_dy_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_interleavings_merge_parity_tests
    src/backend/tests/test_interleavings_merge_parity.cpp
  )
  target_link_libraries(minera_interleavings_merge_parity_tests PRIVATE minera::core)
  target_compile_features(minera_interleavings_merge_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_interleavings_merge_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_interleavings_merge_parity_tests COMMAND minera_interleavings_merge_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/interleavings-merge-bank.txt.gz")

  add_executable(minera_tree_reduction_parity_tests
    src/backend/tests/test_tree_reduction_parity.cpp
  )
  target_link_libraries(minera_tree_reduction_parity_tests PRIVATE minera::core)
  target_compile_features(minera_tree_reduction_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_tree_reduction_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_tree_reduction_parity_tests COMMAND minera_tree_reduction_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/tree-reduction-bank.txt.gz")

  add_executable(minera_organizational_util_parity_tests
    src/backend/tests/test_organizational_util_parity.cpp
  )
  target_link_libraries(minera_organizational_util_parity_tests PRIVATE minera::core)
  target_compile_features(minera_organizational_util_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_organizational_util_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_organizational_util_parity_tests COMMAND minera_organizational_util_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/organizational-util-bank.txt.gz")

  add_executable(minera_precision_utils_parity_tests
    src/backend/tests/test_precision_utils_parity.cpp
  )
  target_link_libraries(minera_precision_utils_parity_tests PRIVATE minera::core)
  target_compile_features(minera_precision_utils_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_precision_utils_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_precision_utils_parity_tests COMMAND minera_precision_utils_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/precision-utils-bank.txt.gz")

  add_executable(minera_element_usage_comparison_parity_tests
    src/backend/tests/test_element_usage_comparison_parity.cpp
  )
  target_link_libraries(minera_element_usage_comparison_parity_tests PRIVATE minera::core)
  target_compile_features(minera_element_usage_comparison_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_element_usage_comparison_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_element_usage_comparison_parity_tests COMMAND minera_element_usage_comparison_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/element-usage-bank.txt.gz")

  add_executable(minera_ocpn_playout_parity_tests
    src/backend/tests/test_ocpn_playout_parity.cpp
  )
  target_link_libraries(minera_ocpn_playout_parity_tests PRIVATE minera::core)
  target_compile_features(minera_ocpn_playout_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocpn_playout_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocpn_playout_parity_tests COMMAND minera_ocpn_playout_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/ocpn-playout-bank.txt.gz")

  add_executable(minera_oc_causal_net_playout_parity_tests
    src/backend/tests/test_oc_causal_net_playout_parity.cpp
  )
  target_link_libraries(minera_oc_causal_net_playout_parity_tests PRIVATE minera::core)
  target_compile_features(minera_oc_causal_net_playout_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_oc_causal_net_playout_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_oc_causal_net_playout_parity_tests COMMAND minera_oc_causal_net_playout_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/oc-causal-net-playout-bank.txt.gz")

  add_executable(minera_process_tree_reference_alignment_parity_tests
    src/backend/tests/test_process_tree_reference_alignment_parity.cpp
  )
  target_link_libraries(minera_process_tree_reference_alignment_parity_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_reference_alignment_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_reference_alignment_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_reference_alignment_parity_tests
           COMMAND minera_process_tree_reference_alignment_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/process-tree-dp-alignment-bank.txt.gz")

  add_executable(minera_process_tree_search_graph_parity_tests
    src/backend/tests/test_process_tree_search_graph_parity.cpp
  )
  target_link_libraries(minera_process_tree_search_graph_parity_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_search_graph_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_search_graph_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_search_graph_parity_tests
           COMMAND minera_process_tree_search_graph_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/process-tree-search-graph-bank.txt.gz")

  add_executable(minera_process_tree_milp_parity_tests
    src/backend/tests/test_process_tree_milp_parity.cpp
  )
  target_link_libraries(minera_process_tree_milp_parity_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_milp_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_milp_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_milp_parity_tests
           COMMAND minera_process_tree_milp_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/process-tree-milp-bank.txt.gz")

  add_executable(minera_process_tree_approximated_parity_tests
    src/backend/tests/test_process_tree_approximated_parity.cpp
  )
  target_link_libraries(minera_process_tree_approximated_parity_tests PRIVATE minera::core)
  target_compile_features(minera_process_tree_approximated_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_process_tree_approximated_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_process_tree_approximated_parity_tests
           COMMAND minera_process_tree_approximated_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/process-tree-approximated-bank.txt.gz")

  add_executable(minera_decomposed_parity_tests
    src/backend/tests/test_decomposed_parity.cpp
  )
  target_link_libraries(minera_decomposed_parity_tests PRIVATE minera::core)
  target_compile_features(minera_decomposed_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_decomposed_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_decomposed_parity_tests
           COMMAND minera_decomposed_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/decomposed-bank.txt.gz")

  if(WIN32 OR SQLite3_FOUND)
    add_executable(minera_connector_parity_tests
      src/backend/tests/test_connector_parity.cpp
    )
    if(WIN32)
      target_link_libraries(minera_connector_parity_tests PRIVATE minera::core winsqlite3)
    else()
      target_link_libraries(minera_connector_parity_tests PRIVATE minera::core SQLite::SQLite3)
    endif()
    target_compile_features(minera_connector_parity_tests PRIVATE cxx_std_20)
    target_compile_options(minera_connector_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
    add_test(NAME minera_connector_parity_tests
             COMMAND minera_connector_parity_tests
             "${CMAKE_CURRENT_SOURCE_DIR}/docs/connector-bank.txt.gz")
  endif()

  add_executable(minera_llm_connector_parity_tests
    src/backend/tests/test_llm_connector_parity.cpp
  )
  target_link_libraries(minera_llm_connector_parity_tests PRIVATE minera::core)
  target_compile_features(minera_llm_connector_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_connector_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_connector_parity_tests
           COMMAND minera_llm_connector_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/llm-connector-bank.txt.gz")

  add_executable(minera_embedding_parity_tests
    src/backend/tests/test_embedding_parity.cpp
  )
  target_link_libraries(minera_embedding_parity_tests PRIVATE minera::core)
  target_compile_features(minera_embedding_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_embedding_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_embedding_parity_tests
           COMMAND minera_embedding_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/embedding-bank.txt.gz")
  add_executable(minera_temporal_lazy_parity_tests
    src/backend/tests/test_temporal_lazy_parity.cpp
  )
  target_link_libraries(minera_temporal_lazy_parity_tests PRIVATE minera::core)
  target_compile_features(minera_temporal_lazy_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_temporal_lazy_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_temporal_lazy_parity_tests
           COMMAND minera_temporal_lazy_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/temporal-lazy-bank.txt.gz")
  add_executable(minera_lle_parity_tests
    src/backend/tests/test_lle_parity.cpp
  )
  target_link_libraries(minera_lle_parity_tests PRIVATE minera::core)
  target_compile_features(minera_lle_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_lle_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_lle_parity_tests
           COMMAND minera_lle_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/lle-bank.txt.gz")

  add_executable(minera_pandas_filter_bank_parity_tests
    src/backend/tests/test_pandas_filter_bank_parity.cpp
  )
  target_link_libraries(minera_pandas_filter_bank_parity_tests PRIVATE minera::core)
  target_compile_features(minera_pandas_filter_bank_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pandas_filter_bank_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pandas_filter_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-bank.json.gz")
  set_tests_properties(minera_pandas_filter_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CK: dicts and lists as column keys, values and parameters.
  add_test(NAME minera_pandas_filter_ck_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-ck-bank.json.gz")
  set_tests_properties(minera_pandas_filter_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CM: a fresh CK seed (2026111552): an enum POSITIVE over the
  # "positive" str key in variants.apply, the relative stake per counted
  # value, list bounds against an empty-list attribute.
  add_test(NAME minera_pandas_filter_cm_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cm-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cm_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CN: eventually_follows with list time bounds (one per step, all
  # chains built before each step's lower then upper comparison, str/None
  # lists reflected or compared item by item; pandas_filter_cn_ltl_domain.py,
  # seed 2026111571).
  add_test(NAME minera_pandas_filter_cn_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cn-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cn_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CP: fresh CK seeds (2026111582, 2026111592): the relative
  # occurrence filter's split case and attribute key reads, empty-frame
  # tuple and list attribute keys, groupers listed with a dict in
  # variants.apply, nested list case keys in filter_on_case_size.
  add_test(NAME minera_pandas_filter_cp_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cp-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CQ: a fresh CK seed (2026111619): business-hours durations as
  # Python ints, lexicographic list comparisons in the threshold filters.
  add_test(NAME minera_pandas_filter_cq_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cq-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cq_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CR: a fresh CK seed (2026111639): a tuple boundary names itself in
  # the IndexError.
  add_test(NAME minera_pandas_filter_cr_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cr-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cr_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CS: fresh CK seeds (2026111679, 2026111693): isin datetime type
  # names, NaN durations in the case size and path bounds, dict LTL bounds,
  # list-like values against an empty attribute selection, list timestamp
  # keys hashed item by item.
  add_test(NAME minera_pandas_filter_cs_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cs-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cs_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CT: fresh CK seeds (2026111709 case 120, 2026111721 case 433) and
  # probe p1: a list stream filter key in apply_numeric masks the rows
  # (DataFrame.where), so the NaN case ids match every missing case id; an
  # empty attribute key coerces a dict bound.
  add_test(NAME minera_pandas_filter_ct_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-ct-bank.json.gz")
  set_tests_properties(minera_pandas_filter_ct_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_pandas_filter_cu_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cu-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cu_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CV: fresh CK seeds (2026111909 cases 434 and 531, 2026111921
  # case 460) and probe v1: relative occurrence counts per case by the
  # keep_once_per_case given last and divides by the cases by the enum
  # first; a list case key is a grouper array; the case-performance keys
  # pass through numpy as a pair.
  add_test(NAME minera_pandas_filter_cv_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cv-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cv_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CY: a fresh CK seed (2026112209 cases 86 and 537) and probe y1:
  # relative occurrence per event on an all-NaN attribute keeps no row, a
  # None case key fails per case as pandas' groupby(None) does; a list
  # activity key in the variants filter hashes its items in order and names
  # the missing ones (two calls listing a set in hash-seed order dropped).
  add_test(NAME minera_pandas_filter_cy_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cy-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cy_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round CZ: probes z1-z3 (4,404 calls): Python sets and frozensets as
  # values (attribute values, admitted variants, paths), as targets (a str
  # or datetime64 column compares one like a dict; a two-column selection
  # cannot coerce one of another size and finds one of size 2 unordered)
  # and as keys (pandas refuses a set indexer; groupby calls a set case key).
  add_test(NAME minera_pandas_filter_cz_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-cz-bank.json.gz")
  set_tests_properties(minera_pandas_filter_cz_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_pandas_filter_da_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-da-bank.json.gz")
  set_tests_properties(minera_pandas_filter_da_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DB: sets in the CK domain (a set bound against a string column, a
  # set grouper called per label, a set coverage share) and in the CN LTL
  # domain (probes set-pdtblck-2, set-pdltl-2).
  add_test(NAME minera_pandas_filter_db_set_ck_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-db-set-ck-bank.json.gz")
  set_tests_properties(minera_pandas_filter_db_set_ck_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_pandas_filter_db_set_ltl_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-db-set-ltl-bank.json.gz")
  set_tests_properties(minera_pandas_filter_db_set_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DD: sets in every pandas LTL filter incl. four_eyes_principle and
  # attr_value_different_persons (probe set-pdltl4-4).
  add_test(NAME minera_pandas_filter_dd_set_ltl_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dd-set-ltl-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dd_set_ltl_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DG: a str column compared with a tuple of one item per row (fresh
  # CK 2026113009 case 469).
  add_test(NAME minera_pandas_filter_dg_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dg-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dg_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DK: pandas LTL filters with the case key naming the resource,
  # activity or timestamp column (probe dk/k1).
  add_test(NAME minera_pandas_filter_dk_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dk-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dk_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DO: the numeric attribute filters with datetime, None and int
  # bounds against every column (NaN float cells, datetime64 columns; fresh
  # CK 2026120821 case 166, probe n1).
  add_test(NAME minera_pandas_filter_do_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-do-bank.json.gz")
  set_tests_properties(minera_pandas_filter_do_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  add_test(NAME minera_pandas_filter_dp_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dp-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dp_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DQ: date strings against datetime64 columns of other units and
  # zones in every pandas filter comparing timestamps (probes n4, n5), and
  # list time bounds in eventually_follows matched chain by chain in pandas'
  # merge order (probes n6, n7).
  add_test(NAME minera_pandas_filter_dq_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dq-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dq_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DR: list time bounds in eventually_follows over frames whose merge
  # keys are sorted (pandas' plain merge order; probes r1, r2), key lists that
  # replace the grouping index of a two-row frame in the relative occurrence
  # filter (p1), and list attribute keys in the values filters (p2).
  add_test(NAME minera_pandas_filter_dr_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dr-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dr_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DS: tuple bounds of the case performance and case size filters made
  # numpy arrays (ragged nesting, str leaves, broadcasting with the cases and
  # the assignment checks; probes c1-c4).
  add_test(NAME minera_pandas_filter_ds_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-ds-bank.json.gz")
  set_tests_properties(minera_pandas_filter_ds_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DT: tuple bounds made numpy arrays in the paths performance filter,
  # the numeric attribute filters (every numpy dtype, the str model and the
  # datetime64 columns) and the LTL time-difference bounds (probes t1-t4).
  add_test(NAME minera_pandas_filter_dt_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dt-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dt_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DU: masked (Int, UInt, Float, boolean) columns with tuple and list
  # bounds in the numeric attribute filters, list bounds over numpy columns,
  # tuple bounds in the timestamp and variants filters (probes v1-v3).
  add_test(NAME minera_pandas_filter_du_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-du-bank.json.gz")
  set_tests_properties(minera_pandas_filter_du_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")
  # Round DW: list case keys across the pandas filters (df[key], groupby(key)
  # and set_index(key) readings, between's flattened case walk, the relative
  # occurrence Series stake, LTL role lists; probes l1-l3, lt1).
  add_test(NAME minera_pandas_filter_dw_bank_parity_tests COMMAND minera_pandas_filter_bank_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pandas-filter-dw-bank.json.gz")
  set_tests_properties(minera_pandas_filter_dw_bank_parity_tests PROPERTIES ENVIRONMENT "TZ=Europe/Berlin")

  add_executable(minera_llm_sql_utils_parity_tests
    src/backend/tests/test_llm_sql_utils_parity.cpp
  )
  target_link_libraries(minera_llm_sql_utils_parity_tests PRIVATE minera::core)
  target_compile_features(minera_llm_sql_utils_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_sql_utils_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_sql_utils_parity_tests COMMAND minera_llm_sql_utils_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/llm-sql-utils-bank.txt.gz")

  add_executable(minera_trace_variant_query_parity_tests
    src/backend/tests/test_trace_variant_query_parity.cpp
  )
  target_link_libraries(minera_trace_variant_query_parity_tests PRIVATE minera::core)
  target_compile_features(minera_trace_variant_query_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_trace_variant_query_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_trace_variant_query_parity_tests COMMAND minera_trace_variant_query_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/trace-variant-query-bank.txt.gz")

  add_executable(minera_pripel_reference_parity_tests
    src/backend/tests/test_pripel_reference_parity.cpp
  )
  target_link_libraries(minera_pripel_reference_parity_tests PRIVATE minera::core)
  target_compile_features(minera_pripel_reference_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_pripel_reference_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_pripel_reference_parity_tests COMMAND minera_pripel_reference_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/pripel-reference-bank.txt")

  add_executable(minera_trace_attribute_helpers_parity_tests
    src/backend/tests/test_trace_attribute_helpers_parity.cpp
  )
  target_link_libraries(minera_trace_attribute_helpers_parity_tests PRIVATE minera::core)
  target_compile_features(minera_trace_attribute_helpers_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_trace_attribute_helpers_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_trace_attribute_helpers_parity_tests COMMAND minera_trace_attribute_helpers_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/docs/trace-attribute-helpers-bank.txt.gz")

  add_executable(minera_random_tree_tests
    src/backend/tests/test_random_tree.cpp
  )
  target_link_libraries(minera_random_tree_tests PRIVATE minera::core)
  target_compile_features(minera_random_tree_tests PRIVATE cxx_std_20)
  target_compile_options(minera_random_tree_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_random_tree_tests COMMAND minera_random_tree_tests)

  add_executable(minera_random_tree_parity_tests
    src/backend/tests/test_random_tree_parity.cpp
  )
  target_link_libraries(minera_random_tree_parity_tests PRIVATE minera::core)
  target_compile_features(minera_random_tree_parity_tests PRIVATE cxx_std_20)
  target_compile_options(minera_random_tree_parity_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_random_tree_parity_tests COMMAND minera_random_tree_parity_tests
           "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/random_tree_bank.txt")

  add_executable(minera_saw_nets_tests
    src/backend/tests/test_saw_nets.cpp
  )
  target_link_libraries(minera_saw_nets_tests PRIVATE minera::core)
  target_compile_features(minera_saw_nets_tests PRIVATE cxx_std_20)
  target_compile_options(minera_saw_nets_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_saw_nets_tests COMMAND minera_saw_nets_tests)

  add_executable(minera_ocel_transform_tests
    src/backend/tests/test_ocel_transform.cpp
  )
  target_link_libraries(minera_ocel_transform_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_transform_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_transform_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_transform_tests COMMAND minera_ocel_transform_tests)

  add_executable(minera_ocel_interaction_module_tests
    src/backend/tests/test_ocel_interaction_module.cpp
  )
  target_link_libraries(minera_ocel_interaction_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_interaction_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_interaction_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_interaction_module_tests
           COMMAND minera_ocel_interaction_module_tests)

  add_executable(minera_ocel_cobirth_module_tests
    src/backend/tests/test_ocel_cobirth_module.cpp
  )
  target_link_libraries(minera_ocel_cobirth_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_cobirth_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_cobirth_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_cobirth_module_tests
           COMMAND minera_ocel_cobirth_module_tests)

  add_executable(minera_ocel_codeath_module_tests src/backend/tests/test_ocel_codeath_module.cpp)
  target_link_libraries(minera_ocel_codeath_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_codeath_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_codeath_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_codeath_module_tests COMMAND minera_ocel_codeath_module_tests)

  add_executable(minera_ocel_descendants_module_tests src/backend/tests/test_ocel_descendants_module.cpp)
  target_link_libraries(minera_ocel_descendants_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_descendants_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_descendants_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_descendants_module_tests COMMAND minera_ocel_descendants_module_tests)

  add_executable(minera_ocel_inheritance_module_tests src/backend/tests/test_ocel_inheritance_module.cpp)
  target_link_libraries(minera_ocel_inheritance_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_inheritance_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_inheritance_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_inheritance_module_tests COMMAND minera_ocel_inheritance_module_tests)

  add_executable(minera_ocel20_computation_module_tests src/backend/tests/test_ocel20_computation_module.cpp)
  target_link_libraries(minera_ocel20_computation_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel20_computation_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel20_computation_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel20_computation_module_tests COMMAND minera_ocel20_computation_module_tests)

  add_executable(minera_ocel_ot_endpoints_module_tests src/backend/tests/test_ocel_ot_endpoints_module.cpp)
  target_link_libraries(minera_ocel_ot_endpoints_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_ot_endpoints_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_ot_endpoints_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_ot_endpoints_module_tests COMMAND minera_ocel_ot_endpoints_module_tests)

  add_executable(minera_ocel_objects_ot_count_module_tests src/backend/tests/test_ocel_objects_ot_count_module.cpp)
  target_link_libraries(minera_ocel_objects_ot_count_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_objects_ot_count_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_objects_ot_count_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_objects_ot_count_module_tests COMMAND minera_ocel_objects_ot_count_module_tests)

  add_executable(minera_ocdfg_edge_metrics_tests src/backend/tests/test_ocdfg_edge_metrics.cpp)
  target_link_libraries(minera_ocdfg_edge_metrics_tests PRIVATE minera::core)
  target_compile_features(minera_ocdfg_edge_metrics_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocdfg_edge_metrics_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocdfg_edge_metrics_tests COMMAND minera_ocdfg_edge_metrics_tests)

  add_executable(minera_ocdfg_edge_metrics_controls_tests src/backend/tests/test_ocdfg_edge_metrics_controls.cpp)
  target_link_libraries(minera_ocdfg_edge_metrics_controls_tests PRIVATE minera::core Threads::Threads)
  target_include_directories(minera_ocdfg_edge_metrics_controls_tests PRIVATE third_party)
  target_compile_features(minera_ocdfg_edge_metrics_controls_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocdfg_edge_metrics_controls_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocdfg_edge_metrics_controls_tests COMMAND minera_ocdfg_edge_metrics_controls_tests)

  add_executable(minera_ocel_conformance_json_numbers_tests src/backend/tests/test_ocel_conformance_json_numbers.cpp)
  target_link_libraries(minera_ocel_conformance_json_numbers_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_conformance_json_numbers_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_conformance_json_numbers_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_conformance_json_numbers_tests COMMAND minera_ocel_conformance_json_numbers_tests)

  add_executable(minera_ocel_object_attributes_module_tests src/backend/tests/test_ocel_object_attributes_module.cpp)
  target_link_libraries(minera_ocel_object_attributes_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_object_attributes_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_object_attributes_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_object_attributes_module_tests COMMAND minera_ocel_object_attributes_module_tests)

  add_executable(minera_ocel_activity_type_matching_module_tests src/backend/tests/test_ocel_activity_type_matching_module.cpp)
  target_link_libraries(minera_ocel_activity_type_matching_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_activity_type_matching_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_activity_type_matching_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_activity_type_matching_module_tests COMMAND minera_ocel_activity_type_matching_module_tests)

  add_executable(minera_ocel_event_nat_membership_tests src/backend/tests/test_ocel_event_nat_membership.cpp)
  target_link_libraries(minera_ocel_event_nat_membership_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_event_nat_membership_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_event_nat_membership_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_event_nat_membership_tests COMMAND minera_ocel_event_nat_membership_tests)

  add_executable(minera_ocdfg_edge_performance_tests src/backend/tests/test_ocdfg_edge_performance.cpp)
  target_link_libraries(minera_ocdfg_edge_performance_tests PRIVATE minera::core)
  target_compile_features(minera_ocdfg_edge_performance_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocdfg_edge_performance_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocdfg_edge_performance_tests COMMAND minera_ocdfg_edge_performance_tests)

  add_executable(minera_ocdfg_performance_controls_tests src/backend/tests/test_ocdfg_performance_controls.cpp)
  target_link_libraries(minera_ocdfg_performance_controls_tests PRIVATE minera::core Threads::Threads)
  target_include_directories(minera_ocdfg_performance_controls_tests PRIVATE third_party)
  target_compile_features(minera_ocdfg_performance_controls_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocdfg_performance_controls_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocdfg_performance_controls_tests COMMAND minera_ocdfg_performance_controls_tests)

  add_executable(minera_ocel_event_attributes_module_tests src/backend/tests/test_ocel_event_attributes_module.cpp)
  target_link_libraries(minera_ocel_event_attributes_module_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_event_attributes_module_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_event_attributes_module_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_event_attributes_module_tests COMMAND minera_ocel_event_attributes_module_tests)

  add_executable(minera_ocel_exact_filter_controls_tests src/backend/tests/test_ocel_exact_filter_controls.cpp)
  target_link_libraries(minera_ocel_exact_filter_controls_tests PRIVATE minera::core Threads::Threads)
  target_include_directories(minera_ocel_exact_filter_controls_tests PRIVATE third_party)
  target_compile_features(minera_ocel_exact_filter_controls_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_exact_filter_controls_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_exact_filter_controls_tests COMMAND minera_ocel_exact_filter_controls_tests)

  add_executable(minera_ocel_playout_tests
    src/backend/tests/test_ocel_playout.cpp
  )
  target_link_libraries(minera_ocel_playout_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_playout_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_playout_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_playout_tests COMMAND minera_ocel_playout_tests)

  add_executable(minera_ocel_features_tests
    src/backend/tests/test_ocel_features.cpp
  )
  target_link_libraries(minera_ocel_features_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_features_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_features_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_features_tests COMMAND minera_ocel_features_tests)

  add_executable(minera_ocel_feature_components_tests
    src/backend/tests/test_ocel_feature_components.cpp
  )
  target_link_libraries(minera_ocel_feature_components_tests PRIVATE minera::core)
  target_compile_features(minera_ocel_feature_components_tests PRIVATE cxx_std_20)
  target_compile_options(minera_ocel_feature_components_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_ocel_feature_components_tests
           COMMAND minera_ocel_feature_components_tests)

  add_test(NAME minera_ocel_features_cli_lifecycle_paths
           COMMAND minera_ocel
                   "${CMAKE_CURRENT_SOURCE_DIR}/src/backend/tests/fixtures/ocel_split.json"
                   --features objects
                   --features-lifecycle-paths)
  set_tests_properties(minera_ocel_features_cli_lifecycle_paths PROPERTIES
    PASS_REGULAR_EXPRESSION "@@ocel_lif_path_Create##Pack")

  add_executable(minera_oc_causal_net_tests
    src/backend/tests/test_oc_causal_net.cpp
  )
  target_link_libraries(minera_oc_causal_net_tests PRIVATE minera::core)
  target_compile_features(minera_oc_causal_net_tests PRIVATE cxx_std_20)
  target_compile_options(minera_oc_causal_net_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_oc_causal_net_tests COMMAND minera_oc_causal_net_tests)

  add_executable(minera_link_analysis_tests
    src/backend/tests/test_link_analysis.cpp
  )
  target_link_libraries(minera_link_analysis_tests PRIVATE minera::core)
  target_compile_features(minera_link_analysis_tests PRIVATE cxx_std_20)
  target_compile_options(minera_link_analysis_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_link_analysis_tests COMMAND minera_link_analysis_tests)

  add_executable(minera_timestamp_interleavings_tests
    src/backend/tests/test_timestamp_interleavings.cpp
  )
  target_link_libraries(minera_timestamp_interleavings_tests PRIVATE minera::core)
  target_compile_features(minera_timestamp_interleavings_tests PRIVATE cxx_std_20)
  target_compile_options(minera_timestamp_interleavings_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_timestamp_interleavings_tests COMMAND minera_timestamp_interleavings_tests)

  add_executable(minera_overlap_tests
    src/backend/tests/test_overlap.cpp
  )
  target_link_libraries(minera_overlap_tests PRIVATE minera::core)
  target_compile_features(minera_overlap_tests PRIVATE cxx_std_20)
  target_compile_options(minera_overlap_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_overlap_tests COMMAND minera_overlap_tests)

  add_executable(minera_overlap_json_tests
    src/backend/tests/test_overlap_json.cpp
  )
  target_link_libraries(minera_overlap_json_tests PRIVATE minera::core)
  target_compile_features(minera_overlap_json_tests PRIVATE cxx_std_20)
  target_compile_options(minera_overlap_json_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_overlap_json_tests COMMAND minera_overlap_json_tests)

  add_executable(minera_replay_input_options_tests
    src/backend/tests/test_replay_input_options.cpp
  )
  target_link_libraries(minera_replay_input_options_tests PRIVATE minera::core)
  target_include_directories(minera_replay_input_options_tests PRIVATE src/backend/tools)
  target_compile_features(minera_replay_input_options_tests PRIVATE cxx_std_20)
  target_compile_options(minera_replay_input_options_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_replay_input_options_tests COMMAND minera_replay_input_options_tests)

  add_executable(minera_knowledge_injection_tests
    src/backend/tests/test_knowledge_injection.cpp
  )
  target_link_libraries(minera_knowledge_injection_tests PRIVATE minera::core)
  target_compile_features(minera_knowledge_injection_tests PRIVATE cxx_std_20)
  target_compile_options(minera_knowledge_injection_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_knowledge_injection_tests
           COMMAND minera_knowledge_injection_tests)
  add_executable(minera_llm_runtime_tests src/backend/tests/test_llm_runtime.cpp)
  target_link_libraries(minera_llm_runtime_tests PRIVATE minera::core)
  target_include_directories(minera_llm_runtime_tests PRIVATE third_party)
  target_compile_features(minera_llm_runtime_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_runtime_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_runtime_tests COMMAND minera_llm_runtime_tests)
  add_executable(minera_log_query_tests src/backend/tests/test_log_query.cpp)
  target_link_libraries(minera_log_query_tests PRIVATE minera::core)
  target_compile_features(minera_log_query_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_query_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_query_tests COMMAND minera_log_query_tests)
  add_executable(minera_log_cluster_runtime_tests src/backend/tests/test_log_cluster_runtime.cpp)
  target_link_libraries(minera_log_cluster_runtime_tests PRIVATE minera::core)
  target_include_directories(minera_log_cluster_runtime_tests PRIVATE third_party src/backend/tools)
  target_compile_features(minera_log_cluster_runtime_tests PRIVATE cxx_std_20)
  target_compile_options(minera_log_cluster_runtime_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_log_cluster_runtime_tests COMMAND minera_log_cluster_runtime_tests)
  add_executable(minera_llm_context_tests src/backend/tests/test_llm_context.cpp)
  target_link_libraries(minera_llm_context_tests PRIVATE minera::core)
  target_compile_features(minera_llm_context_tests PRIVATE cxx_std_20)
  target_compile_options(minera_llm_context_tests PRIVATE ${MINERA_TEST_OPTIONS})
  add_test(NAME minera_llm_context_tests COMMAND minera_llm_context_tests)

  # The server tests are HTTP clients: optimizing them checks nothing more and
  # took over a minute for each (round MY).
  if(MINERA_TEST_OPTIMIZATION)
    get_property(minera_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
    foreach(minera_target IN LISTS minera_targets)
      get_target_property(minera_sources ${minera_target} SOURCES)
      if(minera_sources MATCHES "tests/test_server_[^;]*[.]cpp")
        target_compile_options(${minera_target} PRIVATE
          $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:${MINERA_TEST_OPTIMIZATION}>
          $<$<CXX_COMPILER_ID:MSVC>:/Od>)
      endif()
    endforeach()
  endif()
endif()

# Round LM-C353: one folder with the server, the built app beside it (where
# app_folder.hpp looks for it) and a file to start both with a double-click.
# `cmake --install build --prefix DIR` writes the folder, `cmake --build build
# --target package` a .zip or .tar.gz of it.
install(CODE "if(NOT EXISTS \"${CMAKE_CURRENT_SOURCE_DIR}/src/frontend/dist/index.html\")
    message(FATAL_ERROR \"The app is not built yet: run npm ci and npm run build in src/frontend first.\")
  endif()")
install(TARGETS minera_server RUNTIME DESTINATION .)
install(DIRECTORY src/frontend/dist/ DESTINATION frontend)
install(FILES LICENSE NOTICE packaging/README.txt DESTINATION .)
if(WIN32)
  install(PROGRAMS "packaging/Start Minera.bat" DESTINATION .)
  set(CPACK_GENERATOR ZIP)
  set(MINERA_SYSTEM windows)
elseif(APPLE)
  install(PROGRAMS "packaging/Start Minera.command" DESTINATION .)
  set(CPACK_GENERATOR ZIP)
  set(MINERA_SYSTEM macos)
else()
  install(PROGRAMS packaging/start-minera.sh DESTINATION .)
  set(CPACK_GENERATOR TGZ)
  set(MINERA_SYSTEM linux)
endif()
string(TOLOWER "${CMAKE_SYSTEM_PROCESSOR}" MINERA_PROCESSOR)
set(CPACK_PACKAGE_FILE_NAME "minera-${PROJECT_VERSION}-${MINERA_SYSTEM}-${MINERA_PROCESSOR}")
set(CPACK_PACKAGE_VENDOR Minera)
set(CPACK_STRIP_FILES TRUE)
include(CPack)
