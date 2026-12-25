#include "minera/trace_variant_query_reference.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/random.hpp"
#include "parallel_parts.hpp"

namespace minera {
namespace {

constexpr const char* kSeparator = ">>>";

// numpy's pairwise summation of a contiguous float64 array (np.sum).
double pairwise_sum(const double* values, std::size_t n) {
  if (n < 8) {
    double sum = 0.0;
    for (std::size_t i = 0; i < n; ++i) sum += values[i];
    return sum;
  }
  if (n <= 128) {
    double r[8];
    for (std::size_t j = 0; j < 8; ++j) r[j] = values[j];
    std::size_t i = 8;
    for (; i < n - n % 8; i += 8)
      for (std::size_t j = 0; j < 8; ++j) r[j] += values[i + j];
    double sum = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
    for (; i < n; ++i) sum += values[i];
    return sum;
  }
  std::size_t half = n / 2;
  half -= half % 8;
  return pairwise_sum(values, half) + pairwise_sum(values + half, n - half);
}

std::int64_t exp_mech(std::int64_t n, double epsilon, rng::NumpyRandomState& rng) {
  const auto size = static_cast<std::size_t>(n);
  std::vector<double> weights(size), p(size);
  bool overflow = false;
  for (std::size_t i = 0; i < size; ++i) {
    weights[i] = std::exp(epsilon * static_cast<double>(size - 1 - i) / 2.0);
    overflow = overflow || std::isinf(weights[i]);
  }
  if (overflow) {
    const auto count = static_cast<double>(std::count_if(weights.begin(), weights.end(), [](double w) { return std::isinf(w); }));
    for (std::size_t i = 0; i < size; ++i) p[i] = std::isinf(weights[i]) ? 1.0 / count : 0.0;
  } else {
    const double top = *std::max_element(weights.begin(), weights.end());
    for (std::size_t i = 0; i < size; ++i) p[i] = std::exp(weights[i] - top);
    const double total = pairwise_sum(p.data(), size);
    for (auto& value : p) value /= total;
  }
  // np.random.choice(universe, p=p): cumulative sums normalised by the last,
  // one uniform, the first index whose sum exceeds it.
  std::vector<double> cdf(size);
  double running = 0.0;
  for (std::size_t i = 0; i < size; ++i) cdf[i] = running += p[i];
  for (auto& value : cdf) value /= cdf.back();
  const double uniform = rng.random_sample();
  return static_cast<std::int64_t>(std::upper_bound(cdf.begin(), cdf.end(), uniform) - cdf.begin());
}

std::vector<std::string> split_key(const std::string& key) {
  std::vector<std::string> out;
  std::size_t start = 0;
  for (;;) {
    const auto at = key.find(kSeparator, start);
    out.push_back(key.substr(start, at == std::string::npos ? std::string::npos : at - start));
    if (at == std::string::npos) return out;
    start = at + 3;
  }
}

std::vector<TraceVariantQueryReferenceCase> nonempty_cases(std::vector<TraceVariantQueryReferenceCase> cases) {
  if (cases.empty())
    throw TraceVariantQueryReferenceError(
        "ValueError",
        "The pruning parameter p is probably too high. The result of the trace variant query is empty. Of a noisy "
        "trace variant, at least p traces must appear. Otherwise, the trace variant and its traces won't be part of "
        "the result of the trace variant query.");
  std::erase_if(cases, [](const TraceVariantQueryReferenceCase& c) { return c.events.empty(); });
  return cases;
}

// The behavioural relations with the events as numbers, in the order of the
// event list.
class Relations {
 public:
  using Trace = std::vector<std::uint32_t>;

  explicit Relations(std::size_t events)
      : size_(events), follows_(events * events, 'N'), precedes_(events * events, 'N') {}

  // Which traces there are is all that counts, not how often.
  template <class Traces>
  Relations(std::size_t events, const Traces& traces) : Relations(events) {
    std::vector<std::int64_t> containing(events, 0), after(events * events, 0), before(events * events, 0);
    Places at(events);
    for (const Trace& trace : traces) {
      at.read(trace);
      for (const auto x : at.met) {
        ++containing[x];
        for (const auto y : at.met) {
          if (at.last[y] > at.first[x]) ++after[x * events + y];
          if (at.first[y] < at.last[x]) ++before[x * events + y];
        }
      }
    }
    for (std::size_t x = 0; x < events; ++x)
      for (std::size_t y = 0; y < events; ++y) {
        const auto letter = [&](std::int64_t hits) {
          return containing[x] && hits == containing[x] ? 'A' : hits ? 'S' : 'N';
        };
        follows(x, y) = letter(after[x * events + y]);
        precedes(x, y) = letter(before[x * events + y]);
      }
  }

