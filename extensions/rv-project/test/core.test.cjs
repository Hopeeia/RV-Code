/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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

test('prepares a real compilation database for WCH CH32X035F8U6 language services before any firmware build', () => {
	const result = execute('language-config');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	const configuration = JSON.parse(result.stdout.split(/\r?\n/).find(line => line.startsWith('RV_LANGUAGE_CONFIG=')).slice('RV_LANGUAGE_CONFIG='.length));
	assert.deepEqual({ drivers: configuration.queryDrivers.map(driver => path.basename(driver)), database: fs.existsSync(path.join(configuration.compilationDatabase, 'compile_commands.json')), firmware: fs.existsSync(path.join(configuration.compilationDatabase, 'Firmware.elf')) }, {
		drivers: [process.platform === 'win32' ? 'riscv-none-elf-gcc.exe' : 'riscv-none-elf-gcc', process.platform === 'win32' ? 'riscv-none-elf-g++.exe' : 'riscv-none-elf-g++'], database: true, firmware: false
	});
});

test('builds real WCH CH32X035F8U6 example firmware and calculates Flash (62KB) & RAM (20KB) usage', () => {
	fs.writeFileSync(path.join(directory, 'User/broken.c'), '#error must_not_compile_when_excluded\n');
	save({ ...base, files: { ...base.files, exclude: ['User/broken.c'] } });
	let result = execute('build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.doesNotMatch(result.stdout, /The C compiler identification|Building C object|-- Configuring done|> .*cmake/);
	assert.match(result.stdout, /Memory \(riscv-none-elf-size\)/);
	assert.match(result.stdout, /Flash: \d+ B \/ 63488 B/);
	assert.match(result.stdout, /RAM: \d+ B \/ 20480 B/);
	const build = path.join(directory, base.build.directory);
	assert.deepEqual(['Firmware.elf', 'Firmware.bin', 'Firmware.hex', 'Firmware.map'].map(name => fs.statSync(path.join(build, name)).size > 0), [true, true, true, true]);
	assert.equal(JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json'))).some(entry => entry.file.endsWith('broken.c')), false);
	const memory = JSON.parse(fs.readFileSync(path.join(build, 'Firmware.size.json')));
	assert.equal(memory.flashBytes, memory.text + memory.data);
	assert.equal(memory.flashCapacityBytes, 62 * 1024);
	assert.equal(memory.ramBytes, memory.data + memory.bss);
	assert.equal(memory.ramCapacityBytes, 20 * 1024);
	assert.equal(memory.ramImage, false);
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

test('compiles unmodified WCH CH32X035F8U6 example with WCH RISC-V Embedded GCC toolchain when present', context => {
	const wchGcc12 = 'C:/MounRiver/MounRiver_Studio3/resources/app/resources/win32/components/WCH/Toolchain/RISC-V Embedded GCC12';
	const wchGcc8 = 'C:/MounRiver/MounRiver_Studio3/resources/app/resources/win32/components/WCH/Toolchain/RISC-V Embedded GCC';
	const selectedRoot = fs.existsSync(wchGcc12) ? wchGcc12 : (fs.existsSync(wchGcc8) ? wchGcc8 : '');
	if (!selectedRoot) { context.skip('No WCH MounRiver toolchain installed'); return; }
	save({ ...base, toolchain: { root: selectedRoot, prefix: '' } });
	const result = execute('build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.match(result.stdout, /Flash: \d+ B \/ 63488 B/);
	save(base);
});

test('static analysis detects a real null dereference and succeeds after fixing it', () => {
	const defect = path.join(directory, 'User/analysis-defect.c');
	fs.writeFileSync(defect, 'int analysis_defect(void) { int *pointer = 0; return *pointer; }\n');
	save({ ...base, tools: {} });
	try {
		let result = execute('analyze');
		assert.notEqual(result.status, 0);
		assert.match(result.stdout + result.stderr, /clang-analyzer-core.NullDereference/);
		fs.writeFileSync(defect, 'int analysis_defect(void) { return 0; }\n');
		result = execute('analyze');
		assert.equal(result.status, 0, result.stdout + result.stderr);
	} finally {
		save(base);
		fs.rmSync(defect, { force: true });
	}
});

test('builds and runs static analysis using bundled cmake, ninja, make, and clang-tidy without host tool PATH', () => {
	const stockOsPath = process.platform === 'win32'
		? `${process.env.SystemRoot || 'C:\\Windows'}\\System32;${process.env.SystemRoot || 'C:\\Windows'}`
		: '/usr/bin:/bin';
	const cleanEnv = { ...process.env, PATH: stockOsPath, Path: stockOsPath };
	const runClean = (action) => spawnSync(core, [action, projectPath], { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024, env: cleanEnv });
	try {
		// 1. Default Ninja generator with empty tools{} and stock OS-only PATH
		save({ ...base, tools: {} });
		let res = runClean('build');
		assert.equal(res.status, 0, res.stdout + res.stderr);
		// 2. Static analysis with bundled clang-tidy and stock OS-only PATH
		res = runClean('analyze');
		assert.equal(res.status, 0, res.stdout + res.stderr);
		// 3. MinGW Makefiles generator with bundled GNU make and stock OS-only PATH
		save({ ...base, build: { ...base.build, generator: 'MinGW Makefiles' }, tools: {} });
		res = runClean('build');
		assert.equal(res.status, 0, res.stdout + res.stderr);
	} finally {
		save(base);
	}
});

test('C++ compilation and analysis use the selected cross-toolchain standard library', () => {
	const cppSmoke = path.join(directory, 'User/cpp-smoke.cpp');
	fs.writeFileSync(cppSmoke, '#include <array>\nextern "C" int cpp_value(void) { std::array<int, 2> values{1, 2}; return values[0]; }\n');
	try {
		let result = execute('build');
		assert.equal(result.status, 0, result.stdout + result.stderr);
		if (base.tools?.clangTidy && fs.existsSync(base.tools.clangTidy)) {
			result = execute('analyze');
			assert.equal(result.status, 0, result.stdout + result.stderr);
		}
	} finally {
		fs.rmSync(cppSmoke, { force: true });
	}
});

test('automatically includes new project folders and respects folder exclusion', () => {
	const autoDir = path.join(directory, 'AutoDriver');
	fs.mkdirSync(autoDir, { recursive: true });
	fs.writeFileSync(path.join(autoDir, 'auto_probe.h'), '#define AUTO_PROBE_VALUE 1\n');
	fs.writeFileSync(path.join(autoDir, 'auto_probe.c'), '#include "auto_probe.h"\nint auto_probe_fn(void) { return AUTO_PROBE_VALUE; }\n');
	try {
		let result = execute('build');
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const build = path.join(directory, base.build.directory);
		assert.equal(JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json'))).some(entry => entry.file.endsWith('auto_probe.c')), true);
		save({ ...base, files: { ...base.files, exclude: ['AutoDriver'] } });
		result = execute('build');
		assert.equal(result.status, 0, result.stdout + result.stderr);
		assert.equal(JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json'))).some(entry => entry.file.endsWith('auto_probe.c')), false);
	} finally {
		save(base);
		fs.rmSync(autoDir, { recursive: true, force: true });
	}
});

test('supports explicit startupFile overriding other startup assembly files', () => {
	const altStartup = path.join(directory, 'Startup/startup_other.S');
	fs.writeFileSync(altStartup, '#error must_not_compile_other_startup\n');
	try {
		save({ ...base, files: { ...base.files, startupFile: 'Startup/startup_ch32x035.S' } });
		const result = execute('build');
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const build = path.join(directory, base.build.directory);
		const db = JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json')));
		assert.equal(db.some(entry => entry.file.endsWith('startup_ch32x035.S')), true);
		assert.equal(db.some(entry => entry.file.endsWith('startup_other.S')), false);
	} finally {
		save(base);
		fs.rmSync(altStartup, { force: true });
	}
});

test('ignores commented-out MEMORY regions when parsing Flash/RAM capacity from linker script', () => {
	const ldPath = path.join(directory, base.linker.script);
	const originalLd = fs.readFileSync(ldPath, 'utf8');
	const commented = `/*\nMEMORY {\n\tFLASH (rx) : ORIGIN = 0x00000000, LENGTH = 32K\n\tRAM (xrw) : ORIGIN = 0x20000000, LENGTH = 10K\n}\n*/\n` + originalLd;
	fs.writeFileSync(ldPath, commented);
	try {
		const result = execute('build');
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const build = path.join(directory, base.build.directory);
		const memory = JSON.parse(fs.readFileSync(path.join(build, 'Firmware.size.json')));
		assert.equal(memory.flashCapacityBytes, 62 * 1024);
		assert.equal(memory.ramCapacityBytes, 20 * 1024);
	} finally {
		fs.writeFileSync(ldPath, originalLd);
	}
});

test('builds a generated QEMU virt RV32 project as a RAM image (ORIGIN 0x80000000)', () => {
	const catalog = require('../out/mcuCatalog.js');
	const qemuMcu = catalog.findMcuEntry('QEMU-virt-rv32');
	assert.ok(qemuMcu && qemuMcu.isQemuVirt, 'QEMU-virt-rv32 should exist in catalog');
	const qemuDir = fs.mkdtempSync(path.join(temporaryRoot, 'qemu-virt-'));
	try {
		fs.mkdirSync(path.join(qemuDir, 'User'), { recursive: true });
		fs.mkdirSync(path.join(qemuDir, 'Startup'), { recursive: true });
		fs.mkdirSync(path.join(qemuDir, 'Ld'), { recursive: true });
		fs.writeFileSync(path.join(qemuDir, 'User/main.c'), catalog.generateQemuVirtMainC('QemuDemo', qemuMcu.id));
		fs.writeFileSync(path.join(qemuDir, 'Startup/startup.S'), catalog.generateQemuVirtStartupS());
		fs.writeFileSync(path.join(qemuDir, 'Ld/Link.ld'), catalog.generateQemuVirtLinkerScript(qemuMcu.ramKB));
		const rvprj = {
			schemaVersion: 1,
			name: 'QemuDemo',
			target: { board: qemuMcu.id, arch: qemuMcu.arch, abi: qemuMcu.abi },
			toolchain: base.toolchain,
			build: { directory: 'Build/Debug', type: 'Debug', generator: 'Ninja' },
			files: { sourceDirectories: ['User', 'Startup'], includeDirectories: ['User'], exclude: [] },
			linker: { script: 'Ld/Link.ld' },
			language: { cStandard: 99, cppStandard: 17 },
			defines: ['QEMU_VIRT'],
			buildSettings: { targetProcessor: { codeModel: 'medany', smallDataLimit: 8 } },
			tools: base.tools
		};
		const qemuRvprj = path.join(qemuDir, 'QemuDemo.rvprj');
		fs.writeFileSync(qemuRvprj, JSON.stringify(rvprj, null, '\t'));
		const result = spawnSync(core, ['build', qemuRvprj], { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const sizeJson = JSON.parse(fs.readFileSync(path.join(qemuDir, 'Build/Debug/Firmware.size.json'), 'utf8'));
		assert.equal(sizeJson.ramImage, true);
		assert.equal(sizeJson.flashCapacityBytes, 0);
		assert.equal(sizeJson.ramCapacityBytes, 128 * 1024 * 1024);

		// Verify static ELF objdump disassembly parser produces exact instructions, symbols, mixed C source, and zero unimp rows
		const Module = require('node:module');
		const origLoad = Module._load;
		Module._load = function (req, parent, isMain) {
			if (req === 'vscode') { return {}; }
			return origLoad.apply(this, arguments);
		};
		try {
			const { parseObjdumpOutput } = require('../out/disassemblyView.js');
			const objdumpExe = path.join(base.toolchain.root, 'bin', process.platform === 'win32' ? 'riscv-none-elf-objdump.exe' : 'riscv-none-elf-objdump');
			const dump = spawnSync(objdumpExe, ['-d', '-l', path.join(qemuDir, 'Build/Debug/Firmware.elf')], { encoding: 'utf8', timeout: 15000 });
			assert.equal(dump.status, 0, dump.stderr);
			const rows = parseObjdumpOutput(dump.stdout, (file, line) => {
				try { return fs.readFileSync(file, 'utf8').split(/\r?\n/)[line - 1]; } catch { return undefined; }
			});
			assert.ok(rows.length > 20, 'should parse instructions from QEMU virt ELF');
			assert.equal(rows.some(r => /^unimp$/i.test(r.mnemonic)), false, 'static ELF .text disassembly must not contain .bss unimp zeros');
			assert.equal(rows.some(r => r.symbol === '_start' && r.normalizedAddress === '0x80000000'), true, 'should locate _start at 0x80000000');
			assert.equal(rows.some(r => r.symbol === 'main' && r.source && r.source.file === 'main.c'), true, 'should attach mixed C source banners to main');
		} finally {
			Module._load = origLoad;
		}
	} finally {
		fs.rmSync(qemuDir, { recursive: true, force: true });
	}
});
