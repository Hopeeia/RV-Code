/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import { OpenAiCompatibleProvider } from './openaiProvider';
import { registerRvLanguageModelTools } from './tools';
import { registerRvChatParticipant } from './chatParticipant';

export function activate(context: vscode.ExtensionContext): void {
	const provider = new OpenAiCompatibleProvider();
	context.subscriptions.push(
		provider,
		vscode.lm.registerLanguageModelChatProvider('rvcode-openai', provider)
	);
	registerRvLanguageModelTools(context);
	registerRvChatParticipant(context);
}

export function deactivate(): void {
	// Resources are disposed via context.subscriptions.
}
