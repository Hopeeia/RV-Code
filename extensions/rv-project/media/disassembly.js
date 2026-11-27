/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
(() => {
	const vscode = acquireVsCodeApi();
	const get = id => document.getElementById(id);
	const list = get('list');
	const statePill = get('statePill');
	const stateText = get('stateText');
	const pcBadge = get('pcBadge');
	const funcBadge = get('funcBadge');
	const errorBanner = get('errorBanner');
	const stepInBtn = get('stepIn');
	const stepOverBtn = get('stepOver');
	const toggleMixedBtn = get('toggleMixed');
	const focusPcBtn = get('focusPc');
	const refreshBtn = get('refresh');

	/** Map<normalizedAddress, HTMLElement> for O(1) Keil-style PC & breakpoint updates without DOM rebuild. */
	const rowByAddr = new Map();
	let currentPcAddr = '';
	let framePcAddr = '';
	let hasRows = false;

	function updateHeader(data) {
		stateText.textContent = data.statusText || '未在调试';
		statePill.classList.toggle('paused', Boolean(data.paused));
		statePill.classList.toggle('running', Boolean(data.active && data.running));

		pcBadge.hidden = !data.pc;
		pcBadge.textContent = data.pc ? `PC ${data.pc}` : '';
		funcBadge.hidden = !data.frameName;
		funcBadge.textContent = data.frameName ? `<${data.frameName}>` : '';

		errorBanner.hidden = !data.error;
		errorBanner.textContent = data.error || '';

		stepInBtn.disabled = !data.paused;
		stepOverBtn.disabled = !data.paused;
		refreshBtn.disabled = !data.paused;
		focusPcBtn.disabled = !hasRows;
		toggleMixedBtn.classList.toggle('active', Boolean(data.mixedMode));
	}

	function updateRowMarker(rowEl) {
		if (!rowEl) { return; }
		const isCur = rowEl.classList.contains('current-pc');
		const isFrm = rowEl.classList.contains('frame-pc');
		const hasBp = rowEl.classList.contains('has-bp');
		const marker = rowEl.querySelector('.col-marker');
		if (!marker) { return; }
		const bpDot = hasBp ? '●' : '';
		const arrow = isCur ? '▶' : (isFrm ? '▷' : '');
		marker.textContent = bpDot && arrow ? `${bpDot}${arrow}` : (arrow || bpDot);
		if (isCur) { marker.title = '当前执行位置 (PC) — 点击切换指令断点'; }
		else if (isFrm) { marker.title = '当前选中栈帧地址 — 点击切换指令断点'; }
		else if (hasBp) { marker.title = '指令断点 — 点击取消'; }
		else { marker.title = '点击设置指令断点'; }
	}

	/**
	 * Keil-style edge-triggered scrolling:
	 * - forceCenter=true: center the PC row (used on initial load, cross-function jump, or "定位 PC").
	 * - forceCenter=false: do NOT scroll if the PC row is already comfortably inside the viewport!
	 */
	function scrollToPc(forceCenter) {
		const target = (framePcAddr && rowByAddr.get(framePcAddr)) || (currentPcAddr && rowByAddr.get(currentPcAddr));
		if (!target) { return; }
		if (forceCenter) {
			target.scrollIntoView({ block: 'center', behavior: 'instant' });
			return;
		}
		const listRect = list.getBoundingClientRect();
		const rowRect = target.getBoundingClientRect();
		const safeMargin = 72; // ~3-4 instruction rows
		if (rowRect.top >= listRect.top + safeMargin && rowRect.bottom <= listRect.bottom - safeMargin) {
			return; // Already comfortably in view — keep viewport rock-steady like Keil!
		}
		target.scrollIntoView({ block: 'center', behavior: 'instant' });
	}

	function applyPcAndBreakpoints(topPc, framePc, breakpoints, ensureVisible) {
		const oldCur = currentPcAddr ? rowByAddr.get(currentPcAddr) : undefined;
		const oldFrm = framePcAddr ? rowByAddr.get(framePcAddr) : undefined;

		if (oldCur && currentPcAddr !== topPc) {
			oldCur.classList.remove('current-pc');
			updateRowMarker(oldCur);
		}
		if (oldFrm && framePcAddr !== framePc) {
			oldFrm.classList.remove('frame-pc');
			updateRowMarker(oldFrm);
		}

		currentPcAddr = topPc || '';
		framePcAddr = framePc || '';

		const newCur = currentPcAddr ? rowByAddr.get(currentPcAddr) : undefined;
		const newFrm = framePcAddr ? rowByAddr.get(framePcAddr) : undefined;
		if (newCur) {
			newCur.classList.add('current-pc');
			updateRowMarker(newCur);
		}
		if (newFrm) {
			newFrm.classList.add('frame-pc');
			updateRowMarker(newFrm);
		}

		if (Array.isArray(breakpoints)) {
			const bpSet = new Set(breakpoints);
			for (const [addr, el] of rowByAddr.entries()) {
				const shouldHave = bpSet.has(addr);
				if (el.classList.contains('has-bp') !== shouldHave) {
					el.classList.toggle('has-bp', shouldHave);
					updateRowMarker(el);
				}
			}
		}

		if (ensureVisible) {
			scrollToPc(false);
		}
	}

	function renderFullRows(data) {
		rowByAddr.clear();
		currentPcAddr = data.topPc || '';
		framePcAddr = data.framePc || '';
		const rows = Array.isArray(data.rows) ? data.rows : [];
		hasRows = rows.length > 0;
		updateHeader(data);

		if (!hasRows) {
			const empty = document.createElement('div');
			empty.className = 'asm-empty';
			empty.textContent = data.active
				? (data.running ? '目标正在运行，暂停或命中断点后将在此显示当前 PC 处的反汇编指令…' : '暂无反汇编数据，可点击右上角「刷新」。')
				: '启动调试后，将自动在此显示 Keil 风格反汇编窗口（单步不闪烁、支持混合源码与指令断点）。';
			list.replaceChildren(empty);
			return;
		}

		const fragment = document.createDocumentFragment();

		if (data.hasMoreUp) {
			const loadUpBtn = document.createElement('button');
			loadUpBtn.type = 'button';
			loadUpBtn.className = 'asm-load-more';
			loadUpBtn.textContent = '▲ 向上加载更多指令';
			loadUpBtn.onclick = () => vscode.postMessage({ type: 'loadMore', direction: 'up' });
			fragment.append(loadUpBtn);
		}

		let lastSymbol = '';
		for (const row of rows) {
			if (row.symbol && row.symbol !== lastSymbol) {
				lastSymbol = row.symbol;
				const sym = document.createElement('div');
				sym.className = 'asm-symbol-row';
				sym.textContent = `<${row.symbol}>:`;
				fragment.append(sym);
			}
			if (data.mixedMode && row.source) {
				const srcRow = document.createElement('div');
				srcRow.className = 'asm-source-row';
				srcRow.title = `${row.source.fullPath}:${row.source.line}（双击跳转到源码）`;
				const loc = document.createElement('span');
				loc.className = 'asm-source-loc';
				loc.textContent = `${row.source.file}:${row.source.line}`;
				const code = document.createElement('span');
				code.className = 'asm-source-code';
				code.textContent = row.source.text;
				srcRow.append(loc, code);
				srcRow.ondblclick = () => vscode.postMessage({
					type: 'openSource',
					file: row.source.fullPath,
					line: row.source.line
				});
				fragment.append(srcRow);
			}

			const item = document.createElement('div');
			item.className = 'asm-row';
			item.dataset.addr = row.normalizedAddress;
			if (row.isFramePc) { item.classList.add('frame-pc'); }
			if (row.isCurrentPc) { item.classList.add('current-pc'); }
			if (row.hasBreakpoint) { item.classList.add('has-bp'); }

			const marker = document.createElement('span');
			marker.className = 'col-marker';
			marker.onclick = () => vscode.postMessage({ type: 'toggleBreakpoint', address: row.normalizedAddress });

			const addr = document.createElement('span');
			addr.className = 'col-addr';
			addr.textContent = row.address;

			const bytes = document.createElement('span');
			bytes.className = 'col-bytes';
			bytes.textContent = row.bytes;

			const inst = document.createElement('span');
			inst.className = 'col-inst';
			const mnemonic = document.createElement('span');
			mnemonic.className = 'asm-mnemonic';
			mnemonic.textContent = row.mnemonic;
			const operands = document.createElement('span');
			operands.className = 'asm-operands';
			operands.textContent = row.operands;
			inst.append(mnemonic, operands);

			item.append(marker, addr, bytes, inst);
			updateRowMarker(item);
			rowByAddr.set(row.normalizedAddress, item);
			fragment.append(item);
		}

		if (data.hasMoreDown) {
			const loadDownBtn = document.createElement('button');
			loadDownBtn.type = 'button';
			loadDownBtn.className = 'asm-load-more';
			loadDownBtn.textContent = '▼ 向下加载更多指令';
			loadDownBtn.onclick = () => vscode.postMessage({ type: 'loadMore', direction: 'down' });
			fragment.append(loadDownBtn);
		}

		list.replaceChildren(fragment);
		if (data.centerOnPc) {
			scrollToPc(true);
		}
	}

	stepInBtn.onclick = () => vscode.postMessage({ type: 'stepIn' });
	stepOverBtn.onclick = () => vscode.postMessage({ type: 'stepOver' });
	toggleMixedBtn.onclick = () => vscode.postMessage({ type: 'toggleMixed' });
	focusPcBtn.onclick = () => scrollToPc(true);
	refreshBtn.onclick = () => vscode.postMessage({ type: 'refresh' });

	window.addEventListener('message', ({ data }) => {
		if (!data || !data.type) { return; }
		if (data.type === 'status') {
			updateHeader(data);
		} else if (data.type === 'pcUpdate') {
			updateHeader(data);
			applyPcAndBreakpoints(data.topPc, data.framePc, data.breakpoints, Boolean(data.ensureVisible));
		} else if (data.type === 'rows') {
			renderFullRows(data);
		}
	});

	vscode.postMessage({ type: 'ready' });
})();
