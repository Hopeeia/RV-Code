/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
#include <algorithm>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#include "json.hpp"
#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#else
#include <sys/wait.h>
#include <unistd.h>
#endif

using Json = nlohmann::json;
namespace fs = std::filesystem;

namespace {
#ifndef _WIN32
volatile std::sig_atomic_t cancelled = 0;
#endif
std::string readFile(const fs::path& path) {
	std::ifstream stream(path, std::ios::binary);
	if (!stream) { throw std::runtime_error("Cannot read: " + path.u8string()); }
	return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

void writeFile(const fs::path& path, const std::string& content) {
	fs::create_directories(path.parent_path());
	std::ofstream stream(path, std::ios::binary | std::ios::trunc);
	if (!(stream << content)) { throw std::runtime_error("Cannot write: " + path.u8string()); }
}

// Bracket quoting keeps project values literal in generated CMake, including spaces and semicolons.
std::string quote(const std::string& value) {
	std::string equals = "=";
	while (value.find("]" + equals + "]") != std::string::npos) { equals += "="; }
	return "[" + equals + "[" + value + "]" + equals + "]";
}

fs::path resolve(const fs::path& root, const std::string& value) {
	return fs::absolute(fs::u8path(value).is_absolute() ? fs::u8path(value) : root / fs::u8path(value)).lexically_normal();
}

bool within(const fs::path& parent, const fs::path& child) {
	const auto relative = fs::weakly_canonical(child).lexically_relative(fs::weakly_canonical(parent));
	return !relative.empty() && *relative.begin() != ".." && !relative.is_absolute();
}

std::vector<std::string> splitFlags(const std::string& raw) {
	std::vector<std::string> tokens;
	std::istringstream stream(raw);
	std::string token;
	while (stream >> std::quoted(token)) {
		if (!token.empty()) { tokens.push_back(token); }
	}
	return tokens;
}

#ifdef _WIN32
std::wstring argument(const std::wstring& value) {
	std::wstring result = L"\"";
	size_t slashes = 0;
	for (wchar_t character : value) {
		if (character == L'\\') { ++slashes; continue; }
		if (character == L'\"') { result.append(slashes * 2 + 1, L'\\'); }
		else { result.append(slashes, L'\\'); }
		slashes = 0;
		result += character;
	}
	result.append(slashes * 2, L'\\');
	return result + L"\"";
}
#endif

int execute(const fs::path& program, const std::vector<std::string>& arguments, const fs::path& directory, unsigned timeoutSeconds = 0, bool diagnosticsOnly = false, const fs::path& logPath = {}, std::string* captured = nullptr, bool streamOutput = false) {
#ifndef _WIN32
	if (cancelled) { return 130; }
#endif
	std::ofstream log;
	if (!logPath.empty()) {
		fs::create_directories(logPath.parent_path());
		log.open(logPath, std::ios::binary | std::ios::app);
		if (!log) { throw std::runtime_error("Cannot write process log: " + logPath.u8string()); }
	}
	std::ostringstream invocation;
	invocation << "\n> " << program.u8string();
	for (const auto& item : arguments) { invocation << " " << Json(item).dump(); }
	invocation << '\n';
	if (log) { log << invocation.str(); }
	if (!diagnosticsOnly) { std::cout << invocation.str() << std::flush; }
	const std::regex diagnostic("(^CMake (Error|Warning)\\b|\\b(warning|error|fatal error):|undefined reference to|multiple definition of|cannot find -l|region `(FLASH|RAM)' overflowed)", std::regex::icase);
	const std::regex context("^\\s*([0-9]+\\s*\\||\\||\\^|~)");
	std::string pending;
	bool cmakeError = false, previousDiagnostic = false;
	const auto emitLine = [&](const std::string& raw) {
		const auto line = !raw.empty() && raw.back() == '\r' ? raw.substr(0, raw.size() - 1) : raw;
		const bool important = std::regex_search(line, diagnostic);
		if (line.rfind("CMake Error", 0) == 0 || line.rfind("CMake Warning", 0) == 0) { cmakeError = true; }
		if (line.empty() || line == "\r") { cmakeError = false; }
		if (!diagnosticsOnly || important || cmakeError || (previousDiagnostic && std::regex_search(line, context))) { std::cout << line << '\n' << std::flush; }
		previousDiagnostic = important || (previousDiagnostic && std::regex_search(line, context));
	};
	const auto consume = [&](const char* bytes, size_t length) {
		if (log) { log.write(bytes, static_cast<std::streamsize>(length)); }
		if (captured) { captured->append(bytes, length); }
		if (streamOutput) {
			std::cout.write(bytes, static_cast<std::streamsize>(length)) << std::flush;
			if (log) { log.flush(); }
			return;
		}
		pending.append(bytes, length);
		size_t newline;
		while ((newline = pending.find('\n')) != std::string::npos) {
			emitLine(pending.substr(0, newline));
			pending.erase(0, newline + 1);
		}
	};
#ifdef _WIN32
	SECURITY_ATTRIBUTES attributes{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
	HANDLE readPipe = nullptr, writePipe = nullptr;
	if (!CreatePipe(&readPipe, &writePipe, &attributes, 0)) { throw std::runtime_error("Cannot create process output pipe"); }
	SetHandleInformation(readPipe, HANDLE_FLAG_INHERIT, 0);
	std::wstring command = argument(program.wstring());
	for (const auto& item : arguments) { command += L" " + argument(fs::u8path(item).wstring()); }
	STARTUPINFOW startup{};
	startup.cb = sizeof(startup);
	startup.dwFlags = STARTF_USESTDHANDLES;
	startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
	startup.hStdOutput = writePipe;
	startup.hStdError = writePipe;
	PROCESS_INFORMATION process{};
	HANDLE job = CreateJobObjectW(nullptr, nullptr);
	JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
	limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
	if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
		if (job) { CloseHandle(job); }
		CloseHandle(readPipe); CloseHandle(writePipe);
		throw std::runtime_error("Cannot create child process job");
	}
	const DWORD creationFlags = CREATE_SUSPENDED | (streamOutput ? 0 : CREATE_NO_WINDOW);
	if (!CreateProcessW(program.c_str(), command.data(), nullptr, nullptr, TRUE, creationFlags, nullptr, directory.c_str(), &startup, &process)) {
		const auto error = GetLastError();
		CloseHandle(job);
		CloseHandle(readPipe); CloseHandle(writePipe);
		throw std::runtime_error("Cannot start " + program.u8string() + ": Windows error " + std::to_string(error));
	}
	if (!AssignProcessToJobObject(job, process.hProcess)) {
		TerminateProcess(process.hProcess, 1);
		CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
		CloseHandle(readPipe); CloseHandle(writePipe);
		throw std::runtime_error("Cannot attach child process to job");
	}
	ResumeThread(process.hThread);
	CloseHandle(writePipe);
	std::thread reader([&]() {
		char bytes[4096]; DWORD count;
		while (ReadFile(readPipe, bytes, sizeof(bytes), &count, nullptr) && count) { consume(bytes, count); }
	});
	const DWORD wait = WaitForSingleObject(process.hProcess, timeoutSeconds ? timeoutSeconds * 1000 : INFINITE);
	if (wait != WAIT_OBJECT_0) {
		TerminateProcess(process.hProcess, 124);
		WaitForSingleObject(process.hProcess, INFINITE);
	}
	DWORD code = 1;
	GetExitCodeProcess(process.hProcess, &code);
	CloseHandle(process.hThread);
	CloseHandle(process.hProcess);
	CloseHandle(job);
	reader.join();
	CloseHandle(readPipe);
	const int exitCode = wait == WAIT_TIMEOUT ? 124 : static_cast<int>(code);
#else
	int output[2];
	if (pipe(output) != 0) { throw std::runtime_error("Cannot create process output pipe"); }
	const pid_t pid = fork();
	if (pid == 0) {
		setpgid(0, 0);
		close(output[0]); dup2(output[1], STDOUT_FILENO); dup2(output[1], STDERR_FILENO); close(output[1]);
		if (chdir(directory.c_str()) != 0) { _exit(126); }
		std::vector<std::string> storage{program.string()};
		storage.insert(storage.end(), arguments.begin(), arguments.end());
		std::vector<char*> argv;
		for (auto& item : storage) { argv.push_back(item.data()); }
		argv.push_back(nullptr);
		execv(program.c_str(), argv.data());
		_exit(127);
	}
	close(output[1]);
	if (pid < 0) { close(output[0]); throw std::runtime_error("Cannot fork process"); }
	std::thread reader([&]() {
		char bytes[4096]; ssize_t count;
		while ((count = read(output[0], bytes, sizeof(bytes))) > 0) { consume(bytes, static_cast<size_t>(count)); }
	});
	int status = 0;
	bool timedOut = false;
	const auto start = std::chrono::steady_clock::now();
	while (waitpid(pid, &status, WNOHANG) == 0) {
		if (cancelled) {
			kill(-pid, SIGKILL); waitpid(pid, &status, 0); break;
		}
		if (timeoutSeconds && std::chrono::steady_clock::now() - start > std::chrono::seconds(timeoutSeconds)) {
			kill(-pid, SIGKILL); waitpid(pid, &status, 0); timedOut = true; break;
		}
		std::this_thread::sleep_for(std::chrono::milliseconds(30));
	}
	kill(-pid, SIGKILL);
	reader.join(); close(output[0]);
	const int exitCode = cancelled ? 130 : (timedOut ? 124 : (WIFEXITED(status) ? WEXITSTATUS(status) : 1));
#endif
	if (!pending.empty()) { emitLine(pending); }
	if (diagnosticsOnly && exitCode != 0 && exitCode != 124) { std::cerr << "error: " << program.filename().u8string() << " failed (exit " << exitCode << "). Full log: " << logPath.u8string() << std::endl; }
	return exitCode;
}

fs::path executable(const fs::path& root, const std::string& configured) {
	if (configured.empty()) { throw std::runtime_error("Tool path is empty"); }
	const auto value = fs::u8path(configured);
	if (value.has_parent_path()) {
		const auto path = resolve(root, configured);
		if (fs::is_regular_file(path)) { return path; }
	} else {
#ifdef _WIN32
		const DWORD length = GetEnvironmentVariableW(L"PATH", nullptr, 0);
		std::wstring widePath(length, L'\0');
		if (length) { widePath.resize(GetEnvironmentVariableW(L"PATH", widePath.data(), length)); }
		const auto environment = fs::path(widePath).u8string();
		std::stringstream paths(environment);
#else
		const char* environment = std::getenv("PATH");
		std::stringstream paths(environment ? environment : "");
#endif
		std::string directory;
#ifdef _WIN32
		const char separator = ';';
#else
		const char separator = ':';
#endif
		while (std::getline(paths, directory, separator)) {
			if (directory.empty()) { continue; }
			auto path = fs::u8path(directory) / value;
#ifdef _WIN32
			if (!path.has_extension()) { path += ".exe"; }
#endif
			if (fs::is_regular_file(path)) { return fs::absolute(path); }
		}
	}
	throw std::runtime_error("Tool not found: " + configured);
}

fs::path selfExecutableDir() {
#ifdef _WIN32
	std::wstring buf(MAX_PATH, L'\0');
	for (;;) {
		const DWORD len = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
		if (len == 0) { return {}; }
		if (len < buf.size()) {
			buf.resize(len);
			return fs::path(buf).parent_path();
		}
		buf.resize(buf.size() * 2);
	}
#else
	std::error_code ec;
	const auto self = fs::read_symlink("/proc/self/exe", ec);
	return ec ? fs::path{} : self.parent_path();
#endif
}

fs::path bundledTool(const std::string& name) {
	const auto binDir = selfExecutableDir();
	if (binDir.empty()) { return {}; }
	const auto toolsDir = binDir.parent_path() / "tools";
#ifdef _WIN32
	const std::string ext = ".exe";
#else
	const std::string ext;
#endif
	std::vector<fs::path> candidates;
	if (name == "cmake") {
		candidates = { toolsDir / "cmake" / "bin" / ("cmake" + ext), toolsDir / "cmake" / ("cmake" + ext) };
	} else if (name == "ninja") {
		candidates = { toolsDir / "ninja" / ("ninja" + ext), toolsDir / "ninja" / "bin" / ("ninja" + ext) };
	} else if (name == "make") {
		candidates = { toolsDir / "make" / "bin" / ("make" + ext), toolsDir / "make" / ("make" + ext) };
	} else if (name == "clangTidy") {
		candidates = {
			toolsDir / "clangd" / "bin" / ("clang-tidy" + ext),
			toolsDir / "clang-tidy" / "bin" / ("clang-tidy" + ext),
			toolsDir / "clang-tidy" / ("clang-tidy" + ext)
		};
	} else if (name == "clangd") {
		candidates = { toolsDir / "clangd" / "bin" / ("clangd" + ext) };
	}
	for (const auto& candidate : candidates) {
		if (fs::is_regular_file(candidate)) { return fs::absolute(candidate); }
	}
	return {};
}

std::string stripLinkerComments(const std::string& text) {
	std::string out;
	out.reserve(text.size());
	for (size_t i = 0; i < text.size(); ) {
		if (i + 1 < text.size() && text[i] == '/' && text[i + 1] == '*') {
			i += 2;
			while (i + 1 < text.size() && !(text[i] == '*' && text[i + 1] == '/')) {
				if (text[i] == '\n') { out.push_back('\n'); }
				++i;
			}
			if (i + 1 < text.size()) { i += 2; }
		} else if (i + 1 < text.size() && text[i] == '/' && text[i + 1] == '/') {
			i += 2;
			while (i < text.size() && text[i] != '\n') { ++i; }
		} else {
			out.push_back(text[i++]);
		}
	}
	return out;
}

uint64_t parseLinkerRegionLength(const std::string& scriptText, const std::string& regionName) {
	const std::string clean = stripLinkerComments(scriptText);
	std::string searchScope = clean;
	const std::regex memoryBlock("\\bMEMORY\\s*\\{([\\s\\S]*?)\\}", std::regex::icase);
	std::smatch blockMatch;
	if (std::regex_search(clean, blockMatch, memoryBlock)) {
		searchScope = blockMatch[1].str();
	}
	const std::regex pattern("\\b" + regionName + "\\b[^\\r\\n]*?LENGTH\\s*=\\s*(0x[0-9a-fA-F]+|[0-9]+)\\s*([KkMm]?)", std::regex::icase);
	std::smatch match;
	if (!std::regex_search(searchScope, match, pattern)) { return 0; }
	const std::string rawNumber = match[1].str();
	uint64_t value = rawNumber.rfind("0x", 0) == 0 || rawNumber.rfind("0X", 0) == 0
		? std::stoull(rawNumber, nullptr, 16)
		: std::stoull(rawNumber, nullptr, 10);
	const std::string unit = match[2].str();
	if (unit == "K" || unit == "k") { value *= 1024ULL; }
	else if (unit == "M" || unit == "m") { value *= 1024ULL * 1024ULL; }
	return value;
}

struct Project {
	Json data;
	fs::path file, root, build, toolBin;
	std::string prefix;

	explicit Project(const fs::path& projectFile) : file(fs::absolute(projectFile)), root(file.parent_path()) {
		data = Json::parse(readFile(file));
		if (data.at("schemaVersion") != 1) { throw std::runtime_error("Unsupported .rvprj schemaVersion"); }
		for (const auto* key : {"name", "target", "toolchain", "build", "files", "linker"}) {
			if (!data.contains(key)) { throw std::runtime_error(std::string("Missing project field: ") + key); }
		}
		const std::string name = data.at("name");
		if (!std::regex_match(name, std::regex("[A-Za-z_][A-Za-z0-9_-]*"))) { throw std::runtime_error("Project name must be an identifier"); }
		for (const auto* key : {"arch", "abi"}) {
			if (!std::regex_match(data.at("target").at(key).get<std::string>(), std::regex("[A-Za-z0-9_]+"))) {
				throw std::runtime_error(std::string("Invalid target ") + key);
			}
		}
		if (data.at("target").at("arch").get<std::string>().rfind("rv32", 0) != 0) { throw std::runtime_error("This project core supports RV32 targets only"); }
		const std::string type = data.at("build").value("type", "Debug");
		if (type != "Debug" && type != "Release" && type != "RelWithDebInfo" && type != "MinSizeRel") { throw std::runtime_error("Invalid build type"); }
		build = resolve(root, data.at("build").at("directory"));
		if (build == root || !within(root, build)) { throw std::runtime_error("Build directory must be a subdirectory of the project"); }
		toolBin = resolve(root, data.at("toolchain").at("root"));
		if (fs::is_directory(toolBin / "bin")) { toolBin /= "bin"; }
		prefix = data.at("toolchain").value("prefix", "");
		if (prefix.empty()) {
			std::vector<std::string> candidates;
			if (!fs::is_directory(toolBin)) { throw std::runtime_error("Toolchain directory not found: " + toolBin.u8string()); }
			for (const auto& entry : fs::directory_iterator(toolBin)) {
				const std::string filename = entry.path().filename().u8string();
				std::smatch match;
				if (std::regex_match(filename, match, std::regex("(.*riscv.*-)gcc(?:\\.exe)?"))) { candidates.push_back(match[1]); }
			}
			if (candidates.size() != 1) { throw std::runtime_error("Expected one RISC-V toolchain; select an explicit prefix"); }
			prefix = candidates.front();
		}
		if (!std::regex_match(prefix, std::regex("[A-Za-z0-9_.-]+-"))) { throw std::runtime_error("Invalid toolchain prefix"); }
		for (const auto* tool : {"gcc", "g++", "objcopy", "size"}) { compiler(tool); }
		if (!fs::is_regular_file(resolve(root, data.at("linker").at("script")))) { throw std::runtime_error("Linker script not found"); }
	}

	fs::path compiler(const std::string& tool) const {
		auto result = toolBin / fs::u8path(prefix + tool);
#ifdef _WIN32
		result += ".exe";
#endif
		if (!fs::is_regular_file(result)) { throw std::runtime_error("Missing toolchain tool: " + result.u8string()); }
		return result;
	}

	fs::path tool(const std::string& name, const std::string& fallback) const {
		const std::string configured = data.value("tools", Json::object()).value(name, "");
		if (!configured.empty()) {
			const auto configuredPath = fs::u8path(configured);
			if (configuredPath.has_parent_path()) {
				const auto resolved = resolve(root, configured);
				if (fs::is_regular_file(resolved)) { return resolved; }
			}
		}
		const auto bundled = bundledTool(name);
		if (!bundled.empty()) { return bundled; }
		const std::string target = configured.empty() ? fallback : configured;
		try {
			return executable(root, target);
		} catch (const std::runtime_error&) {
			if (target != fallback && !fallback.empty()) {
				return executable(root, fallback);
			}
			throw;
		}
	}

	bool isSystemIgnoredDir(const fs::path& dir) const {
		const auto name = dir.filename().u8string();
		if (name.empty()) { return false; }
		if (name[0] == '.') { return true; }
		if (name == "node_modules" || name == "Build" || name == "build") { return true; }
		if (fs::exists(dir / "CMakeCache.txt")) { return true; }
		return false;
	}

	bool excluded(const fs::path& path) const {
		if (within(build, path) || within(root / ".rv-code", path) || within(root / ".git", path)) { return true; }
		for (const auto& value : data.at("files").value("exclude", std::vector<std::string>{})) {
			const auto rule = resolve(root, value);
			if (fs::weakly_canonical(rule) == fs::weakly_canonical(path) || within(rule, path)) { return true; }
		}
		return false;
	}

	bool compilerSupportsFlag(const std::string& flagValue) const {
		const auto probeDir = build / "probe";
		writeFile(probeDir / "flag_probe.c", "void __rv_flag_probe(void) {}\n");
		std::string output;
		const int code = execute(compiler("gcc"), {flagValue, "-c", (probeDir / "flag_probe.c").u8string(), "-o", (probeDir / "flag_probe.o").u8string()}, root, 10, true, {}, &output);
		return code == 0;
	}

	bool compilerSupportsMarch(const std::string& archValue, const std::string& abiValue) const {
		const auto probeDir = build / "probe";
		writeFile(probeDir / "arch_probe.c", "void __rv_arch_probe(void) {}\n");
		std::string output;
		const int code = execute(compiler("gcc"), {"-march=" + archValue, "-mabi=" + abiValue, "-c", (probeDir / "arch_probe.c").u8string(), "-o", (probeDir / "arch_probe.o").u8string()}, root, 10, true, {}, &output);
		return code == 0;
	}

	std::string effectiveArch() const {
		const std::string configured = data.at("target").at("arch").get<std::string>();
		const std::string abi = data.at("target").at("abi").get<std::string>();
		if (prefix.find("wch") == std::string::npos && prefix.find("embed") == std::string::npos) {
			std::string baseArch = configured;
			const auto zPos = baseArch.find("_zi");
			if (zPos != std::string::npos) { baseArch = baseArch.substr(0, zPos); }
			for (const auto& candidate : {baseArch + "_zicsr_zifencei", baseArch + "_zicsr", configured}) {
				if (compilerSupportsMarch(candidate, abi)) { return candidate; }
			}
		}
		if (compilerSupportsMarch(configured, abi)) { return configured; }
		const auto pos = configured.find("_zi");
		if (pos != std::string::npos) {
			const std::string stripped = configured.substr(0, pos);
			if (compilerSupportsMarch(stripped, abi)) { return stripped; }
		}
		return configured;
	}

	static bool isStartupAsmName(const fs::path& file) {
		std::string name = file.filename().u8string();
		for (auto& ch : name) { ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch))); }
		const bool isAsm = name.size() > 2 && name.substr(name.size() - 2) == ".s";
		return isAsm && name.rfind("startup", 0) == 0;
	}

	struct BuildInputs {
		fs::path startupPath;
		std::set<std::string> sources;
		std::set<std::string> includes;
	};

	BuildInputs collectBuildInputs() const {
		BuildInputs out;
		const std::string configuredStartup = data.at("files").value("startupFile", std::string{});
		if (!configuredStartup.empty()) {
			out.startupPath = resolve(root, configuredStartup);
			if (!fs::is_regular_file(out.startupPath)) {
				throw std::runtime_error("Startup file not found: " + out.startupPath.u8string());
			}
		}
		const auto startupCanon = out.startupPath.empty() ? fs::path{} : fs::weakly_canonical(out.startupPath);
		const auto collectFromDir = [&](const fs::path& directory, bool skipSystemDirs) {
			if (!fs::is_directory(directory)) { return; }
			for (fs::recursive_directory_iterator entry(directory), end; entry != end; ++entry) {
				if (entry->is_directory() && (excluded(entry->path()) || (skipSystemDirs && isSystemIgnoredDir(entry->path())))) {
					entry.disable_recursion_pending();
					continue;
				}
				if (excluded(entry->path())) { continue; }
				if (!entry->is_regular_file()) { continue; }
				const auto extension = entry->path().extension().string();
				if (extension == ".c" || extension == ".cpp" || extension == ".cc" || extension == ".cxx" || extension == ".S" || extension == ".s") {
					if (!startupCanon.empty()) {
						const auto entryCanon = fs::weakly_canonical(entry->path());
						if (entryCanon == startupCanon || isStartupAsmName(entry->path())) { continue; }
					}
					out.sources.insert(entry->path().generic_u8string());
				}
				if (extension == ".h" || extension == ".hpp") { out.includes.insert(entry->path().parent_path().generic_u8string()); }
			}
		};
		// Automatically discover all non-excluded folders and source/header files under the project root.
		if (data.at("files").value("autoInclude", true)) {
			collectFromDir(root, true);
		}
		for (const auto& item : data.at("files").value("sourceDirectories", std::vector<std::string>{})) {
			const auto directory = resolve(root, item);
			if (excluded(directory)) { continue; }
			if (!fs::is_directory(directory)) { throw std::runtime_error("Source directory not found: " + directory.u8string()); }
			collectFromDir(directory, false);
		}
		if (out.sources.empty() && out.startupPath.empty()) { throw std::runtime_error("No source files selected"); }
		for (const auto& item : data.at("files").value("includeDirectories", std::vector<std::string>{})) {
			const auto dir = resolve(root, item);
			if (!excluded(dir)) { out.includes.insert(dir.generic_u8string()); }
		}
		return out;
	}

	static std::string canonicalPathKey(const fs::path& p) {
		std::string s = fs::weakly_canonical(p).generic_u8string();
#ifdef _WIN32
		for (auto& ch : s) { ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch))); }
