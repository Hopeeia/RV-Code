/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const project = process.env.RVCODE_TEST_PROJECT || path.join(root, 'ExampleProject/SampleProject/SampleProject.rvprj');
const profile = path.join(root, '.build/rv-integration-profile');
fs.mkdirSync(profile, { recursive: true });
const executable = process.env.RVCODE_EXECUTABLE || path.join(root, '.build/electron', process.platform === 'win32' ? 'Code - OSS.exe' : 'code-oss');
const child = spawn(executable, [root, path.dirname(project), '--user-data-dir', profile, '--extensions-dir', path.join(profile, 'extensions'), '--extensionDevelopmentPath', path.join(root, 'extensions/rv-project'), '--extensionTestsPath', path.join(root, 'extensions/rv-project/test/integration.cjs'), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu'], {
	cwd: root, stdio: 'inherit', shell: false, windowsHide: true,
	env: { ...process.env, RVCODE_TEST_PROJECT: project, VSCODE_DEV: '1', NODE_ENV: 'development' }
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
const timer = setTimeout(() => { child.kill(); process.exitCode = 1; console.error('RV-Code integration host timed out.'); }, 120000);
child.on('exit', code => { clearTimeout(timer); process.exitCode = code ?? 1; });
