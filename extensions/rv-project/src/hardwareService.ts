/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import { ChildProcess, spawn, execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import * as net from 'node:net';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { promisify, stripVTControlCharacters } from 'node:util';

const exec = promisify(execFile);
const debugType = 'rvcode-hardware';
const executableSuffix = process.platform === 'win32' ? '.exe' : '';

export type DebugTransportMode = 'wchlink' | 'remote-gdb' | 'custom-server';

export interface DebugConfigurationProfile {
	id: string;
	name: string;
	mode: DebugTransportMode;
	buildBeforeDebug?: boolean;
	program?: string;
	gdbPath?: string;
	// WCH-Link mode
	speed?: ProbeSpeed;
	downloadBeforeDebug?: boolean;
	resetOnAttach?: boolean;
	connectUnderReset?: boolean;
	// Remote GDB / Custom Server mode
	host?: string;
	port?: number;
	serverExecutable?: string;
	serverArgs?: string[];
	serverReadyPattern?: string;
	initCommands?: string[];
}

export function createDefaultDebugProfiles(legacy?: HardwareDebugSettings, isQemuBoard = false): {
	activeProfileId: string;
	profiles: DebugConfigurationProfile[];
} {
	const wchProfile: DebugConfigurationProfile = {
		id: 'wchlink-default',
		name: 'WCH-Link 硬件调试',
		mode: 'wchlink',
		speed: legacy?.speed ?? 'high',
		downloadBeforeDebug: legacy?.downloadBeforeDebug !== false,
		resetOnAttach: legacy?.resetOnAttach !== false,
		connectUnderReset: legacy?.connectUnderReset === true
	};
	const qemuPortProfile: DebugConfigurationProfile = {
		id: 'remote-gdb-1234',
		name: '自定义端口 GDB (127.0.0.1:1234 / QEMU)',
		mode: 'remote-gdb',
		host: '127.0.0.1',
		port: 1234,
		buildBeforeDebug: true,
		initCommands: []
	};
	const openocdPortProfile: DebugConfigurationProfile = {
		id: 'remote-gdb-3333',
		name: '自定义端口 GDB (127.0.0.1:3333 / OpenOCD)',
		mode: 'remote-gdb',
		host: '127.0.0.1',
		port: 3333,
		buildBeforeDebug: true,
		initCommands: []
	};
	return {
		activeProfileId: isQemuBoard ? qemuPortProfile.id : wchProfile.id,
		profiles: [wchProfile, qemuPortProfile, openocdPortProfile]
	};
}

export function resolveDebugSettings(raw: HardwareDebugSettings | undefined, isQemuBoard = false): {
	activeProfileId: string;
	profiles: DebugConfigurationProfile[];
	active: DebugConfigurationProfile;
} {
	const defaults = createDefaultDebugProfiles(raw, isQemuBoard);
	const profiles = Array.isArray(raw?.profiles) && raw.profiles.length > 0
		? raw.profiles.map((p, index) => ({
			...p,
			id: (p.id || `profile-${index + 1}`).trim(),
			name: (p.name || `Debug Profile ${index + 1}`).trim(),
			mode: (p.mode === 'remote-gdb' || p.mode === 'custom-server' ? p.mode : 'wchlink') as DebugTransportMode
		}))
		: defaults.profiles;
	const activeProfileId = raw?.activeProfileId && profiles.some(p => p.id === raw.activeProfileId)
		? raw.activeProfileId
		: (profiles.find(p => p.id === defaults.activeProfileId)?.id ?? profiles[0].id);
	const active = profiles.find(p => p.id === activeProfileId) ?? profiles[0];
	return { activeProfileId, profiles, active };
}

interface HardwareDebugSession {
	adapter: vscode.DebugAdapterExecutable;
	startServer?: () => Promise<GdbServer>;
	remoteTarget?: string;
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
	buildBeforeFlash?: boolean;
	erase?: boolean;
	runAfterFlash?: boolean;
}

export interface HardwareDebugSettings {
	speed?: ProbeSpeed;
	downloadBeforeDebug?: boolean;
	resetOnAttach?: boolean;
	connectUnderReset?: boolean;
	activeProfileId?: string;
	profiles?: DebugConfigurationProfile[];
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
				if (!resources.startServer) {
					resources.restarting = false;
					return resources.adapter;
				}
				const startServer = resources.startServer;
				resources.pendingServer = (async () => {
					if (previous) {
						this.output.appendLine(vscode.l10n.t('Restarting the debug server session.'));
						await this.stopServer(previous);
					}
					if (resources.token.isCancellationRequested) { throw new vscode.CancellationError(); }
					return startServer();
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
				const target = server?.target ?? resources?.remoteTarget;
				if (!resources || !target) { return; }
				return {
					onWillReceiveMessage: message => {
						if (message.type !== 'request') { return; }
						if (message.command === 'attach') {
							// The workbench reuses the original attach configuration on Restart.
							message.arguments.target = server?.target ?? resources.remoteTarget;
						} else if (message.command === 'disconnect' || message.command === 'terminate') {
							if (server) { server.disconnecting = true; }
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

	async gdbExecutable(core: string, project: vscode.Uri, profileGdbPath?: string): Promise<string> {
		const root = path.dirname(project.fsPath);
		const { stdout } = await exec(core, ['discover', project.fsPath], { cwd: root, windowsHide: true });
		const tools: { toolchainBin: string; prefix: string } = JSON.parse(stdout);
		const override = (profileGdbPath || '').trim() || vscode.workspace.getConfiguration('rvcode').get<string>('gdbPath');
		const candidates = override ? [override] : ['gdb-py3', 'gdb'].map(binary => path.join(tools.toolchainBin, tools.prefix + binary + executableSuffix));
		for (const gdb of candidates) {
			try {
				await exec(gdb, ['--nx', '--batch', '--interpreter=dap'], { cwd: root, windowsHide: true, timeout: 10_000 });
				return gdb;
			} catch { /* try the other GDB variant */ }
		}
		throw new Error(vscode.l10n.t('Select a GDB with native DAP support (GDB 14 or newer), or configure rvcode.gdbPath.'));
	}

	private probeTcpPort(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
		return new Promise(resolve => {
			const socket = net.createConnection({ host, port });
			let settled = false;
			const finish = (ok: boolean) => {
				if (settled) { return; }
				settled = true;
				socket.destroy();
				resolve(ok);
			};
			socket.setTimeout(timeoutMs);
			socket.once('connect', () => finish(true));
			socket.once('timeout', () => finish(false));
			socket.once('error', () => finish(false));
		});
	}

	private resolveObjdumpFromGdb(gdb: string): string | undefined {
		const candidate = gdb.replace(/gdb(?:-py3)?(\.exe)?$/i, 'objdump$1');
		if (candidate && candidate !== gdb) {
			return candidate;
		}
		return undefined;
	}

	private buildGdbArgs(initCommands?: string[]): string[] {
		const args = ['--nx', '--quiet', '--interpreter=dap'];
		for (const cmd of initCommands ?? []) {
			const trimmed = cmd.trim();
			if (trimmed) {
				args.push('-ex', trimmed);
			}
		}
		return args;
	}

	async debugRemote(
		gdb: string,
		program: string,
		host: string,
		port: number,
		sessionName: string,
		project: vscode.Uri,
		token: vscode.CancellationToken,
		initCommands?: string[]
	): Promise<void> {
		if (token.isCancellationRequested) { return; }
		const cleanHost = (host || '127.0.0.1').trim();
		const target = `${cleanHost}:${port}`;
		this.output.show(true);
		this.output.appendLine(`=== Remote GDB Debug (${sessionName}) -> ${target} ===`);
		const reachable = await this.probeTcpPort(cleanHost, port, 2500);
		if (!reachable) {
			throw new Error(`无法连接到远程 GDB 端口 ${target}。请先启动对应的 GDB Server（如 QEMU -s -S、OpenOCD 或 J-Link GDB Server），再启动调试。`);
		}
		const cwd = path.dirname(project.fsPath);
		const id = randomUUID();
		let finish: () => void = () => {};
		const finished = new Promise<void>(resolve => { finish = resolve; });
		const resources: HardwareDebugSession = {
			adapter: new vscode.DebugAdapterExecutable(gdb, this.buildGdbArgs(initCommands), { cwd }),
			remoteTarget: target,
			token,
			finish,
			restarting: false
		};
		this.sessions.set(id, resources);
		const ended = vscode.debug.onDidTerminateDebugSession(session => {
			if (session === resources.session && !resources.restarting) { finish(); }
		});
		const cancel = token.onCancellationRequested(() => {
			if (!resources.session) { finish(); }
			else { void vscode.debug.stopDebugging(resources.session).then(undefined, finish); }
		});
		try {
			const started = await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(project), {
				type: debugType, request: 'attach', name: sessionName || `Remote GDB (${target})`, program, target, rvSession: id, rvObjdump: this.resolveObjdumpFromGdb(gdb)
			});
			if (!started && !token.isCancellationRequested) {
				throw new Error(`GDB 无法附加到远程端口 ${target}，请查看 RV-Code 输出。`);
			}
			if (started) { await finished; }
		} catch (error) {
			if (!token.isCancellationRequested) { throw error; }
		} finally {
			ended.dispose();
			cancel.dispose();
			this.sessions.delete(id);
		}
	}

	async debugCustomServer(
		serverExecutable: string,
		serverArgs: string[],
		host: string,
		port: number,
		readyPattern: string | undefined,
		gdb: string,
		program: string,
		sessionName: string,
		project: vscode.Uri,
		token: vscode.CancellationToken,
		initCommands?: string[]
	): Promise<void> {
		if (token.isCancellationRequested) { return; }
		const cleanHost = (host || '127.0.0.1').trim();
		const target = `${cleanHost}:${port}`;
		const cwd = path.dirname(project.fsPath);
		this.output.show(true);
		this.output.appendLine(`=== Custom GDB Server (${sessionName}) -> ${target} ===`);
		const id = randomUUID();
		let finish: () => void = () => {};
		const finished = new Promise<void>(resolve => { finish = resolve; });
		const startCustomServer = async (): Promise<GdbServer> => {
			let readyResolve: (ok: boolean) => void = () => {};
			const readyByPattern = readyPattern ? new Promise<boolean>(resolve => { readyResolve = resolve; }) : undefined;
			let regex: RegExp | undefined;
			if (readyPattern) {
				try { regex = new RegExp(readyPattern); } catch { regex = undefined; }
			}
			const { child, completed } = this.start(serverExecutable, serverArgs, cwd, line => {
				if (regex && regex.test(line)) { readyResolve(true); }
			});
			const cancelSub = token.onCancellationRequested(() => child.kill());
			let exited = false;
			void completed.then(() => { exited = true; readyResolve(false); });
			try {
				const deadline = Date.now() + 20_000;
				let ready = false;
				while (Date.now() < deadline && !exited && !token.isCancellationRequested) {
					if (readyByPattern) {
						const hit = await Promise.race([readyByPattern, new Promise<boolean>(r => setTimeout(() => r(false), 250))]);
						if (hit) { ready = true; break; }
					}
					if (await this.probeTcpPort(cleanHost, port, 400)) {
						ready = true;
						break;
					}
					await new Promise(r => setTimeout(r, 200));
				}
				if (token.isCancellationRequested) { throw new vscode.CancellationError(); }
				if (!ready) {
					throw new Error(`外部 GDB Server 启动后未在 ${target} 监听，请检查服务器路径与参数。`);
				}
				return { child, completed, target, disconnecting: false };
			} catch (error) {
				child.kill();
				await completed.catch(() => undefined);
				throw error;
			} finally {
				cancelSub.dispose();
			}
		};

		const resources: HardwareDebugSession = {
			adapter: new vscode.DebugAdapterExecutable(gdb, this.buildGdbArgs(initCommands), { cwd }),
			startServer: startCustomServer,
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
				type: debugType, request: 'attach', name: sessionName || `Custom Server (${target})`, program, rvSession: id, rvObjdump: this.resolveObjdumpFromGdb(gdb)
			});
			if (!started && !token.isCancellationRequested) {
				throw new Error(`GDB 无法附加到外部 GDB Server (${target})，请查看 RV-Code 输出。`);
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
				type: debugType, request: 'attach', name: vscode.l10n.t('Debug WCH-Link Firmware'), program, rvSession: id, rvObjdump: this.resolveObjdumpFromGdb(gdb)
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
