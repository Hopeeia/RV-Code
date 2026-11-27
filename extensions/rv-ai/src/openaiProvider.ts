/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';

interface OpenAiMessage {
	role: 'system' | 'user' | 'assistant' | 'tool';
	content: string | null;
	tool_call_id?: string;
	tool_calls?: Array<{
		id: string;
		type: 'function';
		function: { name: string; arguments: string };
	}>;
}

interface OpenAiToolDef {
	type: 'function';
	function: {
		name: string;
		description: string;
		parameters: Record<string, unknown>;
	};
}

interface PendingToolCall {
	id: string;
	name: string;
	arguments: string;
}

function convertMessages(messages: readonly vscode.LanguageModelChatRequestMessage[]): OpenAiMessage[] {
	const out: OpenAiMessage[] = [];
	for (const msg of messages) {
		const textParts: string[] = [];
		const toolCalls: NonNullable<OpenAiMessage['tool_calls']> = [];
		const toolResults: Array<{ callId: string; text: string }> = [];

		for (const part of msg.content) {
			if (part instanceof vscode.LanguageModelTextPart) {
				textParts.push(part.value);
			} else if (part instanceof vscode.LanguageModelToolCallPart) {
				toolCalls.push({
					id: part.callId,
					type: 'function',
					function: {
						name: part.name,
						arguments: JSON.stringify(part.input ?? {})
					}
				});
			} else if (part instanceof vscode.LanguageModelToolResultPart) {
				const resultText = part.content.map(c => {
					if (c instanceof vscode.LanguageModelTextPart) { return c.value; }
					if (c instanceof vscode.LanguageModelDataPart) { return new TextDecoder().decode(c.data); }
					return String(c);
				}).join('\n');
				toolResults.push({ callId: part.callId, text: resultText });
			}
		}

		if (toolResults.length > 0) {
			for (const res of toolResults) {
				out.push({ role: 'tool', tool_call_id: res.callId, content: res.text });
			}
			if (textParts.length > 0) {
				out.push({ role: 'user', content: textParts.join('\n') });
			}
			continue;
		}

		const role: OpenAiMessage['role'] = msg.role === vscode.LanguageModelChatMessageRole.Assistant ? 'assistant' : 'user';
		if (role === 'assistant' && toolCalls.length > 0) {
			out.push({
				role: 'assistant',
				content: textParts.length ? textParts.join('') : null,
				tool_calls: toolCalls
			});
		} else {
			out.push({ role, content: textParts.join('') });
		}
	}
	return out;
}

function convertTools(tools: readonly vscode.LanguageModelChatTool[] | undefined): OpenAiToolDef[] | undefined {
	if (!tools?.length) { return undefined; }
	return tools.map(tool => ({
		type: 'function',
		function: {
			name: tool.name,
			description: tool.description || tool.name,
			parameters: (tool.inputSchema && typeof tool.inputSchema === 'object'
				? tool.inputSchema
				: { type: 'object', properties: {} }) as Record<string, unknown>
		}
	}));
}

