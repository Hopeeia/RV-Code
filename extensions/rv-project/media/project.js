/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi();

// 1. Left Sidebar Category Navigation
for (const navItem of document.querySelectorAll('.mrs-nav-item')) {
	navItem.addEventListener('click', () => {
		for (const item of document.querySelectorAll('.mrs-nav-item')) {
			item.classList.toggle('active', item === navItem);
		}
		const targetPage = navItem.dataset.category;
		vscode.setState({ category: targetPage });
		for (const page of document.querySelectorAll('.mrs-category-page')) {
			page.classList.toggle('active', page.id === `cat-${targetPage}`);
		}
	});
}
const previousCategory = window.__RV_INITIAL_CATEGORY__ || vscode.getState()?.category;
if (previousCategory) {
	Array.from(document.querySelectorAll('.mrs-nav-item')).find(item => item.dataset.category === previousCategory)?.click();
}

// Preset MCU / Toolchain dropdowns in General -> MCU & Toolchain
const mcuPresetEl = document.getElementById('mcu_preset');
if (mcuPresetEl) {
	mcuPresetEl.addEventListener('change', () => {
		const opt = mcuPresetEl.selectedOptions?.[0];
		if (!opt || !opt.value) { return; }
		const boardEl = document.getElementById('board');
		const archEl = document.getElementById('arch');
		const abiEl = document.getElementById('abi');
		const cmEl = document.getElementById('tp_codeModel');
		if (boardEl) { boardEl.value = opt.value; }
		if (archEl && opt.dataset.arch) { archEl.value = opt.dataset.arch; }
		if (abiEl && opt.dataset.abi) { abiEl.value = opt.dataset.abi; }
		if (cmEl && opt.dataset.codeModel) { cmEl.value = opt.dataset.codeModel; }
	});
}
const tcPresetEl = document.getElementById('toolchain_preset');
if (tcPresetEl) {
	tcPresetEl.addEventListener('change', () => {
		const opt = tcPresetEl.selectedOptions?.[0];
		if (!opt || !opt.value) { return; }
		const rootEl = document.getElementById('root');
		const prefixEl = document.getElementById('prefix');
		if (rootEl) { rootEl.value = opt.value; }
		if (prefixEl) { prefixEl.value = opt.dataset.prefix || ''; }
	});
}

// 2. Sub-tabs inside C/C++ Build (Tool Settings / Build Artifact)
for (const tabBtn of document.querySelectorAll('.mrs-subtab-btn')) {
	tabBtn.addEventListener('click', () => {
		for (const btn of document.querySelectorAll('.mrs-subtab-btn')) {
			btn.classList.toggle('active', btn === tabBtn);
		}
		const targetSubtab = tabBtn.dataset.subtab;
		for (const pane of document.querySelectorAll('.mrs-subtab-pane')) {
			pane.classList.toggle('active', pane.id === `subtab-${targetSubtab}`);
		}
	});
}

// 3. Tool Settings Middle Tree Selection
for (const node of document.querySelectorAll('.mrs-tool-node')) {
	node.addEventListener('click', () => {
		for (const item of document.querySelectorAll('.mrs-tool-node')) {
			item.classList.toggle('active', item === node);
		}
		const panelId = node.dataset.panel;
		for (const panel of document.querySelectorAll('.mrs-tool-panel')) {
			panel.classList.toggle('active', panel.id === `panel-${panelId}`);
		}
		const titleEl = document.getElementById('mrsDescTitle');
		const textEl = document.getElementById('mrsDescText');
		if (titleEl && textEl) {
			titleEl.textContent = node.dataset.descTitle || node.textContent.trim();
			textEl.textContent = node.dataset.descText || '';
		}
	});
}

