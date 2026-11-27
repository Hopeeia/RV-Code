/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';

const execFileAsync = promisify(execFile);

interface DapInstruction {
	address: string;
	instructionBytes?: string;
	instruction: string;
	symbol?: string;
	location?: { name?: string; path?: string };
	line?: number;
}

interface DapStackFrame {
	id: number;
	name?: string;
	instructionPointerReference?: string;
}

interface SourceBanner {
	file: string;
	fullPath: string;
	line: number;
	text: string;
}

export interface DisassemblyRow {
	address: string;
	normalizedAddress: string;
	bytes: string;
	mnemonic: string;
	operands: string;
	symbol?: string;
	source?: SourceBanner;
	isCurrentPc: boolean;
	isFramePc: boolean;
	hasBreakpoint: boolean;
}

const FULL_ELF_RENDER_THRESHOLD = 1600;
const ELF_SLICE_BEFORE = 160;
const ELF_SLICE_AFTER = 320;
const DAP_FORWARD_COUNT = 200;
const EDGE_MARGIN_TOP = 12;
const EDGE_MARGIN_BOTTOM = 20;

function normalizeAddress(value: string | undefined): string {
	if (!value) { return ''; }
	const trimmed = value.trim();
	try {
		return '0x' + BigInt(trimmed).toString(16);
	} catch {
		return trimmed.toLowerCase();
	}
}

function formatAddress(value: string): string {
	try {
		return '0x' + BigInt(value.trim()).toString(16).padStart(8, '0');
	} catch {
		return value.trim();
	}
}

function splitInstruction(raw: string): { mnemonic: string; operands: string } {
	const cleaned = raw.trim().replace(/\s+/g, ' ');
	const space = cleaned.indexOf(' ');
	if (space === -1) { return { mnemonic: cleaned, operands: '' }; }
	return { mnemonic: cleaned.slice(0, space), operands: cleaned.slice(space + 1).trim() };
}

/**
 * Parses `riscv-*-objdump -d -l` output into Keil-style disassembly rows with exact
 * section-aligned instructions, symbols, and DWARF source lines.
 */
export function parseObjdumpOutput(
	stdout: string,
	readSourceLine: (filePath: string, lineNumber: number) => string | undefined,
	breakpoints: ReadonlySet<string> = new Set()
): DisassemblyRow[] {
	const rows: DisassemblyRow[] = [];
	const lines = stdout.split(/\r?\n/);
	let currentSymbol = '';
	let pendingSource: { path: string; line: number } | undefined;
	let lastAttachedSourceKey = '';

	const symbolRe = /^[0-9a-fA-F]+\s+<([^>]+)>:\s*$/;
	const sourceRe = /^((?:[A-Za-z]:)?[^:\r\n]+):(\d+)(?:\s+\(discriminator \d+\))?\s*$/;
	const instRe = /^\s*([0-9a-fA-F]+):\s+([0-9a-fA-F]+(?:\s+[0-9a-fA-F]+)*)\s+(.+?)\s*$/;

	for (const rawLine of lines) {
		if (!rawLine || rawLine.startsWith('Disassembly of section ')) { continue; }
		const symMatch = symbolRe.exec(rawLine);
		if (symMatch) {
			currentSymbol = symMatch[1];
			continue;
		}
		const instMatch = instRe.exec(rawLine);
		if (instMatch) {
			const hexAddr = '0x' + instMatch[1];
			const normalized = normalizeAddress(hexAddr);
			const bytes = instMatch[2].trim();
			const rawInst = instMatch[3].trim();
			const { mnemonic, operands } = splitInstruction(rawInst);
			let source: SourceBanner | undefined;
			if (pendingSource) {
				const key = `${pendingSource.path}:${pendingSource.line}`;
				if (key !== lastAttachedSourceKey) {
					lastAttachedSourceKey = key;
					const text = readSourceLine(pendingSource.path, pendingSource.line);
					if (text !== undefined) {
						source = {
							file: path.basename(pendingSource.path),
							fullPath: pendingSource.path,
							line: pendingSource.line,
							text: text.trimEnd()
						};
					}
				}
				pendingSource = undefined;
			}
			rows.push({
				address: formatAddress(hexAddr),
				normalizedAddress: normalized,
				bytes,
				mnemonic,
				operands,
				symbol: currentSymbol || undefined,
				source,
				isCurrentPc: false,
				isFramePc: false,
				hasBreakpoint: breakpoints.has(normalized)
			});
			continue;
		}
		const srcMatch = sourceRe.exec(rawLine);
		if (srcMatch) {
			const filePath = srcMatch[1].trim();
			const lineNum = Number(srcMatch[2]);
			if (filePath && Number.isInteger(lineNum) && lineNum > 0) {
				pendingSource = { path: filePath, line: lineNum };
			}
		}
	}
	return rows;
}

