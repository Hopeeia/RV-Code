/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { MCU_CATALOG, McuCatalogEntry } from './mcuCatalog';

export interface DiscoveredToolchain {
	label: string;
	root: string;
	prefix: string;
	description: string;
	bundled?: boolean;
}

export interface NewProjectCreationRequest {
	projectName: string;
	targetFolder: string;
	mcuId: string;
	isBlank: boolean;
	toolchainRoot: string;
	toolchainPrefix: string;
}

export interface ToolchainValidationResult {
	valid: boolean;
	prefix: string;
	compiler: string;
	message: string;
}

export function validateToolchainRoot(rootDir: string, explicitPrefix = '', isZh = true): ToolchainValidationResult {
	const trimmed = rootDir.trim();
	if (!trimmed) {
		return {
			valid: false,
			prefix: '',
			compiler: '',
			message: isZh ? '请选择或指定 RISC-V GCC 工具链目录（不设置默认工具链）' : 'Please select or browse a RISC-V GCC toolchain directory (no default is pre-filled).'
		};
	}
	const resolved = path.resolve(trimmed);
	const binDir = fs.existsSync(path.join(resolved, 'bin')) && fs.statSync(path.join(resolved, 'bin')).isDirectory()
		? path.join(resolved, 'bin')
		: resolved;
	if (!fs.existsSync(binDir) || !fs.statSync(binDir).isDirectory()) {
		return {
			valid: false,
			prefix: '',
			compiler: '',
			message: isZh ? `目录不存在：${resolved}` : `Directory does not exist: ${resolved}`
		};
	}
	const prefix = explicitPrefix.trim();
	const exeSuffix = process.platform === 'win32' ? '.exe' : '';
	if (prefix) {
		const gccPath = path.join(binDir, `${prefix}gcc${exeSuffix}`);
		if (fs.existsSync(gccPath)) {
			return {
				valid: true,
				prefix,
				compiler: path.basename(gccPath),
				message: isZh ? `已就绪：${path.basename(gccPath)}` : `Ready: ${path.basename(gccPath)}`
			};
		}
		return {
			valid: false,
			prefix,
			compiler: '',
			message: isZh ? `未找到 ${prefix}gcc${exeSuffix}` : `Could not find ${prefix}gcc${exeSuffix}`
		};
	}
	try {
		const entries = fs.readdirSync(binDir);
		const matches = entries
			.map(name => /^(.+riscv.+-)gcc(?:\.exe)?$/i.exec(name))
			.filter((m): m is RegExpExecArray => Boolean(m));
		if (matches.length === 1) {
			return {
				valid: true,
				prefix: matches[0][1],
				compiler: matches[0][0],
				message: isZh ? `已识别工具链：${matches[0][0]}` : `Detected toolchain: ${matches[0][0]}`
			};
		}
		if (matches.length > 1) {
			return {
				valid: false,
				prefix: '',
				compiler: '',
				message: isZh ? '目录中包含多个 RISC-V GCC，请填写明确的工具链前缀。' : 'Multiple RISC-V GCC binaries found; please enter an explicit prefix.'
			};
		}
	} catch {
		// fall through
	}
	return {
		valid: false,
		prefix: '',
		compiler: '',
		message: isZh ? `未在 ${binDir} 中检测到 RISC-V GCC 编译器` : `No RISC-V GCC compiler found in ${binDir}`
	};
}

