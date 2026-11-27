/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi();
const initialData = window.__RV_NEW_PROJECT_DATA__ || { isZh: true, catalog: [], toolchains: [] };
let isZh = Boolean(initialData.isZh);
const catalog = Array.isArray(initialData.catalog) ? initialData.catalog : [];
let toolchains = Array.isArray(initialData.toolchains) ? initialData.toolchains : [];

let activeFamily = 'ALL';
let selectedMcuId = catalog[0]?.id || '';
let toolchainValid = false;

const projectNameEl = document.getElementById('projectName');
const targetFolderEl = document.getElementById('targetFolder');
const mcuSearchEl = document.getElementById('mcuSearch');
const mcuListEl = document.getElementById('mcuList');
const mcuDetailEl = document.getElementById('mcuDetail');
const toolchainPresetEl = document.getElementById('toolchainPreset');
const toolchainRootEl = document.getElementById('toolchainRoot');
const toolchainPrefixEl = document.getElementById('toolchainPrefix');
const toolchainStatusEl = document.getElementById('toolchainStatus');
const formErrorEl = document.getElementById('formError');

function formatMem(mcu) {
	if (mcu.isQemuVirt) {
		return `RAM ${Math.round(mcu.ramKB / 1024)} MB @ 0x80000000`;
	}
	return `${mcu.flashKB} KB Flash / ${mcu.ramKB} KB SRAM`;
}

function renderToolchainOptions() {
	const currentValue = toolchainPresetEl.value;
	toolchainPresetEl.innerHTML = '';
	const placeholder = document.createElement('option');
	placeholder.value = '';
	placeholder.textContent = isZh ? '— 请选择 RISC-V GCC 工具链（必选，不自动填充）—' : '— Select a RISC-V GCC Toolchain (Required, No Default) —';
	toolchainPresetEl.appendChild(placeholder);

	for (let i = 0; i < toolchains.length; i++) {
		const tc = toolchains[i];
		const opt = document.createElement('option');
		opt.value = String(i);
		opt.textContent = `${tc.label}  [${tc.root}]`;
		toolchainPresetEl.appendChild(opt);
	}
	toolchainPresetEl.value = currentValue && Number(currentValue) < toolchains.length ? currentValue : '';
}

function renderMcuDetail() {
	const mcu = catalog.find(item => item.id === selectedMcuId);
	if (!mcu) {
		mcuDetailEl.innerHTML = `<p style="color:var(--np-muted)">${isZh ? '请从左侧列表选择目标芯片或开发板。' : 'Select a target MCU or board from the list.'}</p>`;
		return;
	}
	const qemuNote = mcu.isQemuVirt
		? `<div class="np-qemu-note">${isZh
			? '<strong>QEMU virt 仿真板说明：</strong>将生成 RAM 链接脚本（<code>ORIGIN = 0x80000000</code>）与 NS16550A UART0 示例。RV-Code 不内置 QEMU，编译后可使用外部安装的 <code>qemu-system-riscv32 -machine virt -bios none -nographic -kernel Build/Debug/Firmware.elf</code> 运行仿真。'
			: '<strong>QEMU virt Board Note:</strong> Generates a RAM linker script (<code>ORIGIN = 0x80000000</code>) and NS16550A UART0 sample. QEMU is not bundled; run with external <code>qemu-system-riscv32 -machine virt -bios none -nographic -kernel Build/Debug/Firmware.elf</code>.'
		}</div>`
		: '';
	mcuDetailEl.innerHTML = `
		<h3>${mcu.id}</h3>
		<div style="font-size:12px;color:var(--np-muted)">${mcu.description}</div>
		<div class="np-detail-grid">
			<span class="np-detail-key">${isZh ? '内核 / 平台' : 'Core / Platform'}</span><span>${mcu.core}</span>
			<span class="np-detail-key">${isZh ? '封装 / 形态' : 'Package'}</span><span>${mcu.packageName}</span>
			<span class="np-detail-key">ISA (-march)</span><span><code>${mcu.arch}</code></span>
			<span class="np-detail-key">ABI (-mabi)</span><span><code>${mcu.abi}</code></span>
			<span class="np-detail-key">${isZh ? '存储资源' : 'Memory'}</span><span>${formatMem(mcu)}</span>
		</div>
		${qemuNote}
	`;
}

function renderMcuList() {
	const query = (mcuSearchEl.value || '').trim().toLowerCase();
	const filtered = catalog.filter(mcu => {
		if (activeFamily !== 'ALL' && mcu.family !== activeFamily) { return false; }
		if (!query) { return true; }
		return `${mcu.id} ${mcu.series} ${mcu.core} ${mcu.arch} ${mcu.description}`.toLowerCase().includes(query);
	});
	mcuListEl.innerHTML = '';
	if (!filtered.length) {
		mcuListEl.innerHTML = `<div style="padding:12px;color:var(--np-muted);text-align:center;">${isZh ? '没有匹配的芯片或开发板' : 'No matching MCU or board'}</div>`;
		return;
	}
	if (!filtered.some(item => item.id === selectedMcuId)) {
		selectedMcuId = filtered[0].id;
	}
	for (const mcu of filtered) {
		const item = document.createElement('div');
		item.className = `np-mcu-item${mcu.id === selectedMcuId ? ' selected' : ''}`;
		item.dataset.mcuId = mcu.id;
		const badgeText = mcu.isQemuVirt ? 'QEMU virt' : mcu.family;
		item.innerHTML = `
			<div class="np-mcu-item-top">
				<span class="np-mcu-id">${mcu.id}</span>
				<span class="np-badge">${badgeText}</span>
			</div>
			<div class="np-mcu-meta">${mcu.core} · ${formatMem(mcu)}</div>
		`;
		item.addEventListener('click', () => {
			selectedMcuId = mcu.id;
			for (const el of mcuListEl.querySelectorAll('.np-mcu-item')) {
				el.classList.toggle('selected', el.dataset.mcuId === selectedMcuId);
			}
			renderMcuDetail();
		});
		mcuListEl.appendChild(item);
	}
	renderMcuDetail();
}

