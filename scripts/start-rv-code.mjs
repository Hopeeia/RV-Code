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
const executable = process.env.RVCODE_EXECUTABLE || path.join(root, '.build/electron', process.platform === 'win32' ? `${product.nameShort}.exe` : product.applicationName);
if (!fs.existsSync(executable) || !fs.existsSync(path.join(root, 'out/main.js'))) {
	throw new Error('Build Code - OSS using the repository instructions before starting RV-Code.');
}
const build = spawnSync(process.execPath, [path.join(root, 'scripts/build-rv-project.mjs')], { cwd: root, stdio: 'inherit', shell: false });
if (build.status !== 0) { process.exit(build.status ?? 1); }
const requested = path.resolve(process.argv[2] || path.join(root, 'ExampleProject/SampleProject/SampleProject.rvprj'));
if (!fs.existsSync(requested)) { throw new Error(`Project not found: ${requested}`); }
const projectFile = fs.statSync(requested).isFile();
const workspace = projectFile ? path.dirname(requested) : requested;
const environment = { ...process.env, VSCODE_DEV: '1', NODE_ENV: 'development' };
delete environment.ELECTRON_RUN_AS_NODE;
delete environment.GIT_CONFIG_COUNT;
delete environment.GIT_CONFIG_PARAMETERS;
const profile = path.join(root, '.build/rv-user-data');
const child = spawn(executable, [root, workspace, ...(projectFile ? [requested] : []), '--user-data-dir', profile, '--extensions-dir', path.join(profile, 'extensions'), '--disable-extension=vscode.vscode-api-tests'], {
	cwd: root, env: environment, stdio: 'inherit', shell: false, windowsHide: true
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
