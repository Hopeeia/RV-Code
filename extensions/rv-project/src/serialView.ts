/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import type { SerialPort } from 'serialport';
import { randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

type FlowControl = 'none' | 'rtscts' | 'xonxoff';
type Parity = 'none' | 'odd' | 'even' | 'mark' | 'space';
type DataBits = 5 | 6 | 7 | 8;
type StopBits = 1 | 2;
type LineEnding = 'none' | 'lf' | 'crlf' | 'cr';

type SerialMessage =
	| { type: 'ready' | 'refresh' | 'close' | 'clear' }
	| { type: 'open'; path: string; baudRate: number; dataBits: DataBits; stopBits: StopBits; parity: Parity; flowControl?: FlowControl; dtr?: boolean; rts?: boolean }
	| { type: 'signals'; dtr: boolean; rts: boolean }
	| { type: 'send'; data: string; hex: boolean; ending: LineEnding };

const logLimit = 64 * 1024;

function formatTimestamp(): string {
	const now = new Date();
	const pad = (value: number, width = 2) => String(value).padStart(width, '0');
	return `[${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}] `;
}

export class SerialView implements vscode.WebviewViewProvider, vscode.Disposable {
	private view: vscode.WebviewView | undefined;
	private port: SerialPort | undefined;
	private busy = false;
	private disposed = false;
	private textLog = '';
	private textTsLog = '';
	private hexLog = '';
	private hexTsLog = '';
	private rxBytes = 0;
	private txBytes = 0;
	private logUpdate: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly extensionUri: vscode.Uri) {}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		const resource = (name: string) => view.webview.asWebviewUri(vscode.Uri.joinPath(media, name));
		const nonce = randomBytes(16).toString('hex');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		view.webview.html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}'">
	<link rel="stylesheet" href="${resource('serial.css')}">
</head>
<body>
	<section class="serial-card serial-config">
		<div class="serial-row">
			<label class="field-grow"><span>串口</span><select id="port"></select></label>
			<button id="refresh" type="button" class="btn-secondary" title="重新扫描串口">刷新</button>
		</div>
		<div class="serial-row">
			<label class="field-grow"><span>波特率</span><input id="baud" type="number" list="baud-presets" min="1" max="4000000" value="115200"></label>
			<label class="field-flow"><span>流控</span><select id="flow">
				<option value="none">无</option>
				<option value="rtscts">RTS/CTS</option>
				<option value="xonxoff">XON/XOFF</option>
			</select></label>
		</div>
		<datalist id="baud-presets">
			<option value="9600"></option>
			<option value="19200"></option>
			<option value="38400"></option>
			<option value="57600"></option>
			<option value="115200"></option>
			<option value="230400"></option>
			<option value="460800"></option>
			<option value="921600"></option>
		</datalist>
		<details class="serial-advanced">
			<summary>高级串口参数（数据位 / 校验 / 停止位 / DTR·RTS）</summary>
			<div class="serial-advanced-body">
				<div class="serial-grid-3">
					<label><span>数据位</span><select id="bits"><option>8</option><option>7</option><option>6</option><option>5</option></select></label>
					<label><span>校验位</span><select id="parity"><option value="none">无 (N)</option><option value="odd">奇 (O)</option><option value="even">偶 (E)</option><option value="mark">Mark</option><option value="space">Space</option></select></label>
					<label><span>停止位</span><select id="stop"><option>1</option><option>2</option></select></label>
				</div>
				<div class="serial-signals">
					<label class="check-inline"><input id="dtr" type="checkbox"><span>DTR</span></label>
					<label class="check-inline"><input id="rts" type="checkbox"><span>RTS</span></label>
					<span class="serial-hint">连接后可实时切换控制线</span>
				</div>
			</div>
		</details>
		<div class="serial-connect-bar">
			<button id="connection" type="button" class="btn-primary" disabled>连接</button>
			<div class="serial-status-pill" id="statusPill">
				<span class="serial-status-dot"></span>
				<span id="status" role="status">未连接</span>
			</div>
		</div>
	</section>

	<section class="serial-card serial-log-card">
		<div class="serial-toolbar">
			<div class="serial-toolbar-left">
				<span class="serial-section-title">监视器</span>
				<span id="counters" class="serial-counters">RX 0 B · TX 0 B</span>
			</div>
			<div class="serial-toolbar-right">
				<label class="inline-field"><select id="receive" aria-label="接收显示格式"><option value="text">文本</option><option value="hex">HEX</option></select></label>
				<button id="clear" type="button" class="btn-secondary btn-sm">清空</button>
			</div>
		</div>
		<div class="serial-subbar">
			<label class="check-inline"><input id="timestamp" type="checkbox"><span>时间戳</span></label>
			<label class="check-inline"><input id="autoscroll" type="checkbox" checked><span>自动滚动</span></label>
		</div>
		<pre id="log" aria-label="串口日志" tabindex="0" data-empty="连接串口后将在此显示收发数据…"></pre>
	</section>

	<form id="send" class="serial-card serial-send-card">
		<div class="serial-toolbar">
			<label class="serial-section-title" for="data">发送数据</label>
			<span class="serial-hint">Ctrl+Enter 发送</span>
		</div>
		<textarea id="data" rows="3" spellcheck="false" maxlength="${logLimit}" placeholder="输入要发送的文本或十六进制字节 (如 01 A0 FF)…"></textarea>
		<div class="serial-send-bar">
			<label class="inline-field"><span>格式</span><select id="format"><option value="text">文本</option><option value="hex">HEX</option></select></label>
			<label class="inline-field"><span>行尾</span><select id="ending"><option value="none">无</option><option value="lf">LF</option><option value="crlf">CRLF</option><option value="cr">CR</option></select></label>
			<button id="submit" type="submit" class="btn-primary" disabled>发送</button>
		</div>
		<div class="serial-repeat-bar">
			<label class="check-inline"><input id="repeat" type="checkbox"><span>定时发送</span></label>
			<div class="repeat-interval">
				<input id="interval" type="number" min="50" max="60000" step="50" value="1000" aria-label="定时发送间隔毫秒">
				<span>ms</span>
			</div>
		</div>
	</form>
	<script nonce="${nonce}" src="${resource('serial.js')}"></script>
