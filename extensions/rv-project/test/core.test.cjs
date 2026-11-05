/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { test, after } = require('node:test');

const root = path.resolve(__dirname, '../../..');
const core = path.join(root, 'extensions/rv-project/bin', process.platform === 'win32' ? 'rv-project.exe' : 'rv-project');
const sample = path.join(root, 'ExampleProject/SampleProject');
const temporaryRoot = path.join(root, '.build/rv-project-tests');
fs.mkdirSync(temporaryRoot, { recursive: true });
const directory = fs.mkdtempSync(path.join(temporaryRoot, 'project space-'));
fs.cpSync(sample, directory, { recursive: true, filter: source => !['Build', '.rv-code', '.git'].includes(path.basename(source)) });
const projectPath = path.join(directory, 'SampleProject中文.rvprj');
const base = JSON.parse(fs.readFileSync(path.join(directory, 'SampleProject.rvprj'), 'utf8'));
fs.writeFileSync(projectPath, JSON.stringify(base));
function save(configuration) { fs.writeFileSync(projectPath, JSON.stringify(configuration)); }
function execute(action) {
	return spawnSync(core, [action, projectPath], { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
}
after(() => { fs.rmSync(directory, { recursive: true, force: true }); });

test('discovers the selected GCC prefix with a Unicode project filename and spaces in the root', () => {
	const result = execute('discover');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(JSON.parse(result.stdout).prefix, 'riscv-none-elf-');
});

test('rejects build directories outside the project before creating files', () => {
	save({ ...base, build: { ...base.build, directory: '../escape' } });
	const result = execute('configure');
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Build directory must be a subdirectory/);
	save(base);
});

test('prepares a real compilation database for language services before any firmware build', () => {
	const result = execute('language-config');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	const configuration = JSON.parse(result.stdout.split(/\r?\n/).find(line => line.startsWith('RV_LANGUAGE_CONFIG=')).slice('RV_LANGUAGE_CONFIG='.length));
	assert.deepEqual({ drivers: configuration.queryDrivers.map(driver => path.basename(driver)), database: fs.existsSync(path.join(configuration.compilationDatabase, 'compile_commands.json')), firmware: fs.existsSync(path.join(configuration.compilationDatabase, 'Firmware.elf')) }, {
		drivers: [process.platform === 'win32' ? 'riscv-none-elf-gcc.exe' : 'riscv-none-elf-gcc', process.platform === 'win32' ? 'riscv-none-elf-g++.exe' : 'riscv-none-elf-g++'], database: true, firmware: false
	});
});

test('builds real firmware and updates source discovery after exclusion and new files', () => {
	fs.writeFileSync(path.join(directory, 'User/broken.c'), '#error must_not_compile_when_excluded\n');
	save({ ...base, files: { ...base.files, exclude: ['User/broken.c'] } });
	let result = execute('build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.doesNotMatch(result.stdout, /The C compiler identification|Building C object|-- Configuring done|> .*cmake/);
	assert.match(result.stdout, /Memory \(riscv-none-elf-size\)/);
	const build = path.join(directory, base.build.directory);
	assert.deepEqual(['Firmware.elf', 'Firmware.bin', 'Firmware.hex', 'Firmware.map'].map(name => fs.statSync(path.join(build, name)).size > 0), [true, true, true, true]);
	assert.equal(JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json'))).some(entry => entry.file.endsWith('broken.c')), false);
	const memory = JSON.parse(fs.readFileSync(path.join(build, 'Firmware.size.json')));
	assert.equal(memory.ramBytes, memory.text + memory.data + memory.bss);
	assert.equal(memory.ramImage, true);
	assert.match(fs.readFileSync(path.join(build, 'build.log'), 'utf8'), /Configuring done/);
	result = execute('build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.match(result.stdout, /Memory \(riscv-none-elf-size\)/, 'incremental builds still run toolchain size');
	save(base);
	result = execute('build');
	assert.notEqual(result.status, 0);
	assert.match(result.stdout + result.stderr, /error:.*must_not_compile_when_excluded/);
	assert.equal(fs.existsSync(path.join(build, 'rv-project.success.json')), false);
	fs.unlinkSync(path.join(directory, 'User/broken.c'));
});

test('static analysis detects a real null dereference and succeeds after fixing it', context => {
	if (!base.tools?.clangTidy || !fs.existsSync(base.tools.clangTidy)) { context.skip('No configured clang-tidy executable'); return; }
	const defect = path.join(directory, 'User/analysis-defect.c');
	fs.writeFileSync(defect, 'int analysis_defect(void) { int *pointer = 0; return *pointer; }\n');
	let result = execute('analyze');
	assert.notEqual(result.status, 0);
	assert.match(result.stdout + result.stderr, /clang-analyzer-core.NullDereference/);
	fs.writeFileSync(defect, 'int analysis_defect(void) { return 0; }\n');
	result = execute('analyze');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	fs.unlinkSync(defect);
});

test('C++ compilation and analysis use the selected cross-toolchain standard library', () => {
	fs.writeFileSync(path.join(directory, 'User/cpp-smoke.cpp'), '#include <array>\nextern "C" int cpp_value(void) { std::array<int, 2> values{1, 2}; return values[0]; }\n');
	let result = execute('build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	if (base.tools?.clangTidy && fs.existsSync(base.tools.clangTidy)) {
		result = execute('analyze');
		assert.equal(result.status, 0, result.stdout + result.stderr);
	}
});

test('HAL supplies printf for an application with only stdio and main', async context => {
	if (!base.tools?.qemu || !fs.existsSync(base.tools.qemu)) { context.skip('No configured QEMU executable'); return; }
	const source = path.join(directory, 'User/init.c');
	const original = fs.readFileSync(source, 'utf8');
	let emulator;
	try {
		fs.writeFileSync(source, '#include <stdio.h>\nint main(void) { printf("Hello RISC-V World! (Running on RV32IMAC)\\n"); while (1) { } return 0; }\n');
		const result = execute('build');
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const build = path.join(directory, base.build.directory);
		const log = path.join(build, 'hal-printf-uart.log');
		emulator = spawn(base.tools.qemu, ['-machine', 'virt', '-cpu', 'rv32', '-smp', '1', '-m', '128M', '-bios', 'none', '-kernel', path.join(build, 'Firmware.elf'), '-display', 'none', '-monitor', 'none', '-serial', `file:${log}`], { stdio: 'ignore', windowsHide: true });
		let launchError;
		emulator.on('error', error => { launchError = error; });
		const deadline = Date.now() + 10000;
		while (Date.now() < deadline && !launchError && emulator.exitCode === null) {
			if (fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('Hello RISC-V World! (Running on RV32IMAC)')) { break; }
			await new Promise(resolve => setTimeout(resolve, 100));
		}
		assert.ifError(launchError);
		assert.match(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', /Hello RISC-V World! \(Running on RV32IMAC\)\r?\n/);
		assert.equal(emulator.exitCode, null, 'bare-metal application keeps running after printf');
	} finally {
		if (emulator && emulator.exitCode === null && !emulator.killed) {
			await new Promise(resolve => { emulator.once('close', resolve); emulator.kill(); });
		}
		fs.writeFileSync(source, original);
	}
});

test('debug configuration selects toolchain GDB DAP and validates a separate build directory', () => {
	save({ ...base, tools: { ...base.tools, gdb: '' }, build: { ...base.build, type: 'Release' } });
	const result = execute('debug-config');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	const configuration = JSON.parse(result.stdout.split(/\r?\n/).find(line => line.startsWith('RV_DEBUG_CONFIG=')).slice('RV_DEBUG_CONFIG='.length));
	assert.match(configuration.gdb, /riscv-none-elf-gdb-py3(?:\.exe)?$/);
	assert.equal(configuration.buildDirectory, path.join(directory, 'Build/GDB').replaceAll('\\', '/'));
	assert.equal(JSON.parse(fs.readFileSync(projectPath, 'utf8')).build.type, 'Release');
	save({ ...base, debug: { buildDirectory: '../escape' } });
	assert.match(execute('debug-config').stderr, /Build directory must be a subdirectory/);
	save(base);
});

test('debug preflight rejects GDB without Python/DAP support', () => {
	const gdb = path.join(base.toolchain.root, 'bin', process.platform === 'win32' ? 'riscv-none-elf-gdb.exe' : 'riscv-none-elf-gdb');
	save({ ...base, tools: { ...base.tools, gdb } });
	const result = execute('debug-config');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /requires Python and gdb.dap/);
	save(base);
});

test('debug builds force symbols without changing Release configuration and invalidate failed firmware', () => {
	save({ ...base, build: { ...base.build, type: 'Release' } });
	let result = execute('debug-build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	const build = path.join(directory, 'Build/GDB');
	assert.match(fs.readFileSync(path.join(build, 'CMakeCache.txt'), 'utf8'), /CMAKE_BUILD_TYPE:STRING=Debug/);
	fs.writeFileSync(path.join(directory, 'User/debug-defect.c'), '#error debug_build_must_fail\n');
	try {
		result = execute('debug-build');
		assert.notEqual(result.status, 0);
		assert.equal(fs.existsSync(path.join(build, 'rv-project.success.json')), false);
		assert.equal(JSON.parse(fs.readFileSync(projectPath, 'utf8')).build.type, 'Release');
	} finally { fs.unlinkSync(path.join(directory, 'User/debug-defect.c')); save(base); }
});
