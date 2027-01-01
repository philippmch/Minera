#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "minera/activity_split.hpp"
#include "minera/attribute_value_repetition.hpp"
#include "minera/case_grouping.hpp"
#include "minera/event_log.hpp"
#include "minera/sampling.hpp"

namespace minera {

// How a time-range filter treats a trace.
enum class TimeFilterMode {
  // Keep only the events whose instant lies in the range; traces left empty
  // are dropped.
  events,
  // Keep only traces that lie entirely inside the range (bounds inclusive).
  // Both trace modes span a trace by its earliest and latest timestamp, as
  // the DataFrame filter does, not by its first and last events.
  traces_contained,
  // Keep only traces that overlap the range, as the DataFrame filter decides:
  // the earliest or latest instant lies strictly inside it, or the trace
  // spans the whole range (endpoints inclusive). A trace that only touches a
  // bound from outside is dropped.
  traces_intersecting,
  // Keep only traces whose earliest instant lies in the range (bounds
  // inclusive): the cases started in it, wherever they end (pm4py's
  // filter_traces_starting_in_timeframe).
  traces_starting,
  // Keep only traces whose latest instant lies in the range (bounds
  // inclusive): the cases that ended in it, wherever they started (pm4py's
  // filter_traces_completing_in_timeframe).
  traces_completing,
};

// How an attribute filter treats a trace.
enum class AttributeFilterMode {
  // Keep only the events that satisfy the attribute constraint; traces left
  // empty are dropped.
  events,
  // Keep whole traces by their events' attributes: a keep-set requires some
  // event to match, a remove-set drops the trace when any event matches, and
  // a bare key requires some event to carry it.
  traces,
};

// An ordered activity pair for the succession filters: `predecessor` is
// followed by `successor` — directly (adjacent events) or eventually (later
// anywhere in the same case), depending on the filter it feeds.
struct ActivityPair {
  std::string predecessor;
  std::string successor;
};

// An admitted trace pattern is an activity sequence. The special activity
// token "..." matches zero or more activities, so patterns can describe an
// exact variant ("A,B"), a prefix ("A,B,..."), a suffix ("...,A,B"), or an
// infix ("...,A,B,..."). Literal activities are matched exactly.
using TracePattern = std::vector<std::string>;

// Parses semicolon-separated trace patterns. Within each pattern, activities
// are comma-separated and surrounding whitespace is ignored. Empty patterns
// or activity tokens are rejected; "..." is the only wildcard token.
[[nodiscard]] std::vector<TracePattern> parse_trace_patterns(
    std::string_view text);

struct TracePatternFilterOptions {
  std::vector<TracePattern> patterns;
  bool positive = true;
};

// Exact activity-sequence admission. Unlike trace patterns, an admitted
// variant never treats any token specially. The empty sequence is valid and
// can be represented natively as an empty TracePattern.
struct AdmittedVariantFilterOptions {
  std::vector<TracePattern> variants;
  bool positive = true;
};

// Parses semicolon-separated exact variants. Activities are comma-separated;
// the token [] denotes the empty variant. Empty activities and empty variants
// (other than []) are rejected; ... is treated as a literal activity.
[[nodiscard]] std::vector<TracePattern> parse_admitted_variants(
    std::string_view text);

// Inclusive duration bounds for a complete trace, measured from its first
// event timestamp to its last event timestamp in input order.
struct CasePerformanceFilterOptions {
  std::optional<double> min_duration_seconds;
  std::optional<double> max_duration_seconds;
  // Round LM-C10: when non-empty, the duration counts only these weekly
  // working slots (seconds from Monday 00:00, start < end <= 604800), each
  // endpoint read on the clock its own timestamp is written in (a naive
  // time as written), so "over 3 working days" means what it says.
  std::vector<std::pair<double, double>> working_slots;
  // Round LM-C41: when non-empty, the event attribute holding when each step
  // started (a CSV log's "Start Time" or "Beginn" beside the end time). The
  // case then counts from its earliest step start no later than that step's
  // own timestamp (else its first event), as the app's Timing measures it.
  // A start without an offset is read on its event's own clock; numeric
  // dates such as "05.03.2024 14:10" are day-first when start_day_first.
  std::string start_key;
  bool start_day_first = false;
  // Round LM-C128: days off within the slots (see working_seconds_between).
  std::vector<std::int64_t> working_days_off;
};

// Inclusive event-count bounds for complete traces. The standalone case-size
// filter defaults to the conventional two-event lower bound; integrated
// LogFilterOptions fields keep zero as "unbounded" for compatibility.
struct CaseSizeFilterOptions {
  std::size_t min_length = 2;
  std::optional<std::size_t> max_length;
};

// Inclusive numeric range for one generic event attribute. Values are parsed
// as finite numbers; missing or non-numeric values never match. In event mode
// matching events survive as a projection; in trace mode the whole case is
// kept or dropped based on whether any event matches the range.
struct NumericAttributeFilterOptions {
  std::string attribute_key;
  std::optional<double> min_value;
  std::optional<double> max_value;
  AttributeFilterMode mode = AttributeFilterMode::events;
  bool positive = true;
};

// Retain events whose activity (or optional generic event attribute) belongs
// to the most frequent values in the input log. A zero limit intentionally
// produces an empty log; the default is the conventional top-25 limit.
struct TopActivitiesFilterOptions {
  std::size_t max_activities = 25;
  // Empty means the event's activity field. A non-empty key reads a generic
  // event attribute and drops events that do not carry that key.
  std::string attribute_key;
};

// Retain events whose activity/attribute value occurs in at least the given
// fraction of cases or events. With keep_once_per_case enabled, each value is
// counted at most once in any trace; otherwise every event occurrence counts.
// The threshold is inclusive and must be finite in [0, 1].
struct RelativeAttributeOccurrenceFilterOptions {
  std::string attribute_key;
  double min_relative_stake = 0.0;
  bool keep_once_per_case = true;
};

// Retain events whose activity/attribute value occurs at least the requested
// absolute number of times in the original log. Empty attribute_key means the
// activity field; a generic key drops events that do not carry it.
struct AttributeOccurrenceThresholdFilterOptions {
  std::string attribute_key;
  std::uint64_t min_occurrences = 1;
};

enum class FilterAnchorOccurrence { first, last };

// Prefix/suffix anchor behavior, as pm4py's filter_prefixes/filter_suffixes:
// a strict cut stops immediately before/after the anchor event and leaves it
// out; a non-strict cut keeps it. A missing anchor, or a cut that leaves no
// events, drops the trace (a DataFrame has no rows for it).
struct PrefixSuffixFilterOptions {
  std::string activity;
  bool strict = true;
  FilterAnchorOccurrence occurrence = FilterAnchorOccurrence::first;
};

// Parses a comma-separated list of successions ("a -> b, c -> d") into
// activity pairs, trimming spaces around each side. An entry without "->" or
// with an empty side throws std::invalid_argument. The shared syntax for the
// CLI's succession flags and the server's form fields.
//
// With `literal_labels` the labels keep their white space (DFG most_common_paths
// labels are literal, review Y1): only one space after a comma and one space
// on each side of the arrow are separator padding ("A -> B, C -> D" is
// (A, B), (C, D); " A  -> B" is (" A ", B)), and an entry that is empty
// before that padding is skipped.
[[nodiscard]] std::vector<ActivityPair> parse_activity_pairs(
    std::string_view text, bool literal_labels = false);

// Log-preprocessing options. Filters are applied in a fixed order so the result
// is well defined when several are combined: the case-attribute filter, then
// time range, then activity / resource / event-attribute projection, then the
// case-level event-attribute filter, then rework, then the succession
// (directly-/eventually-follows) filters, then the prefix/suffix cuts, then
// between-extraction, then trace length, then endpoints, then the variant
// filters (frequency, rank, coverage, and percentage), and finally the
// optional case-count limit.
// Round LM-C55: one more condition on a column's values, beside the attribute
// filter (which holds one column): keep the cases with one of `keep_values`
// on some event (on `activity`'s events alone when given), or leave out the
// cases with one of `remove_values`, as attribute_mode traces reads them.
struct AttributeCondition {
  std::string key;
  std::vector<std::string> keep_values;
  std::vector<std::string> remove_values;
  std::string activity;
};

// Round LM-C56: the time from one step to another in each case ("Triage to
// Resolved over 2 days"): from the earliest event of `from` to the earliest
// event of `to` at or after it, by their timestamps (in working time when
// `working_slots` is given, each time on its own wall clock as the case
// duration's slots read). A case meets it when it reached both and the time
// lies within the bounds (inclusive, either may be open); `keep` keeps those
// cases, otherwise they are left out (a case without both steps stays then).
struct StepSpanFilter {
  std::string from;
  std::string to;
  std::optional<double> min_seconds;
  std::optional<double> max_seconds;
  std::vector<std::pair<double, double>> working_slots;
  bool keep = true;
  // Round LM-C128: days off within the slots (see working_seconds_between).
  std::vector<std::int64_t> working_days_off;
};

// Round LM-C234: a moment of a case that another is held against.
struct CaseMoment {
  enum class Kind {
    // The date in the column `name`: beside a step's time the one of that
    // step where it has one, else the last one the case has.
    column,
    // When `name` was done, the last time.
    step,
    // The case's first event, and its last.
    start,
    end,
    // `name` itself, a written date.
    date,
    // Round LM-C239, of a column of steps only (OwnColumn::each_step): the
    // steps right before and right after the one looked at, and the first and
    // the last of its case.
    before,
    after,
    opening,
    closing,
  };
  Kind kind = Kind::column;
  std::string name;
  // "3/4/2025" in the column is 3 April (with_columns_found reads it off the
  // log; dates with dots are always written so).
  bool day_first = false;
};

// Round LM-C233: one thing a case is asked, to be combined with others (see
// LogFilterOptions::case_conditions).
struct CaseCondition {
  enum class Kind {
    // `step` is done between `min` and `max` times (a step recorded with its
    // start and its completion counts once for the two).
    step,
    // Some event (on `step` alone when given) has one of `values` in `key`,
    // read as the attribute filter reads it in traces mode.
    value,
    // Some event (on `step` when given) has `values[0]` in the text of `key`,
    // whatever the case of its letters.
    text,
    // No event (on `step` when given) has a value in `key`.
    blank,
    // Some event (on `step` when given) has a number from `min` to `max` in
    // `key`, both included. With `added_up` the numbers of all the case's
    // steps (on `step` when given) together, one with a start and a completion
    // once; a case without any adds up to none and does not meet it.
    number,
    // The case takes `min` to `max` seconds, as the case duration bounds
    // count them (`working_slots`, and a step-start column in `key`).
    duration,
    // From `step` to `other` it takes `min` to `max` seconds, as
    // StepSpanFilter counts them; without bounds it reaches both.
    span,
    // The case's first, or last, step is one of `values`.
    first,
    last,
    // `other` comes right after `step`, or (not `directly`) anywhere later.
    follows,
    // Round LM-C234: `moment` lies `min` to `max` seconds after `against`
    // (less than 0: before it). A date without a time of day is that whole
    // day: what falls on it is 0 from it, and between two such dates count
    // the days. Not met by a case that lacks either.
    gap,
    // `key` less `other_key`, both numbers, is from `min` to `max`.
    difference,
    // `key` has the same value as `other_key`, or another one; not met by a
    // case that lacks either.
    same,
    differ,
    // `min` to `max` different values in `key` (on `step` when given).
    distinct,
    // Round LM-C237: the phase of the process made of the steps in `values`,
    // which a case is in from its first step there until one of `elsewhere`
    // (the steps of the other phases): see `phase_measure`.
    phase,
    // Round LM-C239, of a column of steps only: the step right before the one
    // looked at (`after`: right after) is one of `values`; without values there
    // is one at all.
    beside,
    // `key` has the same value there as here, or another one; not met by a
    // step that lacks either.
    alike,
    unlike,
    // The step was done in the case before.
    repeated,
  };
  enum class PhaseMeasure {
    // The case comes to it `min` to `max` times (at all without bounds).
    visits,
    // It is in it `min` to `max` seconds, all its times there together, as
    // the duration bounds count them (`working_slots`, and a step-start
    // column in `key`); not met by a case that never comes to it.
    time,
    // It is the phase the case is in at its last step.
    last,
  };
  Kind kind = Kind::step;
  // Met by the cases that do not meet it otherwise.
  bool negated = false;
  std::string step;
  std::string other;
  std::string key;
  std::vector<std::string> values;
  std::optional<double> min;
  std::optional<double> max;
  bool directly = false;
  bool start_day_first = false;
  std::vector<std::pair<double, double>> working_slots;
  std::vector<std::int64_t> working_days_off;
  // The second column of `difference`, `same` and `differ`. Of each column
  // the values on its step count (`step`, and `other` for this one), without
  // one the last value the case has.
  std::string other_key;
  CaseMoment moment;
  CaseMoment against;
  PhaseMeasure phase_measure = PhaseMeasure::visits;
  std::vector<std::string> elsewhere;
  // `beside`, `alike` and `unlike`: the step after, not the one before.
  bool after = false;
  // Round LM-C241, `number`: what the numbers of the case add up to.
  bool added_up = false;
};

// Round LM-C235: a column the reader adds to the log, worked out for each case
// ("Late", "Margin", "Region group"): a case attribute from then on, for every
// other filter, view and download. See LogFilterOptions::own_columns.
struct OwnColumn {
  // One number of a case: what `sign` says is done with it to the result of
  // the terms before it, in their order (of the first one, "-" is less it).
  struct Term {
    enum class Kind {
      // A number in the column `key`, on `step`'s events alone when given:
      // the last or first one, or the sum, mean, least or largest of them.
      value,
      // How often `step` is done (as the condition `step` counts it), or how
      // many events the case has without one.
      times,
      // How many different values `key` has, on `step` when given.
      distinct,
      // The time from `from` to `to`, in `unit` seconds: between two steps as
      // StepSpanFilter measures it, from the case's start to its end as the
      // case duration bounds do (`key` a step-start column), else as the
      // condition `gap` holds two moments against each other.
      time,
      // `number` itself.
      constant,
      // Round LM-C239, of a column of steps only: the how-manieth time the
      // step is done in its case (1 the first), and the how-manieth of all the
      // case's steps it is.
      turn,
      place,
      // Round LM-C348, of a column of cases only, which looks at the other
      // cases with the same `key` (a customer, a machine: what a case's first
      // step with a value says). `earlier`: how many of them began before this
      // one, or (`which` open) had not had their last step by then. `since`:
      // the time from the last one to the start of this one, in `unit`
      // seconds: from when the one that went on longest had its last step
      // (`ended`; 0 while it is still to come), or from when the last of them
      // began (`began`); none for the first one. Of cases that begin at the
      // same moment the log's order says which comes first.
      earlier,
      since,
      // Round LM-C350, of the same cases: how long the last one that began
      // before this one took, in `unit` seconds (none while it is still to have
      // its last step), and how many of the last ones, one after another, had
      // come to `step` when this one began (0 where the last one had not).
      took,
      streak,
    };
    // `before` and `after`: the one of the step right before or after, of a
    // column of steps only. `any` to `began`: see `earlier` and `since`.
    enum class Which { last, first, sum, mean, least, largest, before, after, any, open, ended, began };
    char sign = '+';  // + - * /
    Kind kind = Kind::value;
    std::string key;
    std::string step;
    Which which = Which::last;
    CaseMoment from;
    CaseMoment to;
    double unit = 86400.0;
    bool start_day_first = false;
    std::vector<std::pair<double, double>> working_slots;
    std::vector<std::int64_t> working_days_off;
    double number = 0.0;
  };
  // `value` for the cases that meet one condition of each of `when`'s groups.
  struct Rule {
    std::string value;
    std::vector<std::vector<CaseCondition>> when;
  };
  enum class Kind {
    // The value of the first of `rules` a case meets, else `otherwise` (none
    // when that is empty).
    rules,
    // The number the `terms` come to; none for a case that lacks one of them.
    number,
    // The value of `key` on `step` (the case's when empty), the last or first;
    // of a column of steps the one of the step `beside` it.
    taken,
    // Round LM-C349, of a column of cases only: what the last case with the
    // same value of `among` (a customer, a machine; see Term::Kind::earlier) that
    // began before this one was like by the time this one did: "Yes" or "No"
    // to whether it had come to `step`, or without one the last value it had in
    // `key` ("concept:name": its last step). None for the first one.
    previous,
  };
  enum class Beside { none, before, after };
  std::string name;
  Kind kind = Kind::rules;
  // Round LM-C238: worked out for every step by itself, as if it were the
  // only one of its case, and added to the step and not to the case (the team
  // of whoever did it, price times quantity). The case's own columns can be
  // asked about, a moment `start` or `end` is the step's time.
  // Round LM-C239: it can look at the steps beside it in the case, in the
  // log's order. Where steps are recorded with their start and their completion
  // the two are one step: the one before is the last one completed before it
  // began, the one after the next to begin once it was completed.
  bool each_step = false;
  std::vector<Rule> rules;
  std::string otherwise;
  std::vector<Term> terms;
  std::string key;
  std::string step;
  bool first = false;
  Beside beside = Beside::none;
  std::string among;
};

struct LogFilterOptions {
  // Time-range bounds as ISO-8601 timestamps (a bare date reads as midnight
  // UTC); an empty string leaves that side unbounded. Both bounds are
  // inclusive. Events whose timestamp is missing or unparseable count as
  // outside any range, so they never satisfy an active time filter. A non-empty
  // bound that is not a recognizable timestamp makes the filter throw.
  std::string time_from;
  std::string time_to;
  TimeFilterMode time_mode = TimeFilterMode::events;
  // Optional complete-case duration bounds, applied before event projection.
  // Traces with an empty or unparseable first/last timestamp are excluded
  // whenever either bound is active.
  std::optional<double> min_case_duration_seconds;
  std::optional<double> max_case_duration_seconds;
  // Weekly working slots the case duration bounds count in (round LM-C10;
  // see CasePerformanceFilterOptions::working_slots). Empty: calendar time.
  std::vector<std::pair<double, double>> case_duration_working_slots;
  // Round LM-C128: days off within them (see working_seconds_between).
  std::vector<std::int64_t> case_duration_working_days_off;
  // Round LM-C41: the step-start column the case duration bounds count from
  // (see CasePerformanceFilterOptions::start_key). Empty: the first event.
  std::string case_duration_start_key;
  bool case_duration_start_day_first = false;
  // Activity projection. When `keep_activities` is non-empty, only events whose
  // activity appears in it survive; `remove_activities` then drops any listed
  // activity. An empty list means "no constraint" for that field.
  std::vector<std::string> keep_activities;
  std::vector<std::string> remove_activities;

