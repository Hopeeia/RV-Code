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
	const focusPcBtn = get('focusPc');
	const refreshBtn = get('refresh');

	function scrollToPc() {
		const target = list.querySelector('.asm-row.frame-pc') || list.querySelector('.asm-row.current-pc');
		if (target) {
			target.scrollIntoView({ block: 'center', behavior: 'instant' });
		}
	}

	stepInBtn.onclick = () => vscode.postMessage({ type: 'stepIn' });
	stepOverBtn.onclick = () => vscode.postMessage({ type: 'stepOver' });
	focusPcBtn.onclick = () => scrollToPc();
	refreshBtn.onclick = () => vscode.postMessage({ type: 'refresh' });

	window.addEventListener('message', ({ data }) => {
		if (data.type !== 'state') { return; }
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
		focusPcBtn.disabled = !data.rows || data.rows.length === 0;

		if (!data.rows || data.rows.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'asm-empty';
			empty.textContent = data.active
				? (data.running ? '目标正在运行，暂停或命中断点后将在此显示当前 PC 处的纯汇编指令…' : '暂无反汇编数据，可点击右上角「刷新」。')
				: '启动 WCH-Link 硬件调试后，将自动在此显示纯汇编窗口并标记当前 PC 执行位置。';
			list.replaceChildren(empty);
			return;
		}

		const fragment = document.createDocumentFragment();
		let lastSymbol = '';
		for (const row of data.rows) {
			if (row.symbol && row.symbol !== lastSymbol) {
				lastSymbol = row.symbol;
				const sym = document.createElement('div');
				sym.className = 'asm-symbol-row';
				sym.textContent = `<${row.symbol}>:`;
				fragment.append(sym);
			}
			const item = document.createElement('div');
			item.className = 'asm-row';
			if (row.isFramePc) { item.classList.add('frame-pc'); }
			if (row.isCurrentPc) { item.classList.add('current-pc'); }

			const marker = document.createElement('span');
			marker.className = 'col-marker';
			marker.textContent = row.isCurrentPc ? '▶' : (row.isFramePc ? '▷' : '');
			if (row.isCurrentPc) { marker.title = '当前执行位置 (PC)'; }
			else if (row.isFramePc) { marker.title = '当前选中栈帧地址'; }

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
			fragment.append(item);
		}
		list.replaceChildren(fragment);
		scrollToPc();
	});

	vscode.postMessage({ type: 'ready' });
})();