#endif
		return s;
	}

	bool compileCommandsMatchesSources() const {
		if (!fs::is_regular_file(build / "compile_commands.json")) { return false; }
		try {
			const auto inputs = collectBuildInputs();
			std::set<std::string> expected;
			if (!inputs.startupPath.empty()) { expected.insert(canonicalPathKey(inputs.startupPath)); }
			for (const auto& s : inputs.sources) { expected.insert(canonicalPathKey(fs::u8path(s))); }
			const auto db = Json::parse(readFile(build / "compile_commands.json"));
			if (!db.is_array()) { return false; }
			std::set<std::string> actual;
			for (const auto& entry : db) {
				if (entry.contains("file") && entry["file"].is_string()) {
					actual.insert(canonicalPathKey(fs::u8path(entry["file"].get<std::string>())));
				}
			}
			return expected == actual;
		} catch (...) {
			return false;
		}
	}

	void generate() const {
		const auto inputs = collectBuildInputs();
		const auto& startupPath = inputs.startupPath;
		const auto& sources = inputs.sources;
		const auto& includes = inputs.includes;

		const auto settings = data.value("buildSettings", Json::object());
		const auto tp = settings.value("targetProcessor", Json::object());
		const auto opt = settings.value("optimization", Json::object());
		const auto warn = settings.value("warnings", Json::object());
		const auto dbg = settings.value("debugging", Json::object());
		const auto asmOpts = settings.value("assembler", Json::object());
		const auto cOpts = settings.value("cCompiler", Json::object());
		const auto ldOpts = settings.value("linker", Json::object());
		const auto flashOpts = settings.value("flashImage", Json::object());
		const auto lstOpts = settings.value("listing", Json::object());

		std::ostringstream cmake;
		cmake << "# Generated by RV-Code. Edit the .rvprj project instead.\ncmake_minimum_required(VERSION 3.24)\n"
			<< "set(CMAKE_SYSTEM_NAME Generic)\nset(CMAKE_SYSTEM_PROCESSOR riscv32)\nset(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)\n";
		for (const auto& pair : std::vector<std::pair<std::string, std::string>>{{"C", "gcc"}, {"CXX", "g++"}, {"ASM", "gcc"}}) {
			cmake << "set(CMAKE_" << pair.first << "_COMPILER " << quote(compiler(pair.second).generic_u8string()) << ")\n";
		}
		cmake << "project(" << data.at("name").get<std::string>() << " LANGUAGES C CXX ASM)\nset(CMAKE_EXPORT_COMPILE_COMMANDS ON)\n";
		const auto language = data.value("language", Json::object());
		const int cStandard = language.value("cStandard", 99), cppStandard = language.value("cppStandard", 17);
		if (std::set<int>{90, 99, 11, 17, 23}.count(cStandard) == 0 || std::set<int>{11, 14, 17, 20, 23}.count(cppStandard) == 0) { throw std::runtime_error("Unsupported C/C++ language standard"); }
		const bool gnuExtensions = cOpts.value("gnuExtensions", true);
		cmake << "set(CMAKE_C_STANDARD " << cStandard << ")\nset(CMAKE_C_STANDARD_REQUIRED ON)\nset(CMAKE_C_EXTENSIONS " << (gnuExtensions ? "ON" : "OFF") << ")\nset(CMAKE_CXX_STANDARD " << cppStandard << ")\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\nset(CMAKE_CXX_EXTENSIONS " << (gnuExtensions ? "ON" : "OFF") << ")\nadd_executable(Firmware\n";
		if (!startupPath.empty()) { cmake << quote(startupPath.generic_u8string()) << "\n"; }
		for (const auto& source : sources) { cmake << quote(source) << "\n"; }
		cmake << ")\nset_target_properties(Firmware PROPERTIES SUFFIX .elf)\ntarget_include_directories(Firmware PRIVATE\n";
		for (const auto& include : includes) { cmake << quote(include) << "\n"; }
		for (const auto& asmInc : asmOpts.value("includeDirectories", std::vector<std::string>{})) {
			cmake << "$<$<COMPILE_LANGUAGE:ASM>:" << quote(resolve(root, asmInc).generic_u8string()) << ">\n";
		}
		cmake << ")\ntarget_compile_definitions(Firmware PRIVATE\n";
		for (const auto& define : data.value("defines", std::vector<std::string>{})) { cmake << quote(define) << "\n"; }
		for (const auto& asmDef : asmOpts.value("defines", std::vector<std::string>{})) {
			cmake << "$<$<COMPILE_LANGUAGE:ASM>:" << quote(asmDef) << ">\n";
		}
		cmake << ")\n";

		// Assemble MounRiver-compatible Target Processor, Optimization, Warnings, Debugging, Assembler and C Compiler flags
		const auto arch = effectiveArch(), abi = data.at("target").at("abi").get<std::string>();
		std::vector<std::string> commonFlags{"-march=" + arch, "-mabi=" + abi};
		const std::string codeModel = tp.value("codeModel", "default");
		if (codeModel != "default" && !codeModel.empty()) { commonFlags.push_back("-mcmodel=" + codeModel); }
		const int smallDataLimit = tp.value("smallDataLimit", 8);
		if (smallDataLimit >= 0) { commonFlags.push_back("-msmall-data-limit=" + std::to_string(smallDataLimit)); }
		if (tp.value("saveRestore", false)) { commonFlags.push_back("-msave-restore"); }
		for (const auto& tok : splitFlags(tp.value("otherTargetFlags", ""))) { commonFlags.push_back(tok); }

		std::vector<std::string> compileFlags = commonFlags;
		const std::string optLevel = opt.value("level", "-Os");
		if (!optLevel.empty() && optLevel != "default") { compileFlags.push_back(optLevel); }
		if (opt.value("messageLength", true)) { compileFlags.push_back("-fmessage-length=0"); }
		if (opt.value("signedChar", true)) { compileFlags.push_back("-fsigned-char"); }
		if (opt.value("functionSections", true)) { compileFlags.push_back("-ffunction-sections"); }
		if (opt.value("dataSections", true)) { compileFlags.push_back("-fdata-sections"); }
		if (opt.value("noCommon", true)) { compileFlags.push_back("-fno-common"); }
		if (opt.value("noInlineFunctions", false)) { compileFlags.push_back("-fno-inline-functions"); }
		if (opt.value("freestanding", false)) { compileFlags.push_back("-ffreestanding"); }
		if (opt.value("noBuiltin", false)) { compileFlags.push_back("-fno-builtin"); }
		if (opt.value("singlePrecisionConstant", false)) { compileFlags.push_back("-fsingle-precision-constant"); }
		if (opt.value("pic", false)) { compileFlags.push_back("-fPIC"); }
		if (opt.value("lto", false)) { compileFlags.push_back("-flto"); }
		if (opt.value("noMoveLoopInvariants", false)) { compileFlags.push_back("-fno-move-loop-invariants"); }
		if (opt.value("highcodeGenSectionName", false) && compilerSupportsFlag("--param=highcode-gen-section-name=1")) {
			compileFlags.push_back("--param=highcode-gen-section-name=1");
		}
		if (opt.value("wchSoftLib", false)) {
			compileFlags.push_back("-Xassembler");
			compileFlags.push_back("-wchsoftlib");
		}
		if (opt.value("pipe", false)) { compileFlags.push_back("-pipe"); }
		if (opt.value("noShowCaret", false)) { compileFlags.push_back("-fno-diagnostics-show-caret"); }
		for (const auto& tok : splitFlags(opt.value("otherFlags", ""))) { compileFlags.push_back(tok); }

		// Warnings
		if (warn.value("allWarnings", true)) { compileFlags.push_back("-Wall"); }
		if (warn.value("extraWarnings", false)) { compileFlags.push_back("-Wextra"); }
		if (warn.value("unusedWarning", false)) { compileFlags.push_back("-Wunused"); }
		if (warn.value("uninitializedWarning", false)) { compileFlags.push_back("-Wuninitialized"); }
		if (warn.value("missingDeclarations", false)) { compileFlags.push_back("-Wmissing-declarations"); }
		if (warn.value("pointerArith", false)) { compileFlags.push_back("-Wpointer-arith"); }
		if (warn.value("shadow", false)) { compileFlags.push_back("-Wshadow"); }
		if (warn.value("pedantic", false)) { compileFlags.push_back("-Wpedantic"); }
		if (warn.value("warningsAsErrors", false)) { compileFlags.push_back("-Werror"); }
		if (warn.value("inhibitAllWarnings", false)) { compileFlags.push_back("-w"); }
		compileFlags.push_back("-Wno-attributes");
		for (const auto& tok : splitFlags(warn.value("otherFlags", ""))) { compileFlags.push_back(tok); }

		// Debugging
		const std::string dbgLevel = dbg.value("level", "-g");
		if (!dbgLevel.empty() && dbgLevel != "none") { compileFlags.push_back(dbgLevel); }
		const std::string dbgFormat = dbg.value("format", "default");
		if (!dbgFormat.empty() && dbgFormat != "default") { compileFlags.push_back(dbgFormat); }
		for (const auto& tok : splitFlags(dbg.value("otherFlags", ""))) { compileFlags.push_back(tok); }

		cmake << "target_compile_options(Firmware PRIVATE";
		for (const auto& flag : compileFlags) { cmake << " " << quote(flag); }
		for (const auto& tok : splitFlags(cOpts.value("otherFlags", ""))) {
			cmake << " $<$<COMPILE_LANGUAGE:C,CXX>:" << quote(tok) << ">";
		}
		for (const auto& tok : splitFlags(asmOpts.value("otherFlags", ""))) {
			cmake << " $<$<COMPILE_LANGUAGE:ASM>:" << quote(tok) << ">";
		}
		cmake << " $<$<COMPILE_LANGUAGE:CXX>:-fno-exceptions> $<$<COMPILE_LANGUAGE:CXX>:-fno-rtti>)\n";

		// Linker flags (General + Libraries + Miscellaneous)
		const auto script = resolve(root, data.at("linker").at("script")).generic_u8string();
		std::vector<std::string> linkFlags = commonFlags;
		if (opt.value("lto", false)) { linkFlags.push_back("-flto"); }
		if (ldOpts.value("nostartfiles", data.at("linker").value("nostartfiles", true))) { linkFlags.push_back("-nostartfiles"); }
		if (ldOpts.value("nodefaultlibs", data.at("linker").value("nodefaultlibs", false))) { linkFlags.push_back("-nodefaultlibs"); }
		if (ldOpts.value("nostdlib", data.at("linker").value("nostdlib", false))) { linkFlags.push_back("-nostdlib"); }
		if (ldOpts.value("gcSections", data.at("linker").value("gcSections", true))) { linkFlags.push_back("-Wl,--gc-sections"); }
		if (ldOpts.value("printGcSections", false)) { linkFlags.push_back("-Wl,--print-gc-sections"); }
		if (ldOpts.value("useNewlibNano", true)) { linkFlags.push_back("--specs=nano.specs"); }
		if (ldOpts.value("useNosys", true)) { linkFlags.push_back("--specs=nosys.specs"); }
		if (ldOpts.value("printfFloat", false)) { linkFlags.push_back("-u"); linkFlags.push_back("_printf_float"); }
		if (ldOpts.value("scanfFloat", false)) { linkFlags.push_back("-u"); linkFlags.push_back("_scanf_float"); }
		if (ldOpts.value("crossReference", false)) { linkFlags.push_back("-Wl,--cref"); }
		if (ldOpts.value("printMap", false)) { linkFlags.push_back("-Wl,--print-map"); }
		if (ldOpts.value("printMemoryUsage", false)) { linkFlags.push_back("-Wl,--print-memory-usage"); }
		if (ldOpts.value("verbose", false)) { linkFlags.push_back("-v"); }

		linkFlags.push_back("-T" + script);
		linkFlags.push_back("-Wl,-Map=" + (build / "Firmware.map").generic_u8string());

		for (const auto& libPath : ldOpts.value("libraryPaths", data.at("linker").value("libraryPaths", std::vector<std::string>{}))) {
			linkFlags.push_back("-L" + resolve(root, libPath).generic_u8string());
		}
		for (const auto& xlinkFlag : ldOpts.value("linkerFlags", std::vector<std::string>{})) {
			if (!xlinkFlag.empty()) { linkFlags.push_back("-Xlinker"); linkFlags.push_back(xlinkFlag); }
		}
		std::vector<std::string> linkLibs;
		for (const auto& objPath : ldOpts.value("otherObjects", std::vector<std::string>{})) {
			if (!objPath.empty()) { linkLibs.push_back(resolve(root, objPath).generic_u8string()); }
		}
		for (const auto& tok : splitFlags(ldOpts.value("otherFlags", ""))) { linkFlags.push_back(tok); }
		for (const auto& lib : ldOpts.value("libraries", data.at("linker").value("libraries", std::vector<std::string>{}))) {
			if (!lib.empty()) { linkLibs.push_back(lib.rfind("-l", 0) == 0 ? lib : "-l" + lib); }
		}

		cmake << "target_link_options(Firmware PRIVATE";
		for (const auto& flag : linkFlags) { cmake << " " << quote(flag); }
		cmake << ")\n";
		if (!linkLibs.empty()) {
			cmake << "target_link_libraries(Firmware PRIVATE";
			for (const auto& lib : linkLibs) { cmake << " " << quote(lib); }
			cmake << ")\n";
		}
		cmake << "set_property(TARGET Firmware APPEND PROPERTY LINK_DEPENDS " << quote(script) << ")\n";

		// Post-Build Flash Image (.hex / .bin) & Listing (.lst)
		cmake << "add_custom_command(TARGET Firmware POST_BUILD\n"
			<< "COMMAND " << quote(compiler("objcopy").generic_u8string()) << " -O binary $<TARGET_FILE:Firmware> " << quote((build / "Firmware.bin").generic_u8string())
			<< "\nCOMMAND " << quote(compiler("objcopy").generic_u8string()) << " -O ihex $<TARGET_FILE:Firmware> " << quote((build / "Firmware.hex").generic_u8string());

		if (lstOpts.value("enabled", false)) {
			try {
				const auto objdump = compiler("objdump");
				cmake << "\nCOMMAND " << quote(objdump.generic_u8string());
				if (lstOpts.value("allHeaders", true)) { cmake << " --all-headers"; }
				if (lstOpts.value("demangle", true)) { cmake << " --demangle"; }
				if (lstOpts.value("disassemble", true)) { cmake << " --disassemble"; }
				if (lstOpts.value("source", false)) { cmake << " --source"; }
				if (lstOpts.value("lineNumbers", false)) { cmake << " --line-numbers"; }
				if (lstOpts.value("wide", false)) { cmake << " --wide"; }
				cmake << " $<TARGET_FILE:Firmware> > " << quote((build / "Firmware.lst").generic_u8string());
			} catch (const std::runtime_error&) {}
		}
		cmake << "\nVERBATIM)\n";
		(void)flashOpts;
		writeFile(root / ".rv-code/generated/CMakeLists.txt", cmake.str());
	}

	int configure(bool verbose = false) const {
		generate();
		writeFile(build / "build.log", "");
		const std::string generator = data.at("build").value("generator", "Ninja");
		if (generator != "Ninja" && generator != "MinGW Makefiles" && generator != "Unix Makefiles") { throw std::runtime_error("Unsupported build generator"); }
		const auto make = generator == "Ninja" ? tool("ninja", "ninja") : tool("make", "make");
		const int code = execute(tool("cmake", "cmake"), {"--fresh", "-S", (root / ".rv-code/generated").u8string(), "-B", build.u8string(), "-G", generator, "-DCMAKE_MAKE_PROGRAM=" + make.generic_u8string(), "-DCMAKE_BUILD_TYPE=" + data.at("build").value("type", "Debug")}, root, 0, !verbose, build / "build.log");
		if (code == 0) { writeFile(build / "rv-project.config.json", data.dump(2)); }
		return code;
	}

	int compile(bool verbose = false) const {
		fs::remove(build / "rv-project.success.json");
		int result = configure(verbose);
		if (result != 0) { return result; }
		result = execute(tool("cmake", "cmake"), {"--build", build.u8string(), "--parallel"}, root, 0, !verbose, build / "build.log");
		if (result == 0) {
			for (const auto* name : {"Firmware.elf", "Firmware.bin", "Firmware.hex", "Firmware.map"}) {
				if (!fs::is_regular_file(build / name)) { throw std::runtime_error(std::string("Missing firmware output: ") + name); }
			}
			result = memoryUsage();
			if (result != 0) { return result; }
			writeFile(build / "rv-project.success.json", data.dump(2));
		}
		return result;
	}

	int memoryUsage() const {
		std::string output;
		const int code = execute(compiler("size"), {"-B", "-d", (build / "Firmware.elf").u8string()}, root, 0, true, build / "build.log", &output);
		if (code != 0) { return code; }
		std::istringstream rows(output);
		std::string line;
		uint64_t text = 0, initialized = 0, bss = 0;
		bool found = false;
		while (std::getline(rows, line)) {
			std::istringstream row(line);
			if (row >> text >> initialized >> bss) { found = true; break; }
		}
		if (!found) { throw std::runtime_error("Cannot parse toolchain size output"); }

		const std::string scriptText = readFile(resolve(root, data.at("linker").at("script")));
		const uint64_t flashCapacity = parseLinkerRegionLength(scriptText, "FLASH");
		uint64_t ramCapacity = parseLinkerRegionLength(scriptText, "RAM");
		if (ramCapacity == 0) { ramCapacity = parseLinkerRegionLength(scriptText, "ram"); }

		const bool ramImage = (flashCapacity == 0 && ramCapacity > 0);
		const uint64_t flashBytes = text + initialized;
		const uint64_t ramBytes = ramImage ? (text + initialized + bss) : (initialized + bss);

		writeFile(build / "Firmware.size.json", Json{
			{"tool", compiler("size").generic_u8string()},
			{"board", data.at("target").value("board", "")},
			{"text", text},
			{"data", initialized},
			{"bss", bss},
			{"flashBytes", flashBytes},
			{"flashCapacityBytes", flashCapacity},
			{"imageBytes", flashBytes},
			{"ramBytes", ramBytes},
			{"ramCapacityBytes", ramCapacity},
			{"ramImage", ramImage}
		}.dump(2));

		std::cout << "Memory (" << prefix << "size): text=" << text << " B, data=" << initialized << " B, bss=" << bss << " B\n";
		if (flashCapacity > 0) {
			std::cout << "Flash: " << flashBytes << " B / " << flashCapacity << " B (" << std::fixed << std::setprecision(1) << (static_cast<double>(flashBytes) * 100.0 / static_cast<double>(flashCapacity)) << "%); ";
		} else {
			std::cout << "Flash: " << flashBytes << " B; ";
		}
		std::cout << "RAM: " << ramBytes << " B";
		if (ramCapacity > 0) {
			std::cout << " / " << ramCapacity << " B (" << std::fixed << std::setprecision(1) << (static_cast<double>(ramBytes) * 100.0 / static_cast<double>(ramCapacity)) << "%)";
		}
		std::cout << std::endl;
		return 0;
	}

	Json languageConfiguration() const {
		if (!fs::is_regular_file(build / "compile_commands.json") || !fs::is_regular_file(build / "rv-project.config.json") || Json::parse(readFile(build / "rv-project.config.json")) != data || !compileCommandsMatchesSources()) {
			if (configure() != 0) { throw std::runtime_error("Cannot configure C/C++ language service; see build.log"); }
		}
		const auto languageDirectory = build / "language";
		writeFile(languageDirectory / "empty.c", "");
		std::map<std::string, std::vector<std::string>> systemIncludes;
		const auto arch = effectiveArch(), abi = data.at("target").at("abi").get<std::string>();
		for (const auto& language : {std::string("c"), std::string("c++")}) {
			std::string output;
			const int code = execute(compiler(language == "c" ? "gcc" : "g++"), {"-E", "-v", "-x", language, "-march=" + arch, "-mabi=" + abi, (languageDirectory / "empty.c").u8string()}, root, 10, true, languageDirectory / "compiler-query.log", &output);
			if (code != 0) { throw std::runtime_error("Cannot query selected compiler system headers"); }
			bool collecting = false;
			std::istringstream lines(output); std::string line;
			while (std::getline(lines, line)) {
				if (line.find("#include <...> search starts here:") != std::string::npos) { collecting = true; continue; }
				if (line.find("End of search list.") != std::string::npos) { collecting = false; }
				if (!collecting) { continue; }
				const auto start = line.find_first_not_of(" \t\r"), end = line.find_last_not_of(" \t\r");
				if (start == std::string::npos) { continue; }
				const auto directory = fs::weakly_canonical(resolve(root, line.substr(start, end - start + 1)));
				if (directory.generic_u8string().find("/lib/gcc/") != std::string::npos && directory.filename() == "include") { continue; }
				if (fs::is_directory(directory)) { systemIncludes[language].push_back(directory.generic_u8string()); }
			}
			if (systemIncludes[language].empty()) { throw std::runtime_error("Selected compiler returned no target include directories"); }
		}
		auto database = Json::parse(readFile(build / "compile_commands.json"));
		for (auto& entry : database) {
			const auto extension = fs::u8path(entry.at("file").get<std::string>()).extension();
			const auto language = extension == ".cpp" || extension == ".cc" || extension == ".cxx" ? "c++" : "c";
			if (entry.contains("arguments")) {
				entry["arguments"].push_back("--target=riscv32-none-elf");
				entry["arguments"].push_back("-Wno-unknown-attributes");
				for (const auto& include : systemIncludes.at(language)) { entry["arguments"].push_back("-isystem"); entry["arguments"].push_back(include); }
			} else {
				std::ostringstream extra; extra << " --target=riscv32-none-elf -Wno-unknown-attributes";
				for (const auto& include : systemIncludes.at(language)) { extra << " -isystem " << std::quoted(include); }
				entry["command"] = entry.at("command").get<std::string>() + extra.str();
			}
		}
		const std::string databaseText = database.dump(2);
		writeFile(languageDirectory / "compile_commands.json", databaseText);
		return Json{{"root", root.generic_u8string()}, {"compilationDatabase", languageDirectory.generic_u8string()}, {"queryDrivers", {compiler("gcc").generic_u8string(), compiler("g++").generic_u8string()}}, {"clangd", data.value("tools", Json::object()).value("clangd", "")}, {"signature", data.dump() + "\n" + databaseText}};
	}

	int analyze() const {
		const int result = configure();
		if (result != 0) { return result; }
		const auto tidy = tool("clangTidy", "clang-tidy");
		const auto database = Json::parse(readFile(build / "compile_commands.json"));
		const auto analysis = data.value("analysis", Json::object());
		const std::string triple = prefix.substr(0, prefix.size() - 1);
		const std::string defaultChecks = "-*,clang-analyzer-*,-clang-analyzer-optin.core.FixedAddressDereference,-clang-analyzer-core.NullPointerArithm,-clang-analyzer-deadcode.DeadStores";
		std::vector<std::string> options{
			"-p=" + build.u8string(),
			"--extra-arg=--target=riscv32-none-elf",
			"--extra-arg=-Wno-unknown-attributes",
			"--extra-arg=-isystem",
			"--extra-arg=" + (toolBin.parent_path() / triple / "include").generic_u8string(),
			"--checks=" + analysis.value("checks", defaultChecks)
		};
		if (analysis.value("warningsAsErrors", true)) { options.push_back("--warnings-as-errors=*"); }
		const auto gccLibraries = toolBin.parent_path() / "lib/gcc" / triple;
		std::vector<fs::path> gccVersions;
		if (fs::is_directory(gccLibraries)) {
			for (const auto& version : fs::directory_iterator(gccLibraries)) {
				if (fs::is_regular_file(version.path() / "include/stddef.h")) { gccVersions.push_back(version.path()); }
			}
		}
		if (gccVersions.size() != 1) { throw std::runtime_error("Cannot determine the selected GCC builtin-header version"); }
		options.push_back("--extra-arg=-isystem");
		options.push_back("--extra-arg=" + (gccVersions.front() / "include").generic_u8string());
		int status = 0;
		size_t analyzed = 0;
		for (const auto& entry : database) {
			const auto source = fs::u8path(entry.at("file").get<std::string>());
			if (source.extension() == ".S" || source.extension() == ".s") { continue; }
			++analyzed;
			auto arguments = options;
			arguments.insert(arguments.begin(), source.u8string());
			if (source.extension() != ".c") {
				const auto cppIncludes = toolBin.parent_path() / triple / "include/c++" / gccVersions.front().filename();
				for (const auto& include : {cppIncludes, cppIncludes / triple, cppIncludes / "backward"}) {
					if (fs::is_directory(include)) {
						arguments.push_back("--extra-arg=-isystem");
						arguments.push_back("--extra-arg=" + include.generic_u8string());
					}
				}
			}
			const int code = execute(tidy, arguments, root, 0, true, build / "analysis.log");
			if (code != 0) { status = code; }
		}
		if (analyzed == 0) { throw std::runtime_error("No C/C++ compilation units available for analysis"); }
		return status;
	}
};
}

