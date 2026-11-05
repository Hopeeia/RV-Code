/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as path from 'node:path';
import * as net from 'node:net';
import { ChildProcess, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

interface NativeDebugConfiguration {
	root: string;
	gdb: string;
	program: string;
	buildDirectory: string;
	stopAtMain: boolean;
}

interface DebugResources {
	project: string;
	native: NativeDebugConfiguration;
	server: vscode.TaskExecution;
	cancellation?: vscode.Disposable;
	session?: vscode.DebugSession;
}

interface RestartResources {
	project: string;
	server: vscode.TaskExecution;
	cancellation: vscode.CancellationTokenSource;
}

/** Uses the selected toolchain's native GDB DAP server and a C++-owned QEMU process. */
export class QemuDebugger implements vscode.Disposable {
	private readonly disposables: vscode.Disposable[] = [];
	private readonly resources = new Map<string, DebugResources>();
	private readonly restarting = new Map<string, RestartResources>();
	private readonly preparing = new Set<string>();
	private readonly lifetime = new vscode.CancellationTokenSource();
	private readonly children = new Set<ChildProcess>();
	private disposed = false;

	constructor(
		private readonly getCore: () => string,
		private readonly selectProject: (uri?: vscode.Uri) => Promise<vscode.Uri | undefined>,
		private readonly build: (project: vscode.Uri) => Promise<vscode.TaskExecution | undefined>,
		private readonly changed: () => void,
	) {
		this.disposables.push(this.lifetime);
		this.disposables.push(vscode.debug.registerDebugConfigurationProvider('rvcode-gdb', {
			provideDebugConfigurations: () => [{ type: 'rvcode-gdb', request: 'attach', name: vscode.l10n.t('Debug QEMU') }],
			resolveDebugConfiguration: (_folder, configuration) => ({ ...configuration, type: configuration.type || 'rvcode-gdb', request: configuration.request || 'attach', name: configuration.name || vscode.l10n.t('Debug QEMU') }),
			resolveDebugConfigurationWithSubstitutedVariables: async (folder, configuration, token) => this.prepare(folder, configuration, token ?? this.lifetime.token)
		}));
		this.disposables.push(vscode.debug.registerDebugAdapterDescriptorFactory('rvcode-gdb', {
			createDebugAdapterDescriptor: async session => {
				const id = session.configuration.rvSession;
				const restart = this.restarting.get(id);
				if (restart) {
					// The IDE's fallback Restart reuses the resolved config without invoking providers again.
					// Rebuild the target and replace QEMU on the same endpoint before starting another GDB.
					try {
						this.release(id);
						await this.waitForTaskEnd(restart.server);
						const prepared = await this.prepare(session.workspaceFolder, session.configuration, restart.cancellation.token, { id, port: Number(session.configuration.target.split(':').pop()) });
						if (!prepared) { throw new Error(vscode.l10n.t('Debug restart was cancelled.')); }
					} finally {
						this.restarting.delete(id);
						restart.cancellation.dispose();
						this.changed();
					}
				}
				const resources = this.resources.get(session.configuration.rvSession);
				if (!resources) { throw new Error(vscode.l10n.t('The QEMU debug session is no longer available. Start debugging again.')); }
				resources.session = session;
				return new vscode.DebugAdapterExecutable(resources.native.gdb, ['--nx', '--quiet', '--interpreter=dap'], { cwd: resources.native.root });
			}
		}));
		this.disposables.push(vscode.debug.registerDebugAdapterTrackerFactory('rvcode-gdb', {
			createDebugAdapterTracker: session => {
				let firstStop = true;
				const generation = this.resources.get(session.configuration.rvSession);
				return {
					onWillReceiveMessage: message => {
						if ((message.command === 'disconnect' || message.command === 'terminate') && message.arguments?.restart) {
							const id = session.configuration.rvSession;
							const resources = this.resources.get(id);
							if (resources && !this.restarting.has(id)) {
								this.restarting.set(id, { project: resources.project, server: resources.server, cancellation: new vscode.CancellationTokenSource() });
							}
						}
					},
					onDidSendMessage: message => {
						if (message.type === 'event' && message.event === 'stopped' && firstStop) {
							firstStop = false;
							if (session.configuration.stopAtMain) { void this.stopAtMain(session, message.body.threadId); }
						}
					},
					onError: () => this.release(session.configuration.rvSession, generation),
					onExit: () => this.release(session.configuration.rvSession, generation)
				};
			}
		}));
		this.disposables.push(vscode.debug.onDidTerminateDebugSession(session => {
			if (session.type === 'rvcode-gdb' && !this.restarting.has(session.configuration.rvSession)) { this.release(session.configuration.rvSession); }
		}));
		this.disposables.push(vscode.tasks.onDidEndTask(event => {
			for (const [id, resources] of this.resources) {
				if (resources.server === event.execution) {
					if (resources.session) { void vscode.debug.stopDebugging(resources.session); }
					this.release(id);
				}
			}
		}));
	}

	isBusy(project: vscode.Uri): boolean {
		return this.preparing.has(project.fsPath) || [...this.resources.values(), ...this.restarting.values()].some(resources => resources.project === project.fsPath);
	}

	async start(uri?: vscode.Uri): Promise<void> {
		const project = await this.selectProject(uri);
		if (!project) { return; }
		const started = await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(project), { type: 'rvcode-gdb', request: 'attach', name: vscode.l10n.t('Debug QEMU'), project: project.fsPath });
		if (!started) {
			for (const [id, resources] of this.resources) { if (resources.project === project.fsPath && !resources.session) { this.release(id); } }
		}
	}

	stop(project: vscode.Uri): void {
		for (const restart of this.restarting.values()) {
			if (restart.project === project.fsPath) { restart.cancellation.cancel(); }
		}
		for (const resources of this.resources.values()) {
			if (resources.project === project.fsPath) {
				if (resources.session) { void vscode.debug.stopDebugging(resources.session); }
				else { resources.server.terminate(); }
			}
		}
	}

	private async stopAtMain(session: vscode.DebugSession, threadId: number): Promise<void> {
		try {
			await session.customRequest('evaluate', { context: 'repl', expression: 'tbreak main' });
			await session.customRequest('continue', { threadId });
		} catch (error) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Could not run to main. The target remains stopped: {0}', error instanceof Error ? error.message : String(error)));
		}
	}

	private async prepare(folder: vscode.WorkspaceFolder | undefined, configuration: vscode.DebugConfiguration, token: vscode.CancellationToken, restart?: { id: string; port: number }): Promise<vscode.DebugConfiguration | undefined> {
		if (!vscode.workspace.isTrusted) { throw new Error(vscode.l10n.t('Trust the workspace before running project tools.')); }
		const requested = configuration.project ? vscode.Uri.file(path.resolve(folder?.uri.fsPath ?? '', configuration.project)) : undefined;
		const project = await this.selectProject(requested);
		if (!project || token.isCancellationRequested || this.disposed) { return undefined; }
		if ((!restart && this.isBusy(project)) || this.preparing.has(project.fsPath) || vscode.tasks.taskExecutions.some(execution => execution.task.definition.type === 'rvcode' && execution.task.definition.project === project.fsPath)) {
			throw new Error(vscode.l10n.t('A task is already running for this project. Stop it before starting another.'));
		}
		const id = restart?.id ?? randomUUID();
		this.preparing.add(project.fsPath);
		this.changed();
		try {
			if (!await vscode.workspace.saveAll(false)) { return undefined; }
			const native = await this.configuration(project);
			if (restart && native.program !== configuration.program) { throw new Error(vscode.l10n.t('The debug build directory changed. Start a new debug session to use the new directory.')); }
			if (token.isCancellationRequested || this.disposed) { return undefined; }
			if (!await this.buildFirmware(project, token)) { throw new Error(vscode.l10n.t('Debug firmware build failed. Fix the reported errors before starting GDB.')); }
			const port = restart?.port ?? await this.availablePort();
			if (token.isCancellationRequested || this.disposed) { return undefined; }
			const task = new vscode.Task({ type: 'rvcode', project: project.fsPath, action: 'debug-server', session: id }, vscode.workspace.getWorkspaceFolder(project) ?? vscode.TaskScope.Workspace,
				vscode.l10n.t('QEMU Debug UART'), 'RV-Code', new vscode.ProcessExecution(this.getCore(), ['debug-server', project.fsPath, String(port)], { cwd: native.root }));
			task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true, echo: false, showReuseMessage: false };
			const server = await vscode.tasks.executeTask(task);
			const resources: DebugResources = { project: project.fsPath, native, server };
			this.resources.set(id, resources);
			resources.cancellation = token.onCancellationRequested(() => this.release(id));
			await this.waitForServer(port, server, token);
			if (token.isCancellationRequested || this.disposed) { this.release(id); return undefined; }
			return { ...configuration, type: 'rvcode-gdb', request: 'attach', name: configuration.name || vscode.l10n.t('Debug QEMU'), project: project.fsPath,
				program: native.program, target: `127.0.0.1:${port}`, stopAtMain: configuration.stopAtMain ?? native.stopAtMain, rvSession: id };
		} catch (error) { this.release(id); throw error; }
		finally { this.preparing.delete(project.fsPath); this.changed(); }
	}

	private configuration(project: vscode.Uri): Promise<NativeDebugConfiguration> {
		return new Promise((resolve, reject) => {
			const child = execFile(this.getCore(), ['debug-config', project.fsPath], { cwd: path.dirname(project.fsPath), encoding: 'utf8', windowsHide: true, timeout: 20000 }, (error, stdout, stderr) => {
				this.children.delete(child);
				if (error) { reject(new Error(stderr || stdout || error.message)); return; }
				const line = stdout.split(/\r?\n/).find(line => line.startsWith('RV_DEBUG_CONFIG='));
				try {
					if (!line) { throw new Error(vscode.l10n.t('The C++ core did not return a debug configuration.')); }
					resolve(JSON.parse(line.slice('RV_DEBUG_CONFIG='.length)));
				} catch (error) { reject(error); }
			});
			this.children.add(child);
		});
	}

	private async buildFirmware(project: vscode.Uri, token: vscode.CancellationToken): Promise<boolean> {
		let execution: vscode.TaskExecution | undefined;
		let finish: (success: boolean) => void = () => { };
		const completion = new Promise<boolean>(resolve => { finish = resolve; });
		const listener = vscode.tasks.onDidEndTaskProcess(event => {
			if (event.execution.task.definition.project === project.fsPath && event.execution.task.definition.action === 'debug-build') { finish(event.exitCode === 0); }
		});
		const ended = vscode.tasks.onDidEndTask(event => {
			if (event.execution === execution) { finish(false); }
		});
		const cancellation = token.onCancellationRequested(() => { execution?.terminate(); finish(false); });
		try {
			execution = await this.build(project);
			if (!execution || token.isCancellationRequested) { execution?.terminate(); return false; }
			return await completion;
		} finally { listener.dispose(); ended.dispose(); cancellation.dispose(); }
	}

	private availablePort(): Promise<number> {
		return new Promise((resolve, reject) => {
			const server = net.createServer();
			server.once('error', reject);
			server.listen(0, '127.0.0.1', () => {
				const address = server.address() as net.AddressInfo;
				server.close(error => error ? reject(error) : resolve(address.port));
			});
		});
	}

	private async waitForServer(port: number, execution: vscode.TaskExecution, token: vscode.CancellationToken): Promise<void> {
		const deadline = Date.now() + 15000;
		while (!token.isCancellationRequested && !this.disposed && Date.now() < deadline && vscode.tasks.taskExecutions.includes(execution)) {
			const connected = await new Promise<boolean>(resolve => {
				const socket = net.createConnection({ host: '127.0.0.1', port });
				const finish = (success: boolean) => { socket.destroy(); resolve(success); };
				socket.setTimeout(300, () => finish(false));
				socket.once('connect', () => finish(true));
				socket.once('error', () => finish(false));
			});
			if (connected) { return; }
			await new Promise(resolve => setTimeout(resolve, 100));
		}
		throw new Error(vscode.l10n.t('QEMU GDB server did not start. Inspect the QEMU Debug UART terminal.'));
	}

	private async waitForTaskEnd(execution: vscode.TaskExecution): Promise<void> {
		if (!vscode.tasks.taskExecutions.includes(execution)) { return; }
		let listener: vscode.Disposable | undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await new Promise<void>((resolve, reject) => {
				listener = vscode.tasks.onDidEndTask(event => { if (event.execution === execution) { resolve(); } });
				timer = setTimeout(() => reject(new Error(vscode.l10n.t('The previous QEMU process did not stop. Stop debugging and try again.'))), 15000);
				if (!vscode.tasks.taskExecutions.includes(execution)) { resolve(); }
			});
		} finally { listener?.dispose(); if (timer) { clearTimeout(timer); } }
	}

	private release(id: string, expected?: DebugResources): void {
		const resources = this.resources.get(id);
		if (!resources || (expected && resources !== expected)) { return; }
		this.resources.delete(id);
		resources.cancellation?.dispose();
		if (vscode.tasks.taskExecutions.includes(resources.server)) { resources.server.terminate(); }
		this.changed();
	}

	dispose(): void {
		this.disposed = true;
		this.lifetime.cancel();
		for (const restart of this.restarting.values()) { restart.cancellation.cancel(); restart.cancellation.dispose(); }
		this.restarting.clear();
		for (const child of this.children) { child.kill(); }
		for (const id of this.resources.keys()) { this.release(id); }
		for (const disposable of this.disposables) { disposable.dispose(); }
	}
}