  // Resource (performer) projection, applied like the activity projection but on
  // each event's resource attribute: `keep_resources` keeps only events done by
  // a listed resource, `remove_resources` then drops events by a listed one. An
  // event with no resource is never kept by `keep_resources` and never dropped
  // by `remove_resources`. Empty lists mean "no constraint".
  std::vector<std::string> keep_resources;
  std::vector<std::string> remove_resources;

  // Lifecycle projection, applied like the resource projection but on each
  // event's lifecycle transition (exact match, so filter with the log's own
  // spelling): `keep_lifecycles` keeps only events with a listed transition —
  // e.g. {"complete"} reduces a start/complete log to atomic events for
  // discovery — and `remove_lifecycles` then drops events with a listed one.
  // An event without a lifecycle is never kept by `keep_lifecycles` and never
  // dropped by `remove_lifecycles`. Empty lists mean "no constraint".
  std::vector<std::string> keep_lifecycles;
  std::vector<std::string> remove_lifecycles;

  // Generic attribute filter on one event-attribute key (any extra CSV column
  // or non-standard XES attribute). With `attribute_key` set: a non-empty
  // `keep_attribute_values` keeps only events carrying the key with a listed
  // value; `remove_attribute_values` then drops events whose value is listed
  // (events without the key are never kept by a keep-set and never dropped by
  // a remove-set, like the resource filter); with both lists empty, only
  // events carrying the key at all survive. `attribute_mode` switches from
  // filtering events to keeping/dropping whole cases by the same match.
  // Value lists without a key are a caller error and throw.
  std::string attribute_key;
  std::vector<std::string> keep_attribute_values;
  std::vector<std::string> remove_attribute_values;
  AttributeFilterMode attribute_mode = AttributeFilterMode::events;
  // Optional step for the trace-mode attribute filter: only the events of
  // this activity are read, so a case is kept when "Approve" carried a kept
  // value (and dropped when "Approve" carried a removed one), whatever the
  // case's other steps carry. Needs an attribute key and traces mode.
  std::string attribute_activity;
  // Optional numeric range over one generic event attribute. This is
  // independent of the string-valued attribute filter above.
  std::optional<NumericAttributeFilterOptions> numeric_attribute;