function showToolchainValidation(validation) {
	toolchainValid = Boolean(validation && validation.valid);
	if (!toolchainRootEl.value.trim()) {
		toolchainStatusEl.className = 'np-status warn';
		toolchainStatusEl.textContent = validation?.message || (isZh ? '尚未选择工具链' : 'No toolchain selected');
		return;
	}
	toolchainStatusEl.className = toolchainValid ? 'np-status ok' : 'np-status err';
	toolchainStatusEl.textContent = (toolchainValid ? '✓ ' : '✕ ') + (validation?.message || '');
}

let validateTimer;
function scheduleToolchainValidation() {
	clearTimeout(validateTimer);
	validateTimer = setTimeout(() => {
		vscode.postMessage({
			type: 'validateToolchain',
			root: toolchainRootEl.value,
			prefix: toolchainPrefixEl.value
		});
	}, 150);
}

for (const tab of document.querySelectorAll('#familyTabs .np-tab')) {
	tab.addEventListener('click', () => {
		activeFamily = tab.dataset.family || 'ALL';
		for (const el of document.querySelectorAll('#familyTabs .np-tab')) {
			el.classList.toggle('active', el === tab);
		}
		renderMcuList();
	});
}

mcuSearchEl.addEventListener('input', renderMcuList);

toolchainPresetEl.addEventListener('change', () => {
	const idx = toolchainPresetEl.value;
	if (idx === '') {
		toolchainRootEl.value = '';
		toolchainPrefixEl.value = '';
		scheduleToolchainValidation();
		return;
	}
	const tc = toolchains[Number(idx)];
	if (tc) {
		toolchainRootEl.value = tc.root;
		toolchainPrefixEl.value = tc.prefix || '';
		scheduleToolchainValidation();
	}
});

toolchainRootEl.addEventListener('input', () => {
	toolchainPresetEl.value = '';
	scheduleToolchainValidation();
});
toolchainPrefixEl.addEventListener('input', scheduleToolchainValidation);

document.getElementById('browseFolderBtn').addEventListener('click', () => {
	vscode.postMessage({ type: 'browseFolder' });
});
document.getElementById('browseToolchainBtn').addEventListener('click', () => {
	vscode.postMessage({ type: 'browseToolchain' });
});
document.getElementById('cancelBtn').addEventListener('click', () => {
	vscode.postMessage({ type: 'cancel' });
});

document.getElementById('createBtn').addEventListener('click', () => {
	formErrorEl.textContent = '';
	const projectName = (projectNameEl.value || '').trim();
	const targetFolder = (targetFolderEl.value || '').trim();
	const toolchainRoot = (toolchainRootEl.value || '').trim();
	const toolchainPrefix = (toolchainPrefixEl.value || '').trim();
	const modeEl = document.querySelector('input[name="projectMode"]:checked');
	const isBlank = !modeEl || modeEl.value === 'blank';

	if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(projectName)) {
		formErrorEl.textContent = isZh
			? '工程名称必须以字母或下划线开头，且仅包含字母、数字、下划线或连字符。'
			: 'Project name must start with a letter or underscore and contain only letters, digits, underscores, or hyphens.';
		projectNameEl.focus();
		return;
	}
	if (!targetFolder) {
		formErrorEl.textContent = isZh ? '请选择工程保存目录。' : 'Please select a destination folder.';
		targetFolderEl.focus();
		return;
	}
	if (!selectedMcuId) {
		formErrorEl.textContent = isZh ? '请选择目标 MCU 或开发板。' : 'Please select a target MCU or board.';
		return;
	}
	if (!toolchainRoot) {
		formErrorEl.textContent = isZh
			? '请显式选择或指定 RISC-V GCC 编译工具链（不自动默认填充）。'
			: 'Please explicitly select or browse a RISC-V GCC toolchain (no default is pre-filled).';
		toolchainPresetEl.focus();
		return;
	}
	vscode.postMessage({
		type: 'create',
		payload: {
			projectName,
			targetFolder,
			mcuId: selectedMcuId,
			isBlank,
			toolchainRoot,
			toolchainPrefix
		}
	});
});

window.addEventListener('message', event => {
	const msg = event.data || {};
	switch (msg.type) {
		case 'init':
			isZh = Boolean(msg.isZh);
			if (Array.isArray(msg.toolchains)) {
				toolchains = msg.toolchains;
				renderToolchainOptions();
			}
			break;
		case 'folderSelected':
			targetFolderEl.value = msg.folder || '';
			if (!projectNameEl.value.trim() && msg.suggestedName) {
				projectNameEl.value = msg.suggestedName;
			}
			break;
		case 'toolchainSelected':
			toolchainPresetEl.value = '';
			toolchainRootEl.value = msg.root || '';
			toolchainPrefixEl.value = msg.prefix || '';
			showToolchainValidation(msg.validation);
			break;
		case 'toolchainValidation':
			showToolchainValidation(msg.validation);
			break;
		case 'createError':
			formErrorEl.textContent = msg.message || (isZh ? '创建工程失败' : 'Failed to create project');
			break;
	}
});

renderToolchainOptions();
renderMcuList();
vscode.postMessage({ type: 'ready' });
