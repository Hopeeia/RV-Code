/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { CppLanguageService } from './languageService';
import { QemuDebugger } from './debugService';

interface ProjectConfiguration {
	schemaVersion: number;
	name: string;
	target: { board: string; arch: string; abi: string };
	toolchain: { root: string; prefix?: string };
	tools?: { cmake?: string; ninja?: string; make?: string; clangTidy?: string; qemu?: string; clangd?: string; gdb?: string };
	build: { directory: string; type: string; generator: string };
	files: { sourceDirectories: string[]; includeDirectories?: string[]; exclude?: string[] };
	linker: { script: string };
	defines?: string[];
}

interface EditorMessage {
	type: 'save' | 'build' | 'analyze' | 'run' | 'toolchain' | 'json';
	values: Record<string, string>;
}

interface Field {
	id: string;
	label: string;
	value: string;
	multiline?: boolean;
}

/** Escapes all project-controlled content before inserting it into the configuration view. */
function escapeHtml(value: string): string {
	const entities: Record<number, string> = { 38: '&amp;', 60: '&lt;', 62: '&gt;', 34: '&quot;', 39: '&#39;' };
	return value.replace(/[&<>"']/g, character => entities[character.charCodeAt(0)]);
}

/** Connects the built-in project UI to the native C++ core using process tasks, without a shell. */
export function activate(context: vscode.ExtensionContext): void {
	const guard = <T>(operation: () => Promise<T>) => async () => {
		try { await operation(); }
		catch (error) { void vscode.window.showErrorMessage(vscode.l10n.t('RV-Code: {0}', error instanceof Error ? error.message : String(error))); }
	};
	const getCore = () => vscode.workspace.getConfiguration('rvcode').get<string>('corePath') || context.asAbsolutePath(path.join('bin', process.platform === 'win32' ? 'rv-project.exe' : 'rv-project'));
	const languageService = new CppLanguageService(context, getCore);
	context.subscriptions.push(languageService);
	// Share our task matcher's owner so edits invalidate only this module's stale build markers.
	const buildDiagnostics = vscode.languages.createDiagnosticCollection('rvcode-build');
	context.subscriptions.push(buildDiagnostics);
	context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => {
		if (event.contentChanges.length && vscode.languages.getDiagnostics(event.document.uri).some(diagnostic => diagnostic.source === 'RV-Code Build')) {
			buildDiagnostics.delete(event.document.uri);
		}
	}));
	let projects: vscode.Uri[] = [];
	let currentProject: vscode.Uri | undefined;
	const projectItem = vscode.window.createStatusBarItem('rvcode.project', vscode.StatusBarAlignment.Left, 120);
	context.subscriptions.push(projectItem);
	projectItem.name = vscode.l10n.t('RV-Code Active Project');
	projectItem.command = 'rvProject.select';
	const actions = [
		{ action: 'build', icon: 'tools', label: vscode.l10n.t('Build') },
		{ action: 'run', icon: 'play', label: vscode.l10n.t('Run') },
		{ action: 'debug', icon: 'debug-alt', label: vscode.l10n.t('Debug') },
		{ action: 'analyze', icon: 'checklist', label: vscode.l10n.t('Analyze') },
		{ action: 'clean', icon: 'trash', label: vscode.l10n.t('Clean') },
		{ action: 'configure', icon: 'gear', label: vscode.l10n.t('Configure') }
	].map((action, index) => {
		const item = vscode.window.createStatusBarItem(`rvcode.${action.action}`, vscode.StatusBarAlignment.Left, 119 - index);
		context.subscriptions.push(item);
		item.name = `RV-Code ${action.label}`;
		return { ...action, item };
	});
	const stopItem = vscode.window.createStatusBarItem('rvcode.stop', vscode.StatusBarAlignment.Left, 112);
	context.subscriptions.push(stopItem);
	stopItem.text = `$(debug-stop) ${vscode.l10n.t('Stop')}`;
	stopItem.command = 'rvProject.stop';
	const memoryItem = vscode.window.createStatusBarItem('rvcode.memory', vscode.StatusBarAlignment.Left, 111);
	context.subscriptions.push(memoryItem);
	memoryItem.name = vscode.l10n.t('RV-Code Firmware Memory');
	memoryItem.command = 'rvProject.memory';
	const activeUri = () => {
		const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		return tab instanceof vscode.TabInputCustom ? tab.uri : vscode.window.activeTextEditor?.document.uri;
	};
	const containingProject = (uri: vscode.Uri | undefined) => {
		if (!uri || uri.scheme !== 'file') { return undefined; }
		const candidates = projects.filter(project => {
			const relative = path.relative(path.dirname(project.fsPath), uri.fsPath);
			return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
		}).sort((a, b) => b.fsPath.length - a.fsPath.length);
		return candidates.find(project => project.toString() === uri.toString()) ?? candidates.find(project => project.toString() === currentProject?.toString()) ?? candidates[0];
	};
	const running = (project: vscode.Uri) => vscode.tasks.taskExecutions.filter(execution => execution.task.definition.type === 'rvcode' && execution.task.definition.project === project.fsPath);
	const updateStatus = async () => {
		if (!currentProject) {
			projectItem.hide(); memoryItem.hide(); stopItem.hide();
			for (const { item } of actions) { item.hide(); }
			return;
		}
		const project = currentProject;
		projectItem.text = `$(circuit-board) ${path.basename(project.fsPath, '.rvprj')}`;
		projectItem.tooltip = vscode.l10n.t('Active project: {0}. Click to select another project.', project.fsPath);
		projectItem.show();
		const busy = running(project).length > 0 || qemuDebugger?.isBusy(project);
		for (const { action, icon, label, item } of actions) {
			item.text = `$(${busy && action === 'build' ? 'sync~spin' : icon}) ${label}`;
			item.command = busy ? undefined : `rvProject.${action}`;
			item.tooltip = busy ? vscode.l10n.t('A project task is running. Use Stop to cancel it.') : vscode.l10n.t('{0}: {1}', label, project.fsPath);
			item.show();
		}
		if (busy) { stopItem.show(); memoryItem.hide(); return; }
		stopItem.hide();
		try {
			const configuration: ProjectConfiguration = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(project)).toString());
			const build = path.resolve(path.dirname(project.fsPath), configuration.build.directory);
			await vscode.workspace.fs.stat(vscode.Uri.file(path.join(build, 'rv-project.success.json')));
			const memory: { text: number; data: number; bss: number; ramBytes: number; imageBytes: number } = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(build, 'Firmware.size.json')))).toString());
			if (currentProject?.toString() !== project.toString()) { return; }
			memoryItem.text = `$(database) RAM ${(memory.ramBytes / 1024).toFixed(1)} KiB`;
			memoryItem.tooltip = vscode.l10n.t('Last build, toolchain size: text {0} B, data {1} B, bss {2} B, image {3} B. Click for details.', memory.text, memory.data, memory.bss, memory.imageBytes);
			memoryItem.show();
		} catch { if (currentProject?.toString() === project.toString()) { memoryItem.hide(); } }
	};
	const refreshProjects = async () => {
		projects = await vscode.workspace.findFiles('**/*.rvprj', '**/{node_modules,.git,Build,build}/**');
		const previous = currentProject?.toString() ?? context.workspaceState.get<string>('rvcode.activeProject');
		currentProject = projects.find(project => project.toString() === previous) ?? containingProject(activeUri()) ?? projects[0];
		await updateStatus();
		for (const project of projects) { if (!running(project).length) { await languageService.refresh(project); } }
	};

	const selectProject = async (uri?: vscode.Uri): Promise<vscode.Uri | undefined> => {
		if (uri?.scheme === 'file' && uri.path.endsWith('.rvprj')) { currentProject = uri; return uri; }
		const active = activeUri();
		if (active?.scheme === 'file' && active.path.endsWith('.rvprj')) { return active; }
		const project = currentProject ?? containingProject(active);
		if (project) { return project; }
		if (projects.length === 1) { return projects[0]; }
		if (projects.length > 1) {
			const selection = await vscode.window.showQuickPick(projects.map(project => ({ label: path.basename(project.fsPath), description: project.fsPath, uri: project })), { placeHolder: vscode.l10n.t('Select an RV-Code project') });
			return selection?.uri;
		}
		return (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'RV-Code': ['rvprj'] } }))?.[0];
	};

	const execute = async (action: string, uri?: vscode.Uri): Promise<vscode.TaskExecution | undefined> => {
		if (!vscode.workspace.isTrusted) { throw new Error(vscode.l10n.t('Trust the workspace before running project tools.')); }
		const project = await selectProject(uri);
		if (!project) { return; }
		if (!await vscode.workspace.saveAll(false)) { return; }
		if (running(project).length || (action !== 'debug-build' && qemuDebugger?.isBusy(project))) {
			throw new Error(vscode.l10n.t('A task is already running for this project. Stop it before starting another.'));
		}
		const core = getCore();
		try { await vscode.workspace.fs.stat(vscode.Uri.file(core)); }
		catch { throw new Error(vscode.l10n.t('The C++ core is missing. Run npm run rv:build in the RV-Code source checkout, or configure rvcode.corePath.')); }
		await languageService.refresh(project);
		const labels: Record<string, string> = {
			build: vscode.l10n.t('Build Firmware'), configure: vscode.l10n.t('Configure Project'), clean: vscode.l10n.t('Clean Firmware'),
			analyze: vscode.l10n.t('Analyze Project'), run: vscode.l10n.t('Run QEMU'), 'debug-build': vscode.l10n.t('Build Debug Firmware')
		};
		const task = new vscode.Task({ type: 'rvcode', project: project.fsPath, action }, vscode.workspace.getWorkspaceFolder(project) ?? vscode.TaskScope.Workspace,
			labels[action], 'RV-Code', new vscode.ProcessExecution(core, [action, project.fsPath], { cwd: path.dirname(project.fsPath) }), ['$rvcode-gcc']);
		task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true, echo: false, showReuseMessage: false };
		if (action === 'build') { task.group = vscode.TaskGroup.Build; }
		return vscode.tasks.executeTask(task);
	};
	const qemuDebugger = new QemuDebugger(getCore, selectProject, project => execute('debug-build', project), () => { void updateStatus(); });
	context.subscriptions.push(qemuDebugger);
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.debug', (uri?: vscode.Uri) => guard(async () => { await qemuDebugger?.start(uri); })()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.select', guard(async () => {
		const selected = await vscode.window.showQuickPick(projects.map(uri => ({ label: path.basename(uri.fsPath), description: uri.fsPath, uri })), { placeHolder: vscode.l10n.t('Select the active RV-Code project') });
		if (selected) { currentProject = selected.uri; await context.workspaceState.update('rvcode.activeProject', currentProject.toString()); await updateStatus(); }
	})));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.stop', () => {
		if (currentProject) {
			qemuDebugger?.stop(currentProject);
			for (const execution of running(currentProject)) {
				// Debugger shutdown owns the QEMU service lifetime, including during Restart.
				if (execution.task.definition.action !== 'debug-server') { execution.terminate(); }
			}
		}
	}));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.languageStatus', () => languageService.getState()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.memory', guard(async () => {
		const project = await selectProject();
		if (!project) { return; }
		const configuration: ProjectConfiguration = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(project)).toString());
		await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path.resolve(path.dirname(project.fsPath), configuration.build.directory, 'Firmware.size.json')));
	})));
	const activeEditorChanged = () => { currentProject = containingProject(activeUri()) ?? currentProject; void updateStatus(); };
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(activeEditorChanged));
	context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(activeEditorChanged));
	context.subscriptions.push(vscode.tasks.onDidStartTask(() => { void updateStatus(); }));
	context.subscriptions.push(vscode.tasks.onDidEndTask(event => {
		void updateStatus();
		if (event.execution.task.definition.type === 'rvcode') { void languageService.refresh(vscode.Uri.file(event.execution.task.definition.project)); }
	}));
	context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(document => {
		if (document.uri.path.endsWith('.rvprj') && !running(document.uri).length) { void languageService.refresh(document.uri); }
	}));
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration('rvcode')) { void guard(refreshProjects)(); } }));
	context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { void guard(refreshProjects)(); }));
	for (const folder of vscode.workspace.workspaceFolders ?? []) {
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*.rvprj'));
		context.subscriptions.push(watcher, watcher.onDidCreate(() => { void guard(refreshProjects)(); }), watcher.onDidDelete(() => { void guard(refreshProjects)(); }));
	}
	void guard(refreshProjects)();

	context.subscriptions.push(vscode.commands.registerCommand('rvProject.open', guard(async () => {
		const project = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'RV-Code': ['rvprj'] } }))?.[0];
		if (project) { await vscode.commands.executeCommand('vscode.openWith', project, 'rvcode.project'); }
	})));
	for (const action of ['build', 'clean', 'analyze', 'run']) {
		context.subscriptions.push(vscode.commands.registerCommand(`rvProject.${action}`, (uri?: vscode.Uri) => guard(() => execute(action, uri))()));
	}
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.configure', (uri?: vscode.Uri) => guard(async () => {
		const project = await selectProject(uri);
		if (project) { await vscode.commands.executeCommand('vscode.openWith', project, 'rvcode.project'); }
	})()));
	context.subscriptions.push(vscode.window.registerCustomEditorProvider('rvcode.project', {
		async resolveCustomTextEditor(document, panel): Promise<void> {
			panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] };
			const render = () => {
				try {
					const project: ProjectConfiguration = JSON.parse(document.getText());
					const fields: Field[] = [
						{ id: 'name', label: vscode.l10n.t('Project Name'), value: project.name },
						{ id: 'board', label: vscode.l10n.t('Board'), value: project.target.board },
						{ id: 'arch', label: vscode.l10n.t('RISC-V ISA'), value: project.target.arch },
						{ id: 'abi', label: vscode.l10n.t('ABI'), value: project.target.abi },
						{ id: 'root', label: vscode.l10n.t('Toolchain Root'), value: project.toolchain.root },
						{ id: 'prefix', label: vscode.l10n.t('Toolchain Prefix (Empty: Auto-detect)'), value: project.toolchain.prefix ?? '' },
						{ id: 'directory', label: vscode.l10n.t('Build Directory'), value: project.build.directory },
						{ id: 'type', label: vscode.l10n.t('Build Type'), value: project.build.type },
						{ id: 'generator', label: vscode.l10n.t('CMake Generator'), value: project.build.generator },
						{ id: 'script', label: vscode.l10n.t('Linker Script'), value: project.linker.script },
						{ id: 'sources', label: vscode.l10n.t('Source Directories (One per Line)'), value: project.files.sourceDirectories.join('\n'), multiline: true },
						{ id: 'includes', label: vscode.l10n.t('Include Directories (One per Line)'), value: (project.files.includeDirectories ?? []).join('\n'), multiline: true },
						{ id: 'exclude', label: vscode.l10n.t('Excluded Paths (One per Line)'), value: (project.files.exclude ?? []).join('\n'), multiline: true },
						{ id: 'defines', label: vscode.l10n.t('Preprocessor Definitions (One per Line)'), value: (project.defines ?? []).join('\n'), multiline: true },
						...(['cmake', 'ninja', 'make', 'clangTidy', 'qemu', 'clangd', 'gdb'] as const).map(id => ({ id, label: id, value: project.tools?.[id] ?? '' }))
					];
					const nonce = randomBytes(16).toString('hex');
					const resource = (name: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', name));
					const button = (action: string, label: string) => `<button type="button" data-action="${action}">${escapeHtml(label)}</button>`;
					panel.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}'"><link rel="stylesheet" href="${resource('project.css')}"></head><body>
						<header><p class="eyebrow">RV-CODE / ${escapeHtml(vscode.l10n.t('PROJECT'))}</p><h1>${escapeHtml(project.name)}</h1><p>${escapeHtml(vscode.l10n.t('Configure your target and tools. Paths are relative to this project file unless absolute.'))}</p></header>
						<nav aria-label="${escapeHtml(vscode.l10n.t('Project Actions'))}">${button('save', vscode.l10n.t('Save Configuration'))}${button('json', vscode.l10n.t('Edit JSON'))}</nav><p>${escapeHtml(vscode.l10n.t('Build, Run and Analyze are available in the bottom status bar throughout the project.'))}</p>
						<form>${fields.map(field => `<label for="${field.id}">${escapeHtml(field.label)}</label>${field.multiline ? `<textarea id="${field.id}" rows="3">${escapeHtml(field.value)}</textarea>` : `<input id="${field.id}" value="${escapeHtml(field.value)}" spellcheck="false">`}${field.id === 'root' ? button('toolchain', vscode.l10n.t('Select Toolchain Folder')) : ''}`).join('')}</form><p id="status" role="status" aria-live="polite"></p>
						<script nonce="${nonce}" src="${resource('project.js')}"></script></body></html>`;
				} catch (error) {
					panel.webview.html = `<html><body><p>${escapeHtml(vscode.l10n.t('Invalid project configuration: {0}. Use Reopen Editor With… → Text Editor to repair the JSON.', error instanceof Error ? error.message : String(error)))}</p></body></html>`;
				}
			};
			const changes = vscode.workspace.onDidChangeTextDocument(event => { if (event.document.uri.toString() === document.uri.toString()) { render(); } });
			const messages = panel.webview.onDidReceiveMessage((message: EditorMessage) => guard(async () => {
				if (message.type === 'json') { await vscode.commands.executeCommand('vscode.openWith', document.uri, 'default'); return; }
				if (!vscode.workspace.isTrusted) { throw new Error(vscode.l10n.t('Trust the workspace before editing project settings.')); }
				if (message.type === 'toolchain') {
					const selection = (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false }))?.[0];
					if (!selection) { return; }
					message.values.root = selection.fsPath;
					message.values.prefix = '';
				}
				const project: ProjectConfiguration = JSON.parse(document.getText());
				const values = message.values;
				const lines = (id: string) => values[id].split(/\r?\n/).map(line => line.trim()).filter(Boolean);
				project.name = values.name;
				project.target = { ...project.target, board: values.board, arch: values.arch, abi: values.abi };
				project.toolchain = { ...project.toolchain, root: values.root, prefix: values.prefix };
				project.build = { ...project.build, directory: values.directory, type: values.type, generator: values.generator };
				project.linker = { ...project.linker, script: values.script };
				project.files = { ...project.files, sourceDirectories: lines('sources'), includeDirectories: lines('includes'), exclude: lines('exclude') };
				project.defines = lines('defines');
				project.tools = { ...project.tools };
				for (const id of ['cmake', 'ninja', 'make', 'clangTidy', 'qemu', 'clangd', 'gdb'] as const) {
					if (values[id]) { project.tools[id] = values[id]; } else { delete project.tools[id]; }
				}
				const edit = new vscode.WorkspaceEdit();
				edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), JSON.stringify(project, null, '\t') + '\n');
				if (!await vscode.workspace.applyEdit(edit) || !await document.save()) { throw new Error(vscode.l10n.t('Could not save the project configuration.')); }
				await panel.webview.postMessage({ status: vscode.l10n.t('Configuration saved.') });
				if (message.type === 'build' || message.type === 'analyze' || message.type === 'run') { await execute(message.type, document.uri); }
			})());
			panel.onDidDispose(() => { changes.dispose(); messages.dispose(); });
			render();
		}
	}, { webviewOptions: { retainContextWhenHidden: true } }));
}
