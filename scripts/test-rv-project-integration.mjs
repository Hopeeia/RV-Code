/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const languagesOnly = process.argv.includes('--languages');
if (languagesOnly) {
	const tscCandidate = ['node_modules/typescript/bin/tsc6', 'node_modules/typescript/bin/tsc', 'extensions/node_modules/typescript/bin/tsc'].find(rel => fs.existsSync(path.join(root, rel))) || 'extensions/node_modules/typescript/bin/tsc';
	const compilation = spawnSync(process.execPath, [path.join(root, tscCandidate), '-p', path.join(root, 'extensions/rv-languages/test')], { cwd: root, stdio: 'inherit', shell: false });
	if (compilation.status !== 0) { throw compilation.error || new Error('Language integration tests did not compile.'); }
}
const fixture = path.join(root, '.build/rv-integration-project');
if (!process.env.RVCODE_TEST_PROJECT) {
	fs.rmSync(fixture, { recursive: true, force: true });
	fs.mkdirSync(fixture, { recursive: true });
	fs.cpSync(path.join(root, 'ExampleProject/SampleProject'), fixture, { recursive: true, filter: source => !['Build', '.rv-code', '.git'].includes(path.basename(source)) });
}
const project = process.env.RVCODE_TEST_PROJECT || path.join(fixture, 'SampleProject.rvprj');
const profile = path.join(root, '.build/rv-integration-profile');
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
fs.writeFileSync(path.join(profile, 'User/settings.json'), JSON.stringify({ 'chat.disableAIFeatures': true, 'files.autoSave': 'off', 'workbench.startupEditor': 'none', 'terminal.integrated.enablePersistentSessions': false }));
const executable = process.env.RVCODE_EXECUTABLE || path.join(root, '.build/electron', process.platform === 'win32' ? 'Code - OSS.exe' : 'code-oss');
const testedExtension = languagesOnly ? 'rv-languages' : 'rv-project';
const testEntry = languagesOnly ? 'test/out/integration.js' : 'test/integration.cjs';
const child = spawn(executable, [root, path.dirname(project), '--user-data-dir', profile, '--extensions-dir', path.join(profile, 'extensions'), '--extensionDevelopmentPath', path.join(root, `extensions/${testedExtension}`), '--extensionTestsPath', path.join(root, `extensions/${testedExtension}/${testEntry}`), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu', '--disable-extension=vscode.vscode-api-tests', '--disable-extension=vscode.vscode-colorize-tests', '--disable-extension=vscode.vscode-colorize-perf-tests'], {
	cwd: root, stdio: 'inherit', shell: false, windowsHide: true,
	env: { ...process.env, RVCODE_TEST_PROJECT: project, VSCODE_DEV: '1', NODE_ENV: 'development' }
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
const timer = setTimeout(() => { child.kill(); process.exitCode = 1; console.error('RV-Code integration host timed out.'); }, 180000);
child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1; });
