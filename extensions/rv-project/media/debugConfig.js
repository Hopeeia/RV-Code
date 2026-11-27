/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi();
const initial = window.__RV_DEBUG_CONFIG_DATA__ || { isZh: true, activeProfileId: '', profiles: [] };
let isZh = Boolean(initial.isZh);
let profiles = Array.isArray(initial.profiles) ? initial.profiles.map(p => ({ ...p })) : [];
let activeProfileId = initial.activeProfileId || (profiles[0]?.id ?? '');
let selectedProfileId = activeProfileId;

const profileListEl = document.getElementById('profileList');
const statusMsgEl = document.getElementById('statusMsg');

const profNameEl = document.getElementById('profName');
const profModeEl = document.getElementById('profMode');
const wchSpeedEl = document.getElementById('wchSpeed');
const wchDownloadEl = document.getElementById('wchDownload');
const wchResetEl = document.getElementById('wchReset');
const wchUnderResetEl = document.getElementById('wchUnderReset');
const remoteHostEl = document.getElementById('remoteHost');
const remotePortEl = document.getElementById('remotePort');
const remoteBuildEl = document.getElementById('remoteBuild');
const serverExeEl = document.getElementById('serverExe');
const serverArgsEl = document.getElementById('serverArgs');
const serverReadyPatternEl = document.getElementById('serverReadyPattern');
const advProgramEl = document.getElementById('advProgram');
const advGdbPathEl = document.getElementById('advGdbPath');
const advInitCommandsEl = document.getElementById('advInitCommands');

const sectionWchlink = document.getElementById('sectionWchlink');
const sectionRemote = document.getElementById('sectionRemote');
const sectionCustomServer = document.getElementById('sectionCustomServer');

function currentProfile() {
	return profiles.find(p => p.id === selectedProfileId) || profiles[0];
}

function summarizeProfile(p) {
	if (p.mode === 'wchlink') {
		return `WCH-Link · ${p.speed || 'high'}`;
	}
	if (p.mode === 'custom-server') {
		return `Server · ${p.host || '127.0.0.1'}:${p.port || 1234}`;
	}
	return `GDB · ${p.host || '127.0.0.1'}:${p.port || 1234}`;
}

function renderList() {
	profileListEl.innerHTML = '';
	for (const p of profiles) {
		const item = document.createElement('div');
		item.className = `dc-profile-item${p.id === selectedProfileId ? ' selected' : ''}`;
		item.dataset.id = p.id;
		const activeBadge = p.id === activeProfileId
			? `<span class="dc-active-pill">${isZh ? '当前' : 'Active'}</span>`
			: '';
		item.innerHTML = `
			<div class="dc-profile-top">
				<span class="dc-profile-name"></span>
				${activeBadge}
			</div>
			<div class="dc-profile-meta">${summarizeProfile(p)}</div>
		`;
		item.querySelector('.dc-profile-name').textContent = p.name;
		item.addEventListener('click', () => {
			syncFormToModel();
			selectedProfileId = p.id;
			renderList();
			renderEditor();
		});
		profileListEl.appendChild(item);
	}
}

function updateModeVisibility(mode) {
	sectionWchlink.classList.toggle('visible', mode === 'wchlink');
	sectionRemote.classList.toggle('visible', mode === 'remote-gdb' || mode === 'custom-server');
	sectionCustomServer.classList.toggle('visible', mode === 'custom-server');
}