  // Where each event of a trace is first and last.
  struct Places {
    explicit Places(std::size_t events) : first(events), last(events), seen(events, 0) {}
    void read(const Trace& trace) {
      for (const auto x : met) seen[x] = 0;
      met.clear();
      for (std::size_t i = 0; i < trace.size(); ++i) {
        const auto x = trace[i];
        if (!seen[x]) {
          seen[x] = 1;
          first[x] = i;
          met.push_back(x);
        }
        last[x] = i;
      }
    }
    std::vector<std::size_t> first, last;
    std::vector<char> seen;
    Trace met;  // the events there are, in the order they come
  };

  [[nodiscard]] char& follows(std::size_t x, std::size_t y) { return follows_[x * size_ + y]; }
  [[nodiscard]] char& precedes(std::size_t x, std::size_t y) { return precedes_[x * size_ + y]; }

  // `at` is room for the prefix's places, kept from one call to the next.
  [[nodiscard]] std::int64_t violations(const Trace& prefix, bool ended, Places& at) const {
    at.read(prefix);
    std::int64_t out = 0;
    for (const auto x : at.met) {
      const char* const after = follows_.data() + x * size_;
      const char* const before = precedes_.data() + x * size_;
      for (const auto y : at.met) {
        if (after[y] == 'N' && at.last[y] > at.first[x]) ++out;
        if (before[y] == 'N' && at.first[y] < at.last[x]) ++out;
      }
      for (std::size_t y = 0; y < size_; ++y) {
        if (ended && after[y] == 'A' && !(at.seen[y] && at.last[y] > at.first[x])) ++out;
        if (before[y] == 'A' && !(at.seen[y] && at.first[y] < at.last[x])) ++out;
      }
    }
    return out;
  }

 private:
  std::size_t size_;
  std::vector<char> follows_, precedes_;
};

// The places 0..n-1 of a list from which items are taken by their place among
// those still there (a Fenwick tree of how many are): erasing each from the
// list moved all behind it, and a level has hundreds of thousands.
class Remaining {
 public:
  explicit Remaining(std::size_t n) : counts_(n + 1) {
    for (std::size_t i = 1; i <= n; ++i) counts_[i] = i & (~i + 1);
    while (top_ * 2 <= n) top_ *= 2;
  }
  // The place of the item with `before` others still there before it.
  std::size_t take(std::size_t before) {
    std::size_t at = 0;
    for (std::size_t step = top_; step; step /= 2)
      if (at + step < counts_.size() && counts_[at + step] <= before) {
        at += step;
        before -= counts_[at];
      }
    for (std::size_t i = at + 1; i < counts_.size(); i += i & (~i + 1)) --counts_[i];
    return at;
  }