// 4. Filter Tool Settings tree via search input (also hides empty tool groups)
const searchInput = document.getElementById('mrsTreeSearch');
const toolTree = document.querySelector('.mrs-tool-tree');
if (searchInput && toolTree) {
	const emptyNotice = document.createElement('div');
	emptyNotice.className = 'mrs-tool-empty';
	emptyNotice.textContent = '没有匹配的编译选项';
	emptyNotice.style.display = 'none';
	toolTree.append(emptyNotice);

	searchInput.addEventListener('input', () => {
		const query = searchInput.value.trim().toLowerCase();
		let visibleCount = 0;
		for (const node of toolTree.querySelectorAll('.mrs-tool-node')) {
			const text = `${node.textContent || ''} ${node.dataset.descTitle || ''} ${node.dataset.descText || ''}`.toLowerCase();
			const match = !query || text.includes(query);
			node.style.display = match ? '' : 'none';
			if (match) { visibleCount++; }
		}
		let currentHeader = null;
		let headerHasVisible = false;
		for (const child of toolTree.children) {
			if (child.classList.contains('mrs-tool-group-header')) {
				if (currentHeader) { currentHeader.style.display = !query || headerHasVisible ? '' : 'none'; }
				currentHeader = child;
				headerHasVisible = false;
			} else if (child.classList.contains('mrs-tool-node') && child.classList.contains('subnode') && child.style.display !== 'none') {
				headerHasVisible = true;
			}
		}
		if (currentHeader) { currentHeader.style.display = !query || headerHasVisible ? '' : 'none'; }
		emptyNotice.style.display = visibleCount === 0 ? '' : 'none';
	});
}

// 5. Highlight checked checkbox labels
function syncCheckboxHighlights() {
	for (const row of document.querySelectorAll('.mrs-check-row')) {
		const cb = row.querySelector('input[type="checkbox"]');
		if (cb) {
			row.classList.toggle('checked-highlight', cb.checked);
		}
	}
}
for (const cb of document.querySelectorAll('.mrs-check-row input[type="checkbox"]')) {
	cb.addEventListener('change', syncCheckboxHighlights);
}
syncCheckboxHighlights();

// 6. Target Processor ISA Composer: automatically compose -march string when base or extension checkboxes change
function updateComposedArch() {
	const baseEl = document.getElementById('tp_baseArch');
	const mulEl = document.getElementById('tp_mul');
	const atomicEl = document.getElementById('tp_atomic');
	const floatEl = document.getElementById('tp_float');
	const compEl = document.getElementById('tp_compressed');
	const zicsrEl = document.getElementById('tp_zicsr');
	const zifenceiEl = document.getElementById('tp_zifencei');
	const archInput = document.getElementById('arch');
	if (!baseEl || !archInput) { return; }

	let arch = baseEl.value || 'rv32i';
	if (mulEl?.checked) { arch += 'm'; }
	if (atomicEl?.checked) { arch += 'a'; }
	if (floatEl?.value === 'single') { arch += 'f'; }
	else if (floatEl?.value === 'double') { arch += 'fd'; }
	if (compEl?.checked) { arch += 'c'; }
	if (zicsrEl?.checked) { arch += '_zicsr'; }
	if (zifenceiEl?.checked) { arch += '_zifencei'; }
	archInput.value = arch;
}
for (const id of ['tp_baseArch', 'tp_mul', 'tp_atomic', 'tp_float', 'tp_compressed', 'tp_zicsr', 'tp_zifencei']) {
	const el = document.getElementById(id);
	if (el) { el.addEventListener('change', updateComposedArch); }
}

// 7. '+ Add', 'Clear' and item count badges for multiline list boxes
function updateListCount(textarea) {
	const badge = document.querySelector(`[data-list-count="${textarea.id}"]`);
	if (!badge) { return; }
	const count = textarea.value.split(/\r?\n/).filter(line => line.trim().length > 0).length;
	badge.textContent = String(count);
}
for (const boxTextarea of document.querySelectorAll('.mrs-list-body textarea[id]')) {
	updateListCount(boxTextarea);
	boxTextarea.addEventListener('input', () => updateListCount(boxTextarea));
}
for (const addBtn of document.querySelectorAll('button[data-list-add]')) {
	addBtn.addEventListener('click', () => {
		const targetId = addBtn.dataset.listAdd;
		const textarea = document.getElementById(targetId);
		if (!textarea) { return; }
		const placeholder = addBtn.dataset.placeholder || 'NEW_ITEM';
		const current = textarea.value.trim();
		textarea.value = current ? `${current}\n${placeholder}` : placeholder;
		updateListCount(textarea);
		textarea.focus();
	});
}
for (const clearBtn of document.querySelectorAll('button[data-list-clear]')) {
	clearBtn.addEventListener('click', () => {
		const targetId = clearBtn.dataset.listClear;
		const textarea = document.getElementById(targetId);
		if (textarea) {
			textarea.value = '';
			updateListCount(textarea);
		}
	});
}

