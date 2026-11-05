/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const locked = JSON.parse(fs.readFileSync(path.join(root, 'upstream.lock.json'), 'utf8'));
for (const extension of locked.extensions) {
	for (const file of extension.files) {
		const response = await fetch(`https://raw.githubusercontent.com/${extension.repository}/${extension.commit}/${file.source}`);
		if (!response.ok) { throw new Error(`${extension.repository}/${file.source}: HTTP ${response.status}`); }
		const content = (await response.text()).replace(/\r\n/g, '\n').trimEnd() + '\n';
		if (createHash('sha256').update(content).digest('hex') !== file.sha256) { throw new Error(`Checksum mismatch: ${file.path}`); }
		const destination = path.join(root, file.path);
		fs.mkdirSync(path.dirname(destination), { recursive: true });
		fs.writeFileSync(destination, content);
	}
	console.log(`Restored ${extension.name} at ${extension.commit}`);
}
