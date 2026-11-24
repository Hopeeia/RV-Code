/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import { ChildProcess, spawn, execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { promisify, stripVTControlCharacters } from 'node:util';

const exec = promisify(execFile);
const debugType = 'rvcode-hardware';
const executableSuffix = process.platform === 'win32' ? '.exe' : '';

interface HardwareDebugSession {
	adapter: vscode.DebugAdapterExecutable;
	startServer: () => Promise<GdbServer>;
	token: vscode.CancellationToken;
	finish: () => void;
	restarting: boolean;
	server?: GdbServer;
	pendingServer?: Promise<GdbServer>;
	session?: vscode.DebugSession;
}

export type ProbeSpeed = 'low' | 'medium' | 'high';

export interface DownloadSettings {
	speed?: ProbeSpeed;
	erase?: boolean;
	runAfterFlash?: boolean;
}

export interface HardwareDebugSettings {
	speed?: ProbeSpeed;
	downloadBeforeDebug?: boolean;
	resetOnAttach?: boolean;
	connectUnderReset?: boolean;
}

interface GdbServer {
	child: ChildProcess;
	completed: Promise<number>;
	target: string;
	disconnecting: boolean;
}

interface ProbeList {
	result: { probes: { kind: string; mode: string; address: string }[] };
}

export interface HardwareDebugObserver {
	onDebugStopped(session: vscode.DebugSession, threadId?: number): void;
	onDebugContinued(session: vscode.DebugSession): void;
}

export class HardwareService {
	private readonly sessions = new Map<string, HardwareDebugSession>();

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly output: vscode.OutputChannel,
		private readonly observer?: HardwareDebugObserver
	) {
		context.subscriptions.push(vscode.debug.registerDebugAdapterDescriptorFactory(debugType, {
			createDebugAdapterDescriptor: async session => {
				const resources = this.sessions.get(session.configuration.rvSession);
				if (!resources) { throw new Error(vscode.l10n.t('Start WCH-Link debugging from RV-Code: Debug Firmware.')); }
				const previous = resources.server;
				if (resources.pendingServer || (previous && !resources.restarting)) {
					throw new Error(vscode.l10n.t('A WCH-Link debug adapter is already active.'));
				}
				resources.session = session;
				resources.pendingServer = (async () => {
					if (previous) {
						this.output.appendLine(vscode.l10n.t('Restarting the WCH-Link debug session.'));
						await this.stopServer(previous);
					}
					if (resources.token.isCancellationRequested) { throw new vscode.CancellationError(); }
					return resources.startServer();
				})();
				try {
					const server = await resources.pendingServer;
					resources.server = server;
					resources.restarting = false;
					void server.completed.then(() => {
						if (resources.server === server && !server.disconnecting) {
							void vscode.debug.stopDebugging(session).then(undefined, resources.finish);
						}
					}, resources.finish);
					return resources.adapter;
				} catch (error) {
					resources.finish();
					throw error;
				} finally {
					resources.pendingServer = undefined;
				}
			}
		}));
		context.subscriptions.push(vscode.debug.registerDebugAdapterTrackerFactory(debugType, {
			createDebugAdapterTracker: session => {
				const resources = this.sessions.get(session.configuration.rvSession);
				const server = resources?.server;
				if (!resources || !server) { return; }
				return {
					onWillReceiveMessage: message => {
						if (message.type !== 'request') { return; }
						if (message.command === 'attach') {
							// The workbench reuses the original attach configuration on Restart.
							message.arguments.target = server.target;
						} else if (message.command === 'disconnect' || message.command === 'terminate') {
							server.disconnecting = true;
							if (resources.server === server) {
								resources.restarting = message.arguments?.restart === true && !resources.token.isCancellationRequested;
							}
						}
					},
					onDidSendMessage: message => {
						if (message?.type !== 'event') { return; }
						if (message.event === 'stopped') {
							this.observer?.onDebugStopped(session, typeof message.body?.threadId === 'number' ? message.body.threadId : undefined);
						} else if (message.event === 'continued') {
							this.observer?.onDebugContinued(session);
						}
					}
				};
			}
		}));
	}

	async tool(name: 'wlink' | 'ch32rv'): Promise<string> {
		const setting = `rvcode.${name}Path`;
		const configured = vscode.workspace.getConfiguration('rvcode').get<string>(`${name}Path`);
		const executable = configured || this.context.asAbsolutePath(path.join('tools', name, name + executableSuffix));
		try { await access(executable); }
		catch { throw new Error(vscode.l10n.t('{0} is unavailable. Run npm run rv:setup-hardware or configure {1}.', name, setting)); }
		return executable;
	}

	private start(executable: string, args: string[], cwd: string, onLine?: (line: string) => void) {
		this.output.appendLine(`> ${executable} ${args.map(arg => JSON.stringify(arg)).join(' ')}`);
		const child = spawn(executable, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
		for (const stream of [child.stdout, child.stderr]) {
			createInterface({ input: stream }).on('line', line => {
				this.output.appendLine(line);
				onLine?.(stripVTControlCharacters(line));
			});
		}
		const completed = new Promise<number>((resolve, reject) => {
			child.once('error', reject);
			child.once('close', code => resolve(code ?? 1));
		});
		return { child, completed };
	}

	async setSdiPrint(wlink: string, chip: string, cwd: string, speed: ProbeSpeed, enabled: boolean): Promise<void> {
		const { child, completed } = this.start(wlink, ['--chip', chip, '--speed', speed, 'sdi-print', enabled ? 'enable' : 'disable'], cwd);
		const timeout = setTimeout(() => child.kill(), 20_000);
		try {
			const code = await completed;
			if (code !== 0) { throw new Error(vscode.l10n.t('wlink could not change SDI printing (exit {0}). See the RV-Code output.', code)); }
		} finally {
			clearTimeout(timeout);
		}
	}

	async flash(wlink: string, image: string, chip: string, cwd: string, keepHalted: boolean, token: vscode.CancellationToken, settings: DownloadSettings = {}, enableSdi = false): Promise<boolean> {
		if (token.isCancellationRequested) { return false; }
		const args = ['--chip', chip, '--speed', settings.speed ?? 'high', 'flash'];
		if (settings.erase === true) { args.push('--erase'); }
		if (keepHalted || settings.runAfterFlash === false) { args.push('--no-run'); }
		else if (enableSdi) { args.push('--enable-sdi-print'); }
		args.push(image);
		const code = await this.start(wlink, args, cwd).completed;
		if (code !== 0) { throw new Error(vscode.l10n.t('wlink could not program the target (exit {0}). See the RV-Code output.', code)); }
		return !token.isCancellationRequested;
	}

	async gdbExecutable(core: string, project: vscode.Uri): Promise<string> {
		const root = path.dirname(project.fsPath);
		const { stdout } = await exec(core, ['discover', project.fsPath], { cwd: root, windowsHide: true });
		const tools: { toolchainBin: string; prefix: string } = JSON.parse(stdout);
		const override = vscode.workspace.getConfiguration('rvcode').get<string>('gdbPath');
		const candidates = override ? [override] : ['gdb-py3', 'gdb'].map(binary => path.join(tools.toolchainBin, tools.prefix + binary + executableSuffix));
		for (const gdb of candidates) {
			try {
				await exec(gdb, ['--nx', '--batch', '--interpreter=dap'], { cwd: root, windowsHide: true, timeout: 10_000 });
				return gdb;
			} catch { /* try the other GDB variant */ }
		}
		throw new Error(vscode.l10n.t('Select a GDB with native DAP support (GDB 14 or newer), or configure rvcode.gdbPath.'));
	}

	async selectDebugProbe(server: string, cwd: string): Promise<string> {
		const { stdout } = await exec(server, ['probe', 'list', '--json'], { cwd, windowsHide: true, timeout: 10_000 });
		const { result }: ProbeList = JSON.parse(stdout);
		const probes = result.probes.filter(probe => probe.kind === 'wchlink' && probe.mode === 'riscv' && probe.address.startsWith('wchlink://'));
		if (probes.length !== 1) {
			throw new Error(probes.length === 0
				? vscode.l10n.t('No WCH-Link probe in RISC-V mode was found.')
				: vscode.l10n.t('Several WCH-Link probes are connected. Leave only the target probe connected before debugging.'));
		}
		return probes[0].address;
	}

	async debug(server: string, probe: string, gdb: string, program: string, chip: string, project: vscode.Uri, token: vscode.CancellationToken, settings: HardwareDebugSettings = {}): Promise<void> {
		if (token.isCancellationRequested) { return; }
		const cwd = path.dirname(project.fsPath);
		const id = randomUUID();
		const args = ['gdb', '--listen', '127.0.0.1:0', '--probe', probe, '--chip', chip, '--speed', settings.speed ?? 'high', '--no-flash', '--non-interactive'];
		if (settings.connectUnderReset === true) { args.push('--connect-under-reset'); }
		let finish: () => void = () => {};
		const finished = new Promise<void>(resolve => { finish = resolve; });
		const resources: HardwareDebugSession = {
			adapter: new vscode.DebugAdapterExecutable(gdb, ['--nx', '--quiet', '--interpreter=dap'], { cwd }),
			startServer: () => this.startServer(server, settings.resetOnAttach !== false || resources.restarting ? [...args, '--reset-halt'] : args, cwd, token),
			token,
			finish,
			restarting: false
		};
		this.sessions.set(id, resources);
		const ended = vscode.debug.onDidTerminateDebugSession(session => {
			if (session === resources.session && !resources.restarting) { finish(); }
		});
		const cancel = token.onCancellationRequested(() => {
			if (resources.restarting || !resources.session) { finish(); }
			else { void vscode.debug.stopDebugging(resources.session).then(undefined, finish); }
		});
		try {
			const started = await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(project), {
				type: debugType, request: 'attach', name: vscode.l10n.t('Debug WCH-Link Firmware'), program, rvSession: id
			});
			if (!started && !token.isCancellationRequested) {
				throw new Error(vscode.l10n.t('GDB could not attach to the WCH-Link target. See the RV-Code output.'));
			}
			if (started) { await finished; }
		} catch (error) {
			if (!token.isCancellationRequested) { throw error; }
		} finally {
			ended.dispose();
			cancel.dispose();
			this.sessions.delete(id);
			await resources.pendingServer?.catch(() => undefined);
			if (resources.server) { await this.stopServer(resources.server); }
		}
	}

	private async startServer(server: string, args: string[], cwd: string, token: vscode.CancellationToken): Promise<GdbServer> {
		let listening: (target: string) => void = () => {};
		const endpoint = new Promise<string>(resolve => { listening = resolve; });
		const { child, completed } = this.start(server, args, cwd, line => {
			const match = /^gdb: listening on (127\.0\.0\.1:\d+)\b/.exec(line);
			if (match) { listening(match[1]); }
		});
		const cancel = token.onCancellationRequested(() => child.kill());
		const timeout = setTimeout(() => child.kill(), 20_000);
		try {
			const target = await Promise.race([endpoint, completed.then(() => undefined)]);
			if (token.isCancellationRequested) { throw new vscode.CancellationError(); }
			if (!target) { throw new Error(vscode.l10n.t('The WCH-Link GDB server did not start. See the RV-Code output.')); }
			return { child, completed, target, disconnecting: false };
		} catch (error) {
			child.kill();
			await completed.catch(() => undefined);
			throw error;
		} finally {
			clearTimeout(timeout);
			cancel.dispose();
		}
	}

	private async stopServer(server: GdbServer): Promise<void> {
		// Let GDB disconnect before forcing the server to exit so it can restore breakpoints.
		const timer = setTimeout(() => server.child.kill(), 1500);
		try { await server.completed.catch(() => undefined); }
		finally { clearTimeout(timer); }
	}
}
