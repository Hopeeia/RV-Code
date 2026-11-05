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
	const std::regex diagnostic("(^CMake (Error|Warning)\\b|\\b(warning|error|fatal error):|undefined reference to|multiple definition of|cannot find -l)", std::regex::icase);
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
		if (timeoutSeconds && std::chrono::steady_clock::now() - start > std::chrono::seconds(timeoutSeconds)) {
			kill(-pid, SIGKILL); waitpid(pid, &status, 0); timedOut = true; break;
		}
		std::this_thread::sleep_for(std::chrono::milliseconds(30));
	}
	kill(-pid, SIGKILL);
	reader.join(); close(output[0]);
	const int exitCode = timedOut ? 124 : (WIFEXITED(status) ? WEXITSTATUS(status) : 1);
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

struct Project {
	Json data;
	fs::path file, root, build, toolBin;
	std::string prefix;

	explicit Project(const fs::path& projectFile, bool debugging = false) : file(fs::absolute(projectFile)), root(file.parent_path()) {
		data = Json::parse(readFile(file));
		if (debugging) {
			data.at("build")["directory"] = data.value("debug", Json::object()).value("buildDirectory", "Build/GDB");
			data.at("build")["type"] = "Debug";
		}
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
		if (data.at("target").at("arch").get<std::string>().rfind("rv32", 0) != 0) { throw std::runtime_error("This initial project core supports RV32 targets only"); }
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
		return executable(root, data.value("tools", Json::object()).value(name, fallback));
	}

	bool excluded(const fs::path& path) const {
		if (within(build, path) || within(root / ".rv-code", path) || within(root / ".git", path)) { return true; }
		for (const auto& value : data.at("files").value("exclude", std::vector<std::string>{})) {
			const auto rule = resolve(root, value);
			if (fs::weakly_canonical(rule) == fs::weakly_canonical(path) || within(rule, path)) { return true; }
		}
		return false;
	}