export class DisassemblyView implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined;
	private readonly disposables: vscode.Disposable[] = [];
	private activeSession: vscode.DebugSession | undefined;
	private activeThreadId: number | undefined;
	private activeFrameId: number | undefined;
	private topPc = '';
	private framePc = '';
	private frameName = '';
	private running = false;
	private mixedMode = true;
	private refreshSeq = 0;
	private stopEpoch = 0;
	private lastRefreshedKey = '';

	/** Full ELF disassembly cache (loaded once per debug session via objdump, Keil-style). */
	private elfRows: DisassemblyRow[] = [];
	private readonly elfAddrIndex = new Map<string, number>();
	private elfLoadedForSessionId = '';
	private elfSliceStart = 0;
	private elfSliceEnd = 0;
	private usingElfSource = false;

	/** Currently rendered rows in webview (either full ELF, a slice of ELF, or DAP fallback). */
	private rows: DisassemblyRow[] = [];
	private readonly addrIndex = new Map<string, number>();
	private readonly breakpoints = new Set<string>();
	private readonly sourceCache = new Map<string, string[] | null>();
	private statusText = '等待调试会话启动…';
	private lastError = '';

	constructor(private readonly extensionUri: vscode.Uri) {
		this.disposables.push(
			vscode.debug.onDidStartDebugSession(session => {
				if (session.type !== 'rvcode-hardware') { return; }
				this.activeSession = session;
				this.activeThreadId = undefined;
				this.activeFrameId = undefined;
				this.topPc = '';
				this.framePc = '';
				this.frameName = '';
				this.running = true;
				this.stopEpoch++;
				this.lastRefreshedKey = '';
				this.elfRows = [];
				this.elfAddrIndex.clear();
				this.elfLoadedForSessionId = '';
				this.elfSliceStart = 0;
				this.elfSliceEnd = 0;
				this.usingElfSource = false;
				this.rows = [];
				this.addrIndex.clear();
				this.breakpoints.clear();
				this.sourceCache.clear();
				this.lastError = '';
				this.statusText = '正在连接调试目标…';
				this.open(true);
				this.postFullRows(false);
				// Preload full static ELF disassembly in background (Keil-style)
				void this.ensureElfLoaded(session, false);
			}),
			vscode.debug.onDidTerminateDebugSession(session => {
				if (session !== this.activeSession) { return; }
				this.activeSession = undefined;
				this.activeThreadId = undefined;
				this.activeFrameId = undefined;
				this.running = false;
				this.stopEpoch++;
				this.lastRefreshedKey = '';
				this.statusText = '调试会话已结束';
				this.postStatusOnly();
			}),
			vscode.debug.onDidChangeActiveStackItem(item => {
				if (!item || item.session.type !== 'rvcode-hardware') { return; }
				this.activeSession = item.session;
				this.activeThreadId = item.threadId;
				const frameId = 'frameId' in item ? item.frameId : undefined;
				const dedupKey = `${item.session.id}:${this.stopEpoch}:${item.threadId}:${frameId ?? ''}`;
				if (dedupKey === this.lastRefreshedKey) { return; }
				if (frameId !== undefined && frameId === this.activeFrameId && `${item.session.id}:${this.stopEpoch}:${item.threadId}:` === this.lastRefreshedKey) {
					this.lastRefreshedKey = dedupKey;
					return;
				}
				void this.refreshFromSession(item.session, item.threadId, frameId, false);
			})
		);
	}

	open(preserveFocus = false): void {
		if (this.panel) {
			this.panel.reveal(vscode.ViewColumn.Beside, preserveFocus);
			this.postFullRows(true);
			return;
		}
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		const panel = vscode.window.createWebviewPanel(
			'rvcode.disassembly',
			'反汇编 (Disassembly)',
			{ viewColumn: vscode.ViewColumn.Beside, preserveFocus },
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] }
		);
		this.panel = panel;
		const nonce = randomBytes(16).toString('hex');
		const resource = (name: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, name));
		panel.webview.html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}'">
	<link rel="stylesheet" href="${resource('disassembly.css')}">
