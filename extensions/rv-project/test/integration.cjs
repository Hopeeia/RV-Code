/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vscode = require('vscode');

async function waitFor(operation, description, timeout = 45000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		if (await operation()) { return; }
		await new Promise(resolve => setTimeout(resolve, 200));
	}
	throw new Error(`Timed out: ${description}`);
}

async function replace(document, text) {
	const edit = new vscode.WorkspaceEdit();
	edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), text);
	assert.ok(await vscode.workspace.applyEdit(edit));
}

async function buildFromActiveEditor(sample) {
	const completion = new Promise((resolve, reject) => {
		const timer = setTimeout(() => { listener.dispose(); reject(new Error('IDE build task timed out')); }, 90000);
		const listener = vscode.tasks.onDidEndTaskProcess(event => {
			const actual = event.execution.task.definition.project;
			const sameProject = typeof actual === 'string' && (process.platform === 'win32' ? actual.toLowerCase() === sample.toLowerCase() : actual === sample);
			if (event.execution.task.definition.type === 'rvcode' && sameProject) { clearTimeout(timer); listener.dispose(); resolve(event.exitCode); }
		});
	});
	await vscode.commands.executeCommand('rvProject.build');
	return completion;
}

exports.run = async () => {
	const sample = process.env.RVCODE_TEST_PROJECT;
	assert.ok(sample, 'RVCODE_TEST_PROJECT must name the test .rvprj file');
	const extension = vscode.extensions.getExtension('rvcode.rv-project');
	assert.ok(extension, 'RV-Code project integration is discoverable');
	await extension.activate();
	const uri = vscode.Uri.file(sample);
	await vscode.commands.executeCommand('rvProject.configure', uri);
	assert.ok(vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'rvcode.project')));

	const document = await vscode.workspace.openTextDocument(uri);
	const original = document.getText();
	const directory = path.dirname(sample);
	const source = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(directory, 'User/init.c')));
	const originalSource = source.getText();
	const header = path.join(directory, 'User/rv-language-probe.h');
	const cppFile = path.join(directory, 'User/rv-language-probe.cpp');
	fs.writeFileSync(header, 'struct RvLanguageProbe { int firmware_counter; };\n');
	const cppText = '#include <array>\n#include "rv-language-probe.h"\nint rv_cpp_probe() { std::array<int, 2> numbers{1, 2}; return numbers[0]; }\n';
	fs.writeFileSync(cppFile, cppText);
	try {
		await waitFor(async () => (await vscode.commands.executeCommand('rvProject.languageStatus')).running > 0, 'clangd startup');
		await vscode.window.showTextDocument(source);
		const probe = originalSource + '\n#include "rv-language-probe.h"\nvoid completion_probe(void) { struct RvLanguageProbe state; state. }\n';
		await replace(source, probe);
		await waitFor(async () => {
			const result = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', source.uri, source.positionAt(probe.lastIndexOf('state.') + 'state.'.length));
			return result?.items.some(item => (typeof item.label === 'string' ? item.label : item.label.label).trim() === 'firmware_counter');
		}, 'semantic C member completion from an unopened header');
		const definitions = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', source.uri, source.positionAt(probe.lastIndexOf('RvLanguageProbe') + 3));
		assert.ok(definitions.some(definition => (definition.uri ?? definition.targetUri).fsPath.toLowerCase() === header.toLowerCase()));
		await replace(source, originalSource + '\nvoid diagnostic_probe(void) { int value = ; }\n');
		await waitFor(() => vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source?.includes('clangd') && diagnostic.severity === vscode.DiagnosticSeverity.Error), 'live C syntax diagnostics');
		await replace(source, originalSource);
		await waitFor(() => !vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source?.includes('clangd') && diagnostic.severity === vscode.DiagnosticSeverity.Error), 'live diagnostics clear after fixing C code');
		console.log('Language service passed: semantic C completion, definition navigation and live diagnostics.');

		const project = JSON.parse(original);
		project.build.type = 'Release';
		const edit = new vscode.WorkspaceEdit();
		edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(original.length)), JSON.stringify(project, null, '\t'));
		assert.ok(await vscode.workspace.applyEdit(edit));
		assert.ok(await document.save());
		await vscode.window.showTextDocument(source);
		await replace(source, originalSource + '\n#error RV_CODE_BUILD_DIAGNOSTIC\n');
		assert.ok(await source.save());
		assert.notEqual(await buildFromActiveEditor(sample), 0, 'build errors are reported from a C editor');
		await waitFor(() => vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source === 'RV-Code Build' && diagnostic.message.includes('RV_CODE_BUILD_DIAGNOSTIC')), 'compiler error in Problems for an open C editor');
		await replace(source, originalSource + '\nvoid diagnostic_probe(void) { int value = ; }\n');
		await waitFor(() => !vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source === 'RV-Code Build'), 'stale build problems clear on edit without saving or rebuilding');
		await waitFor(() => vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source?.includes('clangd') && diagnostic.severity === vscode.DiagnosticSeverity.Error), 'live diagnostics still report the current invalid code');
		await replace(source, originalSource + '\n#error RV_CODE_BUILD_DIAGNOSTIC_AGAIN\n');
		assert.ok(await source.save());
		assert.notEqual(await buildFromActiveEditor(sample), 0);
		await waitFor(() => vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source === 'RV-Code Build' && diagnostic.message.includes('RV_CODE_BUILD_DIAGNOSTIC_AGAIN')), 'subsequent failed builds publish new compiler problems');
		await replace(source, originalSource);
		assert.ok(await source.save());
		await waitFor(() => !vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source === 'RV-Code Build' || (diagnostic.source?.includes('clangd') && diagnostic.severity === vscode.DiagnosticSeverity.Error)), 'fixed source clears build and live errors before rebuilding');
		assert.equal(await buildFromActiveEditor(sample), 0, 'build from a C editor succeeds after correcting the error');
		await waitFor(() => !vscode.languages.getDiagnostics(source.uri).some(diagnostic => diagnostic.source === 'RV-Code Build' && diagnostic.severity === vscode.DiagnosticSeverity.Error), 'build problems cleared on successful rebuild');
		const build = path.resolve(path.dirname(sample), project.build.directory);
		assert.deepEqual(['Firmware.elf', 'Firmware.bin', 'Firmware.hex', 'Firmware.map'].map(name => fs.statSync(path.join(build, name)).size > 0), [true, true, true, true]);
		assert.match(fs.readFileSync(path.join(build, 'CMakeCache.txt'), 'utf8'), /CMAKE_BUILD_TYPE:STRING=Release/);
		assert.ok(JSON.parse(fs.readFileSync(path.join(build, 'Firmware.size.json'))).ramBytes > 0);
		const cpp = await vscode.workspace.openTextDocument(vscode.Uri.file(cppFile));
		await vscode.window.showTextDocument(cpp);
		const cppProbe = cppText + '\nvoid cpp_completion_probe() { RvLanguageProbe state; state. }\n';
		await replace(cpp, cppProbe);
		await waitFor(async () => {
			const result = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', cpp.uri, cpp.positionAt(cppProbe.lastIndexOf('state.') + 'state.'.length));
			return result?.items.some(item => (typeof item.label === 'string' ? item.label : item.label.label).trim() === 'firmware_counter');
		}, 'semantic C++ completion with cross-toolchain standard headers');
		await replace(cpp, cppText);
		assert.ok(await cpp.save());
		await waitFor(() => !vscode.languages.getDiagnostics(cpp.uri).some(diagnostic => diagnostic.source?.includes('clangd') && diagnostic.severity === vscode.DiagnosticSeverity.Error), 'C++ standard library and target headers parse without errors');
		const echoSource = originalSource.replace('for (;;) { __asm__ __volatile__("wfi"); }', 'uart_putc(\'>\'); for (;;) { volatile unsigned char *uart = (volatile unsigned char *)0x10000000; if (uart[5] & 1) { uart_putc((char)uart[0]); } }');
		assert.notEqual(echoSource, originalSource);
		await replace(source, echoSource);
		assert.ok(await source.save());
		let simulation;
		const started = vscode.tasks.onDidStartTask(event => {
			if (event.execution.task.definition.type === 'rvcode' && event.execution.task.definition.action === 'run') { simulation = event.execution; }
		});
		try {
			const log = path.join(build, 'qemu.log');
			fs.rmSync(log, { force: true });
			await vscode.commands.executeCommand('rvProject.run', uri);
			await waitFor(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('Done!') && fs.readFileSync(log, 'utf8').includes('>'), 'real QEMU streams UART including a prompt without a newline');
			const terminal = vscode.window.terminals.find(terminal => terminal.name.includes('Run QEMU'));
			assert.ok(terminal, 'QEMU task console is available');
			terminal.sendText('Q', false);
			await waitFor(() => fs.readFileSync(log, 'utf8').includes('>Q'), 'terminal input reaches the emulated UART');
			await new Promise(resolve => setTimeout(resolve, 9000));
			assert.ok(simulation && vscode.tasks.taskExecutions.includes(simulation), 'QEMU keeps running past the former test deadline');
			assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /verification passed|observation period/);
		} finally {
			started.dispose();
			if (simulation) {
				simulation.terminate();
				await waitFor(() => !vscode.tasks.taskExecutions.includes(simulation), 'Stop ends the QEMU task');
			}
		}
		console.log('Real QEMU passed: live UART, interactive input, persistent execution and explicit Stop.');
		console.log('RV-Code integration passed: C/C++ completion, live and build Problems, build from a source editor, saved configuration and memory summary.');
	} finally {
		await replace(source, originalSource);
		await source.save();
		const edit = new vscode.WorkspaceEdit();
		edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), original);
		await vscode.workspace.applyEdit(edit);
		await document.save();
	}
};