</body>
</html>`;
		const messages = view.webview.onDidReceiveMessage((message: SerialMessage) => {
			void this.handle(message).catch(error => {
				this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
			});
		});
		view.onDidDispose(() => {
			messages.dispose();
			if (this.view === view) {
				this.view = undefined;
				this.releasePort();
			}
		});
	}

	private async handle(message: SerialMessage): Promise<void> {
		switch (message.type) {
			case 'ready':
				this.publishState();
				this.publishLog();
				// fall through
			case 'refresh': {
				const { SerialPort } = await import('serialport');
				const ports = await SerialPort.list();
				this.post({ type: 'ports', ports: ports.map(({ path, manufacturer }) => ({ path, manufacturer })).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })) });
				break;
			}
			case 'open':
				await this.open(message);
				break;
			case 'close':
				await this.close();
				break;
			case 'signals':
				await this.setSignals(Boolean(message.dtr), Boolean(message.rts));
				break;
			case 'send':
				await this.send(message);
				break;
			case 'clear':
				this.textLog = this.textTsLog = this.hexLog = this.hexTsLog = '';
				this.rxBytes = this.txBytes = 0;
				this.publishLog();
				break;
		}
	}

	private async open(options: Extract<SerialMessage, { type: 'open' }>): Promise<void> {
		if (this.disposed || this.port || this.busy) { return; }
		const { path, baudRate, dataBits, stopBits, parity } = options;
		const flowControl: FlowControl = options.flowControl === 'rtscts' || options.flowControl === 'xonxoff' ? options.flowControl : 'none';
		if (!path || !Number.isInteger(baudRate) || baudRate < 1 || baudRate > 4000000
			|| ![5, 6, 7, 8].includes(dataBits) || ![1, 2].includes(stopBits) || !['none', 'odd', 'even', 'mark', 'space'].includes(parity)) {
			throw new Error(vscode.l10n.t('Choose a serial port and valid connection settings.'));
		}
		this.busy = true;
		this.publishState();
		try {
			const { SerialPort } = await import('serialport');
			if (this.disposed || !this.view) { return; }
			const port = new SerialPort({
				path,
				baudRate,
				dataBits,
				stopBits,
				parity,
				rtscts: flowControl === 'rtscts',
				xon: flowControl === 'xonxoff',
				xoff: flowControl === 'xonxoff',
				autoOpen: false
			});
			this.port = port;
			const decoder = new StringDecoder('utf8');
			port.on('data', (data: Buffer) => {
				if (this.port === port) {
					this.rxBytes += data.length;
					this.append(decoder.write(data), data);
				}
			});
			port.on('close', (error?: Error) => {
				if (this.port !== port) { return; }
				this.append(decoder.end(), Buffer.alloc(0));
				this.port = undefined;
				this.publishState();
				if (error) { this.post({ type: 'error', message: error.message }); }
			});
			port.on('error', error => {
				if (this.port === port) { this.post({ type: 'error', message: error.message }); }
			});
			try {
				await new Promise<void>((resolve, reject) => port.open(error => error ? reject(error) : resolve()));
				if (typeof options.dtr === 'boolean' || typeof options.rts === 'boolean') {
					await new Promise<void>(resolve => port.set({ dtr: Boolean(options.dtr), rts: Boolean(options.rts) }, () => resolve()));
				}
			} catch (error) {
				if (this.port === port) { this.port = undefined; }
				throw error;
			}
			if (this.port !== port) { port.close(() => {}); }
		} finally {
			this.busy = false;
			this.publishState();
		}
	}

	private async setSignals(dtr: boolean, rts: boolean): Promise<void> {
		const port = this.port;
		if (!port?.isOpen || this.busy) { return; }
		await new Promise<void>((resolve, reject) => port.set({ dtr, rts }, error => error ? reject(error) : resolve()));
	}

	private async close(): Promise<void> {
		const port = this.port;
		if (this.busy || !port?.isOpen) { return; }
		this.busy = true;
		this.publishState();
		try { await new Promise<void>((resolve, reject) => port.close(error => error ? reject(error) : resolve())); }
		finally {
			this.busy = false;
			this.publishState();
		}
	}

	private async send(message: Extract<SerialMessage, { type: 'send' }>): Promise<void> {
		const port = this.port;
		if (!port?.isOpen || this.busy || typeof message.data !== 'string' || message.data.length > logLimit) { return; }
		const ending = message.ending === 'crlf' ? '\r\n' : message.ending === 'lf' ? '\n' : message.ending === 'cr' ? '\r' : '';
		let bytes: Buffer;
		if (message.hex) {
			const data = message.data.replace(/\s+/g, '');
			if (!/^(?:[\da-f]{2})+$/i.test(data)) { throw new Error(vscode.l10n.t('Enter complete hexadecimal bytes, for example 01 A0 FF.')); }
			bytes = Buffer.concat([Buffer.from(data, 'hex'), Buffer.from(ending)]);
		} else {
			bytes = Buffer.from(message.data + ending, 'utf8');
		}
		if (!bytes.length) { return; }
		await new Promise<void>((resolve, reject) => port.write(bytes, error => error ? reject(error) : resolve()));
		await new Promise<void>((resolve, reject) => port.drain(error => error ? reject(error) : resolve()));
		if (this.port === port) {
			this.txBytes += bytes.length;
			this.append(bytes.toString('utf8'), bytes, true);
		}
	}

	private append(text: string, bytes: Buffer, outgoing = false): void {
		if (!text && !bytes.length) { return; }
		const prefix = outgoing ? '\nTX › ' : '';
		const suffix = outgoing ? '\n' : '';
		const ts = formatTimestamp();
		const tsPrefix = outgoing ? `\n${ts}TX › ` : (this.textTsLog.endsWith('\n') || !this.textTsLog ? ts : `\n${ts}`);
		const hex = bytes.toString('hex').replace(/../g, '$& ').toUpperCase();
		this.textLog = (this.textLog + prefix + text + suffix).slice(-logLimit);
		this.textTsLog = (this.textTsLog + tsPrefix + text + suffix).slice(-logLimit);
		this.hexLog = (this.hexLog + prefix + hex + suffix).slice(-logLimit);
		this.hexTsLog = (this.hexTsLog + tsPrefix + hex + suffix).slice(-logLimit);
		this.logUpdate ??= setTimeout(() => {
			this.logUpdate = undefined;
			this.publishLog();
		}, 50);
	}

	private publishLog(): void {
		this.post({
			type: 'log',
			text: this.textLog,
			textTs: this.textTsLog,
			hex: this.hexLog,
			hexTs: this.hexTsLog,
			rxBytes: this.rxBytes,
			txBytes: this.txBytes
		});
	}

	getLogText(maxChars = 16000): string {
		if (!this.textTsLog && !this.textLog) { return ''; }
		const source = this.textTsLog || this.textLog;
		return source.length > maxChars ? source.slice(-maxChars) : source;
	}

	private publishState(): void {
		this.post({ type: 'state', path: this.port?.isOpen ? this.port.path : undefined, busy: this.busy });
	}

	private post(message: object): void { void this.view?.webview.postMessage(message); }

	private releasePort(): void {
		const port = this.port;
		this.port = undefined;
		if (port?.isOpen) { port.close(() => {}); }
	}

	dispose(): void {
		this.disposed = true;
		this.view = undefined;
		clearTimeout(this.logUpdate);
		this.releasePort();
	}
}
