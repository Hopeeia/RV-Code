/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DebugConfigurationProfile, HardwareDebugSettings, resolveDebugSettings } from './hardwareService';
import { findMcuEntry } from './mcuCatalog';

interface ProjectLike {
	name?: string;
	target?: { board?: string };
	debug?: HardwareDebugSettings;
}

function escapeHtml(value: string): string {
	const entities: Record<number, string> = { 38: '&amp;', 60: '&lt;', 62: '&gt;', 34: '&quot;', 39: '&#39;' };
	return value.replace(/[&<>"']/g, ch => entities[ch.charCodeAt(0)]);
}

function serializeForScript(value: unknown): string {
	return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export class DebugConfigView implements vscode.Disposable {
	private readonly panels = new Map<string, vscode.WebviewPanel>();

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly isZh: () => boolean,
		private readonly onSaved: (projectUri: vscode.Uri) => Promise<void>,
		private readonly onLaunchDebug: (projectUri: vscode.Uri, profileId: string) => Promise<void>
	) { }

	private keyOf(uri: vscode.Uri): string {
		return process.platform === 'win32' ? uri.fsPath.toLowerCase() : uri.fsPath;
	}

	async open(projectUri: vscode.Uri): Promise<void> {
		const key = this.keyOf(projectUri);
		const existing = this.panels.get(key);
		if (existing) {
			existing.reveal(undefined, false);
			await this.postState(existing, projectUri);
			return;
		}
		const zh = this.isZh();
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		const projectName = path.basename(projectUri.fsPath, '.rvprj');
		const panel = vscode.window.createWebviewPanel(
			'rvcode.debugConfig',
			zh ? `${projectName} — 调试配置` : `${projectName} — Debug Configurations`,
			{ viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] }
		);
		panel.iconPath = vscode.Uri.joinPath(media, 'rv-code-icon.png');
		this.panels.set(key, panel);

		const state = await this.loadState(projectUri);
		panel.webview.html = this.buildHtml(panel.webview, media, projectName, state, zh);

		const listener = panel.webview.onDidReceiveMessage(async (msg: {
			type?: string;
			field?: 'serverExecutable' | 'gdbPath' | 'program';
			activeProfileId?: string;
			profiles?: DebugConfigurationProfile[];
			launchProfileId?: string;
		}) => {
			try {
				switch (msg.type) {
					case 'ready':
						await this.postState(panel, projectUri);
						break;
					case 'browseFile': {
						const filters: Record<string, string[]> = msg.field === 'program'
							? { 'ELF Firmware': ['elf', 'axf', 'out'], 'All Files': ['*'] }
							: (process.platform === 'win32' ? { 'Executables': ['exe', 'cmd', 'bat'], 'All Files': ['*'] } : { 'All Files': ['*'] });
						const picked = (await vscode.window.showOpenDialog({
							canSelectFiles: true,
							canSelectFolders: false,
							canSelectMany: false,
							defaultUri: vscode.Uri.file(path.dirname(projectUri.fsPath)),
							filters
						}))?.[0];
						if (picked && msg.field) {
							let value = picked.fsPath.replaceAll('\\', '/');
							if (msg.field === 'program') {
								const rel = path.relative(path.dirname(projectUri.fsPath), picked.fsPath).replaceAll('\\', '/');
								if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) { value = rel; }
							}
							void panel.webview.postMessage({ type: 'filePicked', field: msg.field, value });
						}
						break;
					}
					case 'save':
					case 'saveAndDebug': {
						if (!Array.isArray(msg.profiles) || msg.profiles.length === 0) {
							throw new Error(this.isZh() ? '至少保留一个调试配置。' : 'At least one debug profile is required.');
						}
						const activeId = msg.activeProfileId && msg.profiles.some(p => p.id === msg.activeProfileId)
							? msg.activeProfileId
							: msg.profiles[0].id;
						await this.saveState(projectUri, activeId, msg.profiles);
						await this.onSaved(projectUri);
						void panel.webview.postMessage({
							type: 'status',
							ok: true,
							message: this.isZh() ? '调试配置已保存。' : 'Debug configurations saved.'
						});
						if (msg.type === 'saveAndDebug') {
							const launchId = msg.launchProfileId || activeId;
							await this.onLaunchDebug(projectUri, launchId);
						}
						break;
					}
				}
			} catch (error) {
				void panel.webview.postMessage({
					type: 'status',
					ok: false,
					message: error instanceof Error ? error.message : String(error)
				});
			}
		});

		panel.onDidDispose(() => {
			listener.dispose();
			if (this.panels.get(key) === panel) {
				this.panels.delete(key);
			}
		});

		try {
			await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
		} catch {
			// Fallback if auxiliary windows are unsupported.
		}
	}

	private async loadState(projectUri: vscode.Uri): Promise<{ board: string; activeProfileId: string; profiles: DebugConfigurationProfile[] }> {
		const raw = await fs.promises.readFile(projectUri.fsPath, 'utf8');
		const config: ProjectLike = JSON.parse(raw);
		const board = config.target?.board ?? '';
		const isQemu = Boolean(findMcuEntry(board)?.isQemuVirt);
		const resolved = resolveDebugSettings(config.debug, isQemu);
		return { board, activeProfileId: resolved.activeProfileId, profiles: resolved.profiles };
	}

	private async saveState(projectUri: vscode.Uri, activeProfileId: string, profiles: DebugConfigurationProfile[]): Promise<void> {
		const raw = await fs.promises.readFile(projectUri.fsPath, 'utf8');
		const config: ProjectLike = JSON.parse(raw);
		const sanitized = profiles.map((p, idx) => {
			const mode = p.mode === 'remote-gdb' || p.mode === 'custom-server' ? p.mode : 'wchlink';
			const clean: DebugConfigurationProfile = {
				id: (p.id || `profile-${idx + 1}`).trim(),
				name: (p.name || `Debug ${idx + 1}`).trim(),
				mode
			};
			if (p.program?.trim()) { clean.program = p.program.trim(); }
			if (p.gdbPath?.trim()) { clean.gdbPath = p.gdbPath.trim().replaceAll('\\', '/'); }
			if (mode === 'wchlink') {
				clean.speed = p.speed === 'low' || p.speed === 'medium' ? p.speed : 'high';
				clean.downloadBeforeDebug = p.downloadBeforeDebug !== false;
				clean.resetOnAttach = p.resetOnAttach !== false;
				clean.connectUnderReset = p.connectUnderReset === true;
			} else {
				clean.buildBeforeDebug = p.buildBeforeDebug !== false;
				clean.host = (p.host || '127.0.0.1').trim();
				const parsedPort = Number(p.port);
				clean.port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 1234;
				if (mode === 'custom-server') {
					clean.serverExecutable = (p.serverExecutable || '').trim().replaceAll('\\', '/');
					clean.serverArgs = Array.isArray(p.serverArgs) ? p.serverArgs.map(s => String(s).trim()).filter(Boolean) : [];
					if (p.serverReadyPattern?.trim()) { clean.serverReadyPattern = p.serverReadyPattern.trim(); }
				}
			}
			const initCmds = Array.isArray(p.initCommands) ? p.initCommands.map(s => String(s).trim()).filter(Boolean) : [];
			if (initCmds.length > 0) { clean.initCommands = initCmds; }
			return clean;
		});

		const activeWch = sanitized.find(p => p.id === activeProfileId && p.mode === 'wchlink')
			?? sanitized.find(p => p.mode === 'wchlink');
		config.debug = {
			...(activeWch ? {
				speed: activeWch.speed ?? 'high',
				downloadBeforeDebug: activeWch.downloadBeforeDebug !== false,
				resetOnAttach: activeWch.resetOnAttach !== false,
				connectUnderReset: activeWch.connectUnderReset === true
			} : {}),
			activeProfileId,
			profiles: sanitized
		};
		await fs.promises.writeFile(projectUri.fsPath, JSON.stringify(config, null, '\t') + '\n', 'utf8');
	}

	private async postState(panel: vscode.WebviewPanel, projectUri: vscode.Uri): Promise<void> {
		const state = await this.loadState(projectUri);
		void panel.webview.postMessage({ type: 'state', isZh: this.isZh(), ...state });
	}

	private buildHtml(
		webview: vscode.Webview,
		media: vscode.Uri,
		projectName: string,
		state: { board: string; activeProfileId: string; profiles: DebugConfigurationProfile[] },
		zh: boolean
	): string {
		const nonce = randomBytes(16).toString('hex');
		const resource = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
		return `<!DOCTYPE html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width,initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
	<link rel="stylesheet" href="${resource('debugConfig.css')}">
</head>
<body>
	<header class="dc-header">
		<div class="dc-header-left">
			<h1>${escapeHtml(zh ? `${projectName} — 调试配置管理` : `${projectName} — Debug Configurations`)}</h1>
			<span class="dc-board-badge">${escapeHtml(state.board || 'RISC-V')}</span>
		</div>
		<div class="dc-header-actions">
			<button type="button" class="dc-btn" id="addWchBtn">+ WCH-Link</button>
			<button type="button" class="dc-btn" id="addPortBtn">${escapeHtml(zh ? '+ 自定义端口' : '+ Custom Port')}</button>
			<button type="button" class="dc-btn" id="addServerBtn">${escapeHtml(zh ? '+ 外部 GDB 服务' : '+ External Server')}</button>
		</div>
	</header>

	<div class="dc-workspace">
		<aside class="dc-sidebar">
			<div class="dc-sidebar-title">${escapeHtml(zh ? '调试配置列表' : 'Debug Profiles')}</div>
			<div class="dc-profile-list" id="profileList" role="listbox"></div>
			<div class="dc-sidebar-actions">
				<button type="button" class="dc-btn dc-btn-sm" id="dupProfileBtn">${escapeHtml(zh ? '复制' : 'Duplicate')}</button>
				<button type="button" class="dc-btn dc-btn-sm dc-btn-danger" id="delProfileBtn">${escapeHtml(zh ? '删除' : 'Delete')}</button>
			</div>
		</aside>

		<main class="dc-editor" id="editorArea">
			<div class="dc-card">
				<div class="dc-grid-2">
					<div class="dc-field">
						<label for="profName">${escapeHtml(zh ? '配置名称' : 'Profile Name')}</label>
						<input type="text" id="profName" spellcheck="false">
					</div>
					<div class="dc-field">
						<label for="profMode">${escapeHtml(zh ? '调试方式' : 'Debug Mode')}</label>
						<select id="profMode">
							<option value="wchlink">${escapeHtml(zh ? 'WCH-Link 硬件调试 (wlink + ch32rv)' : 'WCH-Link Hardware Probe (wlink + ch32rv)')}</option>
							<option value="remote-gdb">${escapeHtml(zh ? '自定义端口远程 GDB (QEMU / OpenOCD / J-Link / 远程 IP:Port)' : 'Custom Port Remote GDB (QEMU / OpenOCD / J-Link / Host:Port)')}</option>
							<option value="custom-server">${escapeHtml(zh ? '启动外部 GDB Server 并连接端口 (自定义命令)' : 'Launch External GDB Server & Attach')}</option>
						</select>
					</div>
				</div>
			</div>

			<!-- WCH-Link Mode Panel -->
			<section class="dc-card dc-mode-section" id="sectionWchlink">
				<h2>${escapeHtml(zh ? 'WCH-Link 探针参数' : 'WCH-Link Probe Settings')}</h2>
				<div class="dc-field">
					<label for="wchSpeed">${escapeHtml(zh ? '调试速率' : 'Probe Speed')}</label>
					<select id="wchSpeed">
						<option value="high">${escapeHtml(zh ? '高速 (High)' : 'High')}</option>
						<option value="medium">${escapeHtml(zh ? '中速 (Medium)' : 'Medium')}</option>
						<option value="low">${escapeHtml(zh ? '低速 (Low)' : 'Low')}</option>
					</select>
				</div>
				<label class="dc-check"><input type="checkbox" id="wchDownload"><span>${escapeHtml(zh ? '启动调试前自动编译并下载固件到 Flash' : 'Build and flash firmware before attaching')}</span></label>
				<label class="dc-check"><input type="checkbox" id="wchReset"><span>${escapeHtml(zh ? '连接后复位并在复位入口暂停' : 'Reset and halt at reset vector on attach')}</span></label>
				<label class="dc-check"><input type="checkbox" id="wchUnderReset"><span>${escapeHtml(zh ? '保持 NRST 低电平时连接（需接复位线）' : 'Connect under reset (NRST held low)')}</span></label>
			</section>

			<!-- Remote Port / Custom Server Endpoint Panel -->
			<section class="dc-card dc-mode-section" id="sectionRemote">
				<h2>${escapeHtml(zh ? '自定义 Host / Port 连接参数' : 'Custom Host / Port Connection')}</h2>
				<div class="dc-presets">
					<span class="dc-preset-label">${escapeHtml(zh ? '常用端口预设：' : 'Quick Port Presets:')}</span>
					<button type="button" class="dc-chip" data-port-preset="1234" data-host="127.0.0.1">QEMU :1234</button>
					<button type="button" class="dc-chip" data-port-preset="3333" data-host="127.0.0.1">OpenOCD :3333</button>
					<button type="button" class="dc-chip" data-port-preset="2331" data-host="127.0.0.1">J-Link :2331</button>
					<button type="button" class="dc-chip" data-port-preset="4242" data-host="127.0.0.1">ST-Link / Custom :4242</button>
				</div>
				<div class="dc-grid-2">
					<div class="dc-field">
						<label for="remoteHost">${escapeHtml(zh ? '目标主机地址 (Host / IP)' : 'Target Host / IP')}</label>
						<input type="text" id="remoteHost" placeholder="127.0.0.1" spellcheck="false">
					</div>
					<div class="dc-field">
						<label for="remotePort">${escapeHtml(zh ? '自定义调试端口 (Port, 1~65535)' : 'Custom Debug Port (1-65535)')}</label>
						<input type="number" id="remotePort" min="1" max="65535" value="1234">
					</div>
				</div>
				<label class="dc-check"><input type="checkbox" id="remoteBuild"><span>${escapeHtml(zh ? '连接调试前自动编译工程生成最新 Firmware.elf' : 'Build project before attaching')}</span></label>
				<div class="dc-hint-box" id="remoteHint">${escapeHtml(zh ? '示例：使用外部 QEMU 调试时，请先在终端运行 qemu-system-riscv32 -machine virt -bios none -nographic -s -S -kernel Build/Debug/Firmware.elf，然后点击“保存并启动调试”。' : 'Tip: For external QEMU, run qemu-system-riscv32 -machine virt -bios none -nographic -s -S -kernel Build/Debug/Firmware.elf, then click Save & Start Debug.')}</div>
			</section>

			<!-- Custom External Server Panel -->
			<section class="dc-card dc-mode-section" id="sectionCustomServer">
				<h2>${escapeHtml(zh ? '外部 GDB Server 启动命令（不内置 QEMU/OpenOCD，由用户指定路径）' : 'External GDB Server Command (User-supplied Executable)')}</h2>
				<div class="dc-presets">
					<span class="dc-preset-label">${escapeHtml(zh ? '填充参数模板：' : 'Arg Templates:')}</span>
					<button type="button" class="dc-chip" id="tplQemuBtn">QEMU virt (-s -S)</button>
					<button type="button" class="dc-chip" id="tplOpenocdBtn">OpenOCD (:3333)</button>
				</div>
				<div class="dc-field">
					<label for="serverExe">${escapeHtml(zh ? 'GDB Server 可执行文件路径' : 'GDB Server Executable Path')}</label>
					<div class="dc-inline">
						<input type="text" id="serverExe" placeholder="e.g. C:/Program Files/qemu/qemu-system-riscv32.exe" spellcheck="false">
						<button type="button" class="dc-btn" data-browse="serverExecutable">${escapeHtml(zh ? '浏览…' : 'Browse...')}</button>
					</div>
				</div>
				<div class="dc-field">
					<label for="serverArgs">${escapeHtml(zh ? '启动参数（每行一个参数，支持 \${program} / \${buildDir} / \${projectRoot} / \${host} / \${port}）' : 'Arguments (one per line; supports \${program}, \${buildDir}, \${projectRoot}, \${host}, \${port})')}</label>
					<textarea id="serverArgs" rows="4" spellcheck="false"></textarea>
				</div>
				<div class="dc-field">
					<label for="serverReadyPattern">${escapeHtml(zh ? '就绪日志匹配正则（可选，留空自动轮询 TCP 端口）' : 'Ready Regex (optional; polls TCP port if blank)')}</label>
					<input type="text" id="serverReadyPattern" placeholder="" spellcheck="false">
				</div>
			</section>

			<!-- Advanced Common Options -->
			<section class="dc-card">
				<h2>${escapeHtml(zh ? '高级调试选项（可选）' : 'Advanced Debug Options (Optional)')}</h2>
				<div class="dc-grid-2">
					<div class="dc-field">
						<label for="advProgram">${escapeHtml(zh ? 'ELF 固件路径覆盖（留空使用 Build/.../Firmware.elf）' : 'ELF Program Override (default: Build/.../Firmware.elf)')}</label>
						<div class="dc-inline">
							<input type="text" id="advProgram" placeholder="Build/Debug/Firmware.elf" spellcheck="false">
							<button type="button" class="dc-btn" data-browse="program">${escapeHtml(zh ? '浏览…' : 'Browse...')}</button>
						</div>
					</div>
					<div class="dc-field">
						<label for="advGdbPath">${escapeHtml(zh ? 'GDB 可执行文件覆盖（留空自动使用工程工具链 GDB）' : 'GDB Path Override (default: project toolchain GDB)')}</label>
						<div class="dc-inline">
							<input type="text" id="advGdbPath" placeholder="" spellcheck="false">
							<button type="button" class="dc-btn" data-browse="gdbPath">${escapeHtml(zh ? '浏览…' : 'Browse...')}</button>
						</div>
					</div>
				</div>
				<div class="dc-field">
					<label for="advInitCommands">${escapeHtml(zh ? 'GDB 附加初始化命令（每行一条 -ex 命令，可选）' : 'Extra GDB Init Commands (one -ex command per line, optional)')}</label>
					<textarea id="advInitCommands" rows="2" placeholder="set pagination off" spellcheck="false"></textarea>
				</div>
			</section>
		</main>
	</div>

	<footer class="dc-footer">
		<div id="statusMsg" class="dc-status" role="status"></div>
		<div class="dc-footer-actions">
			<button type="button" class="dc-btn" id="setActiveBtn">${escapeHtml(zh ? '设为活动配置' : 'Set as Active')}</button>
			<button type="button" class="dc-btn" id="saveBtn">${escapeHtml(zh ? '保存配置' : 'Save')}</button>
			<button type="button" class="dc-btn dc-btn-primary" id="saveAndDebugBtn">${escapeHtml(zh ? '保存并启动调试' : 'Save & Start Debug')}</button>
		</div>
	</footer>

	<script nonce="${nonce}">
		window.__RV_DEBUG_CONFIG_DATA__ = ${serializeForScript({ isZh: zh, ...state })};
	</script>
	<script nonce="${nonce}" src="${resource('debugConfig.js')}"></script>
</body>
</html>`;
	}

	dispose(): void {
		for (const panel of this.panels.values()) { panel.dispose(); }
		this.panels.clear();
	}
}
