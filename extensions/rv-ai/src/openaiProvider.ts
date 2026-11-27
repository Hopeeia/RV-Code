/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';

export type ProviderVendorId = 'openai-compatible' | 'deepseek' | 'openai' | 'anthropic' | 'ollama';

interface ProviderPrepareOptions extends vscode.PrepareLanguageModelChatModelOptions {
	readonly configuration?: Record<string, unknown>;
}

interface ProviderResponseOptions extends vscode.ProvideLanguageModelChatResponseOptions {
	readonly modelConfiguration?: Record<string, unknown>;
}

interface EndpointSpec {
	protocol: 'openai' | 'anthropic';
	baseUrl: string;
	apiKey: string;
}

export interface RvLanguageModelInfo extends vscode.LanguageModelChatInformation {
	readonly maxContextWindowTokens?: number;
	readonly configurationSchema?: Record<string, unknown>;
	readonly _endpoint: EndpointSpec;
}

const CONTEXT_WINDOW_PRESETS: Record<string, number> = {
	'64k': 64_000,
	'128k': 128_000,
	'200k': 200_000,
	'256k': 256_000,
	'512k': 512_000,
	'1m': 1_000_000
};

const ONE_MILLION_MODEL_RE = /(gpt-4\.1|gpt-5|gemini-1\.5|gemini-2|gemini-3|qwen-long|qwen3|[-_:]1m\b)/i;

export function resolveContextWindowTokens(setting: unknown, modelId: string, defaultTokens: number): number {
	if (typeof setting === 'number' && Number.isFinite(setting) && setting >= 4_096) {
		return Math.min(Math.round(setting), 2_000_000);
	}
	const raw = asString(setting).toLowerCase();
	if (raw && raw !== 'auto' && raw !== 'default') {
		if (CONTEXT_WINDOW_PRESETS[raw] !== undefined) {
			return CONTEXT_WINDOW_PRESETS[raw];
		}
		const num = Number(raw.replace(/[,_]/g, ''));
		if (Number.isFinite(num) && num >= 4_096) {
			return Math.min(Math.round(num), 2_000_000);
		}
	}
	if (ONE_MILLION_MODEL_RE.test(modelId)) {
		return 1_000_000;
	}
	return defaultTokens;
}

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

function asString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function splitModelIds(raw: string): string[] {
	return Array.from(new Set(raw.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)));
}

function normalizeBaseUrl(raw: string, fallback: string): string {
	return (raw || fallback).trim().replace(/\/+$/, '');
}

function extractHost(url: string): string {
	try { return new URL(url).host; } catch { return url; }
}

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string>, timeoutMs: number, token?: vscode.CancellationToken): Promise<T | undefined> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const sub = token?.onCancellationRequested(() => controller.abort());
	try {
		const res = await fetch(url, { headers, signal: controller.signal });
		if (!res.ok) { return undefined; }
		return await res.json() as T;
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
		sub?.dispose();
	}
}

