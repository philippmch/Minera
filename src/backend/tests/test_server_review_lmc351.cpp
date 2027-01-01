#undef NDEBUG
// Review LM-C351: the first start of the server.
//
// - --frontend with the app's sources serves what was built of them.
// (Where the app is looked for: test_server_app_folder.cpp.)
// - A second start says that Minera is running already, and where.
//
// Usage: minera_server_review_lmc351_tests <minera_server>
#include <fcntl.h>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "httplib.h"

extern char** environ;

namespace {

namespace fs = std::filesystem;
int g_failures = 0;

void expect(const std::string& label, bool ok, const std::string& detail) {
  if (ok) return;
  ++g_failures;
  std::cerr << "FAIL: " << label << "\n  " << detail << '\n';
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

void write(const fs::path& file, const std::string& text) {
  fs::create_directories(file.parent_path());
  std::ofstream(file) << text;
}

std::string read(const fs::path& file) {
  std::ostringstream text;
  text << std::ifstream(file).rdbuf();
  return text.str();
}

pid_t start(const fs::path& program, int port, const std::vector<std::string>& more, const fs::path& said) {
  std::vector<std::string> args = {program.string(), "--port", std::to_string(port)};
  args.insert(args.end(), more.begin(), more.end());
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  posix_spawn_file_actions_t actions;
  posix_spawn_file_actions_init(&actions);
  posix_spawn_file_actions_addopen(&actions, 1, said.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
  posix_spawn_file_actions_adddup2(&actions, 1, 2);
  pid_t pid = 0;
  const int failed = ::posix_spawn(&pid, program.c_str(), &actions, nullptr, raw.data(), environ);
  posix_spawn_file_actions_destroy(&actions);
  if (failed != 0) {
    std::cerr << "cannot start " << program << '\n';
    std::exit(1);
  }
  return pid;
}

/** What the page at the address holds once the server answers. */
std::string page(int port) {
  httplib::Client client("127.0.0.1", port);
  for (int attempt = 0; attempt < 200; ++attempt) {
    if (const auto answer = client.Get("/")) return std::to_string(answer->status) + " " + answer->body;
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  return "no response";
}

void stop(pid_t pid) {
  ::kill(pid, SIGTERM);
  ::waitpid(pid, nullptr, 0);
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const fs::path given = fs::canonical(argv[1]);
  std::string folder = (fs::temp_directory_path() / "minera-lmc351-XXXXXX").string();
  if (!::mkdtemp(folder.data())) return 1;
  const fs::path root = fs::canonical(folder), program = root / "minera" / "build" / "Release" / "minera_server",
                 elsewhere = root / "elsewhere", said = root / "said.txt", app = root / "minera" / "src" / "frontend";
  fs::create_directories(program.parent_path());
  fs::create_directories(elsewhere);
  fs::copy_file(given, program);
  fs::current_path(elsewhere);

  write(app / "index.html", "the sources");
  write(app / "package.json", "{}");
  write(app / "dist" / "index.html", "the built app");
  int port = free_port();
  pid_t pid = start(program, port, {}, said);
  auto shown = page(port);
  expect("the app is found from another folder", shown == "200 the built app", shown);

  const auto second_said = root / "second.txt";
  int status = 0;
  const pid_t second = start(program, port, {}, second_said);
  ::waitpid(second, &status, 0);
  const auto words = read(second_said);
  expect("a second start fails", WIFEXITED(status) && WEXITSTATUS(status) == 1, std::to_string(status));
  expect("and says where Minera runs",
         words.find("port " + std::to_string(port) + " is already in use") != std::string::npos &&
             words.find("Minera is running there") != std::string::npos &&
             words.find("http://localhost:" + std::to_string(port)) != std::string::npos,
         words);
  stop(pid);

  port = free_port();
  pid = start(program, port, {"--frontend", app.string()}, said);
  shown = page(port);
  expect("the sources' folder serves what was built of them", shown == "200 the built app", shown);
  stop(pid);

  fs::current_path(root.parent_path());
  fs::remove_all(root);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LM-C351 server checks passed\n";
}
