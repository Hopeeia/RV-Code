/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

interface Frame { id: number; name: string; line: number; source?: { path: string }; instructionPointerReference?: string }
interface Scope { name: string; presentationHint: string; variablesReference: number }
interface Variable { name: string; value: string; variablesReference: number }

async function waitFor(check: () => boolean | Promise<boolean>, description: string): Promise<void> {
	const deadline = Date.now() + 45000;
	while (Date.now() < deadline) {
		if (await check()) { return; }
		await new Promise(resolve => setTimeout(resolve, 100));
	}
	throw new Error(`Timed out: ${description}`);
}

/** Drives the real IDE/GDB DAP/QEMU path, without substituting debugger responses. */
export async function run(): Promise<void> {
	assert.ok(process.env.RVCODE_TEST_PROJECT);
	const project = vscode.Uri.file(process.env.RVCODE_TEST_PROJECT);
	const sourcePath = path.join(path.dirname(project.fsPath), 'User/init.c');
	const originalSource = fs.readFileSync(sourcePath, 'utf8');
	const originalProject = fs.readFileSync(project.fsPath, 'utf8');
	const probe = '#include <stdio.h>\nvolatile int debug_counter = 0;\nstruct Probe { int value; unsigned flags; };\nint bump(int value) { return value + 1; }\nint main(void) {\n\tint local = 7;\n\tstruct Probe probe = {11, 3};\n\tdebug_counter = bump(local);\n\tprintf("GDB counter=%d\\n", debug_counter);\n\tfor (;;) { __asm__ __volatile__("nop"); }\n}\n';
	const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(sourcePath), new vscode.Position(7, 0)));
	let session: vscode.DebugSession | undefined;
	let stopped = 0;
	let threadId = 1;
	const tracker = vscode.debug.registerDebugAdapterTrackerFactory('rvcode-gdb', {
		createDebugAdapterTracker: () => ({ onDidSendMessage: message => {
			if (message.type === 'event' && message.event === 'stopped') { stopped++; threadId = message.body.threadId ?? 1; }
		} })
	});
	const started = vscode.debug.onDidStartDebugSession(event => { if (event.type === 'rvcode-gdb') { session = event; } });
	try {
		const configuration = JSON.parse(originalProject);
		configuration.build.type = 'Release';
		fs.writeFileSync(project.fsPath, JSON.stringify(configuration, null, '\t'));
		fs.writeFileSync(sourcePath, probe);
		await vscode.extensions.getExtension('rvcode.rv-project')?.activate();
		await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(sourcePath)));
		vscode.debug.addBreakpoints([breakpoint]);
		await vscode.commands.executeCommand('workbench.action.debug.start');
		await waitFor(() => !!session && stopped >= 2, 'QEMU reset attach and automatic main breakpoint');
		assert.ok(session);
		const active = session;
		const frames = async () => (await active.customRequest('stackTrace', { threadId }) as { stackFrames: Frame[] }).stackFrames;
		const evaluate = async (expression: string, frameId?: number) => (await active.customRequest('evaluate', { expression, context: 'watch', frameId }) as { result: string }).result;
		const resumeAndWait = async (command: string) => {
			const previous = stopped;
			await active.customRequest(command, { threadId });
			await waitFor(() => stopped > previous, command);
		};
		assert.equal((await frames())[0].name, 'main');
		assert.match(active.configuration.program, /Build[/\\]GDB[/\\]Firmware\.elf$/);
		const buildDirectory = path.dirname(active.configuration.program);
		assert.match(fs.readFileSync(path.join(buildDirectory, 'CMakeCache.txt'), 'utf8'), /CMAKE_BUILD_TYPE:STRING=Debug/);
		assert.equal(JSON.parse(fs.readFileSync(project.fsPath, 'utf8')).build.type, 'Release');
		await resumeAndWait('continue');
		let frame = (await frames())[0];
		assert.deepEqual({ name: frame.name, line: frame.line, source: frame.source?.path.toLowerCase() }, { name: 'main', line: 8, source: sourcePath.toLowerCase() });
		const scopes = (await active.customRequest('scopes', { frameId: frame.id }) as { scopes: Scope[] }).scopes;
		const locals = scopes.find(scope => scope.presentationHint === 'locals');
		assert.ok(locals);
		const variables = (await active.customRequest('variables', { variablesReference: locals.variablesReference }) as { variables: Variable[] }).variables;
		assert.equal(variables.find(variable => variable.name === 'local')?.value, '7');
		const aggregate = variables.find(variable => variable.name === 'probe');
		assert.ok(aggregate && aggregate.variablesReference > 0);
		const members = (await active.customRequest('variables', { variablesReference: aggregate.variablesReference }) as { variables: Variable[] }).variables;
		assert.equal(members.find(variable => variable.name === 'value')?.value, '11');
		assert.equal(await evaluate('local + probe.value', frame.id), '18');
		await active.customRequest('setVariable', { variablesReference: locals.variablesReference, name: 'local', value: '9' });
		assert.equal(await evaluate('local', frame.id), '9');
		const registers = scopes.find(scope => scope.presentationHint === 'registers');
		assert.ok(registers);
		assert.ok((await active.customRequest('variables', { variablesReference: registers.variablesReference }) as { variables: Variable[] }).variables.some(variable => variable.name === 'pc'));
		await resumeAndWait('stepIn');
		assert.equal((await frames())[0].name, 'bump');
		await resumeAndWait('stepOut');
		await resumeAndWait('next');
		frame = (await frames())[0];
		assert.equal(await evaluate('debug_counter', frame.id), '10');
		const address = (await evaluate('&debug_counter', frame.id)).match(/0x[0-9a-f]+/i)?.[0];
		assert.ok(address);
		const memory = await active.customRequest('readMemory', { memoryReference: address, count: 4 }) as { data: string };
		assert.equal(Buffer.from(memory.data, 'base64').readUInt32LE(), 10);
		assert.ok(frame.instructionPointerReference);
		const disassembly = await active.customRequest('disassemble', { memoryReference: frame.instructionPointerReference, instructionCount: 3 }) as { instructions: { instruction: string }[] };
		assert.equal(disassembly.instructions.length, 3);
		await active.customRequest('continue', { threadId });
		await waitFor(() => fs.readFileSync(path.join(buildDirectory, 'qemu-debug.log'), 'utf8').includes('GDB counter=10'), 'debug UART from real firmware');
		await resumeAndWait('pause');
		const sourceDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(sourcePath));
		const edit = new vscode.WorkspaceEdit();
		edit.replace(sourceDocument.uri, new vscode.Range(sourceDocument.positionAt(0), sourceDocument.positionAt(sourceDocument.getText().length)), probe.replace('int local = 7;', 'int local = 12;'));
		assert.ok(await vscode.workspace.applyEdit(edit));
		for (const running of [false, true]) {
			if (running) { await active.customRequest('continue', { threadId }); }
			const previous = stopped;
			await vscode.commands.executeCommand('workbench.action.debug.restart');
			await waitFor(() => stopped >= previous + 2, running ? 'one-click rerun while running' : 'one-click rerun while paused');
			frame = (await frames())[0];
			assert.equal(frame.name, 'main');
			assert.equal(await evaluate('debug_counter', frame.id), '0', 'rerun resets target RAM');
			await resumeAndWait('continue');
			frame = (await frames())[0];
			assert.equal(frame.line, 8, 'source breakpoint is retained across reruns');
			assert.equal(await evaluate('local', frame.id), '12', 'rerun saves and rebuilds edited source');
		}
		console.log('One-click rerun passed while paused/running: rebuilt edits, fresh target RAM and retained breakpoints.');
		await vscode.commands.executeCommand('rvProject.stop');
		await waitFor(() => !vscode.debug.activeDebugSession && !vscode.tasks.taskExecutions.some(execution => execution.task.definition.action === 'debug-server'), 'GDB and QEMU cleanup');
		vscode.debug.removeBreakpoints([breakpoint]);
		session = undefined;
		stopped = 0;
		assert.ok(await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(project), { type: 'rvcode-gdb', request: 'attach', name: 'Reset Entry Test', project: project.fsPath, stopAtMain: false }));
		await waitFor(() => !!session && stopped > 0, 'second debug session stops at reset');
		assert.ok(session);
		await vscode.debug.stopDebugging(session);
		await waitFor(() => !vscode.debug.activeDebugSession && !vscode.tasks.taskExecutions.some(execution => execution.task.definition.action === 'debug-server'), 'second session cleanup');
		session = undefined;
		stopped = 0;
		await vscode.commands.executeCommand('rvProject.debug', project);
		await waitFor(() => !!session && stopped >= 2, 'Debug command starts another session without launch.json');
		assert.ok(session);
		await vscode.debug.stopDebugging(session);
		await waitFor(() => !vscode.debug.activeDebugSession && !vscode.tasks.taskExecutions.some(execution => execution.task.definition.action === 'debug-server'), 'F5 session cleanup');
		console.log('GDB integration passed: native xPack GDB DAP, real QEMU, main/source breakpoints, step in/out/over, variables/edit/watch, registers, memory, disassembly, UART, pause and repeated-session cleanup.');
	} finally {
		if (vscode.debug.activeDebugSession?.type === 'rvcode-gdb') { await vscode.debug.stopDebugging(vscode.debug.activeDebugSession); }
		vscode.debug.removeBreakpoints([breakpoint]);
		tracker.dispose(); started.dispose();
		fs.writeFileSync(sourcePath, originalSource);
		fs.writeFileSync(project.fsPath, originalProject);
	}
}