  // Optional frequency-based event projections. Counts are derived from the
  // original input log before the ordinary per-trace projection so combining
  // these options remains deterministic.
  std::optional<TopActivitiesFilterOptions> top_activities;
  std::optional<RelativeAttributeOccurrenceFilterOptions>
      relative_attribute_occurrence;
  std::optional<AttributeOccurrenceThresholdFilterOptions>
      attribute_occurrence_threshold;

  // Case-attribute filter on one trace-attribute key (a scalar XES trace
  // attribute, or a `case:` CSV column). Always trace-level: with
  // `case_attribute_key` set, a non-empty `keep_case_attribute_values` keeps
  // only cases carrying the key with a listed value;
  // `remove_case_attribute_values` then drops cases whose value is listed
  // (cases without the key are never kept by a keep-set and never dropped by
  // a remove-set); with both lists empty, only cases carrying the key at all
  // survive. Value lists without a key are a caller error and throw.
  std::string case_attribute_key;
  std::vector<std::string> keep_case_attribute_values;
  std::vector<std::string> remove_case_attribute_values;

  // Cases picked by their id (the case id as imported, before any split): a
  // non-empty keep list keeps only the listed cases, a remove list drops the
  // listed ones. For selections a reader makes from the cases themselves
  // (cases that finished after their due date), which no attribute names.
  std::vector<std::string> keep_case_ids;
  std::vector<std::string> remove_case_ids;

