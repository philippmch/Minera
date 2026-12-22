#include "tree_trace_alignment.hpp"

#include <algorithm>
#include <functional>
#include <limits>
#include <unordered_map>

namespace minera::detail {
namespace {

constexpr std::uint32_t kNone = std::numeric_limits<std::uint32_t>::max();
constexpr std::int32_t kFar = std::numeric_limits<std::int32_t>::max() / 4;
constexpr std::size_t kMostWork = 400'000'000;

// A subtree down to its parallel nodes, as an automaton. A parallel node is
// one edge; each of its branches is a frame of its own.
struct Edge {
  std::uint32_t to = 0;
  std::int32_t cost = 0;             // 0 silent, 1 a model move
  std::uint32_t activity = kNone;    // of a model move
  std::uint32_t parallel = kNone;    // the parallel node to pass
};
struct Leaf {
  std::uint32_t from = 0, to = 0;
};
struct Parallel {
  std::uint32_t to = 0;
  std::vector<std::uint32_t> branches;  // frames
  std::int32_t empty_cost = 0;          // its cheapest run without an event
};
struct Frame {
  std::vector<std::vector<Edge>> edges;  // by point
  std::unordered_map<std::uint32_t, std::vector<Leaf>> leaves;  // by activity
  std::vector<Parallel> parallels;
  std::uint32_t start = 0, end = 0;
  std::int32_t empty_cost = 0;
};

}  // namespace

struct TreeTraceAligner::Model {
  std::vector<Frame> frames;
  // Per frame, by activity: the parallel node and branch it lies in there,
  // or kNone for an activity of the frame's own leaves.
  struct Home {
    std::uint32_t parallel = kNone, branch = kNone;
  };
  std::vector<std::unordered_map<std::uint32_t, Home>> homes;
  bool usable = true;

  [[nodiscard]] static std::int32_t cheapest(const ProcessTreeNode& node) {
    std::int32_t cost = 0;
    switch (node.op) {
      case ProcessTreeOperator::kTau: return 0;
      case ProcessTreeOperator::kActivity: return 1;
      case ProcessTreeOperator::kLoop: return cheapest(node.children.front());
      case ProcessTreeOperator::kExclusive:
        cost = node.children.empty() ? 0 : kFar;
        for (const auto& child : node.children) cost = std::min(cost, cheapest(child));
        return cost;
      default:
        for (const auto& child : node.children) cost += cheapest(child);
        return cost;
    }
  }