// 8. Embedded Multi-Profile Debug Configuration Manager
const debugData = window.__RV_DEBUG_CONFIG_DATA__ || { activeProfileId: '', profiles: [] };
let debugProfiles = Array.isArray(debugData.profiles) ? debugData.profiles.map(p => ({ ...p })) : [];
let debugActiveProfileId = debugData.activeProfileId || (debugProfiles[0]?.id ?? '');
let debugSelectedProfileId = debugActiveProfileId;

const dbgListEl = document.getElementById('dbg_profileList');
const dbgProfNameEl = document.getElementById('dbg_profName');
const dbgProfModeEl = document.getElementById('dbg_profMode');
const dbgWchSpeedEl = document.getElementById('dbg_wchSpeed');
const dbgWchDownloadEl = document.getElementById('dbg_wchDownload');
const dbgWchResetEl = document.getElementById('dbg_wchReset');
const dbgWchUnderResetEl = document.getElementById('dbg_wchUnderReset');
const dbgRemoteHostEl = document.getElementById('dbg_remoteHost');
const dbgRemotePortEl = document.getElementById('dbg_remotePort');
const dbgRemoteBuildEl = document.getElementById('dbg_remoteBuild');
const dbgServerExeEl = document.getElementById('dbg_serverExe');
const dbgServerArgsEl = document.getElementById('dbg_serverArgs');
const dbgServerReadyEl = document.getElementById('dbg_serverReadyPattern');
const dbgAdvProgramEl = document.getElementById('dbg_advProgram');
const dbgAdvGdbPathEl = document.getElementById('dbg_advGdbPath');
const dbgAdvInitEl = document.getElementById('dbg_advInitCommands');
const dbgSectionWch = document.getElementById('dbg_sectionWchlink');
const dbgSectionRemote = document.getElementById('dbg_sectionRemote');
const dbgSectionServer = document.getElementById('dbg_sectionCustomServer');

function currentDebugProfile() {
	return debugProfiles.find(p => p.id === debugSelectedProfileId) || debugProfiles[0];
}

function summarizeDebugProfile(p) {
	if (p.mode === 'wchlink') { return `WCH-Link · ${p.speed || 'high'}`; }
	if (p.mode === 'custom-server') { return `Server · ${p.host || '127.0.0.1'}:${p.port || 1234}`; }
	return `GDB · ${p.host || '127.0.0.1'}:${p.port || 1234}`;
}

function updateDebugModeVisibility(mode) {
	if (!dbgSectionWch || !dbgSectionRemote || !dbgSectionServer) { return; }
	dbgSectionWch.classList.toggle('visible', mode === 'wchlink');
	dbgSectionRemote.classList.toggle('visible', mode === 'remote-gdb' || mode === 'custom-server');
	dbgSectionServer.classList.toggle('visible', mode === 'custom-server');
}

function renderDebugList() {
	if (!dbgListEl) { return; }
	dbgListEl.innerHTML = '';
	for (const p of debugProfiles) {
		const item = document.createElement('div');
		item.className = `mrs-debug-item${p.id === debugSelectedProfileId ? ' selected' : ''}`;
		const activeBadge = p.id === debugActiveProfileId ? '<span class="mrs-debug-active-pill">当前</span>' : '';
		item.innerHTML = `<div class="mrs-debug-item-top"><span class="mrs-debug-item-name"></span>${activeBadge}</div><div class="mrs-debug-item-meta">${summarizeDebugProfile(p)}</div>`;
		item.querySelector('.mrs-debug-item-name').textContent = p.name;
		item.addEventListener('click', () => {
			syncDebugFormToModel();
			debugSelectedProfileId = p.id;
			renderDebugList();
			renderDebugEditor();
		});
		dbgListEl.appendChild(item);
	}
}