  // Rework: keep only traces where `rework_activity` occurs at least
  // `rework_min_occurrences` times (a repeated activity signals rework). An
  // empty activity disables the filter; the minimum defaults to 2, the smallest
  // count that means repetition.
  std::string rework_activity;
  std::uint64_t rework_min_occurrences = 2;

  // Succession filters, judged on the projected traces. A keep-list keeps
  // only cases exhibiting at least one listed succession; a remove-list then
  // drops cases exhibiting any listed one. "Directly" means the successor is
  // the very next event; "eventually" means it occurs anywhere later in the
  // same case (so a pair (a, a) matches a case where the activity repeats).
  // Empty lists mean "no constraint".
  std::vector<ActivityPair> keep_directly_follows;
  std::vector<ActivityPair> remove_directly_follows;
  std::vector<ActivityPair> keep_eventually_follows;
  std::vector<ActivityPair> remove_eventually_follows;

  // Round LM-C46: handovers of work, as (from, to) resource pairs: a case
  // hands work from "Huber" to "Kaya" where an event done by Huber is
  // directly followed by one done by Kaya (an event without a resource breaks
  // the chain, as the resource network counts handovers). A keep-list keeps
  // only cases with at least one listed handover; a remove-list then drops
  // cases with any. Judged on the projected traces, after the renames.
  std::vector<std::pair<std::string, std::string>> keep_handovers;
  std::vector<std::pair<std::string, std::string>> remove_handovers;

