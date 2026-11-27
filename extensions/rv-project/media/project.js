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

// 8. Collect all form values and post to extension host
function collectValues() {
	const values = {};
	for (const el of document.querySelectorAll('input[id], select[id], textarea[id]')) {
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
		vscode.postMessage({ type: button.dataset.action, values: collectValues() });
	});
}

window.addEventListener('message', event => {
	const statusEl = document.getElementById('status');
	if (statusEl && event.data.status) {
		statusEl.textContent = event.data.status;
	}
});
