/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';

const SYSTEM_PROMPT = [
	'You are RV-Code AI, an embedded RISC-V firmware engineering assistant running inside RV-Code IDE.',
	'You have direct tools to inspect .rvprj projects, read/edit/search source files, build firmware (bundled CMake/Ninja/Make/GCC), run clang-tidy static analysis, flash WCH-Link targets (wlink), run QEMU simulation or custom tests, control & inspect live hardware/QEMU debug sessions (breakpoints, step, registers, memory, static ELF disassembly), and read build/analysis/output/serial logs and IDE diagnostics.',
	'Workflow guidelines:',
	'1. Always inspect project info (rv_project_info) and read relevant files (rv_read_file) before modifying code.',
	'2. After writing or editing code (rv_write_file), verify with rv_build (and rv_analyze or rv_run_test when appropriate).',
	'3. If build, analysis, test, or debug fails, inspect the errors/logs (rv_read_logs / rv_debug_inspect), fix the root cause, and re-verify.',
	'4. Be concise, factual, and report exact file paths, compiler/test outputs, and memory usage.'
].join('\n');

const COMMAND_HINTS: Record<string, string> = {
	build: 'Use rv_build to compile the active RISC-V firmware, inspect any compiler errors/warnings or memory usage, and summarize the result (or fix errors if requested).',
	analyze: 'Use rv_analyze to run clang-tidy static analysis on the active project and explain or fix any reported defects.',
	flash: 'Use rv_flash to check probe / build and flash the firmware onto the connected target MCU, then report the outcome.',
	test: 'Use rv_run_test to build and run the firmware in external QEMU virt (or specified test command), inspect the captured UART/test output, and report pass/fail.',
	debug: 'Use rv_debug_session / rv_debug_inspect / rv_debug_control to inspect or step through the active debug session (stack, registers, variables, disassembly).',
	logs: 'Use rv_read_logs to inspect IDE diagnostics, build.log, analysis.log, Firmware.size.json, output channel, and serial monitor logs, then summarize key issues.'
};

function selectToolsForRequest(request: vscode.ChatRequest): vscode.LanguageModelChatTool[] {
	const available = vscode.lm.tools;
	const referencedNames = new Set(request.toolReferences.map(r => r.name));
	const selected = available.filter(t => t.name.startsWith('rv_') || referencedNames.has(t.name));
	return selected.map(t => ({
		name: t.name,
		description: t.description,
		inputSchema: t.inputSchema
	}));
}

function estimateTokens(text: string): number {
	return Math.ceil(text.length / 3.5);
}

function buildConversationHistory(
	chatContext: vscode.ChatContext,
	request: vscode.ChatRequest,
	maxInputTokens: number
): vscode.LanguageModelChatMessage[] {
	const systemMessage = `[System Instructions]\n${SYSTEM_PROMPT}`;
	const commandPrefix = request.command && COMMAND_HINTS[request.command]
		? `[Slash Command /${request.command}] ${COMMAND_HINTS[request.command]}\n\n`
		: '';
	const refContext = request.references
		.map(ref => {
			if (ref.value instanceof vscode.Uri) { return `Referenced file: ${ref.value.fsPath}`; }
			if (ref.value instanceof vscode.Location) {
				return `Referenced location: ${ref.value.uri.fsPath}:${ref.value.range.start.line + 1}`;
			}
			if (typeof ref.value === 'string') { return `Reference (${ref.id}): ${ref.value}`; }
			return '';
		})
		.filter(Boolean)
		.join('\n');

	const userPrompt = [
		commandPrefix + (request.prompt || (request.command ? `Execute /${request.command}.` : '')),
		refContext ? `\n${refContext}` : ''
	].join('');

	// Dynamically pack conversation history up to ~75% of the model's context window (supports up to 1M tokens)
	const historyBudget = Math.max(8_000, Math.floor((maxInputTokens || 128_000) * 0.75) - estimateTokens(systemMessage) - estimateTokens(userPrompt));
	const historyMessages: vscode.LanguageModelChatMessage[] = [];
	let usedTokens = 0;

	for (let i = chatContext.history.length - 1; i >= 0; i--) {
		const turn = chatContext.history[i];
		let msg: vscode.LanguageModelChatMessage | undefined;
		let text = '';
		if (turn instanceof vscode.ChatRequestTurn) {
			text = turn.prompt;
			msg = vscode.LanguageModelChatMessage.User(text);
		} else if (turn instanceof vscode.ChatResponseTurn) {
			const parts: string[] = [];
			for (const item of turn.response) {
				if (item instanceof vscode.ChatResponseMarkdownPart) {
					parts.push(item.value.value);
				}
			}
			if (parts.length > 0) {
				text = parts.join('');
				msg = vscode.LanguageModelChatMessage.Assistant(text);
			}
		}
		if (!msg) { continue; }
		const cost = estimateTokens(text);
		if (historyMessages.length >= 8 && usedTokens + cost > historyBudget) {
			break;
		}
		usedTokens += cost;
		historyMessages.push(msg);
	}
	historyMessages.reverse();

	return [
		vscode.LanguageModelChatMessage.User(systemMessage),
		...historyMessages,
		vscode.LanguageModelChatMessage.User(userPrompt)
	];
}