</head>
<body>
	<header class="asm-header">
		<div class="asm-status-group">
			<span class="asm-state-pill" id="statePill">
				<span class="asm-dot"></span>
				<span id="stateText">未在调试</span>
			</span>
			<span class="asm-pc-badge" id="pcBadge" hidden></span>
			<span class="asm-func-badge" id="funcBadge" hidden></span>
		</div>
		<div class="asm-actions">
			<button type="button" id="stepIn" class="asm-btn" title="单步进入一条汇编指令 (F11)" disabled>单步指令</button>
			<button type="button" id="stepOver" class="asm-btn" title="单步跳过一条汇编指令 (F10)" disabled>步过指令</button>
			<button type="button" id="toggleMixed" class="asm-btn active" title="切换 Keil 风格 C 源码与汇编混合显示">混合源码</button>
			<button type="button" id="focusPc" class="asm-btn" title="定位到当前 PC 所在指令" disabled>定位 PC</button>
			<button type="button" id="refresh" class="asm-btn" title="强制重新加载反汇编" disabled>刷新</button>
		</div>
	</header>
	<div id="errorBanner" class="asm-error" hidden></div>
	<div class="asm-table-head">
		<span class="col-marker">BP/PC</span>
		<span class="col-addr">地址</span>
		<span class="col-bytes">机器码</span>
		<span class="col-inst">RISC-V 反汇编</span>
	</div>
	<main id="list" class="asm-list" role="region" aria-label="反汇编视图"></main>
	<script nonce="${nonce}" src="${resource('disassembly.js')}"></script>
