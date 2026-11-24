/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import path from 'node:path';
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const product = JSON.parse(fs.readFileSync(path.join(root, 'product.json'), 'utf8'));
const defaultExe = path.join(root, '.build/electron', process.platform === 'win32' ? `${product.nameShort}.exe` : product.applicationName);
const fallbackExe = path.join(root, '.build/electron', process.platform === 'win32' ? 'Code - OSS.exe' : 'code-oss');
const executable = process.env.RVCODE_EXECUTABLE || (fs.existsSync(defaultExe) ? defaultExe : fallbackExe);
if (!fs.existsSync(executable) || !fs.existsSync(path.join(root, 'out/main.js'))) {
	console.error('Build the RV-Code Code - OSS client and Electron runtime before running rv:start. The global project toolbar is part of that client.');
	process.exit(1);
}

const requested = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (requested && !fs.existsSync(requested)) { throw new Error(`Project not found: ${requested}`); }
const projectFile = requested ? fs.statSync(requested).isFile() : false;
const workspace = requested ? (projectFile ? path.dirname(requested) : requested) : undefined;

const build = spawnSync(process.execPath, [path.join(root, 'scripts/build-rv-project.mjs')], { cwd: root, stdio: 'inherit', shell: false });
if (build.status !== 0) { process.exit(build.status ?? 1); }

const profile = path.join(root, '.build/rv-user-data');
const environment = { ...process.env, VSCODE_DEV: '1', NODE_ENV: 'development' };
delete environment.ELECTRON_RUN_AS_NODE;
delete environment.GIT_CONFIG_COUNT;
delete environment.GIT_CONFIG_PARAMETERS;
const launchArgs = [
	root,
	...(workspace ? [workspace] : []),
	...(projectFile && requested ? [requested] : []),
	'--user-data-dir', profile,
	'--extensions-dir', path.join(profile, 'extensions'),
	'--disable-extension=vscode.vscode-api-tests',
	'--disable-workspace-trust'
];
const child = spawn(executable, launchArgs, {
	cwd: root, env: environment, stdio: 'inherit', shell: false, windowsHide: true
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