async function resolveModel(request: vscode.ChatRequest): Promise<vscode.LanguageModelChat | undefined> {
	if (request.model) { return request.model; }
	const models = await vscode.lm.selectChatModels({});
	return models[0];
}

export function registerRvChatParticipant(context: vscode.ExtensionContext): void {
	const participant = vscode.chat.createChatParticipant('rvcode.ai', async (
		request: vscode.ChatRequest,
		chatContext: vscode.ChatContext,
		stream: vscode.ChatResponseStream,
		token: vscode.CancellationToken
	) => {
		const model = await resolveModel(request);
		if (!model) {
			const msg = new vscode.MarkdownString(
				'尚未配置可用的 AI 模型。请点击原生 Chat 界面中的 **[管理语言模型 (Manage Language Models)](command:workbench.action.chat.manage)** 添加模型提供商（支持 OpenAI 兼容接口 / DeepSeek / OpenAI / Anthropic / Ollama），配置完成后即可直接调用全部 RISC-V 编译、烧录、测试、调试与日志工具。'
			);
			msg.isTrusted = { enabledCommands: ['workbench.action.chat.manage'] };
			stream.markdown(msg);
			return;
		}

		const tools = selectToolsForRequest(request);
		const modelConfig = (request as { modelConfiguration?: Record<string, unknown> }).modelConfiguration;
		const effectiveMaxInput = typeof modelConfig?.contextWindow === 'string' && modelConfig.contextWindow.toLowerCase() === '1m'
			? Math.max(model.maxInputTokens || 0, 1_000_000)
			: (model.maxInputTokens || 128_000);
		const messages = buildConversationHistory(chatContext, request, effectiveMaxInput);
		const maxRounds = vscode.workspace.getConfiguration('rvcode.ai').get<number>('maxToolRounds', 16);

		for (let round = 0; round < maxRounds; round++) {
			if (token.isCancellationRequested) { break; }

			const response = await model.sendRequest(messages, {
				justification: 'RV-Code AI embedded development assistant',
				tools: tools.length > 0 ? tools : undefined,
				toolMode: vscode.LanguageModelChatToolMode.Auto
			}, token);

			const assistantText: string[] = [];
			const toolCalls: vscode.LanguageModelToolCallPart[] = [];

			for await (const part of response.stream) {
				if (part instanceof vscode.LanguageModelTextPart) {
					assistantText.push(part.value);
					stream.markdown(part.value);
				} else if (part instanceof vscode.LanguageModelToolCallPart) {
					toolCalls.push(part);
				}
			}

			if (toolCalls.length === 0) {
				break;
			}

			const assistantContent: Array<vscode.LanguageModelTextPart | vscode.LanguageModelToolCallPart> = [];
			if (assistantText.length > 0) {
				assistantContent.push(new vscode.LanguageModelTextPart(assistantText.join('')));
			}
			assistantContent.push(...toolCalls);
			messages.push(vscode.LanguageModelChatMessage.Assistant(assistantContent));

			const toolResultParts: vscode.LanguageModelToolResultPart[] = [];
			for (const call of toolCalls) {
				if (token.isCancellationRequested) { break; }
				stream.progress(`正在调用工具 ${call.name}…`);
				try {
					const result = await vscode.lm.invokeTool(call.name, {
						input: (call.input ?? {}) as object,
						toolInvocationToken: request.toolInvocationToken
					}, token);
					toolResultParts.push(new vscode.LanguageModelToolResultPart(call.callId, result.content));
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					toolResultParts.push(new vscode.LanguageModelToolResultPart(call.callId, [
						new vscode.LanguageModelTextPart(`Tool ${call.name} failed: ${message}`)
					]));
				}
			}

			if (toolResultParts.length > 0) {
				messages.push(vscode.LanguageModelChatMessage.User(toolResultParts));
			}
		}
	});

	context.subscriptions.push(participant);
}