function renderEditor() {
	const p = currentProfile();
	if (!p) { return; }
	selectedProfileId = p.id;
	profNameEl.value = p.name || '';
	profModeEl.value = p.mode || 'wchlink';
	wchSpeedEl.value = p.speed || 'high';
	wchDownloadEl.checked = p.downloadBeforeDebug !== false;
	wchResetEl.checked = p.resetOnAttach !== false;
	wchUnderResetEl.checked = p.connectUnderReset === true;
	remoteHostEl.value = p.host || '127.0.0.1';
	remotePortEl.value = String(p.port || 1234);
	remoteBuildEl.checked = p.buildBeforeDebug !== false;
	serverExeEl.value = p.serverExecutable || '';
	serverArgsEl.value = Array.isArray(p.serverArgs) ? p.serverArgs.join('\n') : '';
	serverReadyPatternEl.value = p.serverReadyPattern || '';
	advProgramEl.value = p.program || '';
	advGdbPathEl.value = p.gdbPath || '';
	advInitCommandsEl.value = Array.isArray(p.initCommands) ? p.initCommands.join('\n') : '';
	updateModeVisibility(p.mode || 'wchlink');
}

function syncFormToModel() {
	const p = currentProfile();
	if (!p) { return; }
	p.name = (profNameEl.value || '').trim() || p.name;
	p.mode = profModeEl.value;
	p.speed = wchSpeedEl.value;
	p.downloadBeforeDebug = wchDownloadEl.checked;
	p.resetOnAttach = wchResetEl.checked;
	p.connectUnderReset = wchUnderResetEl.checked;
	p.host = (remoteHostEl.value || '127.0.0.1').trim();
	const portNum = Number(remotePortEl.value);
	p.port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 1234;
	p.buildBeforeDebug = remoteBuildEl.checked;
	p.serverExecutable = (serverExeEl.value || '').trim();
	p.serverArgs = (serverArgsEl.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
	p.serverReadyPattern = (serverReadyPatternEl.value || '').trim();
	p.program = (advProgramEl.value || '').trim();
	p.gdbPath = (advGdbPathEl.value || '').trim();
	p.initCommands = (advInitCommandsEl.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

function newId(prefix) {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function addProfile(template) {
	syncFormToModel();
	profiles.push(template);
	selectedProfileId = template.id;
	renderList();
	renderEditor();
}

document.getElementById('addWchBtn').addEventListener('click', () => {
	addProfile({
		id: newId('wchlink'),
		name: isZh ? 'WCH-Link 调试' : 'WCH-Link Debug',
		mode: 'wchlink',
		speed: 'high',
		downloadBeforeDebug: true,
		resetOnAttach: true,
		connectUnderReset: false
	});
});

document.getElementById('addPortBtn').addEventListener('click', () => {
	addProfile({
		id: newId('remote'),
		name: isZh ? '自定义端口 GDB (:1234)' : 'Custom Port GDB (:1234)',
		mode: 'remote-gdb',
		host: '127.0.0.1',
		port: 1234,
		buildBeforeDebug: true,
		initCommands: []
	});
});

document.getElementById('addServerBtn').addEventListener('click', () => {
	addProfile({
		id: newId('server'),
		name: isZh ? '外部 QEMU virt 调试 (:1234)' : 'External QEMU virt (:1234)',
		mode: 'custom-server',
		host: '127.0.0.1',
		port: 1234,
		buildBeforeDebug: true,
		serverExecutable: 'qemu-system-riscv32',
		serverArgs: ['-machine', 'virt', '-bios', 'none', '-nographic', '-gdb', 'tcp::${port}', '-S', '-kernel', '${program}'],
		initCommands: []
	});
});

document.getElementById('dupProfileBtn').addEventListener('click', () => {
	syncFormToModel();
	const src = currentProfile();
	if (!src) { return; }
	addProfile({
		...src,
		id: newId(src.mode),
		name: `${src.name} (${isZh ? '副本' : 'Copy'})`,
		serverArgs: Array.isArray(src.serverArgs) ? [...src.serverArgs] : [],
		initCommands: Array.isArray(src.initCommands) ? [...src.initCommands] : []
	});
});

document.getElementById('delProfileBtn').addEventListener('click', () => {
	if (profiles.length <= 1) {
		statusMsgEl.className = 'dc-status err';
		statusMsgEl.textContent = isZh ? '至少需要保留一个调试配置。' : 'At least one debug profile is required.';
		return;
	}
	profiles = profiles.filter(p => p.id !== selectedProfileId);
	if (activeProfileId === selectedProfileId) {
		activeProfileId = profiles[0].id;
	}
	selectedProfileId = profiles[0].id;
	renderList();
	renderEditor();
});

profModeEl.addEventListener('change', () => {
	syncFormToModel();
	updateModeVisibility(profModeEl.value);
	renderList();
});

for (const el of [profNameEl, wchSpeedEl, remoteHostEl, remotePortEl]) {
	el.addEventListener('input', () => {
		syncFormToModel();
		renderList();
	});
}

for (const chip of document.querySelectorAll('button[data-port-preset]')) {
	chip.addEventListener('click', () => {
		remoteHostEl.value = chip.dataset.host || '127.0.0.1';
		remotePortEl.value = chip.dataset.portPreset || '1234';
		syncFormToModel();
		renderList();
	});
}

document.getElementById('tplQemuBtn').addEventListener('click', () => {
	serverExeEl.value = 'qemu-system-riscv32';
	serverArgsEl.value = ['-machine', 'virt', '-bios', 'none', '-nographic', '-gdb', 'tcp::${port}', '-S', '-kernel', '${program}'].join('\n');
	remoteHostEl.value = '127.0.0.1';
	remotePortEl.value = '1234';
	syncFormToModel();
	renderList();
});

document.getElementById('tplOpenocdBtn').addEventListener('click', () => {
	serverExeEl.value = 'openocd';
	serverArgsEl.value = ['-f', 'interface/ftdi/olimex-arm-usb-tiny-h.cfg', '-c', 'gdb_port ${port}'].join('\n');
	remoteHostEl.value = '127.0.0.1';
	remotePortEl.value = '3333';
	syncFormToModel();
	renderList();
});

for (const btn of document.querySelectorAll('button[data-browse]')) {
	btn.addEventListener('click', () => {
		vscode.postMessage({ type: 'browseFile', field: btn.dataset.browse });
	});
}

document.getElementById('setActiveBtn').addEventListener('click', () => {
	syncFormToModel();
	activeProfileId = selectedProfileId;
	renderList();
	vscode.postMessage({ type: 'save', activeProfileId, profiles });
});

document.getElementById('saveBtn').addEventListener('click', () => {
	syncFormToModel();
	vscode.postMessage({ type: 'save', activeProfileId, profiles });
});

document.getElementById('saveAndDebugBtn').addEventListener('click', () => {
	syncFormToModel();
	activeProfileId = selectedProfileId;
	renderList();
	vscode.postMessage({ type: 'saveAndDebug', activeProfileId, profiles, launchProfileId: selectedProfileId });
});

window.addEventListener('message', event => {
	const msg = event.data || {};
	switch (msg.type) {
		case 'state':
			isZh = Boolean(msg.isZh);
			if (Array.isArray(msg.profiles)) {
				profiles = msg.profiles.map(p => ({ ...p }));
				activeProfileId = msg.activeProfileId || (profiles[0]?.id ?? '');
				if (!profiles.some(p => p.id === selectedProfileId)) {
					selectedProfileId = activeProfileId;
				}
				renderList();
				renderEditor();
			}
			break;
		case 'filePicked':
			if (msg.field === 'serverExecutable') { serverExeEl.value = msg.value || ''; }
			else if (msg.field === 'gdbPath') { advGdbPathEl.value = msg.value || ''; }
			else if (msg.field === 'program') { advProgramEl.value = msg.value || ''; }
			syncFormToModel();
			break;
		case 'status':
			statusMsgEl.className = msg.ok ? 'dc-status ok' : 'dc-status err';
			statusMsgEl.textContent = msg.message || '';
			break;
	}
});

renderList();
renderEditor();
vscode.postMessage({ type: 'ready' });
