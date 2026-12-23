#include "minera/saw_nets.hpp"

#include <algorithm>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <utility>
#include <vector>

#include "minera/conformance.hpp"
#include "minera/inductive_miner.hpp"
#include "ocel_ids.hpp"
#include "ocpn_projection.hpp"

namespace minera {
namespace {

// An object type's traces as numbers: what each activity-only variant is, and
// each trace's variant and events. The events are kept beside the variants:
// one may be related to several objects of the type, whose multiplicity the
// activities alone would lose.
struct FlattenedTypeLog {
  std::vector<std::vector<std::string>> variants;
  std::vector<std::vector<std::uint32_t>> trace_events;  // rows of log.events
  std::vector<std::size_t> trace_variant_indices;
};

// What every type's flattening reads (round MT: looked up once, not for each
// type and relation).
struct FlatteningSource {
  const Ocel& log;
  ocel_ids::Relations ids;
  ocel_ids::ObjectSequences sequences;
  std::vector<std::uint32_t> objects;  // places, by id
  explicit FlatteningSource(const Ocel& source)
      : log(source), ids(source), sequences(ids), objects(ocel_ids::by_id(ids.objects)) {}
};

void write_json_string(std::ostringstream& out, const std::string& value) {
  out << '"';
  for (const unsigned char c : value) {
    switch (c) {
      case '"': out << "\\\""; break;
      case '\\': out << "\\\\"; break;
      case '\n': out << "\\n"; break;
      case '\r': out << "\\r"; break;
      case '\t': out << "\\t"; break;
      default: out << static_cast<char>(c); break;
    }
  }
  out << '"';
}

// `activities` numbers each event row's activity label, `names` the labels.
FlattenedTypeLog flatten_type(const FlatteningSource& source, const std::string& type,
                              const std::vector<std::uint32_t>& activities, const ocel_ids::PlaceTable& names) {
  // Each relation row is one event of its object's trace (an event related
  // twice to the object appears twice), in event order, as the per-type
  // miner reads it (round BZ, observed black-box).
  const auto& [log, ids, sequences, objects] = source;
  FlattenedTypeLog result;
  std::map<std::vector<std::uint32_t>, std::size_t> variant_index;
  for (const auto place : objects) {
    if (sequences.start[place] == sequences.start[place + 1] || log.objects[ids.object_row[place]].type != type) continue;
    std::vector<std::uint32_t> variant, events;
    for (auto i = sequences.start[place]; i < sequences.start[place + 1]; ++i) {
      events.push_back(ids.event_row[ids.event_of[sequences.relation[i]]]);
      variant.push_back(activities[events.back()]);
    }
    const auto [it, inserted] = variant_index.try_emplace(std::move(variant), result.variants.size());
    if (inserted) {
      auto& labels = result.variants.emplace_back();
      for (const auto activity : it->first) labels.emplace_back(names.id(activity));
    }
    result.trace_events.push_back(std::move(events));
    result.trace_variant_indices.push_back(it->second);
  }
  return result;
}

SawNet make_saw_net(const std::string& type, const PetriNet& net,
                   const FlattenedTypeLog& flattened) {
  SawNet result;
  result.object_type = type;
  result.net = net;
  const auto firing_sequences = replay_firing_sequences(net, flattened.variants);
  // Aggregate by original event across all object traces before converting
  // counts into a distribution.  This distinguishes one shared event linked
  // to two objects (multiplicity 2) from two separate events (multiplicity 1
  // observed twice).
  std::vector<std::vector<std::uint32_t>> firing_events(net.transitions().size());
  for (std::size_t trace = 0; trace < flattened.trace_events.size(); ++trace) {
    const auto variant_index = flattened.trace_variant_indices[trace];
    if (variant_index >= firing_sequences.size() ||
        !firing_sequences[variant_index]) {
      continue;
    }
    const auto& events = flattened.trace_events[trace];
    const auto& groups = *firing_sequences[variant_index];
    for (std::size_t group_index = 0; group_index < groups.size(); ++group_index) {
      // The final routing group has no event of its own and is attributed to
      // the trace's final event, matching the replay event association.
      const auto event = events[std::min(group_index, events.size() - 1)];
      for (const auto transition : groups[group_index])
        if (transition < firing_events.size()) firing_events[transition].push_back(event);
    }
  }
  for (std::size_t transition = 0; transition < firing_events.size(); ++transition) {
    auto& events = firing_events[transition];
    std::sort(events.begin(), events.end());
    for (std::size_t i = 0; i < events.size();) {
      auto next = i + 1;
      while (next < events.size() && events[next] == events[i]) ++next;
      result.transition_weights[transition][next - i]++;
      i = next;
    }
  }
  return result;
}

SawNet merge_saw_nets(const std::map<std::string, SawNet>& object_nets,
                     std::map<std::size_t, std::string>& place_types,
                     std::map<std::size_t, std::string>& silent_types,
                     std::map<std::string, std::string>& arc_types) {
  SawNet result;
  result.object_type = "multi";
  std::set<std::string> activities;
  for (const auto& [type, saw] : object_nets) {
    (void)type;
    activities.insert(saw.net.activities().begin(), saw.net.activities().end());
  }
  result.net.set_activities({activities.begin(), activities.end()});
  std::map<std::string, std::size_t> activity_index;
  for (std::size_t index = 0; index < result.net.activities().size(); ++index)
    activity_index[result.net.activities()[index]] = index;
  std::map<std::string, std::size_t> visible_transitions;

  bool set_source = false;
  for (const auto& [type, saw] : object_nets) {
    std::vector<std::size_t> places(saw.net.place_count());
    for (std::size_t place = 0; place < places.size(); ++place) {
      places[place] = result.net.add_place();
      place_types[places[place]] = type;
    }
    if (!set_source && !places.empty()) {
      result.net.set_source(places[saw.net.source()]);
      result.net.set_sink(places[saw.net.sink()]);
      set_source = true;
    }
    for (std::size_t index = 0; index < saw.net.transitions().size(); ++index) {
      const auto& transition = saw.net.transitions()[index];
      std::optional<std::size_t> activity;
      if (transition.activity) {
        activity = activity_index.at(saw.net.activities()[*transition.activity]);
      }
      const auto found_weights = saw.transition_weights.find(index);
      const SawWeightDistribution* weights =
          found_weights == saw.transition_weights.end() ? nullptr : &found_weights->second;
      std::size_t merged = result.net.transitions().size();
      if (activity) {
        const auto label = result.net.activities()[*activity];
        const auto existing = visible_transitions.find(label);
        if (existing != visible_transitions.end()) merged = existing->second;
      }
      if (merged == result.net.transitions().size()) {
        std::vector<std::size_t> inputs, outputs;
        for (const auto place : transition.inputs) inputs.push_back(places[place]);
        for (const auto place : transition.outputs) outputs.push_back(places[place]);
        merged = result.net.add_transition(activity, std::move(inputs),
                                           std::move(outputs));
        for (std::size_t arc = 0; arc < transition.inputs.size(); ++arc) {
          arc_types[std::to_string(merged) + ":input:" + std::to_string(arc)] = type;
          if (weights) result.arc_weights[std::to_string(merged) + ":input:" + std::to_string(arc)] = *weights;
        }
        for (std::size_t arc = 0; arc < transition.outputs.size(); ++arc) {
          arc_types[std::to_string(merged) + ":output:" + std::to_string(arc)] = type;
          if (weights) result.arc_weights[std::to_string(merged) + ":output:" + std::to_string(arc)] = *weights;
        }
        if (activity) {
          visible_transitions.emplace(result.net.activities()[*activity], merged);
        } else {
          silent_types[merged] = type;
        }
      } else {
        const auto input_offset = result.net.transitions()[merged].inputs.size();
        const auto output_offset = result.net.transitions()[merged].outputs.size();
        std::vector<std::size_t> additional_inputs;
        std::vector<std::size_t> additional_outputs;
        for (const auto place : transition.inputs) {
          const auto mapped = places[place];
          additional_inputs.push_back(mapped);
        }
        for (const auto place : transition.outputs) {
          const auto mapped = places[place];
          additional_outputs.push_back(mapped);
        }
        result.net.append_transition_arcs(
            merged, std::move(additional_inputs), std::move(additional_outputs));
        for (std::size_t arc = 0; arc < transition.inputs.size(); ++arc) {
          const auto key = std::to_string(merged) + ":input:" + std::to_string(input_offset + arc);
          arc_types[key] = type;
          if (weights) result.arc_weights[key] = *weights;
        }
        for (std::size_t arc = 0; arc < transition.outputs.size(); ++arc) {
          const auto key = std::to_string(merged) + ":output:" + std::to_string(output_offset + arc);
          arc_types[key] = type;
          if (weights) result.arc_weights[key] = *weights;
        }
      }
      if (weights) {
        for (const auto& [multiplicity, frequency] : *weights)
          result.transition_weights[merged][multiplicity] += frequency;
      }
    }
  }
  // Without object types (an OCEL without events, say) the merged net is
  // empty, no places at all, as the reference's multi SAW net is.
  return result;
}

void write_net(std::ostringstream& out, const SawNet& saw) {
  out << "{\"object_type\":";
  write_json_string(out, saw.object_type);
  out << ",\"place_count\":" << saw.net.place_count()
      << ",\"source\":" << saw.net.source()
      << ",\"sink\":" << saw.net.sink() << ",\"activities\":[";
  for (std::size_t i = 0; i < saw.net.activities().size(); ++i) {
    if (i != 0) out << ',';
    write_json_string(out, saw.net.activities()[i]);
  }
  out << "],\"transitions\":[";
  for (std::size_t i = 0; i < saw.net.transitions().size(); ++i) {
    if (i != 0) out << ',';
    const auto& transition = saw.net.transitions()[i];
    out << "{\"activity\":";
    if (transition.activity) out << *transition.activity;
    else out << "null";
    out << ",\"inputs\":[";
    for (std::size_t j = 0; j < transition.inputs.size(); ++j) {
      if (j != 0) out << ',';
      out << transition.inputs[j];
    }
    out << "],\"outputs\":[";
    for (std::size_t j = 0; j < transition.outputs.size(); ++j) {
      if (j != 0) out << ',';
      out << transition.outputs[j];
    }
    out << "],\"weight_distribution\":{";
    const auto weights = saw.transition_weights.find(i);
    if (weights != saw.transition_weights.end()) {
      bool first = true;
      for (const auto& [multiplicity, frequency] : weights->second) {
        if (!first) out << ',';
        first = false;
        write_json_string(out, std::to_string(multiplicity));
        out << ':' << frequency;
      }
    }
    out << "}}";
  }
  out << "]}";
}

}  // namespace

SawNetDiscoveryResult discover_saw_nets(const Ocel& log) {
  return discover_saw_nets(log, {});
}

SawNetDiscoveryResult discover_saw_nets(
    const Ocel& log, const SawNetDiscoveryOptions& options) {
  // Round DV: the reference flattens each object type's objects, so a log
  // read with a degenerate relations frame fails on its type once an object
  // exists (black-box; see ocel_relations_frame_degenerate).
  require_ocel_object_column(log, "ocel:type");
  if (!log.objects.empty()) require_ocel_relation_column(log, "ocel:type");
  // Selected activity labels name the transitions, but each type's log is
  // flattened from the objects whose canonical type equals the type label.
  std::optional<Ocel> projected;
  if (!ocel_labels_are_canonical(options.activity_attribute, options.object_type_attribute))
    projected = project_ocel_labels(log, options.activity_attribute, options.object_type_attribute, "SAW");
  OcpnDiscoveryOptions discovery_options;
  discovery_options.disable_fallthroughs = true;
  discovery_options.disable_strict_sequence_cut = true;
  discovery_options.require_related_object_types = false;
  discovery_options.mine_in_relation_order = true;
  discovery_options.annotated = false;
  discovery_options.activity_attribute = options.activity_attribute;
  discovery_options.object_type_attribute = options.object_type_attribute;
  const auto ocpn = discover_ocpn(log, discovery_options);
  const FlatteningSource source(log);
  ocel_ids::PlaceTable activity_names;
  std::vector<std::uint32_t> activities;
  for (const auto& event : (projected ? *projected : log).events) activities.push_back(activity_names.add(event.activity));
  SawNetDiscoveryResult result;
  for (const auto& type : ocpn.object_types) {
    const auto net_it = ocpn.petri_nets.find(type);
    if (net_it == ocpn.petri_nets.end()) continue;
    result.ot_saw_nets.emplace(
        type, make_saw_net(type, net_it->second, flatten_type(source, type, activities, activity_names)));
  }
  result.multi_saw_net = merge_saw_nets(
      result.ot_saw_nets, result.multi_place_object_types,
      result.multi_silent_transition_object_types,
      result.multi_arc_object_types);
  return result;
}

std::string saw_nets_json(const SawNetDiscoveryResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"SAW_NETS\",\"variant\":\"CLASSIC\",\"ot_saw_nets\":{";
  bool first = true;
  for (const auto& [type, saw] : result.ot_saw_nets) {
    if (!first) out << ',';
    first = false;
    write_json_string(out, type);
    out << ':';
    write_net(out, saw);
  }
  out << "},\"multi_saw_net\":";
  write_net(out, result.multi_saw_net);
  out << ",\"multi_place_object_types\":{";
  first = true;
  for (const auto& [place, type] : result.multi_place_object_types) {
    if (!first) out << ',';
    first = false;
    write_json_string(out, std::to_string(place));
    out << ':';
    write_json_string(out, type);
  }
  out << "},\"multi_silent_transition_object_types\":{";
  first = true;
  for (const auto& [transition, type] : result.multi_silent_transition_object_types) {
    if (!first) out << ',';
    first = false;
    write_json_string(out, std::to_string(transition));
    out << ':';
    write_json_string(out, type);
  }
  out << "},\"multi_arc_object_types\":{";
  first = true;
  for (const auto& [arc, type] : result.multi_arc_object_types) {
    if (!first) out << ',';
    first = false;
    write_json_string(out, arc);
    out << ':';
    write_json_string(out, type);
  }
  out << "}}";
  return out.str();
}

}  // namespace minera
