/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

interface DapInstruction {
	address: string;
	instructionBytes?: string;
	instruction: string;
	symbol?: string;
}

interface DapStackFrame {
	id: number;
	name?: string;
	instructionPointerReference?: string;
}

interface DisassemblyRow {
	address: string;
	normalizedAddress: string;
	bytes: string;
	mnemonic: string;
	operands: string;
	symbol?: string;
	isCurrentPc: boolean;
	isFramePc: boolean;
}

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
	private topPc = '';
	private framePc = '';
	private frameName = '';
	private running = false;
	private refreshSeq = 0;
	private rows: DisassemblyRow[] = [];
	private statusText = '等待硬件调试会话启动…';
	private lastError = '';

	constructor(private readonly extensionUri: vscode.Uri) {
		this.disposables.push(
			vscode.debug.onDidStartDebugSession(session => {
				if (session.type !== 'rvcode-hardware') { return; }
				this.activeSession = session;
				this.activeThreadId = undefined;
				this.topPc = '';
				this.framePc = '';
				this.frameName = '';
				this.running = true;
				this.rows = [];
				this.lastError = '';
				this.statusText = '正在连接目标芯片…';
				this.open(true);
				this.postState();
			}),
			vscode.debug.onDidTerminateDebugSession(session => {
				if (session !== this.activeSession) { return; }
				this.activeSession = undefined;
				this.activeThreadId = undefined;
				this.running = false;
				this.statusText = '调试会话已结束';
				this.postState();
			}),
			vscode.debug.onDidChangeActiveStackItem(item => {
				if (!item || item.session.type !== 'rvcode-hardware') { return; }
				this.activeSession = item.session;
				this.activeThreadId = item.threadId;
				const frameId = 'frameId' in item ? item.frameId : undefined;
				void this.refreshFromSession(item.session, item.threadId, frameId);
			})
		);
	}

	open(preserveFocus = false): void {
		if (this.panel) {
			this.panel.reveal(vscode.ViewColumn.Beside, preserveFocus);
			this.postState();
			return;
		}
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		const panel = vscode.window.createWebviewPanel(
			'rvcode.disassembly',
			'纯汇编 (Disassembly)',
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
			<button type="button" id="stepIn" class="asm-btn" title="单步进入一条汇编指令" disabled>单步指令</button>
			<button type="button" id="stepOver" class="asm-btn" title="单步跳过一条汇编指令" disabled>步过指令</button>
			<button type="button" id="focusPc" class="asm-btn" title="定位到当前 PC 所在指令" disabled>定位 PC</button>
			<button type="button" id="refresh" class="asm-btn" title="重新反汇编当前地址附近指令" disabled>刷新</button>
		</div>
	</header>
	<div id="errorBanner" class="asm-error" hidden></div>
	<div class="asm-table-head">
		<span class="col-marker">PC</span>
		<span class="col-addr">地址</span>
		<span class="col-bytes">机器码</span>
		<span class="col-inst">RISC-V 汇编指令</span>
	</div>
	<main id="list" class="asm-list" role="region" aria-label="纯汇编视图"></main>
	<script nonce="${nonce}" src="${resource('disassembly.js')}"></script>
</body>
</html>`;
		const messageListener = panel.webview.onDidReceiveMessage((message: { type?: string }) => {
			void this.handleWebviewMessage(message);
		});
		panel.onDidDispose(() => {
			messageListener.dispose();
			if (this.panel === panel) {
				this.panel = undefined;
			}
		});
		this.postState();
	}

	onDebugStopped(session: vscode.DebugSession, threadId?: number): void {
		this.activeSession = session;
		this.activeThreadId = threadId ?? this.activeThreadId;
		this.running = false;
		this.lastError = '';
		if (!this.panel) {
			this.open(true);
		}
		void this.refreshFromSession(session, this.activeThreadId);
	}

	onDebugContinued(session: vscode.DebugSession): void {
		if (session !== this.activeSession) { return; }
		this.running = true;
		this.statusText = '目标运行中…';
		this.postState();
	}

	private async handleWebviewMessage(message: { type?: string }): Promise<void> {
		const session = this.activeSession;
		switch (message.type) {
			case 'ready':
				this.postState();
				break;
			case 'refresh':
				if (session) { await this.refreshFromSession(session, this.activeThreadId); }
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
		}
	}

	private async refreshFromSession(session: vscode.DebugSession, threadId?: number, preferredFrameId?: number): Promise<void> {
		const seq = ++this.refreshSeq;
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
				this.postState();
				return;
			}

			this.topPc = normalizeAddress(topFrame?.instructionPointerReference);
			this.framePc = normalizeAddress(targetPc);
			this.frameName = activeFrame?.name ?? '';
			this.running = false;
			this.lastError = '';
			this.statusText = '已暂停';

			const instructions = await this.fetchInstructions(session, targetPc);
			if (seq !== this.refreshSeq) { return; }

			this.rows = instructions.map(inst => {
				const normalized = normalizeAddress(inst.address);
				const { mnemonic, operands } = splitInstruction(inst.instruction);
				return {
					address: formatAddress(inst.address),
					normalizedAddress: normalized,
					bytes: (inst.instructionBytes ?? '').trim(),
					mnemonic,
					operands,
					symbol: inst.symbol,
					isCurrentPc: Boolean(this.topPc && normalized === this.topPc),
					isFramePc: Boolean(this.framePc && normalized === this.framePc)
				};
			});
			this.postState();
		} catch (error) {
			if (seq !== this.refreshSeq) { return; }
			this.lastError = error instanceof Error ? error.message : String(error);
			this.postState();
		}
	}

	private async fetchInstructions(session: vscode.DebugSession, memoryReference: string): Promise<DapInstruction[]> {
		const res = await session.customRequest('disassemble', {
			memoryReference,
			offset: 0,
			instructionOffset: -24,
			instructionCount: 80,
			resolveSymbols: true
		}) as { instructions?: DapInstruction[] };
		return (res?.instructions ?? []).filter(item => Boolean(item.address && item.instruction));
	}

	private postState(): void {
		if (!this.panel) { return; }
		const active = Boolean(this.activeSession);
		const paused = active && !this.running && this.activeThreadId !== undefined;
		void this.panel.webview.postMessage({
			type: 'state',
			active,
			running: this.running,
			paused,
			statusText: this.statusText,
			pc: this.framePc ? formatAddress(this.framePc) : '',
			frameName: this.frameName,
			error: this.lastError,
			rows: this.rows
		});
	}

	dispose(): void {
		this.panel?.dispose();
		for (const item of this.disposables) { item.dispose(); }
	}
}
