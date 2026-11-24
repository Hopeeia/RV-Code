/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi();
const get = id => document.getElementById(id);
const valueFields = ['port', 'baud', 'flow', 'bits', 'stop', 'parity', 'receive', 'format', 'ending', 'interval'];
const checkFields = ['dtr', 'rts', 'timestamp', 'autoscroll'];
const saved = vscode.getState() ?? {};
let connection = { busy: true };
let logs = { text: '', textTs: '', hex: '', hexTs: '', rxBytes: 0, txBytes: 0 };
let repeatTimer = undefined;

for (const id of valueFields) {
	const field = get(id);
	if (id !== 'port' && saved[id] !== undefined) { field.value = saved[id]; }
	field.addEventListener('change', () => {
		saved[id] = field.value;
		vscode.setState(saved);
		if (id === 'port') { renderConnection(); }
		if (id === 'receive') { renderLog(true); }
		if (id === 'interval' && repeatTimer) { startRepeat(); }
	});
}

for (const id of checkFields) {
	const field = get(id);
	if (typeof saved[id] === 'boolean') { field.checked = saved[id]; }
	field.addEventListener('change', () => {
		saved[id] = field.checked;
		vscode.setState(saved);
		if (id === 'timestamp' || id === 'autoscroll') { renderLog(field.checked); }
		if ((id === 'dtr' || id === 'rts') && connection.path) {
			vscode.postMessage({ type: 'signals', dtr: get('dtr').checked, rts: get('rts').checked });
		}
	});
}

function stopRepeat() {
	if (repeatTimer) {
		clearInterval(repeatTimer);
		repeatTimer = undefined;
	}
	get('repeat').checked = false;
}

function startRepeat() {
	if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = undefined; }
	if (!connection.path || !get('repeat').checked) { return; }
	const ms = Math.max(50, Math.min(60000, Number(get('interval').value) || 1000));
	get('interval').value = String(ms);
	repeatTimer = setInterval(() => {
		if (!connection.path) { stopRepeat(); return; }
		sendCurrentData();
	}, ms);
}

function formatBytes(count) {
	if (count >= 1024 * 1024) { return `${(count / (1024 * 1024)).toFixed(2)} MB`; }
	if (count >= 1024) { return `${(count / 1024).toFixed(1)} KB`; }
	return `${count} B`;
}

function renderConnection() {
	const connected = Boolean(connection.path);
	for (const id of ['port', 'baud', 'flow', 'bits', 'stop', 'parity']) { get(id).disabled = connected || connection.busy; }
	const connBtn = get('connection');
	connBtn.textContent = connected ? '断开' : '连接';
	connBtn.classList.toggle('connected', connected);
	connBtn.disabled = connection.busy || (!connected && !get('port').value);
	get('submit').disabled = !connected || connection.busy;
	get('repeat').disabled = !connected || connection.busy;
	if (!connected) { stopRepeat(); }
	const status = get('status');
	const pill = get('statusPill');
	status.classList.remove('error');
	status.textContent = connection.busy ? '处理中…' : (connection.path ? `已连接 · ${connection.path}` : '未连接');
	if (pill) {
		pill.classList.toggle('connected', connected && !connection.busy);
		pill.classList.toggle('busy', Boolean(connection.busy));
		pill.classList.remove('error');
	}
}

function renderLog(follow = false) {
	const log = get('log');
	const useHex = get('receive').value === 'hex';
	const useTs = get('timestamp').checked;
	const autoScroll = get('autoscroll').checked;
	const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight <= 6;
	log.textContent = useHex ? (useTs ? logs.hexTs : logs.hex) : (useTs ? logs.textTs : logs.text);
	get('counters').textContent = `RX ${formatBytes(logs.rxBytes)} · TX ${formatBytes(logs.txBytes)}`;
	if (autoScroll && (follow || atBottom)) { log.scrollTop = log.scrollHeight; }
}

function sendCurrentData() {
	if (get('submit').disabled) { return; }
	vscode.postMessage({ type: 'send', data: get('data').value, hex: get('format').value === 'hex', ending: get('ending').value });
}

get('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
get('clear').addEventListener('click', () => vscode.postMessage({ type: 'clear' }));
get('repeat').addEventListener('change', () => {
	if (get('repeat').checked) { startRepeat(); } else { stopRepeat(); }
});
get('connection').addEventListener('click', () => {
	vscode.postMessage(connection.path ? { type: 'close' } : {
		type: 'open',
		path: get('port').value,
		baudRate: Number(get('baud').value),
		dataBits: Number(get('bits').value),
		stopBits: Number(get('stop').value),
		parity: get('parity').value,
		flowControl: get('flow').value,
		dtr: get('dtr').checked,
		rts: get('rts').checked
	});
});
get('send').addEventListener('submit', event => {
	event.preventDefault();
	sendCurrentData();
});
get('data').addEventListener('keydown', event => {
	if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
		event.preventDefault();
		sendCurrentData();
	}
});

window.addEventListener('message', ({ data }) => {
	if (data.type === 'state') {
		connection = data;
		renderConnection();
	} else if (data.type === 'ports') {
		const ports = get('port');
		const previous = connection.path || ports.value || saved.port;
		ports.replaceChildren(...data.ports.map(port => new Option(port.manufacturer ? `${port.path} · ${port.manufacturer}` : port.path, port.path)));
		if (!ports.options.length) { ports.add(new Option('未检测到串口', '')); }
		if (Array.from(ports.options).some(option => option.value === previous)) { ports.value = previous; }
		renderConnection();
	} else if (data.type === 'log') {
		logs = {
			text: data.text ?? '',
			textTs: data.textTs ?? data.text ?? '',
			hex: data.hex ?? '',
			hexTs: data.hexTs ?? data.hex ?? '',
			rxBytes: data.rxBytes ?? 0,
			txBytes: data.txBytes ?? 0
		};
		renderLog();
	} else if (data.type === 'error') {
		get('status').classList.add('error');
		get('status').textContent = data.message;
		const pill = get('statusPill');
		if (pill) {
			pill.classList.remove('connected', 'busy');
			pill.classList.add('error');
		}
	}
});
vscode.postMessage({ type: 'ready' });