function escapeHtml(value: string): string {
	const entities: Record<number, string> = { 38: '&amp;', 60: '&lt;', 62: '&gt;', 34: '&quot;', 39: '&#39;' };
	return value.replace(/[&<>"']/g, ch => entities[ch.charCodeAt(0)]);
}

function serializeForScript(value: unknown): string {
	return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export class NewProjectView implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined;

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly getToolchains: () => DiscoveredToolchain[],
		private readonly isZh: () => boolean,
		private readonly onCreate: (request: NewProjectCreationRequest) => Promise<void>
	) { }

	async open(): Promise<void> {
		if (this.panel) {
			this.panel.reveal(undefined, false);
			this.postInit();
			return;
		}
		const zh = this.isZh();
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		const panel = vscode.window.createWebviewPanel(
			'rvcode.newProject',
			zh ? '新建 RISC-V 工程' : 'New RISC-V Project',
			{ viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] }
		);
		this.panel = panel;
		panel.iconPath = vscode.Uri.joinPath(media, 'rv-code-icon.png');
		panel.webview.html = this.buildHtml(panel.webview, media, zh);

		const listener = panel.webview.onDidReceiveMessage(async (message: {
			type?: string;
			root?: string;
			prefix?: string;
			payload?: NewProjectCreationRequest;
		}) => {
			if (!this.panel || this.panel !== panel) { return; }
			try {
				switch (message.type) {
					case 'ready':
						this.postInit();
						break;
					case 'browseFolder': {
						const picked = (await vscode.window.showOpenDialog({
							canSelectFiles: false,
							canSelectFolders: true,
							canSelectMany: false,
							openLabel: zh ? '选择工程保存目录' : 'Select Project Destination Folder',
							title: zh ? '选择新工程保存目录' : 'Select Destination Folder for New Project'
						}))?.[0];
						if (picked) {
							const raw = path.basename(picked.fsPath).replace(/[^A-Za-z0-9_-]/g, '_');
							const suggestedName = raw ? (/^[A-Za-z_]/.test(raw) ? raw : `Project_${raw}`) : '';
							void panel.webview.postMessage({ type: 'folderSelected', folder: picked.fsPath, suggestedName });
						}
						break;
					}
					case 'browseToolchain': {
						const picked = (await vscode.window.showOpenDialog({
							canSelectFiles: false,
							canSelectFolders: true,
							canSelectMany: false,
							openLabel: zh ? '选择工具链目录' : 'Select Toolchain Directory',
							title: zh ? '选择 RISC-V GCC 根目录或 bin 目录' : 'Select RISC-V GCC Root or bin Directory'
						}))?.[0];
						if (picked) {
							const normalized = picked.fsPath.replaceAll('\\', '/');
							const validation = validateToolchainRoot(normalized, '', this.isZh());
							void panel.webview.postMessage({
								type: 'toolchainSelected',
								root: normalized,
								prefix: validation.prefix,
								validation
							});
						}
						break;
					}
					case 'validateToolchain': {
						const validation = validateToolchainRoot(message.root ?? '', message.prefix ?? '', this.isZh());
						void panel.webview.postMessage({ type: 'toolchainValidation', validation });
						break;
					}
					case 'cancel':
						panel.dispose();
						break;
					case 'create': {
						const req = message.payload;
						if (!req) { return; }
						const validation = validateToolchainRoot(req.toolchainRoot, req.toolchainPrefix, this.isZh());
						if (!validation.valid) {
							void panel.webview.postMessage({ type: 'createError', message: validation.message });
							return;
						}
						await this.onCreate({
							...req,
							toolchainRoot: req.toolchainRoot.trim().replaceAll('\\', '/'),
							toolchainPrefix: req.toolchainPrefix.trim() || validation.prefix
						});
						panel.dispose();
						break;
					}
				}
			} catch (error) {
				void panel.webview.postMessage({
					type: 'createError',
					message: error instanceof Error ? error.message : String(error)
				});
			}
		});

		panel.onDidDispose(() => {
			listener.dispose();
			if (this.panel === panel) {
				this.panel = undefined;
			}
		});

		// Pop out into a dedicated independent OS window.
		try {
			await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
		} catch {
			// Fallback to active editor group if auxiliary windows are unsupported.
		}
	}

	private postInit(): void {
		if (!this.panel) { return; }
		const toolchains = this.getToolchains();
		void this.panel.webview.postMessage({
			type: 'init',
			isZh: this.isZh(),
			toolchains
		});
	}

	private buildHtml(webview: vscode.Webview, media: vscode.Uri, zh: boolean): string {
		const nonce = randomBytes(16).toString('hex');
		const resource = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
		const catalogData = MCU_CATALOG.map((m: McuCatalogEntry) => ({
			id: m.id,
			vendor: m.vendor,
			family: m.family,
			series: m.series,
			isQemuVirt: Boolean(m.isQemuVirt),
			core: m.core,
			packageName: m.packageName,
			arch: m.arch,
			abi: m.abi,
			flashKB: m.flashKB,
			ramKB: m.ramKB,
			hasSdk: Boolean(m.templateZip && fs.existsSync(m.templateZip)),
			description: m.description
		}));
		const toolchains = this.getToolchains();
		return `<!DOCTYPE html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width,initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
	<link rel="stylesheet" href="${resource('newProject.css')}">
</head>
<body>
	<header class="np-header">
		<div class="np-header-title">
			<h1>${escapeHtml(zh ? '新建 RISC-V 工程' : 'New RISC-V Project')}</h1>
			<p>${escapeHtml(zh ? '请在此独立配置窗口中选择目标 MCU / 开发板并明确指定 RISC-V GCC 工具链。' : 'Configure target MCU / board and explicitly select a RISC-V GCC toolchain in this standalone window.')}</p>
		</div>
	</header>

	<main class="np-body">
		<section class="np-card">
			<h2>${escapeHtml(zh ? '1. 工程名称与位置' : '1. Project Name & Location')}</h2>
			<div class="np-grid-2">
				<div class="np-field">
					<label for="projectName">${escapeHtml(zh ? '工程名称 *' : 'Project Name *')}</label>
					<input type="text" id="projectName" placeholder="e.g. FirmwareApp" spellcheck="false">
					<span class="np-hint">${escapeHtml(zh ? '以字母或下划线开头，仅支持字母、数字、下划线和连字符' : 'Start with a letter or underscore; letters, digits, _ or - only')}</span>
				</div>
				<div class="np-field">
					<label for="targetFolder">${escapeHtml(zh ? '工程保存目录 *' : 'Destination Folder *')}</label>
					<div class="np-inline">
						<input type="text" id="targetFolder" placeholder="${escapeHtml(zh ? '点击右侧按钮选择工程目录…' : 'Browse to select destination folder...')}" spellcheck="false">
						<button type="button" id="browseFolderBtn" class="np-btn">${escapeHtml(zh ? '浏览目录…' : 'Browse...')}</button>
					</div>
				</div>
			</div>
			<div class="np-field">
				<label>${escapeHtml(zh ? '工程模板' : 'Project Template')}</label>
				<div class="np-radio-row">
					<label class="np-radio"><input type="radio" name="projectMode" value="blank" checked><span>${escapeHtml(zh ? '空白工程（生成最小 main.c / startup.S / Link.ld）' : 'Blank Project (minimal main.c / startup.S / Link.ld)')}</span></label>
					<label class="np-radio"><input type="radio" name="projectMode" value="sdk"><span>${escapeHtml(zh ? '厂商 SDK 模板（若本机已安装对应 WCH SDK）' : 'Vendor SDK Template (if local WCH SDK is installed)')}</span></label>
				</div>
			</div>
		</section>

		<section class="np-card">
			<h2>${escapeHtml(zh ? '2. 目标 MCU / 开发板 *' : '2. Target MCU / Board *')}</h2>
			<div class="np-mcu-toolbar">
				<div class="np-tabs" id="familyTabs">
					<button type="button" class="np-tab active" data-family="ALL">${escapeHtml(zh ? '全部' : 'All')}</button>
					<button type="button" class="np-tab" data-family="QEMU">QEMU virt</button>
					<button type="button" class="np-tab" data-family="CH32X">WCH CH32X</button>
					<button type="button" class="np-tab" data-family="CH32V">WCH CH32V</button>
					<button type="button" class="np-tab" data-family="CH5">WCH CH5</button>
					<button type="button" class="np-tab" data-family="RV32">${escapeHtml(zh ? '标准 RV32' : 'Standard RV32')}</button>
				</div>
				<input type="text" id="mcuSearch" class="np-search" placeholder="${escapeHtml(zh ? '搜索 MCU / 开发板型号（如 QEMU-virt-rv32, CH32X035）…' : 'Search MCU / board (e.g. QEMU-virt-rv32, CH32X035)...')}" spellcheck="false">
			</div>
			<div class="np-mcu-split">
				<div class="np-mcu-list" id="mcuList" role="listbox" aria-label="MCU Catalog"></div>
				<div class="np-mcu-detail" id="mcuDetail"></div>
			</div>
		</section>

		<section class="np-card">
			<h2>${escapeHtml(zh ? '3. RISC-V GCC 编译工具链 *（不预填默认值）' : '3. RISC-V GCC Toolchain * (No Default Pre-filled)')}</h2>
			<div class="np-field">
				<label for="toolchainPreset">${escapeHtml(zh ? '可用工具链列表（请显式选择）' : 'Available Toolchains (Select Explicitly)')}</label>
				<select id="toolchainPreset"></select>
			</div>
			<div class="np-grid-2">
				<div class="np-field">
					<label for="toolchainRoot">${escapeHtml(zh ? '工具链根目录或 bin 目录 *' : 'Toolchain Root or bin Directory *')}</label>
					<div class="np-inline">
						<input type="text" id="toolchainRoot" value="" placeholder="${escapeHtml(zh ? '未选择工具链 — 请从上方选择或点击浏览…' : 'No toolchain selected — pick above or browse...')}" spellcheck="false">
						<button type="button" id="browseToolchainBtn" class="np-btn">${escapeHtml(zh ? '浏览目录…' : 'Browse...')}</button>
					</div>
				</div>
				<div class="np-field">
					<label for="toolchainPrefix">${escapeHtml(zh ? '工具链前缀（留空自动识别）' : 'Toolchain Prefix (Auto-detect if blank)')}</label>
					<input type="text" id="toolchainPrefix" value="" placeholder="e.g. riscv-none-elf-" spellcheck="false">
				</div>
			</div>
			<div id="toolchainStatus" class="np-status warn">${escapeHtml(zh ? '尚未选择工具链，请选择内置或本地 RISC-V GCC 工具链后创建工程。' : 'No toolchain selected yet. Please choose the bundled or local RISC-V GCC toolchain.')}</div>
		</section>
	</main>

	<footer class="np-footer">
		<div id="formError" class="np-error" role="alert"></div>
		<div class="np-footer-actions">
			<button type="button" id="cancelBtn" class="np-btn">${escapeHtml(zh ? '取消' : 'Cancel')}</button>
			<button type="button" id="createBtn" class="np-btn np-btn-primary">${escapeHtml(zh ? '创建工程' : 'Create Project')}</button>
		</div>
	</footer>

	<script nonce="${nonce}">
		window.__RV_NEW_PROJECT_DATA__ = ${serializeForScript({ isZh: zh, catalog: catalogData, toolchains })};
	</script>
	<script nonce="${nonce}" src="${resource('newProject.js')}"></script>
</body>
</html>`;
	}

	dispose(): void {
		this.panel?.dispose();
		this.panel = undefined;
	}
}
