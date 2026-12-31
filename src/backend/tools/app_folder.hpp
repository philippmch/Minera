#pragma once

// Where the built app (src/frontend/dist) is, whichever folder the server is
// started from: under the working directory, or beside the program itself.

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <system_error>
#include <vector>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#elif defined(__APPLE__)
#include <mach-o/dyld.h>
#endif

namespace minera::app_folder {

// The folder this program is in; empty where the system does not tell.
inline std::filesystem::path program_folder() {
  std::error_code failed;
  std::filesystem::path program;
#if defined(_WIN32)
  std::vector<wchar_t> name(32768);
  const DWORD length = GetModuleFileNameW(nullptr, name.data(), static_cast<DWORD>(name.size()));
  if (length == 0 || length >= name.size()) return {};
  program = std::filesystem::path(std::wstring(name.data(), length));
#elif defined(__APPLE__)
  std::uint32_t size = 0;
  _NSGetExecutablePath(nullptr, &size);
  std::vector<char> name(size + 1, '\0');
  if (_NSGetExecutablePath(name.data(), &size) != 0) return {};
  program = std::filesystem::canonical(name.data(), failed);
#else
  program = std::filesystem::read_symlink("/proc/self/exe", failed);
#endif
  return failed ? std::filesystem::path{} : program.parent_path();
}

// A folder with a built app in it. A build that was cut off leaves the folder
// without its page.
inline bool holds_app(const std::filesystem::path& folder) {
  std::error_code ignored;
  return std::filesystem::is_regular_file(folder / "index.html", ignored);
}

// The app under `working` first, as it always was, then `frontend` beside the
// program (a copied program), then the repository the program was built in:
// build/, build/Release/ or out/build/<name>/ are at most three folders deep.
inline std::optional<std::filesystem::path> find_app(const std::filesystem::path& working,
                                                     const std::filesystem::path& program) {
  const std::filesystem::path built = std::filesystem::path("src") / "frontend" / "dist";
  if (holds_app(working / built)) return working / built;
  if (program.empty()) return std::nullopt;
  if (holds_app(program / "frontend")) return program / "frontend";
  std::filesystem::path folder = program;
  for (int up = 0; up <= 3; ++up) {
    if (holds_app(folder / built)) return folder / built;
    if (!folder.has_parent_path() || folder.parent_path() == folder) break;
    folder = folder.parent_path();
  }
  return std::nullopt;
}

// What a browser shows where there is no app to serve.
inline std::string missing_app_page(int port) {
  return R"(<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Minera</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:12vh auto;padding:0 24px;color:#201d18;background:#f4f0e8}code,pre{font:14px/1.6 ui-monospace,monospace}pre{background:#fbfaf5;border:1px solid #d9d4c8;padding:12px 16px;overflow:auto}</style></head>
<body><h1>Minera is running, but its app is not built yet</h1>
<p>The server found no built app. Build it once in Minera's folder (this needs Node 22):</p>
<pre>cd src/frontend
npm ci
npm run build</pre>
<p>Then start the server again and reload this page. If the app is somewhere else, name its folder:</p>
<pre>minera_server --port )" + std::to_string(port) + R"( --frontend path/to/dist</pre>
</body></html>
)";
}

}  // namespace minera::app_folder
