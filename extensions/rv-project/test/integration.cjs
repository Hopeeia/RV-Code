/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vscode = require('vscode');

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
	try {
		const project = JSON.parse(original);
		project.build.type = 'Release';
		const edit = new vscode.WorkspaceEdit();
		edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(original.length)), JSON.stringify(project, null, '\t'));
		assert.ok(await vscode.workspace.applyEdit(edit));
		assert.ok(await document.save());
		const completion = new Promise((resolve, reject) => {
			const timer = setTimeout(() => { listener.dispose(); reject(new Error('IDE build task timed out')); }, 90000);
			const listener = vscode.tasks.onDidEndTaskProcess(event => {
				const actual = event.execution.task.definition.project;
				const sameProject = typeof actual === 'string' && (process.platform === 'win32' ? actual.toLowerCase() === sample.toLowerCase() : actual === sample);
				if (event.execution.task.definition.type === 'rvcode' && sameProject) {
					clearTimeout(timer); listener.dispose(); resolve(event.exitCode);
				}
			});
		});
		await vscode.commands.executeCommand('rvProject.build', uri);
		assert.equal(await completion, 0, 'IDE build task exits successfully');
		const build = path.resolve(path.dirname(sample), project.build.directory);
		assert.deepEqual(['Firmware.elf', 'Firmware.bin', 'Firmware.hex', 'Firmware.map'].map(name => fs.statSync(path.join(build, name)).size > 0), [true, true, true, true]);
		assert.match(fs.readFileSync(path.join(build, 'CMakeCache.txt'), 'utf8'), /CMAKE_BUILD_TYPE:STRING=Release/);
		console.log('RV-Code integration passed: custom editor, configuration edit/save, native build task and firmware outputs.');
	} finally {
		const edit = new vscode.WorkspaceEdit();
		edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), original);
		await vscode.workspace.applyEdit(edit);
		await document.save();
	}
};