function renderDebugEditor() {
	const p = currentDebugProfile();
	if (!p || !dbgProfNameEl) { return; }
	debugSelectedProfileId = p.id;
	dbgProfNameEl.value = p.name || '';
	dbgProfModeEl.value = p.mode || 'wchlink';
	dbgWchSpeedEl.value = p.speed || 'high';
	dbgWchDownloadEl.checked = p.downloadBeforeDebug !== false;
	dbgWchResetEl.checked = p.resetOnAttach !== false;
	dbgWchUnderResetEl.checked = p.connectUnderReset === true;
	dbgRemoteHostEl.value = p.host || '127.0.0.1';
	dbgRemotePortEl.value = String(p.port || 1234);
	dbgRemoteBuildEl.checked = p.buildBeforeDebug !== false;
	dbgServerExeEl.value = p.serverExecutable || '';
	dbgServerArgsEl.value = Array.isArray(p.serverArgs) ? p.serverArgs.join('\n') : '';
	dbgServerReadyEl.value = p.serverReadyPattern || '';
	dbgAdvProgramEl.value = p.program || '';
	dbgAdvGdbPathEl.value = p.gdbPath || '';
	dbgAdvInitEl.value = Array.isArray(p.initCommands) ? p.initCommands.join('\n') : '';
	updateDebugModeVisibility(p.mode || 'wchlink');
	syncCheckboxHighlights();
}

