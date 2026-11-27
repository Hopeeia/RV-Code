/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cmake = process.env.RVCODE_CMAKE || 'cmake';
const run = (program, args) => {
	const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', shell: false });
	if (result.error) { throw result.error; }
	if (result.status !== 0) { process.exit(result.status ?? 1); }
};

function compileTsProject(tsconfigDir) {
	const tscCandidates = [
		path.join(root, 'node_modules/typescript/bin/tsc6'),
		path.join(root, 'node_modules/typescript/bin/tsc'),
		path.join(root, 'extensions/node_modules/typescript/bin/tsc')
	];
	const foundTsc = tscCandidates.find(candidate => fs.existsSync(candidate));
	if (foundTsc) {
		run(process.execPath, [foundTsc, '-p', tsconfigDir]);
		return;
	}
	const tsLibPath = [
		path.join(root, 'extensions/node_modules/typescript/lib/typescript.js'),
		path.join(root, 'node_modules/typescript/lib/typescript.js')
	].find(candidate => fs.existsSync(candidate));
	if (!tsLibPath) {
		throw new Error('Cannot locate TypeScript compiler in node_modules or extensions/node_modules');
	}
	const ts = require(tsLibPath);
	const configFilePath = path.join(root, tsconfigDir, 'tsconfig.json');
	const readResult = ts.readConfigFile(configFilePath, ts.sys.readFile);
	if (readResult.error) {
		throw new Error(ts.flattenDiagnosticMessageText(readResult.error.messageText, '\n'));
	}
	const parsed = ts.parseJsonConfigFileContent(readResult.config, ts.sys, path.dirname(configFilePath));
	const program = ts.createProgram(parsed.fileNames, parsed.options);
	const emitResult = program.emit();
	const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
	for (const diagnostic of diagnostics) {
		const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
		if (diagnostic.file && diagnostic.start !== undefined) {
			const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
			console.error(`${diagnostic.file.fileName}(${line + 1},${character + 1}): error TS${diagnostic.code}: ${message}`);
		} else {
			console.error(`error TS${diagnostic.code}: ${message}`);
		}
	}
	if (emitResult.emitSkipped || diagnostics.some(d => d.category === ts.DiagnosticCategory.Error)) {
		process.exit(1);
	}
}

run(cmake, ['-S', 'native/rv-project', '-B', '.build/rv-project']);
run(cmake, ['--build', '.build/rv-project', '--config', 'Release', '--parallel']);
fs.copyFileSync(path.join(root, 'native/rv-project/third_party/LICENSE.txt'), path.join(root, 'extensions/rv-project/bin/LICENSE.nlohmann-json.txt'));
const languageTools = path.join(root, '.build/rv-tools/clangd');
if (fs.existsSync(languageTools)) {
	const locked = JSON.parse(fs.readFileSync(path.join(root, 'docs/rv-tools.lock.json'), 'utf8')).clangd;
	const distribution = `clangd_${locked.version}`;
	if (!fs.existsSync(path.join(languageTools, distribution, 'bin', process.platform === 'win32' ? 'clangd.exe' : 'clangd'))) { throw new Error('The pinned clangd distribution is missing. Run npm run rv:setup-language.'); }
	const destination = path.join(root, 'extensions/rv-project/tools/clangd');
	const marker = path.join(destination, '.rv-distribution');
	if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== distribution) {
		fs.cpSync(path.join(languageTools, distribution), destination, { recursive: true });
		fs.writeFileSync(marker, distribution);
	}
}
const syncBundledDir = (sourceRel, destRel, checkFile) => {
	const src = path.join(root, sourceRel);
	const dst = path.join(root, destRel);
	if (!fs.existsSync(path.join(src, checkFile))) { return; }
	fs.mkdirSync(path.dirname(dst), { recursive: true });
	fs.cpSync(src, dst, { recursive: true, force: true });
};
const exe = process.platform === 'win32' ? '.exe' : '';
syncBundledDir('.build/rv-tools/cmake', 'extensions/rv-project/tools/cmake', path.join('bin', `cmake${exe}`));
syncBundledDir('.build/rv-tools/ninja', 'extensions/rv-project/tools/ninja', `ninja${exe}`);
syncBundledDir('.build/rv-tools/make', 'extensions/rv-project/tools/make', path.join('bin', `make${exe}`));
// Place clang-tidy alongside clangd/bin so it shares clangd's lib/clang/<ver>/include builtin headers without duplication.
const stagedTidy = path.join(root, '.build/rv-tools/clang-tidy/bin', `clang-tidy${exe}`);
if (fs.existsSync(stagedTidy)) {
	const tidyDst = path.join(root, 'extensions/rv-project/tools/clangd/bin', `clang-tidy${exe}`);
	fs.mkdirSync(path.dirname(tidyDst), { recursive: true });
	if (!fs.existsSync(tidyDst) || fs.statSync(tidyDst).size !== fs.statSync(stagedTidy).size) {
		fs.copyFileSync(stagedTidy, tidyDst);
	}
}
compileTsProject('extensions/rv-project');