	void generate() const {
		std::set<std::string> sources, includes;
		for (const auto& item : data.at("files").at("sourceDirectories")) {
			const auto directory = resolve(root, item);
			if (!fs::is_directory(directory)) { throw std::runtime_error("Source directory not found: " + directory.u8string()); }
			for (fs::recursive_directory_iterator entry(directory), end; entry != end; ++entry) {
				if (excluded(entry->path())) { if (entry->is_directory()) { entry.disable_recursion_pending(); } continue; }
				if (!entry->is_regular_file()) { continue; }
				const auto extension = entry->path().extension().string();
				if (extension == ".c" || extension == ".cpp" || extension == ".cc" || extension == ".cxx" || extension == ".S" || extension == ".s") { sources.insert(entry->path().generic_u8string()); }
				if (extension == ".h" || extension == ".hpp") { includes.insert(entry->path().parent_path().generic_u8string()); }
			}
		}
		if (sources.empty()) { throw std::runtime_error("No source files selected"); }
		for (const auto& item : data.at("files").value("includeDirectories", std::vector<std::string>{})) { includes.insert(resolve(root, item).generic_u8string()); }
		std::ostringstream cmake;
		cmake << "# Generated by RV-Code. Edit the .rvprj project instead.\ncmake_minimum_required(VERSION 3.24)\n"
			<< "set(CMAKE_SYSTEM_NAME Generic)\nset(CMAKE_SYSTEM_PROCESSOR riscv32)\nset(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)\n";
		for (const auto& pair : std::vector<std::pair<std::string, std::string>>{{"C", "gcc"}, {"CXX", "g++"}, {"ASM", "gcc"}}) {
			cmake << "set(CMAKE_" << pair.first << "_COMPILER " << quote(compiler(pair.second).generic_u8string()) << ")\n";
		}
		cmake << "project(" << data.at("name").get<std::string>() << " LANGUAGES C CXX ASM)\nset(CMAKE_EXPORT_COMPILE_COMMANDS ON)\n";
		const auto language = data.value("language", Json::object());
		const int cStandard = language.value("cStandard", 11), cppStandard = language.value("cppStandard", 17);
		if (std::set<int>{90, 99, 11, 17, 23}.count(cStandard) == 0 || std::set<int>{11, 14, 17, 20, 23}.count(cppStandard) == 0) { throw std::runtime_error("Unsupported C/C++ language standard"); }
		cmake << "set(CMAKE_C_STANDARD " << cStandard << ")\nset(CMAKE_C_STANDARD_REQUIRED ON)\nset(CMAKE_C_EXTENSIONS OFF)\nset(CMAKE_CXX_STANDARD " << cppStandard << ")\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\nset(CMAKE_CXX_EXTENSIONS OFF)\nadd_executable(Firmware\n";
		for (const auto& source : sources) { cmake << quote(source) << "\n"; }
		cmake << ")\nset_target_properties(Firmware PROPERTIES SUFFIX .elf)\ntarget_include_directories(Firmware PRIVATE\n";
		for (const auto& include : includes) { cmake << quote(include) << "\n"; }
		cmake << ")\ntarget_compile_definitions(Firmware PRIVATE\n";
		for (const auto& define : data.value("defines", std::vector<std::string>{})) { cmake << quote(define) << "\n"; }
		const auto arch = data.at("target").at("arch").get<std::string>(), abi = data.at("target").at("abi").get<std::string>();
		const auto script = resolve(root, data.at("linker").at("script")).generic_u8string();
		cmake << ")\ntarget_compile_options(Firmware PRIVATE -march=" << arch << " -mabi=" << abi
			<< " -mcmodel=medany -ffunction-sections -fdata-sections -Wall -Wextra $<$<COMPILE_LANGUAGE:CXX>:-fno-exceptions> $<$<COMPILE_LANGUAGE:CXX>:-fno-rtti>)\n"
			<< "target_link_options(Firmware PRIVATE -march=" << arch << " -mabi=" << abi << " -mcmodel=medany -nostartfiles --specs=nosys.specs -Wl,--gc-sections " << quote("-T" + script) << " " << quote("-Wl,-Map=" + (build / "Firmware.map").generic_u8string()) << ")\n"
			<< "set_property(TARGET Firmware APPEND PROPERTY LINK_DEPENDS " << quote(script) << ")\n"
			<< "add_custom_command(TARGET Firmware POST_BUILD\nCOMMAND " << quote(compiler("objcopy").generic_u8string()) << " -O binary $<TARGET_FILE:Firmware> " << quote((build / "Firmware.bin").generic_u8string())
			<< "\nCOMMAND " << quote(compiler("objcopy").generic_u8string()) << " -O ihex $<TARGET_FILE:Firmware> " << quote((build / "Firmware.hex").generic_u8string())
			<< "\nVERBATIM)\n";
		writeFile(root / ".rv-code/generated/CMakeLists.txt", cmake.str());
	}

	int configure() const {
		generate();
		writeFile(build / "build.log", "");
		const std::string generator = data.at("build").value("generator", "Ninja");
		if (generator != "Ninja" && generator != "MinGW Makefiles" && generator != "Unix Makefiles") { throw std::runtime_error("Unsupported build generator"); }
		const auto make = generator == "Ninja" ? tool("ninja", "ninja") : tool("make", "make");
		const int code = execute(tool("cmake", "cmake"), {"--fresh", "-S", (root / ".rv-code/generated").u8string(), "-B", build.u8string(), "-G", generator, "-DCMAKE_MAKE_PROGRAM=" + make.generic_u8string(), "-DCMAKE_BUILD_TYPE=" + data.at("build").value("type", "Debug")}, root, 0, true, build / "build.log");
		if (code == 0) { writeFile(build / "rv-project.config.json", data.dump(2)); }
		return code;
	}