 private:
  std::vector<std::size_t> counts_;
  std::size_t top_ = 1;
};

std::unordered_map<std::string_view, std::uint32_t> numbers_of(const std::vector<std::string>& events) {
  std::unordered_map<std::string_view, std::uint32_t> out;
  for (const auto& event : events) out.emplace(event, static_cast<std::uint32_t>(out.size()));
  return out;
}

}  // namespace

BehavioralAppropriatenessRelations reference_ba_relations(const std::vector<std::vector<std::string>>& traces,
                                                          const std::vector<std::string>& events) {
  // Events of the traces that are not in the list count for nothing.
  const auto numbers = numbers_of(events);
  std::vector<Relations::Trace> read(traces.size());
  for (std::size_t t = 0; t < traces.size(); ++t)
    for (const auto& event : traces[t])
      if (const auto found = numbers.find(event); found != numbers.end()) read[t].push_back(found->second);
  Relations relations(numbers.size(), read);
  BehavioralAppropriatenessRelations out;
  out.events = events;
  for (const auto& [x, i] : numbers)
    for (const auto& [y, j] : numbers) {
      out.follows[{std::string(x), std::string(y)}] = relations.follows(i, j);
      out.precedes[{std::string(x), std::string(y)}] = relations.precedes(i, j);
    }
  return out;
}

std::int64_t reference_ba_violations(const BehavioralAppropriatenessRelations& relations, const std::vector<std::string>& prefix) {
  const auto numbers = numbers_of(relations.events);
  Relations own(numbers.size());
  for (const auto& [x, i] : numbers)
    for (const auto& [y, j] : numbers) {
      own.follows(i, j) = relations.follows.at({std::string(x), std::string(y)});
      own.precedes(i, j) = relations.precedes.at({std::string(x), std::string(y)});
    }
  const bool ended = !prefix.empty() && prefix.back() == kTraceVariantQueryTraceEnd;
  Relations::Trace parts;
  for (std::size_t i = 0; i + (ended ? 1 : 0) < prefix.size(); ++i) parts.push_back(numbers.at(prefix[i]));
  Relations::Places at(numbers.size());
  return own.violations(parts, ended, at);
}

std::int64_t reference_exp_mech(std::int64_t n, double epsilon, std::uint32_t seed) {
  rng::NumpyRandomState rng(seed);
  return exp_mech(n, epsilon, rng);
}

std::vector<TraceVariantQueryReferenceCase> reference_generate_variant_log(
    const std::vector<std::pair<std::string, std::int64_t>>& trace_frequencies) {
  // A Python dict: a repeated key keeps its first place and its last count.
  std::vector<std::pair<std::string, std::int64_t>> frequencies;
  for (const auto& [key, count] : trace_frequencies) {
    const auto found = std::find_if(frequencies.begin(), frequencies.end(), [&](const auto& e) { return e.first == key; });
    if (found == frequencies.end()) {
      frequencies.emplace_back(key, count);
    } else {
      found->second = count;
    }
  }
  std::vector<TraceVariantQueryReferenceCase> out;
  for (const auto& [key, count] : frequencies) {
    std::vector<std::string> events;
    for (auto& piece : split_key(key))
      if (piece != kTraceVariantQueryTraceEnd) events.push_back(std::move(piece));
    for (std::int64_t i = 0; i < count; ++i) out.push_back({static_cast<std::int64_t>(out.size()), events});
  }
  return out;
}

std::vector<TraceVariantQueryReferenceCase> reference_sacofa_trace_variant_query(
    const std::vector<std::vector<std::string>>& traces, const TraceVariantQueryReferenceOptions& options,
    TraceVariantQueryReferenceStats* stats) {
  if (options.k >= 1 && std::any_of(traces.begin(), traces.end(), [](const auto& t) { return t.empty(); }))
    throw TraceVariantQueryReferenceError("IndexError", "list index out of range");
  // The events as numbers in the order they first come, and each way through
  // the log once with how many traces take it.
  std::vector<std::string> events;
  std::unordered_map<std::string_view, std::uint32_t> numbers;
  std::map<Relations::Trace, std::int64_t> ways;
  {
    Relations::Trace way;
    for (const auto& trace : traces) {
      way.clear();
      for (const auto& event : trace) {
        const auto [found, fresh] = numbers.try_emplace(event, static_cast<std::uint32_t>(events.size()));
        if (fresh) events.push_back(event);
        way.push_back(found->second);
      }
      ++ways[way];
    }
  }
  const auto width = events.size();
  std::vector<Relations::Trace> distinct;
  distinct.reserve(ways.size());
  for (const auto& [way, count] : ways) distinct.push_back(way);
  const Relations relations(width, distinct);
  // The prefixes the log has, as a tree: how many traces go through a node,
  // and how many end there. A prefix the log does not have is at kNowhere.
  constexpr std::uint32_t kNowhere = std::numeric_limits<std::uint32_t>::max();
  struct Node {
    std::int64_t through = 0, ended = 0;
    std::map<std::uint32_t, std::uint32_t> next;
  };
  std::vector<Node> tree(1);
  std::vector<char> starts(width, 0);
  for (const auto& [way, count] : ways) {
    std::uint32_t node = 0;
    for (const auto event : way) {
      const auto [found, fresh] = tree[node].next.try_emplace(event, static_cast<std::uint32_t>(tree.size()));
      node = found->second;
      if (fresh) tree.emplace_back();
      tree[node].through += count;
    }
    tree[node].ended += count;
    if (!way.empty()) starts[way.front()] = 1;
  }
  // An event may itself be called TRACE_END: a prefix that ends with one reads
  // as ended.
  const auto end_name = numbers.find(kTraceVariantQueryTraceEnd);
  const auto end_event = end_name == numbers.end() ? kNowhere : end_name->second;

  struct Entry {
    Relations::Trace sequence;
    std::uint32_t node = 0;
    bool ended = false;
    std::int64_t count = 0;
  };
  rng::NumpyRandomState numpy_rng(options.seed);
  rng::PythonRandom python_rng(options.seed);
  std::vector<Entry> final_entries, current(1);
  std::size_t paths = 0;
  for (std::int64_t n = 1; n <= options.k; ++n) {
    std::vector<Entry> level;
    level.reserve(current.size() * (width + 1));
    for (auto& prefix : current) {
      const auto* const node = prefix.node == kNowhere ? nullptr : &tree[prefix.node];
      for (std::uint32_t event = 0; event < width; ++event) {
        Entry entry;
        entry.sequence.reserve(prefix.sequence.size() + 1);
        entry.sequence = prefix.sequence;
        entry.sequence.push_back(event);
        entry.node = kNowhere;
        if (node)
          if (const auto found = node->next.find(event); found != node->next.end()) entry.node = found->second;
        if (entry.node != kNowhere) entry.count = tree[entry.node].through;
        level.push_back(std::move(entry));
      }
      level.push_back({std::move(prefix.sequence), prefix.node, true, node ? node->ended : 0});
    }
    if (stats) stats->candidate_count += level.size();
    std::vector<char> conforms(level.size(), 0);
    detail::in_parallel_parts(level.size(), 4096, [&](std::size_t first, std::size_t last) {
      Relations::Places at(width);
      Relations::Trace shorter;
      for (std::size_t i = first; i < last; ++i) {
        const auto& entry = level[i];
        if (n == 1) {
          conforms[i] = !entry.ended && starts[entry.sequence.front()];
        } else if (!entry.ended && entry.sequence.back() == end_event) {
          shorter.assign(entry.sequence.begin(), entry.sequence.end() - 1);
          conforms[i] = relations.violations(shorter, true, at) == 0;
        } else {
          conforms[i] = relations.violations(entry.sequence, entry.ended, at) == 0;
        }
      }
    });
    std::vector<std::size_t> conforming, rest;
    for (std::size_t i = 0; i < level.size(); ++i) (conforms[i] ? conforming : rest).push_back(i);
    const std::int64_t added = exp_mech(static_cast<std::int64_t>(rest.size()) + 1, options.epsilon, numpy_rng);
    if (stats) stats->selected_violation_count += static_cast<std::uint64_t>(added);
    Remaining left(rest.size());
    for (std::int64_t i = 0; i < added; ++i)
      conforming.push_back(rest[left.take(static_cast<std::size_t>(python_rng.randbelow(rest.size() - static_cast<std::size_t>(i))))]);
    for (const auto i : conforming) {
      const double noise = numpy_rng.laplace(0.0, 1.0 / options.epsilon);
      level[i].count = std::max<std::int64_t>(0, level[i].count + static_cast<std::int64_t>(std::trunc(noise)));
    }
    current.clear();
    for (auto& entry : level) {
      if (entry.ended || n == options.k) {
        if (entry.count <= 0) continue;
        paths += entry.sequence.empty() ? 0 : 1;
        final_entries.push_back(std::move(entry));
      } else if (entry.count >= options.p) {
        current.push_back(std::move(entry));
      }
    }
    // What is final stays final: the levels still to come only add to it. (With
    // an event called TRACE_END two of them may be one path.)
    if (options.most_paths && paths > options.most_paths && end_event == kNowhere)
      throw std::length_error("too many different paths");
  }
  std::vector<TraceVariantQueryReferenceCase> cases;
  for (const auto& entry : final_entries) {
    std::vector<std::string> names;
    names.reserve(entry.sequence.size());
    for (const auto event : entry.sequence) names.push_back(events[event]);
    for (std::int64_t i = 0; i < entry.count; ++i) cases.push_back({static_cast<std::int64_t>(cases.size()), names});
  }
  return nonempty_cases(std::move(cases));
}

void reference_laplace_trace_variant_query(const std::vector<std::vector<std::string>>&,
                                           const TraceVariantQueryReferenceOptions&) {
  throw TraceVariantQueryReferenceError("AttributeError", "module 'importlib.util' has no attribute 'find_loader'");
}

}  // namespace minera