  // Round LM-C55: more columns' values on whole cases, each as the attribute
  // filter in traces mode (see AttributeCondition), all of them met: a search
  // of two columns ("Category: VPN Priority: P1"), or a second column kept
  // from Cases by attribute, is a filter of its own rather than case ids.
  // Judged on the projected traces, after the renames.
  std::vector<AttributeCondition> attribute_conditions;

  // Round LM-C56: the time from one step to another (see StepSpanFilter), a
  // filter of its own rather than case ids. Judged on the projected traces,
  // after the renames.
  std::optional<StepSpanFilter> step_span;

  // Round LM-C233: conditions on whole cases, in groups: a case is kept when
  // it meets at least one condition of every group ("Amount from 10,000 or
  // Customer VIP" and "Reopened at least twice"). Judged on the projected
  // traces, after the renames.
  std::vector<std::vector<CaseCondition>> case_conditions;

  // Round LM-C240: which steps count. A step stays when one condition of each
  // group is true of it, asked of the step as if it were the only one of its
  // case (see OwnColumn::each_step), with those beside it as the log has them;
  // the events of one step, its start and its completion, stay or go together,
  // by what the last of them says. A case left without a step goes too. The
  // steps go after the renames and the reader's own columns and before every
  // other filter, which sees the cases as they are then.
  std::vector<std::vector<CaseCondition>> step_conditions;

  // Trace-pattern filtering. Any admitted pattern may match. A positive
  // filter keeps matching traces; a negative filter keeps non-matching ones.
  // Patterns are judged after the ordinary event projection and before the
  // remaining case-level filters.
  std::vector<TracePattern> trace_patterns;
  bool trace_pattern_positive = true;

  // Exact admitted-variant filtering, applied after ordinary event
  // projection. Positive polarity keeps only admitted variants; negative
  // polarity removes them. Duplicate admitted variants are harmless and
  // retained in their supplied order.
  std::vector<TracePattern> admitted_variants;
  bool admitted_variants_positive = true;

  // Prefix/suffix cuts: reduce each case to its head before the first (or
  // last) occurrence of `prefix_activity`, and/or its tail after the first (or
  // last) occurrence of `suffix_activity`. Strict cuts leave the anchor out;
  // non-strict cuts keep it. Cases without the anchor, or left empty, are
  // dropped. Both may be set; the prefix cut applies first, so the suffix
  // anchor is sought inside the kept head.
  std::string prefix_activity;
  std::string suffix_activity;
  bool prefix_strict = true;
  bool suffix_strict = true;
  FilterAnchorOccurrence prefix_occurrence = FilterAnchorOccurrence::first;
  FilterAnchorOccurrence suffix_occurrence = FilterAnchorOccurrence::first;

  // Between-extraction: cut each trace into the subtraces that run from an
  // occurrence of `between_start` to the next occurrence of `between_end`, both
  // endpoints included, as pm4py's DataFrame filter_between cuts them. A trace
  // can yield several subtraces, each its own case suffixed ##@@0, ##@@1, …
  // (always suffixed, counted from 0), or none, in which case it is dropped.
  // When the two are equal the closing event opens the next subtrace and
  // belongs to it only. Both must be set together; setting only one throws.
  std::string between_start;
  std::string between_end;

  // Trace-length bounds on the projected traces (0 = unbounded).
  std::size_t min_length = 0;
  std::size_t max_length = 0;
  // Keep only the first max_cases surviving traces, preserving input order.
  // An engaged zero intentionally drops every case.
  std::optional<std::size_t> max_cases;

  // Endpoint constraints: keep only traces that start (respectively end) with
  // one of the listed activities. Empty means "any". With positive=false,
  // traces whose endpoint is in the list are excluded instead.
  std::vector<std::string> start_activities;
  std::vector<std::string> end_activities;
  bool start_activities_positive = true;
  bool end_activities_positive = true;

  // Variant selection. Keep only traces whose variant (its activity sequence)
  // occurs at least `min_variant_frequency` times; when `top_variants` is
  // engaged, only the `top_variants` most frequent variants (an engaged zero
  // keeps none, as pm4py.filter_variants_top_k(log, 0) does); and when
  // `variant_coverage` is non-zero, the most frequent variants that together
  // cover at least that share of the surviving cases ((0, 1]; a value outside
  // that range throws). The optional minimum/maximum coverage fields compare
  // each variant's own case share inclusively. `variant_percentage` ranks
  // variants by frequency and keeps enough cases to reach the requested
  // cumulative share, retaining all variants tied at the boundary; it keeps
  // at least the most frequent variant even when the percentage is zero.
  // A variant must satisfy every active constraint. All default to "keep
  // everything".
  std::uint64_t min_variant_frequency = 0;
  std::optional<std::size_t> top_variants;
  double variant_coverage = 0.0;
  std::optional<double> variant_min_coverage;
  std::optional<double> variant_max_coverage;
  std::optional<double> variant_percentage;

