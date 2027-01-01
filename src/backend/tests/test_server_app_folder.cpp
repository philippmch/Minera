#undef NDEBUG
// Round RU: a server started outside the repository answered "/" with an empty
// 404. Where the app is looked for (app_folder.hpp), that a copied server
// serves the `frontend` folder beside it from any working directory, and that
// one without an app says how to build it.
//
// Usage: minera_server_app_folder_tests <minera_server>

#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

#include "httplib.h"
#include "app_folder.hpp"

extern char** environ;

namespace {

namespace fs = std::filesystem;
using minera::app_folder::find_app;

int g_failures = 0;

void check(bool condition, const std::string& what) {
  if (!condition) {
    ++g_failures;
    std::cerr << "FAIL: " << what << '\n';
  }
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

void sleep_ms(int milliseconds) {
  std::this_thread::sleep_for(std::chrono::milliseconds(milliseconds));
}

void write_page(const fs::path& folder, const std::string& text) {
  fs::create_directories(folder);
  std::ofstream(folder / "index.html") << text;
}

// GET / of a server started in this process's working directory.
httplib::Result front_page(const fs::path& binary, std::vector<std::string> more = {}) {
  const int port = free_port();
  std::vector<std::string> args = {binary.string(), "--port", std::to_string(port)};
  args.insert(args.end(), more.begin(), more.end());
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  pid_t pid = 0;
  if (::posix_spawn(&pid, binary.c_str(), nullptr, nullptr, raw.data(), environ) != 0) return {};
  httplib::Client client("127.0.0.1", port);
  client.set_read_timeout(30, 0);
  httplib::Result page;
  for (int attempt = 0; attempt < 200 && !page; ++attempt) {
    page = client.Get("/");
    if (!page) sleep_ms(50);
  }
  ::kill(pid, SIGTERM);
  ::waitpid(pid, nullptr, 0);
  return page;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  char directory_template[] = "/tmp/minera-app-test-XXXXXX";
  const char* made = ::mkdtemp(directory_template);
  if (made == nullptr) return 2;
  const fs::path root = fs::canonical(made), server = fs::absolute(argv[1]);
  const fs::path built = fs::path("src") / "frontend" / "dist";

  // Nothing there, and a folder a build left without its page.
  const fs::path repo = root / "repo", elsewhere = root / "elsewhere";
  fs::create_directories(repo / "build" / "Release");
  fs::create_directories(elsewhere);
  fs::create_directories(repo / built);
  check(!find_app(repo, repo / "build"), "a folder without index.html is no app");
  check(!find_app(elsewhere, {}), "no app where the program's folder is not known");

  write_page(repo / built, "of the repository");
  check(find_app(repo, {}) == repo / built, "the app under the working directory");
  check(find_app(elsewhere, repo / "build") == repo / built, "the app of the repository, from build/");
  check(find_app(elsewhere, repo / "build" / "Release") == repo / built, "the same from build/Release/");
  check(!find_app(elsewhere, repo / "a" / "b" / "c" / "d"), "four folders up is too far");
  write_page(repo / "build" / "frontend", "beside the program");
  check(find_app(elsewhere, repo / "build") == repo / "build" / "frontend", "the app beside the program comes first");
  check(find_app(repo, repo / "build") == repo / built, "but after the one under the working directory");

  // A copied server, started from another folder.
  const fs::path copied = root / "copied";
  fs::create_directories(copied);
  fs::copy_file(server, copied / "minera_server");
  fs::current_path(elsewhere);
  if (const auto page = front_page(copied / "minera_server"); page) {
    check(page->status == 404, "without an app / is a 404");
    check(page->body.find("npm run build") != std::string::npos, "and says how to build it: " + page->body);
    check(page->get_header_value("Content-Type").find("text/html") == 0, "as a page");
  } else check(false, "the server without an app answers");
  write_page(copied / "frontend", "beside the copied program");
  if (const auto page = front_page(copied / "minera_server"); page)
    check(page->status == 200 && page->body == "beside the copied program", "the app beside a copied server: " + page->body);
  else check(false, "the copied server answers");
  if (const auto page = front_page(copied / "minera_server", {"--frontend", (repo / built).string()}); page)
    check(page->body == "of the repository", "--frontend wins: " + page->body);
  else check(false, "the server with --frontend answers");

  fs::current_path("/");
  fs::remove_all(root);
  if (g_failures != 0) {
    std::cerr << g_failures << " app folder check(s) failed\n";
    return 1;
  }
  std::cout << "app folder checks passed\n";
  return 0;
}
