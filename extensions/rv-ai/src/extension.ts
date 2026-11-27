/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import { NativeChatModelProvider, ProviderVendorId } from './openaiProvider';
import { registerRvLanguageModelTools } from './tools';
import { registerRvChatParticipant } from './chatParticipant';

const NATIVE_VENDORS: readonly ProviderVendorId[] = [
	'openai-compatible',
	'deepseek',
	'openai',
	'anthropic',
	'ollama'
];

export function activate(context: vscode.ExtensionContext): void {
	for (const vendor of NATIVE_VENDORS) {
		const provider = new NativeChatModelProvider(vendor);
		context.subscriptions.push(
			provider,
			vscode.lm.registerLanguageModelChatProvider(vendor, provider)
		);
	}
	registerRvLanguageModelTools(context);
	registerRvChatParticipant(context);
}

export function deactivate(): void {
	// Resources are disposed via context.subscriptions.
}