  std::uint32_t add_frame(const ProcessTreeNode& root) {
    const auto id = static_cast<std::uint32_t>(frames.size());
    frames.emplace_back();
    homes.emplace_back();
    Frame frame;
    std::unordered_map<std::uint32_t, Home> home;
    const auto point = [&] {
      frame.edges.emplace_back();
      return static_cast<std::uint32_t>(frame.edges.size() - 1);
    };
    const auto silent = [&](std::uint32_t from, std::uint32_t to) { frame.edges[from].push_back({to}); };
    const std::function<void(const ProcessTreeNode&, std::uint32_t, std::uint32_t)> build =
        [&](const ProcessTreeNode& node, std::uint32_t from, std::uint32_t to) {
          switch (node.op) {
            case ProcessTreeOperator::kTau: silent(from, to); return;
            case ProcessTreeOperator::kActivity: {
              const auto activity = static_cast<std::uint32_t>(node.activity);
              frame.edges[from].push_back({to, 1, activity});
              frame.leaves[activity].push_back({from, to});
              if (home.try_emplace(activity).first->second.parallel != kNone) usable = false;
              return;
            }
            case ProcessTreeOperator::kSequence: {
              if (node.children.empty()) return silent(from, to);
              for (std::size_t k = 0; k < node.children.size(); ++k) {
                const auto next = k + 1 == node.children.size() ? to : point();
                build(node.children[k], from, next);
                from = next;
              }
              return;
            }
            case ProcessTreeOperator::kExclusive:
              if (node.children.empty()) usable = false;
              for (const auto& child : node.children) build(child, from, to);
              return;
            case ProcessTreeOperator::kLoop: {
              if (node.children.empty()) {
                usable = false;
                return;
              }
              const auto before = point(), after = point();
              silent(from, before);
              build(node.children.front(), before, after);
              for (std::size_t k = 1; k < node.children.size(); ++k) build(node.children[k], after, before);
              silent(after, to);
              return;
            }
            case ProcessTreeOperator::kParallel: {
              const auto parallel = static_cast<std::uint32_t>(frame.parallels.size());
              frame.parallels.emplace_back();
              frame.edges[from].push_back({to, 0, kNone, parallel});
              Parallel built;
              built.to = to;
              built.empty_cost = cheapest(node);
              for (const auto& child : node.children) {
                const auto branch = add_frame(child);
                for (const auto& [activity, inner] : homes[branch]) {
                  (void)inner;
                  if (!home.try_emplace(activity, Home{parallel, static_cast<std::uint32_t>(built.branches.size())})
                           .second)
                    usable = false;
                }
                built.branches.push_back(branch);
              }
              frame.parallels[parallel] = std::move(built);
              return;
            }
            case ProcessTreeOperator::kInclusiveChoice:
            case ProcessTreeOperator::kInterleaving: usable = false; return;
          }
        };
    frame.start = point();
    frame.end = point();
    build(root, frame.start, frame.end);
    frame.empty_cost = cheapest(root);
    frames[id] = std::move(frame);
    homes[id] = std::move(home);
    return id;
  }
};

namespace {

// One trace. Costs are kept less the events passed: a log move leaves such a
// cost as it is, a synchronous move takes 1 off, so an event changes only
// what its activity can improve.
template <class Model>
class TraceRun {
 public:
  TraceRun(const Model& model, const std::vector<std::optional<std::size_t>>& trace)
      : model_(model), events_(model.frames.size()), rows_(model.frames.size()) {
    std::vector<Event> all;
    for (std::size_t k = 0; k < trace.size(); ++k)
      if (trace[k]) all.push_back({static_cast<std::uint32_t>(*trace[k]), static_cast<std::uint32_t>(k)});
    spread(0, std::move(all));
    for (std::size_t f = 0; f < rows_.size(); ++f) rows_[f].resize(events_[f].size() + 1);
  }

  [[nodiscard]] std::optional<TreeTraceAligner::Alignment> solve(std::size_t length) {
    const auto& row = row_of(0, 0);
    if (out_of_work()) return std::nullopt;
    TreeTraceAligner::Alignment result;
    result.cost = static_cast<std::size_t>(row.cost.back() + static_cast<std::int32_t>(events_[0].size())) +
                  (length - events_[0].size());
    trace_back(0, 0, events_[0].size(), result.run);
    return result;
  }

 private:
  struct Event {
    std::uint32_t activity = 0, at = 0;  // its place in the whole trace
  };
  // How a point got its cost: from `previous` at the same event position
  // over an edge, over a leaf with the event before `position`, or through
  // the parallel node entered at `entered`.
  struct Step {
    enum class Kind : std::uint8_t { kStart, kSilent, kModel, kSynchronous, kParallel } kind = Kind::kStart;
    std::uint32_t position = 0, previous = kNone, what = 0, entered = 0;
  };
  struct Row {
    bool ready = false;
    std::vector<std::int32_t> cost;   // of the frame's end, by position from the start
    std::vector<std::uint32_t> step;  // the last step there
    std::vector<Step> steps;
  };
  struct Entry {
    std::uint32_t position = 0, step = 0;
    std::int32_t cost = 0;                    // on entering
    std::int32_t inside = 0;                  // of the branches so far
    std::vector<std::uint32_t> starts, now;  // by branch: its events before
  };

  [[nodiscard]] bool out_of_work() const { return work_ > kMostWork; }