int runMain(const std::vector<std::string>& arguments) {
#ifndef _WIN32
	std::signal(SIGTERM, [](int) { cancelled = 1; });
#endif
	try {
		if (arguments.size() != 3) { throw std::runtime_error("Usage: rv-project <validate|discover|configure|build|build-output|clean|analyze|language-config> <project.rvprj>"); }
		const std::string action = arguments[1];
		const Project project{fs::u8path(arguments[2])};
		if (action == "language-config") {
			const auto language = project.languageConfiguration();
			std::cout << "RV_LANGUAGE_CONFIG=" << language.dump() << std::endl;
			return 0;
		}
		if (action == "validate" || action == "discover") {
			std::cout << Json{{"project", project.data.at("name")}, {"root", project.root.generic_u8string()}, {"buildDirectory", project.build.generic_u8string()}, {"toolchainBin", project.toolBin.generic_u8string()}, {"prefix", project.prefix}}.dump(2) << std::endl;
			return 0;
		}
		if (action == "configure") { return project.configure(); }
		if (action == "build" || action == "build-output") { return project.compile(action == "build-output"); }
		if (action == "analyze") {
			const int result = project.analyze();
			const auto marker = project.build / "rv-project.success.json";
			if (result == 0 && fs::is_regular_file(marker) && Json::parse(readFile(marker)) == project.data && fs::is_regular_file(project.build / "Firmware.elf")) {
				return project.memoryUsage();
			}
			return result;
		}
		if (action == "clean") {
			fs::remove(project.build / "rv-project.success.json");
			return execute(project.tool("cmake", "cmake"), {"--build", project.build.u8string(), "--target", "clean"}, project.root, 0, true, project.build / "build.log");
		}
		throw std::runtime_error("Unknown operation: " + action);
	} catch (const std::exception& error) {
		std::cerr << "error: RV-Code: " << error.what() << std::endl;
		return 1;
	}
}

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
	SetConsoleOutputCP(CP_UTF8);
	std::vector<std::string> arguments;
	for (int index = 0; index < argc; ++index) { arguments.push_back(fs::path(argv[index]).u8string()); }
	return runMain(arguments);
}
#else
int main(int argc, char** argv) { return runMain({argv, argv + argc}); }
#endif
