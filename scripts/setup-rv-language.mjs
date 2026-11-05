/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (process.platform !== 'win32' || process.arch !== 'x64') { throw new Error('This pinned language-tool package targets Windows x64. Set rvcode.clangdPath for other hosts.'); }
const locked = JSON.parse(fs.readFileSync(path.join(root, 'docs/rv-tools.lock.json'), 'utf8')).clangd;
const directory = path.join(root, '.build/rv-tools/clangd');
fs.mkdirSync(directory, { recursive: true });
const archive = path.join(directory, path.basename(new URL(locked.url).pathname));
if (!fs.existsSync(archive)) {
	const response = await fetch(locked.url);
	if (!response.ok) { throw new Error(`clangd download failed: HTTP ${response.status}`); }
	fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
}
if (createHash('sha256').update(fs.readFileSync(archive)).digest('hex') !== locked.sha256) { throw new Error('clangd archive checksum mismatch.'); }
const result = spawnSync('tar.exe', ['-xf', archive, '-C', directory], { stdio: 'inherit', shell: false });
if (result.status !== 0) { throw result.error || new Error('Unable to extract clangd.'); }
console.log(`clangd ${locked.version} is ready. Run npm run rv:build to bundle it.`);
