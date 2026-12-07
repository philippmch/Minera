#pragma once

// The session statistics routes on an XES upload mined as an EventStream
// (round IM, observed black-box against pm4py 2.7.22). The stream is
// convert_to_event_stream of read_xes' legacy log: one event per row in file
// order, each holding its own attributes and every trace attribute as
// case:<key> (the trace's value winning over an event key of that name).
// pm4py's simplified functions turn it back into an EventLog before they
// count:
//
// - the events are glued by case:concept:name (KeyError 'case:concept:name'
//   when an event lacks it, a <trace> without a name), the cases in first
//   appearance, each case's events in stream order (nothing is sorted by
//   timestamp), case ids grouped as a dict groups Python objects (2**63 and
//   2**63+1 apart, 1, 1.0 and True together, None one case, a NaN trace id
//   its own object per <trace>);
// - the glue moves every case: key into the trace's attributes, so an
//   activity key naming one is absent from every event;
// - get_rework_cases_per_activity, get_start_activities/get_end_activities,
//   get_variants and get_service_time (service_time.log) read the events'
//   legacy objects; the case key given to the rework route is not the glue
//   (pm4py glues by case:concept:name whatever it is).
//
// The log modules that glue a stream themselves read it the same way: case
// statistics and case arrival (first and last events in stream order) and
// the events distribution and the attribute KDE.
//
// The routes whose entry point is a log-only module (rework cases, chaotic
// activities) cannot read an EventStream (pm4py's TypeError) and keep the
// frame reading of the log shape, as Declare answers as the log (round BK).
//
// Each function returns nullopt where the model does not apply (no XES
// upload frame, a cell the legacy model cannot tell): the older path runs.

#include "minera/attribute_distribution.hpp"
#include "minera/attribute_kde.hpp"
#include "minera/boundary_activities.hpp"
#include "minera/case_arrival.hpp"
#include "minera/case_statistics.hpp"
#include "minera/event_log.hpp"
#include "minera/passed_time.hpp"
#include "minera/rework.hpp"
#include "minera/service_time.hpp"
#include "minera/variant_statistics.hpp"

#include <optional>

namespace minera {

[[nodiscard]] std::optional<ReworkResult> discover_rework_xes_stream(const EventLog& log,
                                                                     const ReworkOptions& options);
[[nodiscard]] std::optional<BoundaryActivitiesResult> discover_boundary_activities_xes_stream(
    const EventLog& log, const BoundaryActivitiesOptions& options);
[[nodiscard]] std::optional<VariantStatisticsResult> discover_variant_statistics_xes_stream(
    const EventLog& log, const VariantStatisticsOptions& options);
[[nodiscard]] std::optional<ServiceTimeResult> discover_service_time_xes_stream(const EventLog& log,
                                                                                const ServiceTimeOptions& options);

// Round IO: passed_time.log on the stream.
[[nodiscard]] std::optional<PassedTimeResult> discover_passed_time_xes_stream(const EventLog& log,
                                                                              const PassedTimeOptions& options);

[[nodiscard]] std::optional<CaseStatisticsResult> discover_case_statistics_xes_stream(
    const EventLog& log, const CaseStatisticsOptions& options);
[[nodiscard]] std::optional<CaseArrivalResult> discover_case_arrival_xes_stream(const EventLog& log,
                                                                                const CaseArrivalOptions& options);
[[nodiscard]] std::optional<AttributeDistributionResult> discover_event_distribution_xes_stream(
    const EventLog& log, const AttributeDistributionOptions& options);
[[nodiscard]] std::optional<AttributeKdeResult> discover_attribute_kde_xes_stream(const EventLog& log,
                                                                                const AttributeKdeOptions& options);

}  // namespace minera
