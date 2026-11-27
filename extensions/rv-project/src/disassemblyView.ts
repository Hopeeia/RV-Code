/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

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

interface DisassemblyRow {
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

const WINDOW_BEFORE = 64;
const WINDOW_COUNT = 320;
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
				this.rows = [];
				this.addrIndex.clear();
				this.breakpoints.clear();
				this.sourceCache.clear();
				this.lastError = '';
				this.statusText = '正在连接调试目标…';
				this.open(true);
				this.postFullRows(false);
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
				// Deduplicate: if onDebugStopped already refreshed this exact stop & frame, skip redundant DAP RPC.
				const dedupKey = `${item.session.id}:${this.stopEpoch}:${item.threadId}:${frameId ?? ''}`;
				if (dedupKey === this.lastRefreshedKey) { return; }
				// When frameId matches the top frame we just rendered on stop, also skip redundant refresh.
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
			this.postFullRows(false);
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
			<button type="button" id="refresh" class="asm-btn" title="强制重新从目标读取反汇编" disabled>刷新</button>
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
		this.postFullRows(false);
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
		// Keil-style: only update header status/buttons while running; NEVER rebuild or clear the instruction list!
		this.postStatusOnly();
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
				this.postFullRows(false);
				break;
			case 'refresh':
				if (session) {
					await this.refreshFromSession(session, this.activeThreadId, this.activeFrameId, true);
				}
				break;
			case 'toggleMixed':
				this.mixedMode = !this.mixedMode;
				this.postFullRows(false);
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
			// Rollback if GDB rejects the instruction breakpoint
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
		const seq = ++this.refreshSeq;
		try {
			const anchor = direction === 'up' ? this.rows[0].normalizedAddress : this.rows[this.rows.length - 1].normalizedAddress;
			const offset = direction === 'up' ? -128 : 1;
			const count = 128;
			const extra = await this.fetchInstructions(session, anchor, offset, count);
			if (seq !== this.refreshSeq || !extra.length) { return; }
			const extraRows = this.buildRows(extra);
			const existingSet = new Set(this.rows.map(r => r.normalizedAddress));
			const uniqueExtra = extraRows.filter(r => !existingSet.has(r.normalizedAddress));
			if (!uniqueExtra.length) { return; }
			if (direction === 'up') {
				this.rows = [...uniqueExtra, ...this.rows];
			} else {
				this.rows = [...this.rows, ...uniqueExtra];
			}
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

			// Keil-style cache check: if targetPc is already inside our cached disassembly block
			// with comfortable top/bottom margin, DO NOT re-disassemble and DO NOT rebuild DOM!
			const cachedIdx = this.addrIndex.get(this.framePc);
			const cacheHit = !forceReload
				&& cachedIdx !== undefined
				&& this.rows.length > 0
				&& cachedIdx >= EDGE_MARGIN_TOP
				&& cachedIdx <= this.rows.length - 1 - EDGE_MARGIN_BOTTOM;

			if (cacheHit) {
				this.syncPcFlags();
				this.postPcAndBreakpointsOnly(true);
				return;
			}

			// Cache miss, jumped to new function, near buffer edge, or forced refresh: load a large 320-instruction block.
			const instructions = await this.fetchInstructions(session, targetPc, -WINDOW_BEFORE, WINDOW_COUNT);
			if (seq !== this.refreshSeq) { return; }

			this.rows = this.buildRows(instructions);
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

	private buildRows(instructions: DapInstruction[]): DisassemblyRow[] {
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

	private async fetchInstructions(
		session: vscode.DebugSession,
		memoryReference: string,
		instructionOffset: number,
		instructionCount: number
	): Promise<DapInstruction[]> {
		const res = await session.customRequest('disassemble', {
			memoryReference,
			offset: 0,
			instructionOffset,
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

	/** Lightweight header/status update (used on continued / error / terminate). Never touches instruction rows. */
	private postStatusOnly(): void {
		if (!this.panel) { return; }
		void this.panel.webview.postMessage({
			type: 'status',
			...this.headerPayload()
		});
	}

	/** Keil-style zero-flicker PC arrow & breakpoint update on cached rows (no DOM rebuild). */
	private postPcAndBreakpointsOnly(ensureVisible: boolean): void {
		if (!this.panel) { return; }
		void this.panel.webview.postMessage({
			type: 'pcUpdate',
			...this.headerPayload(),
			breakpoints: [...this.breakpoints],
			ensureVisible
		});
	}

	/** Full list update (only on initial load, cache miss / jump, mixed-mode toggle, or manual refresh). */
	private postFullRows(centerOnPc: boolean): void {
		if (!this.panel) { return; }
		void this.panel.webview.postMessage({
			type: 'rows',
			...this.headerPayload(),
			rows: this.rows,
			centerOnPc
		});
	}

	dispose(): void {
		this.panel?.dispose();
		for (const item of this.disposables) { item.dispose(); }
	}
}
