#undef NDEBUG
// Drives a real minera_server process over loopback HTTP: GET
// /api/mine-progress reports the running mine's stage, stage count and
// elapsed time while another connection mines (and while a further mine is
// refused with MINE_BUSY), and POST /api/cancel-mine stops the mine inside a
// long stage (the inductive net's token replay), not only at the next
// stage boundary: the server's CPU use stops within about a second while the
// mining connection stays open, the mine answers with the cancel's error, and
// the progress record clears. CPU time is read from /proc, so that check runs
// on Linux only.
//
// Usage: minera_server_mine_progress_tests <minera_server>

#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "httplib.h"

extern char** environ;

namespace {

int g_failures = 0;

void check(bool condition, const std::string& what) {
  if (!condition) {
    ++g_failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

std::string describe(const httplib::Result& result) {
  if (!result) return "no response";
  return std::to_string(result->status) + " " + result->body.substr(0, 300);
}

int free_port() {
  const int socket_fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = 0;
  if (::bind(socket_fd, reinterpret_cast<sockaddr*>(&address), sizeof address) != 0) std::abort();
  socklen_t length = sizeof address;
  ::getsockname(socket_fd, reinterpret_cast<sockaddr*>(&address), &length);
  const int port = ntohs(address.sin_port);
  ::close(socket_fd);
  return port;
}

// The stage the cancel lands in: the longest stage of the mine below.
const std::string kLongStage = "Declare constraints";

// 10,000 cases of 20 to 60 events over 40 activities in random order: the
// Declare templates of every pair of activities take about 2 s of a mine of
// about 7 s on an unloaded four-core machine, and the cancel lands 0.6 s into
// them. The token replay of the Inductive net, a parallel of 40 optional
// loops, was the long stage before round MZ; its precision needs no search
// there since.
std::string random_log() {
  std::mt19937 rng(7);
  std::uniform_int_distribution<int> activity(0, 39), length(20, 60);
  std::ostringstream csv;
  csv << "case_id,activity,timestamp\n";
  for (int c = 0; c < 10000; ++c) {
    const int n = length(rng);
    for (int e = 0; e < n; ++e)
      csv << 'c' << c << ",a" << activity(rng) << ",2024-01-01T" << (e / 60 < 10 ? "0" : "") << e / 60
          << ':' << (e % 60 < 10 ? "0" : "") << e % 60 << ":00Z\n";
  }
  return csv.str();
}

double cpu_seconds(pid_t pid) {
#if defined(__linux__)
  std::ifstream stat("/proc/" + std::to_string(pid) + "/stat");
  std::string text((std::istreambuf_iterator<char>(stat)), std::istreambuf_iterator<char>());
  const auto close = text.rfind(')');
  if (close == std::string::npos) return -1.0;
  std::istringstream fields(text.substr(close + 2));
  std::string field;
  unsigned long long utime = 0, stime = 0;
  for (int index = 3; fields >> field; ++index) {
    if (index == 14) utime = std::stoull(field);
    if (index == 15) { stime = std::stoull(field); break; }
  }
  return static_cast<double>(utime + stime) / static_cast<double>(::sysconf(_SC_CLK_TCK));
#else
  (void)pid;
  return -1.0;
#endif
}

void sleep_ms(int milliseconds) {
  std::this_thread::sleep_for(std::chrono::milliseconds(milliseconds));
}

bool contains(const std::string& text, const std::string& part) {
  return text.find(part) != std::string::npos;
}

// The raw value of a top-level JSON field of a flat object ("" when absent).
std::string field(const std::string& body, const std::string& name) {
  const auto key = "\"" + name + "\":";
  const auto at = body.find(key);
  if (at == std::string::npos) return {};
  auto start = at + key.size();
  if (body[start] == '"') return body.substr(start + 1, body.find('"', start + 1) - start - 1);
  const auto end = body.find_first_of(",}", start);
  return body.substr(start, end - start);
}

struct Progress {
  bool running = false, matches = false;
  std::string stage;
  long index = 0, done = 0, total = 0;
  double elapsed = 0.0;
};

std::optional<Progress> poll(httplib::Client& client, const std::string& id) {
  const auto result = client.Get("/api/mine-progress?request_id=" + id);
  if (!result || result->status != 200 || field(result->body, "family") != "MINE_PROGRESS") return std::nullopt;
  Progress progress;
  progress.running = field(result->body, "running") == "true";
  progress.matches = field(result->body, "request_matches") == "true";
  progress.stage = field(result->body, "stage");
  if (progress.running) {
    progress.index = std::atol(field(result->body, "stage_index").c_str());
    progress.done = std::atol(field(result->body, "stages_done").c_str());
    progress.total = std::atol(field(result->body, "stages_total").c_str());
    progress.elapsed = std::atof(field(result->body, "elapsed_seconds").c_str());
  }
  return progress;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const int port = free_port();
  const std::string port_text = std::to_string(port);
  // The large budget lets the 600,000-row read below start; it is canceled
  // while reading.
  std::vector<std::string> args = {argv[1], "--port", port_text, "--frontend",
                                   "/nonexistent-minera-frontend", "--mine-memory-budget", "64G"};
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  pid_t server = 0;
  if (::posix_spawn(&server, argv[1], nullptr, nullptr, raw.data(), environ) != 0) {
    std::cerr << "cannot start " << argv[1] << '\n';
    return 2;
  }
  httplib::Client client("127.0.0.1", port);
  client.set_read_timeout(30, 0);
  bool ready = false;
  for (int attempt = 0; attempt < 200 && !ready; ++attempt) {
    if (auto result = client.Get("/api/version"); result && result->status == 200) ready = true;
    else sleep_ms(50);
  }
  check(ready, "server answers /api/version");

  if (ready) {
    // Idle: nothing is running, for any request id; other controls are refused.
    auto r = client.Get("/api/mine-progress");
    check(r && r->status == 200 && r->body == "{\"family\":\"MINE_PROGRESS\",\"running\":false}",
          "idle progress: " + describe(r));
    r = client.Get("/api/mine-progress?request_id=00000000-0000-0000-0000-000000000000");
    check(r && r->status == 200 && field(r->body, "running") == "false", "idle progress for an id: " + describe(r));
    r = client.Get("/api/mine-progress?stage=1");
    check(r && r->status == 400, "an unknown control is refused: " + describe(r));
    r = client.Post("/api/mine-progress", "", "text/plain");
    check(r && r->status == 405, "progress is GET only: " + describe(r));

    const std::string id = "3f6c1a52-9b0e-4c7d-8a21-5e4f0b9d7c13";
    const auto log = random_log();
    std::optional<httplib::Result> mined;
    std::thread miner([&] {
      httplib::Client mining("127.0.0.1", port);
      mining.set_read_timeout(300, 0);
      httplib::MultipartFormDataItems items = {{"log", log, "random.csv", "text/csv"},
                                               {"include_traces", "false", "", ""},
                                               {"mining_request_id", id, "", ""}};
      mined = mining.Post("/api/mine", items);
    });

    // Poll from another connection until the mine is in the long stage.
    std::vector<Progress> seen;
    const auto started = std::chrono::steady_clock::now();
    double slowest_poll = 0.0;
    bool in_long_stage = false;
    while (std::chrono::steady_clock::now() - started < std::chrono::seconds(120)) {
      const auto asked = std::chrono::steady_clock::now();
      const auto progress = poll(client, id);
      slowest_poll = std::max(slowest_poll, std::chrono::duration<double>(std::chrono::steady_clock::now() - asked).count());
      if (progress && progress->running && progress->matches) {
        seen.push_back(*progress);
        if (progress->stage == kLongStage) { in_long_stage = true; break; }
      }
      if (mined) break;  // finished (or failed) before the stage was seen
      sleep_ms(50);
    }
    check(in_long_stage, "the mine reached the " + kLongStage + " stage");
    check(!seen.empty() && seen.front().total == 26, "26 stages in all");
    bool ordered = true;
    for (std::size_t i = 1; i < seen.size(); ++i)
      ordered = ordered && seen[i].index >= seen[i - 1].index && seen[i].elapsed >= seen[i - 1].elapsed;
    for (const auto& progress : seen) ordered = ordered && progress.done == progress.index - 1 && progress.index <= progress.total;
    check(ordered, "stage indexes and elapsed times only grow");
    check(seen.size() >= 2 && seen.back().index > seen.front().index, "progress moved through several stages");
    check(slowest_poll < 1.0, "a poll answers at once while the mine runs (slowest " + std::to_string(slowest_poll) + " s)");
    // Another request id sees the mine as someone else's.
    r = client.Get("/api/mine-progress?request_id=00000000-0000-0000-0000-000000000000");
    check(r && field(r->body, "running") == "true" && field(r->body, "request_matches") == "false",
          "another id's progress: " + describe(r));
    // A second mine is refused while this one runs; progress still answers.
    httplib::MultipartFormDataItems other = {{"log", "case_id,activity,timestamp\nc,a,2024-01-01\n", "x.csv", "text/csv"}};
    r = client.Post("/api/mine", other);
    check(r && r->status == 503 && contains(r->body, "MINE_BUSY"), "a second mine is busy: " + describe(r));

    if (in_long_stage) {
      sleep_ms(200);
      const double busy_from = cpu_seconds(server);
      sleep_ms(400);
      const double busy_to = cpu_seconds(server);
      r = client.Post("/api/cancel-mine?request_id=" + id, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":true"), "cancel-mine: " + describe(r));
      // A fast runner can finish the cancel and clear the record before this
      // poll; the canceled mine's error answer below proves it was this mine.
      const auto progress = poll(client, id);
      check(progress && (!progress->running || progress->stage == kLongStage),
            "the cancel arrived inside the " + kLongStage + " stage");
      // The stages beside the canceled one end at their next look at the cancel,
      // which takes them a second or two of CPU: at once on four idle cores,
      // longer on a busy machine. So the CPU used counts here, not the time: the
      // rest of this mine would take some two thirds of what it used before the cancel.
      if (busy_from >= 0.0) {
        double used = cpu_seconds(server);
        bool idle = false;
        for (int attempt = 0; attempt < 40 && !idle; ++attempt) {
          sleep_ms(500);
          const double now = cpu_seconds(server);
          idle = now - used < 0.1;
          used = now;
        }
        std::cout << "cancel: " << (busy_to - busy_from) << " s CPU in the 0.4 s before it, " << busy_to
                  << " s in all before it, " << (used - busy_to) << " s after it\n";
        check(busy_to - busy_from > 0.2, "the mine was computing before the cancel");
        check(idle, "the server is idle after the cancel");
        check(used - busy_to < busy_to / 2, "the server stopped soon after the cancel");
      }
    }
    miner.join();
    check(mined && *mined && (*mined)->status == 400 &&
              contains((*mined)->body, "mining request was canceled or replaced by a newer source request"),
          "the canceled mine answers with the cancel's error: " + (mined ? describe(*mined) : std::string("none")));
    bool cleared = false;
    for (int attempt = 0; attempt < 40 && !cleared; ++attempt) {
      const auto progress = poll(client, id);
      cleared = progress && !progress->running;
      if (!cleared) sleep_ms(50);
    }
    check(cleared, "progress clears once the mine stops");
    // The server mines again afterwards.
    httplib::MultipartFormDataItems small = {{"log", "case_id,activity,timestamp\nc1,a,2024-01-01T00:00:00Z\nc1,b,2024-01-01T00:01:00Z\n", "small.csv", "text/csv"},
                                             {"include_traces", "false", "", ""}};
    r = client.Post("/api/mine", small);
    check(r && r->status == 200, "a later mine succeeds: " + describe(r));
    r = client.Get("/api/mine-progress");
    check(r && field(r->body, "running") == "false", "idle again after it: " + describe(r));

    // A long read: 600,000 rows take seconds to import.
    std::string big = "case_id,activity,timestamp\n";
    big.reserve(600000 * 36);
    for (int row = 0; row < 600000; ++row) {
      char line[64];
      std::snprintf(line, sizeof line, "c%d,a%d,2024-01-01T%02d:%02d:%02dZ\n", row / 12, row % 9,
                    (row % 12) * 2, row % 60, (row / 60) % 60);
      big += line;
    }
    // An unknown field is refused before the log is read.
    {
      const auto asked = std::chrono::steady_clock::now();
      httplib::MultipartFormDataItems items = {{"log", big, "big.csv", "text/csv"}, {"request_id", "x", "", ""}};
      r = client.Post("/api/mine", items);
      const double took = std::chrono::duration<double>(std::chrono::steady_clock::now() - asked).count();
      check(r && r->status == 400 && contains(r->body, "unknown or inapplicable /api/mine form field: request_id"),
            "an unknown field is refused: " + describe(r));
      std::cout << "unknown field refused in " << took << " s\n";
      check(took < 1.0, "an unknown field is refused before the log is read (" + std::to_string(took) + " s)");
    }
    // A cancel during "Reading the event log" stops the read part-way.
    // Round LM-C179: a fast machine with much else to do had read the rows
    // before the cancel came (macOS CI), which says nothing of the read: it
    // is asked again then, up to four times.
    for (int turn = 1; turn <= 4; ++turn) {
      const std::string read_id = "8d1e2f30-4a5b-4c6d-9e7f-0a1b2c3d4e5" + std::to_string(turn);
      std::optional<httplib::Result> read_mined;
      std::thread reader([&] {
        httplib::Client mining("127.0.0.1", port);
        mining.set_read_timeout(300, 0);
        httplib::MultipartFormDataItems items = {{"log", big, "big.csv", "text/csv"},
                                                 {"include_traces", "false", "", ""},
                                                 {"mining_request_id", read_id, "", ""}};
        read_mined = mining.Post("/api/mine", items);
      });
      bool reading = false;
      for (int attempt = 0; attempt < 400 && !reading && !read_mined; ++attempt) {
        const auto progress = poll(client, read_id);
        reading = progress && progress->running && progress->matches && progress->stage == "Reading the event log";
        if (!reading) sleep_ms(10);
      }
      check(reading, "the mine reached the reading stage");
      sleep_ms(turn == 1 ? 50 : 5);
      const auto canceled_at = std::chrono::steady_clock::now();
      r = client.Post("/api/cancel-mine?request_id=" + read_id, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":true"), "cancel-mine while reading: " + describe(r));
      // The record may already be cleared (see the long-stage cancel above).
      const auto still = poll(client, read_id);
      const bool while_reading = still && (!still->running || still->stage == "Reading the event log");
      if (!while_reading && turn < 4) {
        reader.join();
        continue;
      }
      check(while_reading, "the cancel arrived while reading");
      bool stopped = false;
      while (!stopped && std::chrono::steady_clock::now() - canceled_at < std::chrono::seconds(30)) {
        const auto progress = poll(client, read_id);
        stopped = progress && !progress->running;
        if (!stopped) sleep_ms(10);
      }
      const double took = std::chrono::duration<double>(std::chrono::steady_clock::now() - canceled_at).count();
      std::cout << "read stopped " << took << " s after the cancel\n";
      check(stopped && took < 0.5, "the read stopped within half a second of the cancel (" + std::to_string(took) + " s)");
      reader.join();
      check(read_mined && *read_mined && (*read_mined)->status == 400 &&
                contains((*read_mined)->body, "mining request was canceled or replaced by a newer source request"),
            "the canceled read answers with the cancel's error: " + (read_mined ? describe(*read_mined) : std::string("none")));
      break;
    }
    // A cancel while an XES upload is parsed (its bytes are read in a few
    // milliseconds; the parse and the source build take longer) stops the
    // parse part-way: the importer and the source build poll the read-cancel
    // hook (Review AG2).
    {
      std::string xes = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
      xes.reserve(200000 * 170);
      for (int event = 0; event < 200000; ++event) {
        char line[256];
        if (event % 8 == 0)
          std::snprintf(line, sizeof line, "%s<trace><string key=\"concept:name\" value=\"t%d\"/>\n",
                        event == 0 ? "" : "</trace>\n", (event / 8 * 7919) % 30011);
        else line[0] = '\0';
        xes += line;
        std::snprintf(line, sizeof line,
                      "<event><string key=\"concept:name\" value=\"a%d\"/><date key=\"time:timestamp\" "
                      "value=\"2024-01-01T%02d:%02d:%02d.000+00:00\"/></event>\n",
                      event % 9, (event % 12) * 2, event % 60, (event / 60) % 60);
        xes += line;
      }
      xes += "</trace>\n</log>\n";
      // Asked again where the log was read before the cancel came, as above
      // (round OE, macOS CI).
      for (int turn = 1; turn <= 4; ++turn) {
        const std::string xes_id = "9e2f3a41-5b6c-4d7e-8f90-a1b2c3d4e5f" + std::to_string(turn);
        std::optional<httplib::Result> xes_mined;
        std::thread reader([&] {
          httplib::Client mining("127.0.0.1", port);
          mining.set_read_timeout(300, 0);
          httplib::MultipartFormDataItems items = {{"log", xes, "big.xes", "application/xml"},
                                                   {"include_traces", "false", "", ""},
                                                   {"mining_request_id", xes_id, "", ""}};
          xes_mined = mining.Post("/api/mine", items);
        });
        bool reading = false;
        for (int attempt = 0; attempt < 400 && !reading && !xes_mined; ++attempt) {
          const auto progress = poll(client, xes_id);
          reading = progress && progress->running && progress->matches && progress->stage == "Reading the event log";
          if (!reading) sleep_ms(10);
        }
        check(reading, "the XES mine reached the reading stage");
        // The parse runs on several threads; on a fast machine it is done within 300 ms.
        sleep_ms(turn == 1 ? 50 : 5);
        const auto canceled_at = std::chrono::steady_clock::now();
        r = client.Post("/api/cancel-mine?request_id=" + xes_id, "", "text/plain");
        check(r && r->status == 200 && contains(r->body, "\"canceled\":true"), "cancel-mine while parsing XES: " + describe(r));
        const auto still = poll(client, xes_id);
        const bool while_reading = still && (!still->running || still->stage == "Reading the event log");
        if (!while_reading && turn < 4) {
          reader.join();
          continue;
        }
        check(while_reading, "the cancel arrived while the XES log was read");
        bool stopped = false;
        while (!stopped && std::chrono::steady_clock::now() - canceled_at < std::chrono::seconds(30)) {
          const auto progress = poll(client, xes_id);
          stopped = progress && !progress->running;
          if (!stopped) sleep_ms(10);
        }
        const double took = std::chrono::duration<double>(std::chrono::steady_clock::now() - canceled_at).count();
        std::cout << "XES read stopped " << took << " s after the cancel\n";
        check(stopped && took < 0.5, "the XES read stopped within half a second of the cancel (" + std::to_string(took) + " s)");
        reader.join();
        check(xes_mined && *xes_mined && (*xes_mined)->status == 400 &&
                  contains((*xes_mined)->body, "mining request was canceled or replaced by a newer source request"),
              "the canceled XES read answers with the cancel's error: " + (xes_mined ? describe(*xes_mined) : std::string("none")));
        break;
      }
    }
    // cancel-mine says whether it undid anything: a request whose response
    // was acknowledged cannot be canceled; an unknown id is recorded.
    {
      const std::string done_id = "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b";
      httplib::MultipartFormDataItems items = {{"log", "case_id,activity,timestamp\nc1,a,2024-01-01T00:00:00Z\n", "one.csv", "text/csv"},
                                               {"include_traces", "false", "", ""},
                                               {"mining_request_id", done_id, "", ""}};
      r = client.Post("/api/mine", items);
      check(r && r->status == 200, "a tracked mine: " + describe(r));
      r = client.Post("/api/mine-ack?request_id=" + done_id, "", "text/plain");
      check(r && contains(r->body, "\"acknowledged\":true"), "ack: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=" + done_id, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":false"), "cancel after an ack: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=2c3d4e5f-6071-4829-9bac-1d2e3f4a5b6c", "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":true"), "cancel of a request not yet seen: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=2c3d4e5f-6071-4829-9bac-1d2e3f4a5b6c", "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":false"), "a second cancel of that id: " + describe(r));
      // A request that already failed: nothing to stop or undo.
      const std::string failed_id = "3d4e5f60-7182-493a-8bcd-2e3f4a5b6c7d";
      r = client.Post("/api/mine", httplib::MultipartFormDataItems{{"log", "a,b\n1,2\n", "bad.csv", "text/csv"},
                                                                 {"mining_request_id", failed_id, "", ""}});
      check(r && r->status == 400, "a failing tracked mine: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=" + failed_id, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":false"), "cancel after a failure: " + describe(r));
      // A finished mine a newer one superseded keeps applied; the newer one
      // rolls back (to the older one's session) once, then has nothing left.
      const std::string older = "4e5f6071-8293-4a4b-9cde-3f4a5b6c7d8e", newer = "5f607182-93a4-4b5c-8def-4a5b6c7d8e9f";
      const auto tracked = [&](const std::string& id) {
        return client.Post("/api/mine", httplib::MultipartFormDataItems{
            {"log", "case_id,activity,timestamp\nc1,a,2024-01-01T00:00:00Z\n", "one.csv", "text/csv"},
            {"include_traces", "false", "", ""}, {"mining_request_id", id, "", ""}});
      };
      r = tracked(older);
      check(r && r->status == 200, "older mine: " + describe(r));
      r = tracked(newer);
      check(r && r->status == 200, "newer mine: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=" + older, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":false"), "cancel of a superseded finished mine: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=" + newer, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":true"), "cancel rolls the newer mine back: " + describe(r));
      r = client.Post("/api/cancel-mine?request_id=" + newer, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":false"), "a second cancel undoes nothing: " + describe(r));
    }
    // The identity table holds 2048 entries; a full one forgets its oldest
    // finished entry for a new cancel too, so cancels of uploads not yet seen
    // keep working past 2048 identities, while a mine that can still roll
    // back and a recent recorded cancel stay.
    {
      const auto uuid = [](unsigned n) {
        char text[37];
        std::snprintf(text, sizeof text, "%08x-0000-4000-8000-%012x", n, n);
        return std::string(text);
      };
      int refused = 0;
      for (unsigned n = 1; n <= 2100; ++n) {
        r = client.Post("/api/cancel-mine?request_id=" + uuid(n), "", "text/plain");
        if (!r || r->status != 200 || !contains(r->body, "\"canceled\":true")) ++refused;
      }
      check(refused == 0, "2100 cancels of unseen ids are all recorded (" + std::to_string(refused) + " refused)");
      const std::string pending = "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d";
      r = client.Post("/api/mine", httplib::MultipartFormDataItems{
          {"log", "case_id,activity,timestamp\nc1,a,2024-01-01T00:00:00Z\n", "one.csv", "text/csv"},
          {"include_traces", "false", "", ""}, {"mining_request_id", pending, "", ""}});
      check(r && r->status == 200, "a mine left unacknowledged: " + describe(r));
      refused = 0;
      for (unsigned n = 3001; n <= 5100; ++n) {
        r = client.Post("/api/cancel-mine?request_id=" + uuid(n), "", "text/plain");
        if (!r || r->status != 200 || !contains(r->body, "\"canceled\":true")) ++refused;
      }
      check(refused == 0, "2100 more cancels past a full table (" + std::to_string(refused) + " refused)");
      r = client.Post("/api/cancel-mine?request_id=" + pending, "", "text/plain");
      check(r && r->status == 200 && contains(r->body, "\"canceled\":true"),
            "the unacknowledged mine still rolls back: " + describe(r));
      r = client.Post("/api/mine", httplib::MultipartFormDataItems{
          {"log", "case_id,activity,timestamp\nc1,a,2024-01-01T00:00:00Z\n", "one.csv", "text/csv"},
          {"include_traces", "false", "", ""}, {"mining_request_id", uuid(5100), "", ""}});
      check(r && r->status == 400 && contains(r->body, "canceled"),
            "a recent recorded cancel still refuses its upload: " + describe(r));
    }
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures != 0) {
    std::cerr << g_failures << " mine progress check(s) failed\n";
    return 1;
  }
  std::cout << "server mine progress checks passed\n";
  return 0;
}
