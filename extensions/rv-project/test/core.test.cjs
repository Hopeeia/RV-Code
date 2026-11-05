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

test('builds real firmware and updates source discovery after exclusion and new files', () => {
	fs.writeFileSync(path.join(directory, 'User/broken.c'), '#error must_not_compile_when_excluded\n');
	save({ ...base, files: { ...base.files, exclude: ['User/broken.c'] } });
	let result = execute('build');
	assert.equal(result.status, 0, result.stdout + result.stderr);
	const build = path.join(directory, base.build.directory);
	assert.deepEqual(['Firmware.elf', 'Firmware.bin', 'Firmware.hex', 'Firmware.map'].map(name => fs.statSync(path.join(build, name)).size > 0), [true, true, true, true]);
	assert.equal(JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json'))).some(entry => entry.file.endsWith('broken.c')), false);
	save(base);
	result = execute('build');
	assert.notEqual(result.status, 0);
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
