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
run(process.execPath, ['node_modules/typescript/bin/tsc6', '-p', 'extensions/rv-project']);