function convertOpenAiMessages(messages: readonly vscode.LanguageModelChatRequestMessage[]): OpenAiMessage[] {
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

function convertOpenAiTools(tools: readonly vscode.LanguageModelChatTool[] | undefined): OpenAiToolDef[] | undefined {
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

async function streamOpenAiResponse(
	model: RvLanguageModelInfo,
	messages: readonly vscode.LanguageModelChatRequestMessage[],
	options: ProviderResponseOptions,
	progress: vscode.Progress<vscode.LanguageModelResponsePart>,
	token: vscode.CancellationToken
): Promise<void> {
	const { baseUrl, apiKey } = model._endpoint;
	const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
	const openAiMessages = convertOpenAiMessages(messages);
	const openAiTools = convertOpenAiTools(options.tools);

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
		if (!response.body) { throw new Error('Model response stream was empty.'); }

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

async function streamAnthropicResponse(
	model: RvLanguageModelInfo,
	messages: readonly vscode.LanguageModelChatRequestMessage[],
	options: ProviderResponseOptions,
	progress: vscode.Progress<vscode.LanguageModelResponsePart>,
	token: vscode.CancellationToken
): Promise<void> {
	const { baseUrl, apiKey } = model._endpoint;
	const endpoint = baseUrl.endsWith('/v1/messages') ? baseUrl : `${baseUrl}/v1/messages`;

	const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
	for (const msg of messages) {
		const blocks: Array<Record<string, unknown>> = [];
		for (const part of msg.content) {
			if (part instanceof vscode.LanguageModelTextPart && part.value) {
				blocks.push({ type: 'text', text: part.value });
			} else if (part instanceof vscode.LanguageModelToolCallPart) {
				blocks.push({ type: 'tool_use', id: part.callId, name: part.name, input: part.input ?? {} });
			} else if (part instanceof vscode.LanguageModelToolResultPart) {
				const text = part.content.map(c => c instanceof vscode.LanguageModelTextPart ? c.value : String(c)).join('\n');
				blocks.push({ type: 'tool_result', tool_use_id: part.callId, content: text });
			}
		}
		if (!blocks.length) { continue; }
		const role: 'user' | 'assistant' = msg.role === vscode.LanguageModelChatMessageRole.Assistant ? 'assistant' : 'user';
		const prev = anthropicMessages[anthropicMessages.length - 1];
		if (prev && prev.role === role) {
			prev.content.push(...blocks);
		} else {
			anthropicMessages.push({ role, content: blocks });
		}
	}

	const anthropicTools = options.tools?.length
		? options.tools.map(t => ({
			name: t.name,
			description: t.description || t.name,
			input_schema: (t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} })
		}))
		: undefined;

	const body: Record<string, unknown> = {
		model: model.id,
		max_tokens: model.maxOutputTokens || 8192,
		messages: anthropicMessages,
		stream: true
	};
	if (anthropicTools?.length) {
		body.tools = anthropicTools;
	}

	const use1MContext = model.maxInputTokens >= 1_000_000
		|| asString(options.modelConfiguration?.contextWindow).toLowerCase() === '1m';
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		'x-api-key': apiKey,
		'anthropic-version': '2023-06-01'
	};
	if (use1MContext) {
		headers['anthropic-beta'] = 'context-1m-2025-08-07';
	}

	const controller = new AbortController();
	const cancelSub = token.onCancellationRequested(() => controller.abort());
	try {
		const response = await fetch(endpoint, {
			method: 'POST',
			headers,
			body: JSON.stringify(body),
			signal: controller.signal
		});
		if (!response.ok) {
			const errText = await response.text().catch(() => '');
			throw new Error(`Anthropic request failed (HTTP ${response.status}): ${errText.slice(0, 400)}`);
		}
		if (!response.body) { throw new Error('Anthropic response stream was empty.'); }

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		const activeToolBlocks = new Map<number, PendingToolCall>();

		const flushLine = (rawLine: string) => {
			const line = rawLine.trim();
			if (!line.startsWith('data:')) { return; }
			const payload = line.slice(5).trim();
			if (!payload) { return; }
			let ev: {
				type?: string;
				index?: number;
				content_block?: { type?: string; id?: string; name?: string };
				delta?: { type?: string; text?: string; partial_json?: string };
			};
			try { ev = JSON.parse(payload); } catch { return; }
			if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
				activeToolBlocks.set(ev.index ?? 0, {
					id: ev.content_block.id || `call_${Date.now()}`,
					name: ev.content_block.name || '',
					arguments: ''
				});
			} else if (ev.type === 'content_block_delta') {
				if (ev.delta?.type === 'text_delta' && ev.delta.text) {
					progress.report(new vscode.LanguageModelTextPart(ev.delta.text));
				} else if (ev.delta?.type === 'input_json_delta' && ev.delta.partial_json) {
					const entry = activeToolBlocks.get(ev.index ?? 0);
					if (entry) { entry.arguments += ev.delta.partial_json; }
				}
			} else if (ev.type === 'content_block_stop') {
				const idx = ev.index ?? 0;
				const entry = activeToolBlocks.get(idx);
				if (entry && entry.name) {
					let parsedInput: Record<string, unknown> = {};
					try { parsedInput = entry.arguments.trim() ? JSON.parse(entry.arguments) : {}; } catch { /* empty */ }
					progress.report(new vscode.LanguageModelToolCallPart(entry.id, entry.name, parsedInput));
					activeToolBlocks.delete(idx);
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
	} finally {
		cancelSub.dispose();
	}
}

export class NativeChatModelProvider implements vscode.LanguageModelChatProvider<RvLanguageModelInfo>, vscode.Disposable {
	private readonly onChangeEmitter = new vscode.EventEmitter<void>();
	readonly onDidChangeLanguageModelChatInformation = this.onChangeEmitter.event;

	constructor(private readonly vendor: ProviderVendorId) { }

	async provideLanguageModelChatInformation(
		options: ProviderPrepareOptions,
		token: vscode.CancellationToken
	): Promise<RvLanguageModelInfo[]> {
		const cfg = options.configuration;
		if (!cfg) {
			return [];
		}

		const makeModel = (id: string, endpoint: EndpointSpec, detail: string, defaultMaxInput = 128_000, maxOutput = 8_192): RvLanguageModelInfo => {
			const maxInput = resolveContextWindowTokens(cfg.contextWindow, id, defaultMaxInput);
			const contextTag = maxInput >= 1_000_000 ? '1M' : `${Math.round(maxInput / 1000)}k`;
			return {
				id,
				name: id,
				family: id,
				version: '1.0',
				detail: `${detail} · ${contextTag}`,
				tooltip: `${detail} (${endpoint.baseUrl}, Context: ${contextTag})`,
				maxInputTokens: maxInput,
				maxOutputTokens: maxOutput,
				maxContextWindowTokens: maxInput,
				configurationSchema: {
					type: 'object',
					properties: {
						contextWindow: {
							type: 'string',
							title: 'Context Window',
							group: 'navigation',
							enum: ['default', '1M'],
							enumItemLabels: [contextTag === '1M' ? 'Default (1M)' : `Default (${contextTag})`, '1M'],
							enumDescriptions: [
								`Use provider/model default context window (${contextTag})`,
								'Enable 1M (1,000,000 tokens) extended context window'
							],
							default: maxInput >= 1_000_000 ? '1M' : 'default'
						}
					}
				},
				capabilities: {
					toolCalling: true,
					imageInput: false
				},
				_endpoint: endpoint
			};
		};

		if (this.vendor === 'ollama') {
			const rawUrl = normalizeBaseUrl(asString(cfg.url), 'http://127.0.0.1:11434');
			const endpoint: EndpointSpec = { protocol: 'openai', baseUrl: `${rawUrl}/v1`, apiKey: '' };
			const tags = await fetchJsonWithTimeout<{ models?: Array<{ name?: string }> }>(`${rawUrl}/api/tags`, {}, 4000, token);
			const names = (tags?.models ?? []).map(m => (m.name || '').trim()).filter(Boolean);
			return names.map(name => makeModel(name, endpoint, `Ollama @ ${extractHost(rawUrl)}`));
		}

		if (this.vendor === 'anthropic') {
			const apiKey = asString(cfg.apiKey);
			if (!apiKey) { return []; }
			const baseUrl = normalizeBaseUrl(asString(cfg.baseUrl), 'https://api.anthropic.com');
			const configuredModels = splitModelIds(asString(cfg.model));
			const modelIds = configuredModels.length > 0 ? configuredModels : ['claude-sonnet-4-5', 'claude-haiku-4-5'];
			const endpoint: EndpointSpec = { protocol: 'anthropic', baseUrl, apiKey };
			return modelIds.map(id => makeModel(id, endpoint, 'Anthropic', 200_000, 8_192));
		}

		if (this.vendor === 'deepseek') {
			const apiKey = asString(cfg.apiKey);
			if (!apiKey) { return []; }
			const baseUrl = normalizeBaseUrl(asString(cfg.baseUrl), 'https://api.deepseek.com/v1');
			const endpoint: EndpointSpec = { protocol: 'openai', baseUrl, apiKey };
			const fetched = await fetchJsonWithTimeout<{ data?: Array<{ id?: string }> }>(
				`${baseUrl}/models`,
				{ Authorization: `Bearer ${apiKey}` },
				5000,
				token
			);
			const fetchedIds = (fetched?.data ?? []).map(m => (m.id || '').trim()).filter(Boolean);
			const modelIds = fetchedIds.length > 0 ? fetchedIds : ['deepseek-chat', 'deepseek-reasoner'];
			return modelIds.map(id => makeModel(id, endpoint, 'DeepSeek', 64_000, 8_192));
		}

		if (this.vendor === 'openai') {
			const apiKey = asString(cfg.apiKey);
			if (!apiKey) { return []; }
			const baseUrl = normalizeBaseUrl(asString(cfg.baseUrl), 'https://api.openai.com/v1');
			const endpoint: EndpointSpec = { protocol: 'openai', baseUrl, apiKey };
			const fetched = await fetchJsonWithTimeout<{ data?: Array<{ id?: string }> }>(
				`${baseUrl}/models`,
				{ Authorization: `Bearer ${apiKey}` },
				5000,
				token
			);
			const chatLike = (fetched?.data ?? [])
				.map(m => (m.id || '').trim())
				.filter(id => /^(gpt-|o1|o3|o4|chatgpt-)/i.test(id) && !/audio|realtime|tts|transcribe|image|embedding|moderation/i.test(id))
				.sort();
			const modelIds = chatLike.length > 0 ? chatLike : ['gpt-4o', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'];
			return modelIds.map(id => makeModel(id, endpoint, 'OpenAI'));
		}

		// openai-compatible
		const baseUrl = normalizeBaseUrl(asString(cfg.baseUrl), '');
		if (!baseUrl) { return []; }
		const apiKey = asString(cfg.apiKey);
		const endpoint: EndpointSpec = { protocol: 'openai', baseUrl, apiKey };
		let modelIds = splitModelIds(asString(cfg.model));
		if (modelIds.length === 0) {
			const headers: Record<string, string> = {};
			if (apiKey) { headers.Authorization = `Bearer ${apiKey}`; }
			const fetched = await fetchJsonWithTimeout<{ data?: Array<{ id?: string }> }>(`${baseUrl}/models`, headers, 5000, token);
			modelIds = (fetched?.data ?? []).map(m => (m.id || '').trim()).filter(Boolean).slice(0, 50);
		}
		if (modelIds.length === 0) {
			modelIds = ['gpt-4o'];
		}
		return modelIds.map(id => makeModel(id, endpoint, extractHost(baseUrl)));
	}

	async provideLanguageModelChatResponse(
		model: RvLanguageModelInfo,
		messages: readonly vscode.LanguageModelChatRequestMessage[],
		options: ProviderResponseOptions,
		progress: vscode.Progress<vscode.LanguageModelResponsePart>,
		token: vscode.CancellationToken
	): Promise<void> {
		if (model._endpoint.protocol === 'anthropic') {
			await streamAnthropicResponse(model, messages, options, progress, token);
			return;
		}
		await streamOpenAiResponse(model, messages, options, progress, token);
	}

	async provideTokenCount(
		_model: RvLanguageModelInfo,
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
		this.onChangeEmitter.dispose();
	}
}