  // Hands each frame the events of its activities.
  void spread(std::uint32_t frame, std::vector<Event> own) {
    const auto& home = model_.homes[frame];
    std::erase_if(own, [&](const Event& event) { return !home.contains(event.activity); });
    const auto& parallels = model_.frames[frame].parallels;
    for (std::uint32_t p = 0; p < parallels.size(); ++p) {
      std::vector<std::vector<Event>> parts(parallels[p].branches.size());
      for (const auto& event : own)
        if (const auto& at = home.at(event.activity); at.parallel == p) parts[at.branch].push_back(event);
      for (std::size_t b = 0; b < parts.size(); ++b) spread(parallels[p].branches[b], std::move(parts[b]));
    }
    events_[frame] = std::move(own);
  }

  const Row& row_of(std::uint32_t id, std::uint32_t start) {
    auto& slot = rows_[id][start];
    if (slot && slot->ready) return *slot;
    slot = std::make_unique<Row>();
    Row& row = *slot;
    const Frame& frame = model_.frames[id];
    const auto& home = model_.homes[id];
    const auto& events = events_[id];
    std::vector<std::int32_t> cost(frame.edges.size(), kFar);
    std::vector<std::uint32_t> step_of(frame.edges.size(), kNone);
    std::vector<std::vector<Entry>> entries(frame.parallels.size());
    // By parallel node and branch: the branch's events before the position.
    std::vector<std::vector<std::uint32_t>> passed(frame.parallels.size());
    for (std::size_t p = 0; p < passed.size(); ++p) {
      const auto& branches = frame.parallels[p].branches;
      passed[p].resize(branches.size());
      if (start < events.size())
        for (std::size_t b = 0; b < branches.size(); ++b) passed[p][b] = first_from(branches[b], events[start].at);
      else
        for (std::size_t b = 0; b < branches.size(); ++b)
          passed[p][b] = static_cast<std::uint32_t>(events_[branches[b]].size());
    }
    std::vector<std::uint32_t> changed;
    const auto improve = [&](std::uint32_t point, std::int32_t value, const Step& step) {
      if (value >= cost[point]) return;
      cost[point] = value;
      step_of[point] = static_cast<std::uint32_t>(row.steps.size());
      row.steps.push_back(step);
      changed.push_back(point);
    };
    const auto settle = [&](std::uint32_t position) {
      for (std::size_t at = 0; at < changed.size(); ++at) {
        const auto from = changed[at];
        work_ += 1 + frame.edges[from].size();
        for (const auto& edge : frame.edges[from]) {
          if (edge.parallel == kNone) {
            improve(edge.to, cost[from] + edge.cost,
                    {edge.cost == 0 ? Step::Kind::kSilent : Step::Kind::kModel, position, step_of[from], edge.activity});
            continue;
          }
          auto& open = entries[edge.parallel];
          if (open.empty() || open.back().position != position) {
            open.emplace_back();
            open.back().position = position;
            open.back().starts = open.back().now = passed[edge.parallel];
            open.back().inside = frame.parallels[edge.parallel].empty_cost;
            work_ += passed[edge.parallel].size();
          }
          open.back().cost = cost[from];
          open.back().step = step_of[from];
          improve(edge.to, cost[from] + open.back().inside,
                  {Step::Kind::kParallel, position, step_of[from], edge.parallel, position});
        }
      }
      changed.clear();
      row.cost.push_back(cost[frame.end]);
      row.step.push_back(step_of[frame.end]);
    };
    improve(frame.start, 0, {});
    settle(start);
    std::vector<std::pair<Leaf, std::pair<std::int32_t, std::uint32_t>>> matched;
    for (std::uint32_t k = start; k < events.size() && !out_of_work(); ++k) {
      const auto activity = events[k].activity;
      const auto position = k + 1;
      const auto where = home.at(activity);
      if (where.parallel == kNone) {
        // Read before any is written: one event is one move.
        matched.clear();
        for (const auto& leaf : frame.leaves.at(activity))
          if (cost[leaf.from] < kFar) matched.push_back({leaf, {cost[leaf.from] - 1, step_of[leaf.from]}});
        work_ += matched.size() + 1;
        for (const auto& [leaf, from] : matched)
          improve(leaf.to, from.first, {Step::Kind::kSynchronous, position, from.second, k});
      } else {
        const auto branch = frame.parallels[where.parallel].branches[where.branch];
        for (auto& entry : entries[where.parallel]) {
          const auto first = entry.starts[where.branch];
          const auto& inner = row_of(branch, first);
          if (out_of_work()) break;
          auto& now = entry.now[where.branch];
          entry.inside += inner.cost[now + 1 - first] - inner.cost[now - first];
          ++now;
          ++work_;
          improve(frame.parallels[where.parallel].to, entry.cost + entry.inside,
                  {Step::Kind::kParallel, position, entry.step, where.parallel, entry.position});
        }
        ++passed[where.parallel][where.branch];
      }
      settle(position);
    }
    row.ready = true;
    return row;
  }

