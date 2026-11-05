/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';

/** Verifies filename detection and actual theme-aware tokenization in the development IDE. */
export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension('rvcode.rv-languages');
	assert.ok(extension, 'embedded language support is built into the IDE');
	const locked: { extensions: { files: { path: string; sha256: string }[] }[] } = JSON.parse(fs.readFileSync(path.join(extension.extensionPath, 'upstream.lock.json'), 'utf8'));
	for (const upstream of locked.extensions) {
		for (const file of upstream.files) {
			const content: string = fs.readFileSync(path.join(extension.extensionPath, file.path), 'utf8').replace(/\r\n/g, '\n').trimEnd() + '\n';
			assert.equal(createHash('sha256').update(content).digest('hex'), file.sha256, `pinned upstream file: ${file.path}`);
		}
	}
	const directory = fs.mkdtempSync(path.join(path.resolve(extension.extensionPath, '../../.build'), 'rv-syntax-fixtures-'));
	const cases = [
		{ names: ['startup.S', 'startup.s', 'startup.asm', 'startup.riscv', 'registers.inc'], language: 'riscv', text: '#include "registers.inc"\n/* Startup */\n.section .text.init\n_start:\n\tla sp, _stack_top\n\taddi a0, a1, 16\n\tcall main\n\twfi\n', token: 'addi', scope: /support\.function\.riscv/ },
		{ names: ['link.ld', 'link.lds', 'link.dld', 'link.x', 'link.ld.S', 'link.lds.S', 'link.ld.in', 'link.lds.in'], language: 'linkerscript', text: '/* Memory layout */\nOUTPUT_ARCH(riscv)\nENTRY(_start)\nMEMORY { ram (rwx) : ORIGIN = 0x80000000, LENGTH = 128M }\nSECTIONS { .text : { *(.text .text.*) } > ram }\n', token: 'MEMORY', scope: /support\.function\.builtin\.ld/ },
		{ names: ['Firmware.map'], language: 'mapfile', text: 'Memory Configuration\n\nName             Origin             Length             Attributes\nram              0x80000000         0x08000000         rwx\n\nLinker script and memory map\n\n.text            0x80000000         0x100\n                0x80000000         _start\n', token: '0x80000000', scope: /constant\.numeric/ },
		{ names: ['CMakeLists.txt', 'toolchain.cmake', 'toolchain.cmake.in'], language: 'cmake', text: '# Firmware build\ncmake_minimum_required(VERSION 3.28)\nproject(Firmware C CXX ASM)\nset(CMAKE_C_COMPILER "riscv-none-elf-gcc")\nadd_executable(Firmware "User/init.c")\n', token: 'project', scope: /support|keyword/ },
		{ names: ['CMakeCache.txt'], language: 'cmake-cache', text: '// Build type\nCMAKE_BUILD_TYPE:STRING=Debug\nBUILD_SHARED_LIBS:BOOL=OFF\n', token: 'CMAKE_BUILD_TYPE', scope: /variable/ },
		{ names: ['build.ninja'], language: 'ninja', text: '# Firmware build\nrule cc\n  command = riscv-none-elf-gcc -c $in -o $out\nbuild init.o: cc User/init.c\ndefault init.o\n', token: 'rule', scope: /keyword/ }
	];
	try {
		for (const fixture of cases) {
			for (const name of fixture.names) {
				const uri = vscode.Uri.file(path.join(directory, name));
				fs.writeFileSync(uri.fsPath, fixture.text);
				const document = await vscode.workspace.openTextDocument(uri);
				assert.equal(document.languageId, fixture.language, `automatic file association: ${name}`);
			}
			const uri = vscode.Uri.file(path.join(directory, fixture.names[0]));
			const tokens = await vscode.commands.executeCommand<{ c: string; t: string; r: Record<string, string> }[]>('_workbench.captureSyntaxTokens', uri);
			assert.ok(tokens, `token capture for ${fixture.language}`);
			assert.ok(tokens.some(token => token.c.includes(fixture.token) && fixture.scope.test(token.t)), `real TextMate tokens for ${fixture.language}`);
			const colors = new Set(tokens.map(token => token.r.dark_modern?.match(/#[0-9A-Fa-f]{6}/)?.[0]).filter(Boolean));
			assert.ok(colors.size >= 2, `distinct theme colors for ${fixture.language}`);
		}
		console.log('Embedded syntax passed: 6 language grammars, 19 file associations, theme colors and pinned upstream resources.');
	} finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