  // Optional case split at one or more activities. The operation runs after
  // the ordinary per-trace projections and before variant selection.
  std::vector<std::string> activity_split_activities;
  std::string activity_split_separator = "##@@";
  ActivitySplitCutMode activity_split_cut_mode = ActivitySplitCutMode::kThis;

  // Optional whole-trace attribute/value repetition range.
  std::optional<AttributeValueRepetitionOptions> attribute_value_repetition;

  // Optional case-grouping transformations. Each is applied after ordinary
  // projections and before variant selection.
  std::optional<ConsecutiveActivityGroupingOptions>
      consecutive_activity_grouping;
  std::optional<TimestampCaseGroupingOptions> timestamp_case_grouping;

  // Name each step by its activity and its lifecycle transition
  // ("Accepted+In Progress"), as an XES classifier on concept:name and
  // lifecycle:transition names them. For logs whose transitions are statuses
  // of the step (BPIC 2013's "In Progress", "Wait - User", ...) rather than
  // start and complete. Events without a transition keep their activity. It
  // runs first (after sampling), so every other filter sees the new names.
  bool activity_with_lifecycle = false;

  // Round LM-C43: steps given another name, as (from, to) pairs: "Reminder
  // 1" and "Reminder 2" both named "Reminder" merge into one step, a
  // misspelt "Pruefung" named "Prüfung" joins it. Each event is looked up
  // once (no chains: a -> b and b -> c rename a to b). It runs right after
  // the status names above, so every other filter, the miners and the
  // downloads see the new names. A name listed twice, or an empty name,
  // is refused.
  std::vector<std::pair<std::string, std::string>> rename_activities;

  // Round LM-C44: resources given another name, as (from, to) pairs, the
  // same way ("huber" and "Huber " named "Huber" are one person). Runs right
  // after the step renames; events without a resource are left alone.
  std::vector<std::pair<std::string, std::string>> rename_resources;

  // Round LM-C45: values of another column given another name, as (column,
  // old value, new value) triples, the same way ("nord" and "Nord " in
  // "Region" named "Nord"). Runs right after the resource renames, on the
  // case attributes (XES trace attributes, CSV `case:` cells) and the event
  // cells of that column holding that text; numbers, dates, lists and empty
  // cells are left alone, as are the case id, step, time and resource
  // columns (their own renames above). A (column, value) listed twice, or an
  // empty column or value, is refused.
  struct ValueRename {
    std::string key;
    std::string from;
    std::string to;
    bool operator==(const ValueRename&) const = default;
  };
  std::vector<ValueRename> rename_values;

  // Round LM-C235: columns of the reader's own (see OwnColumn), added to every
  // case as case attributes (those of `each_step` to every event), in their
  // order: one can be worked out from those before it. Runs right after the renames, so they read the new names and
  // every other filter can ask about them. A name the log's cases or events
  // have already, or one listed twice, is refused.
  std::vector<OwnColumn> own_columns;

  // Optional seeded sampling (pm4py.sample_cases / sample_events, see
  // minera/sampling.hpp). It runs before every other filter, on the log as
  // imported, so a seeded request reproduces the reference call on the
  // imported data.
  std::optional<LogSamplingOptions> sampling;