  [[nodiscard]] std::uint32_t first_from(std::uint32_t frame, std::uint32_t at) const {
    const auto& events = events_[frame];
    return static_cast<std::uint32_t>(
        std::lower_bound(events.begin(), events.end(), at,
                         [](const Event& event, std::uint32_t wanted) { return event.at < wanted; }) -
        events.begin());
  }

  // Appends the frame's moves between two of its positions.
  void trace_back(std::uint32_t id, std::size_t start, std::size_t end, std::vector<TreeTraceAligner::Move>& run) {
    const Row& row = row_of(id, static_cast<std::uint32_t>(start));
    const Frame& frame = model_.frames[id];
    const auto& events = events_[id];
    std::vector<std::uint32_t> chain;
    for (auto at = row.step[end - start]; at != kNone; at = row.steps[at].previous) chain.push_back(at);
    std::reverse(chain.begin(), chain.end());
    for (const auto at : chain) {
      const Step step = row.steps[at];
      if (step.kind == Step::Kind::kModel) run.push_back({step.what, TreeTraceAligner::kNoEvent});
      if (step.kind == Step::Kind::kSynchronous) run.push_back({events[step.what].activity, events[step.what].at});
      if (step.kind != Step::Kind::kParallel) continue;
      // The branches in one order: by event, a model move right before the
      // next event of its branch, or last.
      struct Keyed {
        std::uint32_t key, branch;
        TreeTraceAligner::Move move;
      };
      std::vector<Keyed> merged;
      const auto from_event = [&](std::uint32_t branch, std::uint32_t position) {
        return position < events.size() ? first_from(branch, events[position].at)
                                        : static_cast<std::uint32_t>(events_[branch].size());
      };
      const auto& branches = frame.parallels[step.what].branches;
      for (std::uint32_t b = 0; b < branches.size(); ++b) {
        std::vector<TreeTraceAligner::Move> own;
        trace_back(branches[b], from_event(branches[b], step.entered), from_event(branches[b], step.position), own);
        const auto first = merged.size();
        for (const auto& move : own) merged.push_back({move.event, b, move});
        std::uint32_t next = TreeTraceAligner::kNoEvent;
        for (std::size_t k = merged.size(); k-- > first;) {
          if (merged[k].key == TreeTraceAligner::kNoEvent) merged[k].key = next;
          else next = merged[k].key;
        }
      }
      std::stable_sort(merged.begin(), merged.end(), [](const Keyed& a, const Keyed& b) {
        return a.key != b.key ? a.key < b.key : a.branch < b.branch;
      });
      for (const auto& item : merged) run.push_back(item.move);
    }
  }

  const Model& model_;
  std::vector<std::vector<Event>> events_;                 // by frame
  std::vector<std::vector<std::unique_ptr<Row>>> rows_;    // by frame and first event
  std::size_t work_ = 0;
};

}  // namespace

TreeTraceAligner::TreeTraceAligner(const ProcessTree& tree) {
  auto model = std::make_unique<Model>();
  model->add_frame(tree.root());
  model_ = std::move(model);
}
TreeTraceAligner::~TreeTraceAligner() = default;

bool TreeTraceAligner::usable() const { return model_->usable; }

std::optional<TreeTraceAligner::Alignment> TreeTraceAligner::align(
    const std::vector<std::optional<std::size_t>>& trace) const {
  if (!usable() || trace.size() >= kNoEvent) return std::nullopt;
  return TraceRun<Model>(*model_, trace).solve(trace.size());
}

}  // namespace minera::detail