function syncDebugFormToModel() {
	const p = currentDebugProfile();
	if (!p || !dbgProfNameEl) { return; }
	p.name = (dbgProfNameEl.value || '').trim() || p.name;
	p.mode = dbgProfModeEl.value;
	p.speed = dbgWchSpeedEl.value;
	p.downloadBeforeDebug = dbgWchDownloadEl.checked;
	p.resetOnAttach = dbgWchResetEl.checked;
	p.connectUnderReset = dbgWchUnderResetEl.checked;
	p.host = (dbgRemoteHostEl.value || '127.0.0.1').trim();
	const portNum = Number(dbgRemotePortEl.value);
	p.port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 1234;
	p.buildBeforeDebug = dbgRemoteBuildEl.checked;
	p.serverExecutable = (dbgServerExeEl.value || '').trim();
	p.serverArgs = (dbgServerArgsEl.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
	p.serverReadyPattern = (dbgServerReadyEl.value || '').trim();
	p.program = (dbgAdvProgramEl.value || '').trim();
	p.gdbPath = (dbgAdvGdbPathEl.value || '').trim();
	p.initCommands = (dbgAdvInitEl.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

function newDebugId(prefix) {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function addDebugProfile(template) {
	syncDebugFormToModel();
	debugProfiles.push(template);
	debugSelectedProfileId = template.id;
	renderDebugList();
	renderDebugEditor();
}

document.getElementById('dbg_addWchBtn')?.addEventListener('click', () => {
	addDebugProfile({
		id: newDebugId('wchlink'),
		name: 'WCH-Link 调试',
		mode: 'wchlink',
		speed: 'high',
		downloadBeforeDebug: true,
		resetOnAttach: true,
		connectUnderReset: false
	});
});

document.getElementById('dbg_addPortBtn')?.addEventListener('click', () => {
	addDebugProfile({
		id: newDebugId('remote'),
		name: '自定义端口 GDB (:1234)',
		mode: 'remote-gdb',
		host: '127.0.0.1',
		port: 1234,
		buildBeforeDebug: true,
		initCommands: []
	});
});

document.getElementById('dbg_addServerBtn')?.addEventListener('click', () => {
	addDebugProfile({
		id: newDebugId('server'),
		name: '外部 QEMU virt 调试 (:1234)',
		mode: 'custom-server',
		host: '127.0.0.1',
		port: 1234,
		buildBeforeDebug: true,
		serverExecutable: 'qemu-system-riscv32',
		serverArgs: ['-machine', 'virt', '-bios', 'none', '-nographic', '-gdb', 'tcp::${port}', '-S', '-kernel', '${program}'],
		initCommands: []
	});
});

document.getElementById('dbg_setActiveBtn')?.addEventListener('click', () => {
	syncDebugFormToModel();
	debugActiveProfileId = debugSelectedProfileId;
	renderDebugList();
});

document.getElementById('dbg_dupBtn')?.addEventListener('click', () => {
	syncDebugFormToModel();
	const src = currentDebugProfile();
	if (!src) { return; }
	addDebugProfile({
		...src,
		id: newDebugId(src.mode),
		name: `${src.name} (副本)`,
		serverArgs: Array.isArray(src.serverArgs) ? [...src.serverArgs] : [],
		initCommands: Array.isArray(src.initCommands) ? [...src.initCommands] : []
	});
});

document.getElementById('dbg_delBtn')?.addEventListener('click', () => {
	if (debugProfiles.length <= 1) {
		const statusEl = document.getElementById('status');
		if (statusEl) { statusEl.textContent = '至少需要保留一个调试配置。'; }
		return;
	}
	debugProfiles = debugProfiles.filter(p => p.id !== debugSelectedProfileId);
	if (debugActiveProfileId === debugSelectedProfileId) {
		debugActiveProfileId = debugProfiles[0].id;
	}
	debugSelectedProfileId = debugProfiles[0].id;
	renderDebugList();
	renderDebugEditor();
});

dbgProfModeEl?.addEventListener('change', () => {
	syncDebugFormToModel();
	updateDebugModeVisibility(dbgProfModeEl.value);
	renderDebugList();
});

for (const el of [dbgProfNameEl, dbgWchSpeedEl, dbgRemoteHostEl, dbgRemotePortEl]) {
	el?.addEventListener('input', () => {
		syncDebugFormToModel();
		renderDebugList();
	});
}

for (const chip of document.querySelectorAll('button[data-port-preset]')) {
	chip.addEventListener('click', () => {
		if (dbgRemoteHostEl) { dbgRemoteHostEl.value = chip.dataset.host || '127.0.0.1'; }
		if (dbgRemotePortEl) { dbgRemotePortEl.value = chip.dataset.portPreset || '1234'; }
		syncDebugFormToModel();
		renderDebugList();
	});
}

document.getElementById('dbg_tplQemuBtn')?.addEventListener('click', () => {
	if (dbgServerExeEl) { dbgServerExeEl.value = 'qemu-system-riscv32'; }
	if (dbgServerArgsEl) { dbgServerArgsEl.value = ['-machine', 'virt', '-bios', 'none', '-nographic', '-gdb', 'tcp::${port}', '-S', '-kernel', '${program}'].join('\n'); }
	if (dbgRemoteHostEl) { dbgRemoteHostEl.value = '127.0.0.1'; }
	if (dbgRemotePortEl) { dbgRemotePortEl.value = '1234'; }
	syncDebugFormToModel();
	renderDebugList();
});

document.getElementById('dbg_tplOpenocdBtn')?.addEventListener('click', () => {
	if (dbgServerExeEl) { dbgServerExeEl.value = 'openocd'; }
	if (dbgServerArgsEl) { dbgServerArgsEl.value = ['-f', 'interface/ftdi/olimex-arm-usb-tiny-h.cfg', '-c', 'gdb_port ${port}'].join('\n'); }
	if (dbgRemoteHostEl) { dbgRemoteHostEl.value = '127.0.0.1'; }
	if (dbgRemotePortEl) { dbgRemotePortEl.value = '3333'; }
	syncDebugFormToModel();
	renderDebugList();
});

for (const btn of document.querySelectorAll('button[data-debug-browse]')) {
	btn.addEventListener('click', () => {
		vscode.postMessage({ type: 'browseDebugFile', field: btn.dataset.debugBrowse, values: {} });
	});
}

renderDebugList();
renderDebugEditor();

// 9. Collect all form values and post to extension host
function collectValues() {
	syncDebugFormToModel();
	const values = {};
	for (const el of document.querySelectorAll('input[id], select[id], textarea[id]')) {
		if (el.closest('#cat-debug')) { continue; }
		if (el.type === 'checkbox') {
			values[el.id] = el.checked ? 'true' : 'false';
		} else {
			values[el.id] = el.value;
		}
	}
	return values;
}

for (const button of document.querySelectorAll('button[data-action]')) {
	button.addEventListener('click', () => {
		vscode.postMessage({
			type: button.dataset.action,
			values: collectValues(),
			debugActiveProfileId,
			debugProfiles
		});
	});
}

window.addEventListener('message', event => {
	const msg = event.data || {};
	if (msg.type === 'switchCategory' && msg.category) {
		Array.from(document.querySelectorAll('.mrs-nav-item')).find(item => item.dataset.category === msg.category)?.click();
	} else if (msg.type === 'debugFilePicked') {
		if (msg.field === 'serverExecutable' && dbgServerExeEl) { dbgServerExeEl.value = msg.value || ''; }
		else if (msg.field === 'gdbPath' && dbgAdvGdbPathEl) { dbgAdvGdbPathEl.value = msg.value || ''; }
		else if (msg.field === 'program' && dbgAdvProgramEl) { dbgAdvProgramEl.value = msg.value || ''; }
		syncDebugFormToModel();
	}
	const statusEl = document.getElementById('status');
	if (statusEl && msg.status) {
		statusEl.textContent = msg.status;
	}
});