	int compile() const {
		fs::remove(build / "rv-project.success.json");
		int result = configure();
		if (result != 0) { return result; }
		// Remove the success marker first: a failed build must never authorize an old ELF for Run.
		result = execute(tool("cmake", "cmake"), {"--build", build.u8string(), "--parallel"}, root, 0, true, build / "build.log");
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
		const bool ramImage = data.at("target").value("board", "") == "qemu-rv32-virt";
		const uint64_t ram = ramImage ? text + initialized + bss : initialized + bss;
		const uint64_t capacity = ramImage ? data.value("qemu", Json::object()).value("memoryMiB", 128ull) * 1024 * 1024 : 0;
		writeFile(build / "Firmware.size.json", Json{{"tool", compiler("size").generic_u8string()}, {"text", text}, {"data", initialized}, {"bss", bss}, {"imageBytes", text + initialized}, {"ramBytes", ram}, {"ramCapacityBytes", capacity}, {"ramImage", ramImage}}.dump(2));
		std::cout << "Memory (" << prefix << "size): text=" << text << " B, data=" << initialized << " B, bss=" << bss << " B\n";
		std::cout << "RAM: " << ram << " B";
		if (capacity) { std::cout << " / " << capacity << " B (" << static_cast<double>(ram) * 100 / static_cast<double>(capacity) << "%)"; }
		std::cout << "; image: " << text + initialized << " B" << (ramImage ? "; Flash: N/A (RAM-loaded QEMU image)" : "") << std::endl;
		return 0;
	}