export class OpenAiCompatibleProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
	private readonly onChangeEmitter = new vscode.EventEmitter<void>();
	readonly onDidChangeLanguageModelChatInformation = this.onChangeEmitter.event;
	private readonly configSub: vscode.Disposable;

	constructor() {
		this.configSub = vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('rvcode.ai')) {
				this.onChangeEmitter.fire();
			}
		});
	}

	private getSettings() {
		const cfg = vscode.workspace.getConfiguration('rvcode.ai');
		const baseUrl = (cfg.get<string>('baseUrl') || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
		const apiKey = (cfg.get<string>('apiKey') || '').trim();
		const primary = (cfg.get<string>('model') || 'gpt-4o').trim();
		const extras = (cfg.get<string[]>('models') || []).map(m => m.trim()).filter(Boolean);
		const modelIds = Array.from(new Set([primary, ...extras].filter(Boolean)));
		return { baseUrl, apiKey, modelIds };
	}

	provideLanguageModelChatInformation(
		_options: vscode.PrepareLanguageModelChatModelOptions,
		_token: vscode.CancellationToken
	): vscode.LanguageModelChatInformation[] {
		const { baseUrl, modelIds } = this.getSettings();
		let host = baseUrl;
		try { host = new URL(baseUrl).host; } catch { /* ignore */ }
		return modelIds.map(id => ({
			id,
			name: id,
			family: id,
			version: '1.0',
			detail: host,
			tooltip: `RV-Code OpenAI Compatible (${baseUrl})`,
			maxInputTokens: 128_000,
			maxOutputTokens: 8_192,
			capabilities: {
				toolCalling: true,
				imageInput: false
			}
		}));
	}

	async provideLanguageModelChatResponse(
		model: vscode.LanguageModelChatInformation,
		messages: readonly vscode.LanguageModelChatRequestMessage[],
		options: vscode.ProvideLanguageModelChatResponseOptions,
		progress: vscode.Progress<vscode.LanguageModelResponsePart>,
		token: vscode.CancellationToken
	): Promise<void> {
		const { baseUrl, apiKey } = this.getSettings();
		const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
		const openAiMessages = convertMessages(messages);
		const openAiTools = convertTools(options.tools);

		const body: Record<string, unknown> = {
			model: model.id,
			messages: openAiMessages,
			stream: true
		};
		if (openAiTools?.length) {
			body.tools = openAiTools;
			body.tool_choice = options.toolMode === vscode.LanguageModelChatToolMode.Required ? 'required' : 'auto';
		}

		const controller = new AbortController();
		const cancelSub = token.onCancellationRequested(() => controller.abort());
		try {
			const headers: Record<string, string> = { 'Content-Type': 'application/json' };
			if (apiKey) { headers.Authorization = `Bearer ${apiKey}`; }

			const response = await fetch(endpoint, {
				method: 'POST',
				headers,
				body: JSON.stringify(body),
				signal: controller.signal
			});
			if (!response.ok) {
				const errText = await response.text().catch(() => '');
				throw new Error(`Model request failed (HTTP ${response.status} from ${endpoint}): ${errText.slice(0, 400)}`);
			}
			if (!response.body) {
				throw new Error('Model response stream was empty.');
			}

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = '';
			const pendingCalls = new Map<number, PendingToolCall>();

			const flushLine = (rawLine: string) => {
				const line = rawLine.trim();
				if (!line.startsWith('data:')) { return; }
				const payload = line.slice(5).trim();
				if (!payload || payload === '[DONE]') { return; }
				let parsed: {
					choices?: Array<{
						delta?: {
							content?: string | null;
							tool_calls?: Array<{
								index?: number;
								id?: string;
								function?: { name?: string; arguments?: string };
							}>;
						};
					}>;
				};
				try { parsed = JSON.parse(payload); } catch { return; }
				const delta = parsed.choices?.[0]?.delta;
				if (!delta) { return; }
				if (typeof delta.content === 'string' && delta.content.length > 0) {
					progress.report(new vscode.LanguageModelTextPart(delta.content));
				}
				if (Array.isArray(delta.tool_calls)) {
					for (const tc of delta.tool_calls) {
						const idx = tc.index ?? 0;
						const entry = pendingCalls.get(idx) ?? {
							id: tc.id || `call_${idx}_${Date.now()}`,
							name: '',
							arguments: ''
						};
						if (tc.id) { entry.id = tc.id; }
						if (tc.function?.name) { entry.name += tc.function.name; }
						if (tc.function?.arguments) { entry.arguments += tc.function.arguments; }
						pendingCalls.set(idx, entry);
					}
				}
			};

			while (true) {
				const { done, value } = await reader.read();
				if (done) { break; }
				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split(/\r?\n/);
				buffer = lines.pop() ?? '';
				for (const line of lines) { flushLine(line); }
			}
			if (buffer.trim()) { flushLine(buffer); }

			for (const call of pendingCalls.values()) {
				if (!call.name) { continue; }
				let parsedInput: Record<string, unknown> = {};
				try {
					parsedInput = call.arguments.trim() ? JSON.parse(call.arguments) : {};
				} catch {
					parsedInput = { raw: call.arguments };
				}
				progress.report(new vscode.LanguageModelToolCallPart(call.id, call.name, parsedInput));
			}
		} finally {
			cancelSub.dispose();
		}
	}

	async provideTokenCount(
		_model: vscode.LanguageModelChatInformation,
		text: string | vscode.LanguageModelChatRequestMessage,
		_token: vscode.CancellationToken
	): Promise<number> {
		if (typeof text === 'string') {
			return Math.ceil(text.length / 3.5);
		}
		let chars = 0;
		for (const part of text.content) {
			if (part instanceof vscode.LanguageModelTextPart) { chars += part.value.length; }
			else if (part instanceof vscode.LanguageModelToolCallPart) { chars += part.name.length + JSON.stringify(part.input).length; }
			else if (part instanceof vscode.LanguageModelToolResultPart) { chars += JSON.stringify(part.content).length; }
		}
		return Math.ceil(chars / 3.5);
	}

	dispose(): void {
		this.configSub.dispose();
		this.onChangeEmitter.dispose();
	}
}
