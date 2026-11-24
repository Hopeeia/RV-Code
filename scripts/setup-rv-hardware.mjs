/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (process.platform !== 'win32' || process.arch !== 'x64') {
	throw new Error('This setup installs Windows x64 tools. Configure rvcode.wlinkPath and rvcode.ch32rvPath for other hosts.');
}
const locked = JSON.parse(await fs.readFile(path.join(root, 'docs/rv-tools.lock.json'), 'utf8'));
for (const name of ['wlink', 'ch32rv']) {
	const tool = locked[name];
	const directory = path.join(root, '.build', 'rv-tools', `${name}-${tool.version.replace(/^nightly-/, '')}`);
	await fs.mkdir(directory, { recursive: true });
	const archive = path.join(directory, `${name}-win-x64.zip`);
	let contents = await fs.readFile(archive).catch(error => {
		if (error.code !== 'ENOENT') { throw error; }
	});
	if (!contents) {
		const response = await fetch(tool.url, { signal: AbortSignal.timeout(60_000) });
		if (!response.ok) { throw new Error(`${name} download failed: HTTP ${response.status}`); }
		contents = Buffer.from(await response.arrayBuffer());
	}
	if (createHash('sha256').update(contents).digest('hex') !== tool.sha256) {
		throw new Error(`${name} archive checksum mismatch: ${archive}`);
	}
	await fs.writeFile(archive, contents);
	const extract = spawnSync('tar.exe', ['-xf', archive, '-C', directory], { stdio: 'inherit', windowsHide: true });
	if (extract.status !== 0) { throw extract.error || new Error(`Could not extract ${name}.`); }
	const distribution = path.join(directory, tool.distribution);
	await fs.access(path.join(distribution, `${name}.exe`));
	await fs.cp(distribution, path.join(root, 'extensions', 'rv-project', 'tools', name), { recursive: true });
	console.log(`${name} ${tool.version} is ready.`);
}
