/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cmake = process.env.RVCODE_CMAKE || 'cmake';
const run = (program, args) => {
	const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', shell: false });
	if (result.error) { throw result.error; }
	if (result.status !== 0) { process.exit(result.status ?? 1); }
};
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
run(process.execPath, ['node_modules/typescript/bin/tsc6', '-p', 'extensions/rv-project']);
