/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi();
document.querySelector('form').addEventListener('submit', event => event.preventDefault());
for (const button of document.querySelectorAll('button[data-action]')) {
	button.addEventListener('click', () => {
		const values = Object.fromEntries([...document.querySelectorAll('input,textarea')].map(input => [input.id, input.value]));
		vscode.postMessage({ type: button.dataset.action, values });
	});
}
window.addEventListener('message', event => { document.getElementById('status').textContent = event.data.status; });