  [[nodiscard]] bool any() const {
    return !time_from.empty() || !time_to.empty() ||
           !keep_activities.empty() || !remove_activities.empty() ||
           !keep_resources.empty() || !remove_resources.empty() ||
           !keep_lifecycles.empty() || !remove_lifecycles.empty() ||
           !attribute_key.empty() || !keep_attribute_values.empty() ||
           !remove_attribute_values.empty() ||
           numeric_attribute.has_value() ||
           top_activities.has_value() ||
           relative_attribute_occurrence.has_value() ||
           attribute_occurrence_threshold.has_value() ||
           !case_attribute_key.empty() ||
           !keep_case_attribute_values.empty() ||
           !remove_case_attribute_values.empty() ||
           !keep_case_ids.empty() || !remove_case_ids.empty() ||
           !attribute_activity.empty() ||
           !rework_activity.empty() ||
           !keep_directly_follows.empty() ||
           !remove_directly_follows.empty() ||
           !keep_eventually_follows.empty() ||
           !remove_eventually_follows.empty() ||
           !keep_handovers.empty() || !remove_handovers.empty() ||
           !attribute_conditions.empty() || step_span.has_value() ||
           !case_conditions.empty() || !step_conditions.empty() ||
           !trace_patterns.empty() ||
           !admitted_variants.empty() ||
           min_case_duration_seconds.has_value() ||
           max_case_duration_seconds.has_value() ||
           !prefix_activity.empty() || !suffix_activity.empty() ||
           !prefix_strict || !suffix_strict ||
           prefix_occurrence != FilterAnchorOccurrence::first ||
           suffix_occurrence != FilterAnchorOccurrence::first ||
           !between_start.empty() || !between_end.empty() ||
           min_length != 0 || max_length != 0 || !start_activities.empty() ||
           !end_activities.empty() || max_cases.has_value() ||
           min_variant_frequency > 1 ||
           top_variants.has_value() || variant_coverage != 0.0 ||
           variant_min_coverage.has_value() ||
           variant_max_coverage.has_value() || variant_percentage.has_value() ||
           !activity_split_activities.empty() ||
           attribute_value_repetition.has_value() ||
           consecutive_activity_grouping.has_value() ||
           timestamp_case_grouping.has_value() || sampling.has_value() ||
           activity_with_lifecycle || !rename_activities.empty() ||
           !rename_resources.empty() || !rename_values.empty() ||
           !own_columns.empty();
  }
};

// Maps a time-filter mode name ("events", "traces_contained",
// "traces_intersecting", "traces_starting" or "traces_completing") to the
// mode, or nullopt when the name is not one of the five.
[[nodiscard]] std::optional<TimeFilterMode> parse_time_filter_mode(
    std::string_view name);

// Maps an attribute-filter mode name ("events" or "traces") to the mode, or
// nullopt when the name is neither.
[[nodiscard]] std::optional<AttributeFilterMode> parse_attribute_filter_mode(
    std::string_view name);

// Returns a new event log containing the traces and events that survive the
// requested filters. Traces left empty by activity projection are dropped.
[[nodiscard]] EventLog filter_event_log(const EventLog& event_log,
                                        const LogFilterOptions& options);
// The same filter on a log the caller gives up: a case kept whole is moved
// into the result instead of copied (a filtered re-mine of Road Traffic
// Fines copied 486k events for 2.2 s). The answer equals the copying
// overload's; `event_log` is left valid but unspecified.
[[nodiscard]] EventLog filter_event_log(EventLog&& event_log,
                                        const LogFilterOptions& options);
// Round LM-C182: a filter of values names a column as the log it was made on
// holds it, on the events or on the case ("origin" of a table, "case:origin"
// of an XES file). Kept under a name, or typed into the form, it is used on a
// log that holds the column in the other place, where it kept no case at all.
// `options` with each such column named as `log` holds it: only one that is
// nowhere in the named place and is in the other, so a filter that finds its
// column stays as it is. filter_event_log itself reads the place named.
[[nodiscard]] LogFilterOptions with_columns_found(const EventLog& log, LogFilterOptions options);

// Round LM-C35: when `options` hold whole-case filters only (cases kept or
// left out by id, by a case attribute, or by an event attribute in traces
// mode, with or without a step), a test of one case that filter_event_log
// would give it: the cases it refuses are the ones the filter drops, the
// others come out of it unchanged. Empty when any other filter is set, or the
// options are ones filter_event_log refuses (it then answers as before).
[[nodiscard]] std::function<bool(const Trace&)> whole_case_filter(const LogFilterOptions& options);

// Round PH: when `options` leave steps out one by one (by activity, resource,
// lifecycle, a value of the event or a period that cuts cases) and test
// nothing else but the case as it stood before (its id, a case attribute, its
// duration, a period read on whole cases), the two tests that say it all:
// filter_event_log keeps exactly the steps `keeps_event` keeps of the cases
// `keeps_case` keeps, unchanged, and drops a case left without any. Empty
// when any other filter is set, or the options are ones it refuses.
struct StepFilter {
  std::function<bool(const Trace&)> keeps_case;
  std::function<bool(const Trace&, const Event&)> keeps_event;
};
[[nodiscard]] std::optional<StepFilter> step_filter(const LogFilterOptions& options);

// Round LM-C233: a test of one case by one condition. Throws
// std::invalid_argument for a condition that lacks what its kind needs, and
// for one that only a step can be asked (looks_beside).
[[nodiscard]] std::function<bool(const Trace&)> case_condition_test(const CaseCondition& condition);

// Round LM-C239: whether a condition, or a column, is about the steps beside
// the one looked at.
[[nodiscard]] bool looks_beside(const CaseCondition& condition);
[[nodiscard]] bool looks_beside(const OwnColumn& column);

// Round LM-C240: for each condition of LogFilterOptions::step_conditions, in
// their order, how many events of `log` stay by it alone. Throws
// std::invalid_argument for one that cannot be asked.
[[nodiscard]] std::vector<std::size_t> events_meeting(const EventLog& log,
                                                      const std::vector<std::vector<CaseCondition>>& groups);

// Round LM-C235: the value `column` has for a case, as the attribute it adds
// (its key the column's name); nullopt where it has none. Throws
// std::invalid_argument for a column that lacks what its kind needs. One of
// `each_step` is asked with a case of that step alone (see
// each_step_alone); what it asks of the steps beside it has no answer then.
// A column that looks at other cases (looks_at_other_cases) has no value by a
// case alone: see own_column_values.
[[nodiscard]] std::function<std::optional<EventAttribute>(const Trace&)> own_column_value(const OwnColumn& column);

// Round LM-C348: whether a column's value depends on the other cases of the log,
// so that it cannot be worked out for some of them at a time.
[[nodiscard]] bool looks_at_other_cases(const OwnColumn& column);

// The same for a case of `log`, by its place in it; `log` is read now, and not
// kept.
[[nodiscard]] std::function<std::optional<EventAttribute>(const Trace&, std::size_t)> own_column_values(
    const EventLog& log, const OwnColumn& column);

// Round LM-C238: calls `each` for every event of `trace` with the case as if
// that event were its only one. Nothing is copied: what `each` changes in the
// event is changed in `trace`, which is whole again afterwards.
void each_step_alone(Trace& trace, const std::function<void(Trace& alone)>& each);

// Round MH: the variant filters (top variants, coverage, frequency, share)
// decided on a log's cases before any is copied. When every other filter set
// tests each case as it stands (whole_case_filter), clears `kept` (one flag
// per case of `log`, those already refused cleared) to the cases the whole
// filter keeps and answers true; filter_event_log of the kept cases under
// without_variant_pass(options) is then filter_event_log's answer on the
// whole log. False, with `kept` unchanged, otherwise.
[[nodiscard]] bool narrow_to_variant_pass(const EventLog& log, const LogFilterOptions& options, std::vector<char>& kept);
[[nodiscard]] LogFilterOptions without_variant_pass(LogFilterOptions options);

// Round NV: `options` without its tests of the values in whole cases, once
// whole_case_filter or narrow_to_variant_pass has left only the cases that
// meet them: each step of the cases kept was looked at a second time.
[[nodiscard]] LogFilterOptions without_decided_values(LogFilterOptions options);

// Standalone trace-pattern filter preserving log- and trace-level metadata.
[[nodiscard]] EventLog filter_trace_patterns(
    const EventLog& event_log, const TracePatternFilterOptions& options);

[[nodiscard]] EventLog filter_admitted_variants(
    const EventLog& event_log,
    const AdmittedVariantFilterOptions& options);

[[nodiscard]] EventLog filter_case_performance(
    const EventLog& event_log, const CasePerformanceFilterOptions& options);

// Working seconds between two timestamp texts in a weekly schedule (round
// LM-C10), each read on its own written offset; nullopt when either does not
// parse. Zero when the end is not after the start.
// Round LM-C128: `days_off` are days nobody works though their weekday is a
// working day (public holidays), as days since 1970-01-01 on the same wall
// clock, in order and each once; their hours count nothing.
[[nodiscard]] std::optional<double> working_seconds_between(
    std::string_view start, std::string_view end,
    const std::vector<std::pair<double, double>>& slots,
    const std::vector<std::int64_t>& days_off = {});

[[nodiscard]] EventLog filter_case_size(
    const EventLog& event_log, const CaseSizeFilterOptions& options);

[[nodiscard]] EventLog filter_case_size(
    const EventLog& event_log, std::size_t min_length = 2,
    std::optional<std::size_t> max_length = std::nullopt);

[[nodiscard]] EventLog filter_numeric_attribute(
    const EventLog& event_log,
    const NumericAttributeFilterOptions& options);

[[nodiscard]] EventLog filter_top_activities(
    const EventLog& event_log, const TopActivitiesFilterOptions& options);

[[nodiscard]] EventLog filter_relative_attribute_occurrence(
    const EventLog& event_log,
    const RelativeAttributeOccurrenceFilterOptions& options);

[[nodiscard]] EventLog filter_attribute_occurrence_threshold(
    const EventLog& event_log,
    const AttributeOccurrenceThresholdFilterOptions& options);

// Compatibility spelling for the classic absolute attribute threshold helper.
[[nodiscard]] inline EventLog filter_log_by_attribute_occurrence_threshold(
    const EventLog& event_log, std::string attribute_key,
    std::uint64_t min_occurrences) {
  return filter_attribute_occurrence_threshold(
      event_log,
      AttributeOccurrenceThresholdFilterOptions{std::move(attribute_key),
                                                min_occurrences});
}

// Endpoint filters preserve complete traces and metadata. Positive mode keeps
// listed endpoints; negative mode drops them. Empty activity lists are a
// no-op for positive mode and invalid for negative mode.
[[nodiscard]] EventLog filter_start_activities(
    const EventLog& event_log, const std::vector<std::string>& activities,
    bool positive = true);

[[nodiscard]] EventLog filter_end_activities(
    const EventLog& event_log, const std::vector<std::string>& activities,
    bool positive = true);

// Variant-frequency selection helpers. Coverage bounds are inclusive shares
// of the input cases; percentage is a cumulative top-variant target.
[[nodiscard]] EventLog filter_variants_top_k(const EventLog& event_log,
                                             std::size_t k);

[[nodiscard]] EventLog filter_variants_by_coverage_percentage(
    const EventLog& event_log, double min_coverage_percentage);

[[nodiscard]] EventLog filter_variants_by_maximum_coverage_percentage(
    const EventLog& event_log, double max_coverage_percentage);

[[nodiscard]] EventLog filter_log_variants_percentage(
    const EventLog& event_log, double percentage = 0.8);

// The historical pluralized variant helper keeps the most frequent variants
// until the requested cumulative case share is reached.
[[nodiscard]] inline EventLog filter_variants_variants_percentage(
    const EventLog& event_log, double percentage = 0.0) {
  return filter_log_variants_percentage(event_log, percentage);
}

// Compatibility spellings used by the classic filtering surface.
[[nodiscard]] inline EventLog filter_log_on_max_no_activities(
    const EventLog& event_log, std::size_t max_no_activities = 25) {
  return filter_top_activities(
      event_log, TopActivitiesFilterOptions{max_no_activities, {}});
}

[[nodiscard]] inline EventLog filter_log_relative_occurrence_event_attribute(
    const EventLog& event_log, double min_relative_stake,
    std::string attribute_key = {}, bool keep_once_per_case = true) {
  return filter_relative_attribute_occurrence(
      event_log,
      RelativeAttributeOccurrenceFilterOptions{std::move(attribute_key),
                                               min_relative_stake,
                                               keep_once_per_case});
}

[[nodiscard]] EventLog filter_prefix(
    const EventLog& event_log, const PrefixSuffixFilterOptions& options);

[[nodiscard]] EventLog filter_suffix(
    const EventLog& event_log, const PrefixSuffixFilterOptions& options);

inline EventLog filter_prefixes(
    const EventLog& event_log, const PrefixSuffixFilterOptions& options) {
  return filter_prefix(event_log, options);
}

inline EventLog filter_suffixes(
    const EventLog& event_log, const PrefixSuffixFilterOptions& options) {
  return filter_suffix(event_log, options);
}

[[nodiscard]] EventLog filter_ncases(const EventLog& event_log,
                                     std::size_t max_cases = 1000);

inline EventLog filter_on_case_size(
    const EventLog& event_log, std::size_t min_length = 2,
    std::optional<std::size_t> max_length = std::nullopt) {
  return filter_case_size(event_log, min_length, max_length);
}

inline EventLog filter_on_ncases(const EventLog& event_log,
                                 std::size_t max_cases = 1000) {
  return filter_ncases(event_log, max_cases);
}

[[nodiscard]] inline EventLog trace_filter(
    const EventLog& event_log, const TracePatternFilterOptions& options) {
  return filter_trace_patterns(event_log, options);
}

}  // namespace minera