	Json languageConfiguration() const {
		if (!fs::is_regular_file(build / "compile_commands.json") || !fs::is_regular_file(build / "rv-project.config.json") || Json::parse(readFile(build / "rv-project.config.json")) != data) {
			if (configure() != 0) { throw std::runtime_error("Cannot configure C/C++ language service; see build.log"); }
		}
		// xPack's 'riscv-none-elf' triple does not encode XLEN and cannot be inferred by
		// Clang. Adapt a separate language database; GCC's actual build commands stay intact.
		const auto languageDirectory = build / "language";
		writeFile(languageDirectory / "empty.c", "");
		std::map<std::string, std::vector<std::string>> systemIncludes;
		for (const auto& language : {std::string("c"), std::string("c++")}) {
			std::string output;
			const int code = execute(compiler(language == "c" ? "gcc" : "g++"), {"-E", "-v", "-x", language, "-march=" + data.at("target").at("arch").get<std::string>(), "-mabi=" + data.at("target").at("abi").get<std::string>(), (languageDirectory / "empty.c").u8string()}, root, 10, true, languageDirectory / "compiler-query.log", &output);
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
				// Clang ships its own builtin headers; use GCC's target library headers only.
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
				for (const auto& include : systemIncludes.at(language)) { entry["arguments"].push_back("-isystem"); entry["arguments"].push_back(include); }
			} else {
				std::ostringstream extra; extra << " --target=riscv32-none-elf";
				for (const auto& include : systemIncludes.at(language)) { extra << " -isystem " << std::quoted(include); }
				entry["command"] = entry.at("command").get<std::string>() + extra.str();
			}
		}
		writeFile(languageDirectory / "compile_commands.json", database.dump(2));
		return Json{{"root", root.generic_u8string()}, {"compilationDatabase", languageDirectory.generic_u8string()}, {"queryDrivers", {compiler("gcc").generic_u8string(), compiler("g++").generic_u8string()}}, {"clangd", data.value("tools", Json::object()).value("clangd", "")}, {"signature", data.dump()}};
	}

	int analyze() const {
		const int result = configure();
		if (result != 0) { return result; }
		const auto tidy = tool("clangTidy", "clang-tidy");
		const auto database = Json::parse(readFile(build / "compile_commands.json"));
		const auto analysis = data.value("analysis", Json::object());
		std::vector<std::string> options{"-p=" + build.u8string(), "--extra-arg=--target=riscv32-none-elf", "--extra-arg=-isystem", "--extra-arg=" + (toolBin.parent_path() / "riscv-none-elf/include").generic_u8string(), "--checks=" + analysis.value("checks", "-*,clang-analyzer-*")};
		if (analysis.value("warningsAsErrors", true)) { options.push_back("--warnings-as-errors=*"); }
		// clang-tidy distributions may omit Clang resource headers. Use the selected GCC's
		// matching builtin headers as an explicit cross-toolchain fallback, never host headers.
		const auto gccLibraries = toolBin.parent_path() / "lib/gcc/riscv-none-elf";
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
				const auto cppIncludes = toolBin.parent_path() / "riscv-none-elf/include/c++" / gccVersions.front().filename();
				for (const auto& include : {cppIncludes, cppIncludes / "riscv-none-elf", cppIncludes / "backward"}) {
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

	std::vector<std::string> qemuArguments() const {
		if (data.at("target").value("board", "") != "qemu-rv32-virt") { throw std::runtime_error("QEMU Run requires the qemu-rv32-virt target"); }
		const auto memory = data.value("qemu", Json::object()).value("memoryMiB", 128u);
		if (memory < 16 || memory > 2048) { throw std::runtime_error("Invalid QEMU memory size"); }
		return {"-machine", "virt", "-cpu", "rv32", "-smp", "1", "-m", std::to_string(memory) + "M", "-bios", "none", "-kernel", (build / "Firmware.elf").u8string(), "-display", "none", "-monitor", "none", "-serial", "stdio"};
	}

	Json debugConfiguration() const {
		qemuArguments();
		const auto tools = data.value("tools", Json::object());
		fs::path gdb;
		if (!tools.value("gdb", "").empty()) { gdb = tool("gdb", ""); }
		else {
			try { gdb = compiler("gdb-py3"); }
			catch (const std::runtime_error&) { gdb = compiler("gdb"); }
		}
		std::string output;
		const int result = execute(gdb, {"--batch", "--nx", "-ex", "python import gdb.dap; print('RV_DAP_READY')"}, root, 15, true, {}, &output);
		if (result != 0 || output.find("RV_DAP_READY") == std::string::npos) {
			throw std::runtime_error("The selected GDB requires Python and gdb.dap support. Select the toolchain's gdb-py3 executable in tools.gdb.");
		}
		return {{"root", root.generic_u8string()}, {"gdb", gdb.generic_u8string()}, {"program", (build / "Firmware.elf").generic_u8string()}, {"buildDirectory", build.generic_u8string()}, {"stopAtMain", data.value("debug", Json::object()).value("stopAtMain", true)}};
	}

	int debugServer(unsigned port) const {
		if (port < 1024 || port > 65535) { throw std::runtime_error("Invalid QEMU GDB port"); }
		if (!fs::is_regular_file(build / "rv-project.success.json") || !fs::is_regular_file(build / "Firmware.elf")) { throw std::runtime_error("Build debug firmware before starting QEMU GDB"); }
		auto arguments = qemuArguments();
		arguments.insert(arguments.end(), {"-S", "-gdb", "tcp:127.0.0.1:" + std::to_string(port)});
		writeFile(build / "qemu-debug.log", "");
		return execute(tool("qemu", "qemu-system-riscv32"), arguments, root, 0, false, build / "qemu-debug.log", nullptr, true);
	}

	int run() const {
		// Always rebuild so source edits and configuration changes cannot run stale firmware.
		const int result = compile();
		if (result != 0) { return result; }
		writeFile(build / "qemu.log", "");
		// The emulator owns the run lifetime. Forward its console directly, without test assertions or a deadline.
		return execute(tool("qemu", "qemu-system-riscv32"), qemuArguments(), root, 0, false, build / "qemu.log", nullptr, true);
	}
};
}

int runMain(const std::vector<std::string>& arguments) {
	try {
		if (arguments.size() < 3 || arguments.size() > 4) { throw std::runtime_error("Usage: rv-project <validate|discover|configure|build|clean|analyze|run|debug-config|debug-build|debug-server> <project.rvprj> [port]"); }
		const std::string action = arguments[1];
		if (arguments.size() == 4 && action != "debug-server") { throw std::runtime_error("Unexpected port argument"); }
		const Project project{fs::u8path(arguments[2]), action.rfind("debug-", 0) == 0};
		if (action == "debug-config") { std::cout << "RV_DEBUG_CONFIG=" << project.debugConfiguration().dump() << std::endl; return 0; }
		if (action == "debug-build") { return project.compile(); }
		if (action == "debug-server") {
			if (arguments.size() != 4 || !std::regex_match(arguments[3], std::regex("[0-9]{4,5}"))) { throw std::runtime_error("Specify a QEMU GDB port between 1024 and 65535"); }
			return project.debugServer(static_cast<unsigned>(std::stoul(arguments[3])));
		}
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
		if (action == "build") { return project.compile(); }
		if (action == "analyze") { return project.analyze(); }
		if (action == "run") { return project.run(); }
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
