/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run } from '../esbuild-extension-common.mts';

run({
	platform: 'node',
	entryPoints: { extension: path.join(import.meta.dirname, 'src', 'extension.ts') },
	srcDir: path.join(import.meta.dirname, 'src'),
	outdir: path.join(import.meta.dirname, 'dist'),
	additionalOptions: { external: ['vscode', '@serialport/bindings-cpp'] },
	beforeBuild: () => {
		const result = spawnSync(process.execPath, [path.join(import.meta.dirname, '../../scripts/build-rv-project.mjs')], { stdio: 'inherit', shell: false });
		if (result.status !== 0) { throw new Error('Failed to build the RV-Code native core.'); }
	},
}, process.argv);