</body>
</html>`;
		const messageListener = panel.webview.onDidReceiveMessage((message: {
			type?: string;
			address?: string;
			direction?: 'up' | 'down';
			file?: string;
			line?: number;
		}) => {
			void this.handleWebviewMessage(message);
		});
		panel.onDidDispose(() => {
			messageListener.dispose();
			if (this.panel === panel) {
				this.panel = undefined;
			}
		});
		this.postFullRows(true);
	}

	onDebugStopped(session: vscode.DebugSession, threadId?: number): void {
		this.activeSession = session;
		this.activeThreadId = threadId ?? this.activeThreadId;
		this.running = false;
		this.lastError = '';
		this.stopEpoch++;
		if (!this.panel) {
			this.open(true);
		}
		void this.refreshFromSession(session, this.activeThreadId, undefined, false);
	}

	onDebugContinued(session: vscode.DebugSession): void {
		if (session !== this.activeSession) { return; }
		this.running = true;
		this.statusText = '目标运行中…';
		this.postStatusOnly();
	}

	private async ensureElfLoaded(session: vscode.DebugSession, force: boolean): Promise<boolean> {
		if (!force && this.elfLoadedForSessionId === session.id && this.elfRows.length > 0) {
			return true;
		}
		const program = typeof session.configuration.program === 'string' ? session.configuration.program : '';
		const objdump = typeof session.configuration.rvObjdump === 'string' ? session.configuration.rvObjdump : '';
		if (!program || !objdump || !fs.existsSync(program) || !fs.existsSync(objdump)) {
			return false;
		}
		try {
			const { stdout } = await execFileAsync(objdump, ['-d', '-l', program], {
				encoding: 'utf8',
				windowsHide: true,
				timeout: 15_000,
				maxBuffer: 32 * 1024 * 1024
			});
			const parsed = parseObjdumpOutput(stdout, (file, line) => this.readSourceLine(file, line), this.breakpoints);
			if (parsed.length === 0) { return false; }
			this.elfRows = parsed;
			this.elfAddrIndex.clear();
			for (let i = 0; i < parsed.length; i++) {
				this.elfAddrIndex.set(parsed[i].normalizedAddress, i);
			}
			this.elfLoadedForSessionId = session.id;
			return true;
		} catch {
			return false;
		}
	}

	private async handleWebviewMessage(message: {
		type?: string;
		address?: string;
		direction?: 'up' | 'down';
		file?: string;
		line?: number;
	}): Promise<void> {
		const session = this.activeSession;
		switch (message.type) {
			case 'ready':
				this.postFullRows(true);
				break;
			case 'refresh':
				if (session) {
					await this.refreshFromSession(session, this.activeThreadId, this.activeFrameId, true);
				}
				break;
			case 'toggleMixed':
				this.mixedMode = !this.mixedMode;
				this.postFullRows(true);
				break;
			case 'stepIn':
				if (session && this.activeThreadId !== undefined) {
					await session.customRequest('stepIn', { threadId: this.activeThreadId, granularity: 'instruction' });
				}
				break;
			case 'stepOver':
				if (session && this.activeThreadId !== undefined) {
					await session.customRequest('next', { threadId: this.activeThreadId, granularity: 'instruction' });
				}
				break;
			case 'toggleBreakpoint':
				if (session && message.address) {
					await this.toggleInstructionBreakpoint(session, message.address);
				}
				break;
			case 'loadMore':
				if (session && !this.running && message.direction && this.rows.length > 0) {
					await this.loadAdjacent(session, message.direction);
				}
				break;
			case 'openSource':
				if (message.file && typeof message.line === 'number') {
					try {
						const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(message.file));
						const pos = new vscode.Position(Math.max(0, message.line - 1), 0);
						await vscode.window.showTextDocument(doc, {
							viewColumn: vscode.ViewColumn.One,
							selection: new vscode.Range(pos, pos),
							preserveFocus: false
						});
					} catch { /* ignore unreadable source */ }
				}
				break;
		}
	}

	private async toggleInstructionBreakpoint(session: vscode.DebugSession, rawAddress: string): Promise<void> {
		const norm = normalizeAddress(rawAddress);
		if (!norm) { return; }
		const existed = this.breakpoints.has(norm);
		if (existed) { this.breakpoints.delete(norm); }
		else { this.breakpoints.add(norm); }
		try {
			await session.customRequest('setInstructionBreakpoints', {
				breakpoints: [...this.breakpoints].map(instructionReference => ({ instructionReference }))
			});
			this.lastError = '';
		} catch (error) {
			if (existed) { this.breakpoints.add(norm); }
			else { this.breakpoints.delete(norm); }
			this.lastError = error instanceof Error ? error.message : String(error);
		}
		for (const row of this.rows) {
			row.hasBreakpoint = this.breakpoints.has(row.normalizedAddress);
		}
		this.postPcAndBreakpointsOnly(false);
	}

	private async loadAdjacent(session: vscode.DebugSession, direction: 'up' | 'down'): Promise<void> {
		if (this.usingElfSource && this.elfRows.length > 0) {
			if (direction === 'up') {
				if (this.elfSliceStart <= 0) { return; }
				this.elfSliceStart = Math.max(0, this.elfSliceStart - 160);
			} else {
				if (this.elfSliceEnd >= this.elfRows.length) { return; }
				this.elfSliceEnd = Math.min(this.elfRows.length, this.elfSliceEnd + 160);
			}
			this.rows = this.elfRows.slice(this.elfSliceStart, this.elfSliceEnd);
			this.rebuildIndex();
			this.syncPcFlags();
			this.postFullRows(false);
			return;
		}
		// DAP fallback: NEVER pass negative instructionOffset (GDB 16 DAP slices from the end on negative offsets!).
		if (direction === 'up') {
			return;
		}
		const seq = ++this.refreshSeq;
		try {
			const lastAddr = this.rows[this.rows.length - 1].normalizedAddress;
			const extra = await this.fetchInstructionsForward(session, lastAddr, 128);
			if (seq !== this.refreshSeq || !extra.length) { return; }
			const extraRows = this.buildRowsFromDap(extra);
			const existingSet = new Set(this.rows.map(r => r.normalizedAddress));
			const uniqueExtra = extraRows.filter(r => !existingSet.has(r.normalizedAddress));
			if (!uniqueExtra.length) { return; }
			this.rows = [...this.rows, ...uniqueExtra];
			this.rebuildIndex();
			this.syncPcFlags();
			this.postFullRows(false);
		} catch (error) {
			if (seq !== this.refreshSeq) { return; }
			this.lastError = error instanceof Error ? error.message : String(error);
			this.postStatusOnly();
		}
	}

	private async refreshFromSession(
		session: vscode.DebugSession,
		threadId?: number,
		preferredFrameId?: number,
		forceReload = false
	): Promise<void> {
		const seq = ++this.refreshSeq;
		const epochAtStart = this.stopEpoch;
		try {
			let resolvedThreadId = threadId;
			if (resolvedThreadId === undefined) {
				const threadsRes = await session.customRequest('threads') as { threads?: { id: number }[] };
				resolvedThreadId = threadsRes?.threads?.[0]?.id;
			}
			if (seq !== this.refreshSeq || resolvedThreadId === undefined) { return; }
			this.activeThreadId = resolvedThreadId;

			const stackRes = await session.customRequest('stackTrace', {
				threadId: resolvedThreadId,
				startFrame: 0,
				levels: 10
			}) as { stackFrames?: DapStackFrame[] };
			if (seq !== this.refreshSeq) { return; }

			const frames = stackRes?.stackFrames ?? [];
			const topFrame = frames[0];
			const activeFrame = (preferredFrameId !== undefined ? frames.find(f => f.id === preferredFrameId) : undefined) ?? topFrame;
			const targetPc = activeFrame?.instructionPointerReference;
			if (!targetPc) {
				this.lastError = '当前栈帧未返回指令地址 (PC)。';
				this.postStatusOnly();
				return;
			}

			this.activeFrameId = activeFrame?.id;
			this.lastRefreshedKey = `${session.id}:${epochAtStart}:${resolvedThreadId}:${preferredFrameId ?? ''}`;
			this.topPc = normalizeAddress(topFrame?.instructionPointerReference);
			this.framePc = normalizeAddress(targetPc);
			this.frameName = activeFrame?.name ?? '';
			this.running = false;
			this.lastError = '';
			this.statusText = '已暂停';

			// Fast path: if PC is already rendered inside the current view with safe margin (or full ELF is rendered),
			// do ZERO RPC disassemble and ZERO DOM rebuild — just glide the ▶ arrow!
			const renderedIdx = this.addrIndex.get(this.framePc);
			const isFullElfRendered = this.usingElfSource && this.elfSliceStart === 0 && this.elfSliceEnd === this.elfRows.length;
			const inRenderedSafeZone = renderedIdx !== undefined
				&& this.rows.length > 0
				&& (isFullElfRendered || (
					(renderedIdx >= EDGE_MARGIN_TOP || this.elfSliceStart === 0)
					&& (renderedIdx <= this.rows.length - 1 - EDGE_MARGIN_BOTTOM || (this.usingElfSource && this.elfSliceEnd === this.elfRows.length))
				));

			if (!forceReload && inRenderedSafeZone) {
				this.syncPcFlags();
				this.postPcAndBreakpointsOnly(true);
				return;
			}

			// Primary Keil-style path: static ELF disassembly via objdump (exact alignment, symbols, mixed C source, no unimp .bss).
			const hasElf = await this.ensureElfLoaded(session, forceReload);
			if (seq !== this.refreshSeq) { return; }
			const elfIdx = hasElf ? this.elfAddrIndex.get(this.framePc) : undefined;
			if (elfIdx !== undefined) {
				this.usingElfSource = true;
				if (this.elfRows.length <= FULL_ELF_RENDER_THRESHOLD) {
					this.elfSliceStart = 0;
					this.elfSliceEnd = this.elfRows.length;
				} else {
					this.elfSliceStart = Math.max(0, elfIdx - ELF_SLICE_BEFORE);
					this.elfSliceEnd = Math.min(this.elfRows.length, elfIdx + ELF_SLICE_AFTER);
				}
				this.rows = this.elfRows.slice(this.elfSliceStart, this.elfSliceEnd);
				this.rebuildIndex();
				this.syncPcFlags();
				this.postFullRows(true);
				return;
			}

			// Fallback path (e.g. Boot ROM 0x00001000 or RAM code not in ELF):
			// Always use instructionOffset: 0 to avoid GDB 16 DAP negative-offset slice bug!
			this.usingElfSource = false;
			const instructions = await this.fetchInstructionsForward(session, targetPc, DAP_FORWARD_COUNT);
			if (seq !== this.refreshSeq) { return; }

			this.rows = this.buildRowsFromDap(instructions);
			this.rebuildIndex();
			this.syncPcFlags();
			this.postFullRows(true);
		} catch (error) {
			if (seq !== this.refreshSeq) { return; }
			this.lastError = error instanceof Error ? error.message : String(error);
			this.postStatusOnly();
		}
	}

	private readSourceLine(filePath: string, lineNumber: number): string | undefined {
		if (!filePath || lineNumber < 1) { return undefined; }
		let lines = this.sourceCache.get(filePath);
		if (lines === undefined) {
			try {
				lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
			} catch {
				lines = null;
			}
			this.sourceCache.set(filePath, lines);
		}
		if (!lines || lineNumber > lines.length) { return undefined; }
		return lines[lineNumber - 1];
	}

	private buildRowsFromDap(instructions: DapInstruction[]): DisassemblyRow[] {
		let lastSourceKey = '';
		return instructions.map(inst => {
			const normalized = normalizeAddress(inst.address);
			const { mnemonic, operands } = splitInstruction(inst.instruction);
			let source: SourceBanner | undefined;
			const srcPath = inst.location?.path;
			const srcLine = inst.line;
			if (srcPath && typeof srcLine === 'number' && srcLine > 0) {
				const key = `${srcPath}:${srcLine}`;
				if (key !== lastSourceKey) {
					lastSourceKey = key;
					const text = this.readSourceLine(srcPath, srcLine);
					if (text !== undefined) {
						source = {
							file: inst.location?.name || path.basename(srcPath),
							fullPath: srcPath,
							line: srcLine,
							text: text.trimEnd()
						};
					}
				}
			}
			return {
				address: formatAddress(inst.address),
				normalizedAddress: normalized,
				bytes: (inst.instructionBytes ?? '').trim(),
				mnemonic,
				operands,
				symbol: inst.symbol,
				source,
				isCurrentPc: false,
				isFramePc: false,
				hasBreakpoint: this.breakpoints.has(normalized)
			};
		});
	}

	private rebuildIndex(): void {
		this.addrIndex.clear();
		for (let i = 0; i < this.rows.length; i++) {
			this.addrIndex.set(this.rows[i].normalizedAddress, i);
		}
	}

	private syncPcFlags(): void {
		for (const row of this.rows) {
			row.isCurrentPc = Boolean(this.topPc && row.normalizedAddress === this.topPc);
			row.isFramePc = Boolean(this.framePc && row.normalizedAddress === this.framePc);
			row.hasBreakpoint = this.breakpoints.has(row.normalizedAddress);
		}
	}

	/**
	 * Queries GDB DAP disassemble strictly forward (instructionOffset: 0).
	 * GDB 16's DAP implementation mis-slices negative instructionOffset values from the tail of the buffer.
	 */
	private async fetchInstructionsForward(
		session: vscode.DebugSession,
		memoryReference: string,
		instructionCount: number
	): Promise<DapInstruction[]> {
		const res = await session.customRequest('disassemble', {
			memoryReference,
			offset: 0,
			instructionOffset: 0,
			instructionCount,
			resolveSymbols: true
		}) as { instructions?: DapInstruction[] };
		return (res?.instructions ?? []).filter(item => Boolean(item.address && item.instruction));
	}

	private headerPayload() {
		const active = Boolean(this.activeSession);
		const paused = active && !this.running && this.activeThreadId !== undefined;
		return {
			active,
			running: this.running,
			paused,
			mixedMode: this.mixedMode,
			statusText: this.statusText,
			pc: this.framePc ? formatAddress(this.framePc) : '',
			topPc: this.topPc,
			framePc: this.framePc,
			frameName: this.frameName,
			error: this.lastError
		};
	}

	private postStatusOnly(): void {
		if (!this.panel) { return; }
		void this.panel.webview.postMessage({
			type: 'status',
			...this.headerPayload()
		});
	}

	private postPcAndBreakpointsOnly(ensureVisible: boolean): void {
		if (!this.panel) { return; }
		void this.panel.webview.postMessage({
			type: 'pcUpdate',
			...this.headerPayload(),
			breakpoints: [...this.breakpoints],
			ensureVisible
		});
	}

	private postFullRows(centerOnPc: boolean): void {
		if (!this.panel) { return; }
		const hasMoreUp = this.usingElfSource && this.elfSliceStart > 0;
		const hasMoreDown = this.usingElfSource
			? this.elfSliceEnd < this.elfRows.length
			: this.rows.length > 0;
		void this.panel.webview.postMessage({
			type: 'rows',
			...this.headerPayload(),
			rows: this.rows,
			centerOnPc,
			hasMoreUp,
			hasMoreDown
		});
	}

	dispose(): void {
		this.panel?.dispose();
		for (const item of this.disposables) { item.dispose(); }
	}
}
