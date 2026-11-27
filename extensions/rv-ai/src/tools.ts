/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
	collectProjectFiles,
	formatHexDump,
	getRvProjectApi,
	getWorkspaceRoot,
	readFileTail,
	resolveProjectContext,
	resolveSafeWorkspacePath,
	runSubprocess,
	sliceObjdumpAroundPc,
	summarizeMapFile
} from './projectHelper';

function textResult(text: string): vscode.LanguageModelToolResult {
	return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

function getActiveRvDebugSession(): vscode.DebugSession | undefined {
	const active = vscode.debug.activeDebugSession;
	if (active && active.type === 'rvcode-hardware') { return active; }
	return active;
}

async function resolveThreadAndStack(session: vscode.DebugSession): Promise<{
	threadId: number;
	frames: Array<{ id: number; name: string; source?: { name?: string; path?: string }; line?: number; column?: number; instructionPointerReference?: string }>;
}> {
	const threadsRes = await session.customRequest('threads') as { threads?: Array<{ id: number; name?: string }> };
	const threadId = threadsRes?.threads?.[0]?.id;
	if (threadId === undefined) {
		throw new Error('No active debug thread available (target may still be running or disconnected).');
	}
	const stackRes = await session.customRequest('stackTrace', { threadId, startFrame: 0, levels: 20 }) as {
		stackFrames?: Array<{ id: number; name: string; source?: { name?: string; path?: string }; line?: number; column?: number; instructionPointerReference?: string }>;
	};
	return { threadId, frames: stackRes?.stackFrames ?? [] };
}

async function readScopesVariables(session: vscode.DebugSession, frameId: number, filterName?: 'registers' | 'variables'): Promise<string> {
	const scopesRes = await session.customRequest('scopes', { frameId }) as {
		scopes?: Array<{ name: string; variablesReference: number }>;
	};
	const scopes = scopesRes?.scopes ?? [];
	const out: string[] = [];
	for (const scope of scopes) {
		const isReg = /register/i.test(scope.name);
		if (filterName === 'registers' && !isReg) { continue; }
		if (filterName === 'variables' && isReg) { continue; }
		if (!scope.variablesReference) { continue; }
		const varsRes = await session.customRequest('variables', { variablesReference: scope.variablesReference }) as {
			variables?: Array<{ name: string; value: string; type?: string }>;
		};
		const vars = varsRes?.variables ?? [];
		out.push(`### ${scope.name} (${vars.length})`);
		for (const v of vars.slice(0, 120)) {
			const typeStr = v.type ? ` (${v.type})` : '';
			out.push(`- ${v.name}${typeStr} = ${v.value}`);
		}
	}
	return out.length ? out.join('\n') : '(no variables/registers returned in current frame)';
}

export function registerRvLanguageModelTools(context: vscode.ExtensionContext): void {
	// 1. rv_project_info
	context.subscriptions.push(vscode.lm.registerTool<{ projectPath?: string; includeFiles?: boolean }>('rv_project_info', {
		prepareInvocation() {
			return { invocationMessage: '正在读取 RISC-V 工程配置与目录结构…' };
		},
		async invoke(options) {
			const ctx = await resolveProjectContext(options.input.projectPath);
			const includeFiles = options.input.includeFiles !== false;
			const exe = process.platform === 'win32' ? '.exe' : '';
			const rvExtDir = path.dirname(path.dirname(ctx.corePath));
			const bundledTools = {
				cmake: fs.existsSync(path.join(rvExtDir, 'tools', 'cmake', 'bin', `cmake${exe}`)),
				ninja: fs.existsSync(path.join(rvExtDir, 'tools', 'ninja', `ninja${exe}`)),
				make: fs.existsSync(path.join(rvExtDir, 'tools', 'make', 'bin', `make${exe}`)),
				clangTidy: fs.existsSync(path.join(rvExtDir, 'tools', 'clangd', 'bin', `clang-tidy${exe}`)),
				clangd: fs.existsSync(path.join(rvExtDir, 'tools', 'clangd', 'bin', `clangd${exe}`)),
				wlink: fs.existsSync(ctx.wlinkPath),
				objdump: Boolean(ctx.objdumpPath)
			};
			let memory: unknown = undefined;
			if (fs.existsSync(ctx.sizeJsonPath)) {
				try { memory = JSON.parse(fs.readFileSync(ctx.sizeJsonPath, 'utf8')); } catch { /* ignore */ }
			}
			const payload = {
				projectFile: ctx.rvprjPath,
				projectRoot: ctx.root,
				name: ctx.config.name,
				target: ctx.config.target,
				toolchain: ctx.config.toolchain,
				build: ctx.config.build,
				linker: ctx.config.linker,
				language: ctx.config.language,
				defines: ctx.config.defines ?? [],
				filesConfig: ctx.config.files,
				download: ctx.config.download,
				debug: ctx.config.debug,
				bundledTools,
				firmwareExists: fs.existsSync(ctx.elfPath),
				lastMemoryReport: memory,
				...(includeFiles ? { projectFiles: collectProjectFiles(ctx.root, ctx.buildDir, 200) } : {})
			};
			return textResult(JSON.stringify(payload, null, 2));
		}
	}));

	// 2. rv_read_file
	context.subscriptions.push(vscode.lm.registerTool<{ path: string; startLine?: number; endLine?: number }>('rv_read_file', {
		prepareInvocation(options) {
			return { invocationMessage: `正在读取文件 ${options.input.path}…` };
		},
		async invoke(options) {
			const fullPath = resolveSafeWorkspacePath(options.input.path);
			if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
				throw new Error(`File not found: ${options.input.path}`);
			}
			const raw = await fs.promises.readFile(fullPath, 'utf8');
			const allLines = raw.split(/\r?\n/);
			const start = Math.max(1, options.input.startLine ?? 1);
			const end = Math.min(allLines.length, options.input.endLine ?? (start + 399), start + 399);
			const numbered = allLines.slice(start - 1, end).map((line, i) => `${start + i}: ${line}`).join('\n');
			const header = `File: ${path.relative(getWorkspaceRoot(), fullPath).replaceAll('\\', '/')} (lines ${start}-${end} of ${allLines.length})\n`;
			return textResult(header + numbered);
		}
	}));

	// 3. rv_write_file
	context.subscriptions.push(vscode.lm.registerTool<{
		path: string;
		mode: 'replace' | 'write';
		target?: string;
		replacement?: string;
		content?: string;
	}>('rv_write_file', {
		prepareInvocation(options) {
			return { invocationMessage: `正在${options.input.mode === 'replace' ? '修改' : '写入'}文件 ${options.input.path}…` };
		},
		async invoke(options) {
			const fullPath = resolveSafeWorkspacePath(options.input.path);
			const relPath = path.relative(getWorkspaceRoot(), fullPath).replaceAll('\\', '/');
			if (options.input.mode === 'replace') {
				if (!fs.existsSync(fullPath)) {
					throw new Error(`Cannot replace in non-existent file: ${relPath}`);
				}
				const target = options.input.target ?? '';
				if (!target) { throw new Error('target text is required when mode is "replace".'); }
				const replacement = options.input.replacement ?? '';
				const original = await fs.promises.readFile(fullPath, 'utf8');
				if (!original.includes(target)) {
					throw new Error(`Target snippet not found in ${relPath}. Read the file first and provide an exact match.`);
				}
				const updated = original.split(target).join(replacement);
				await writeSyncedFile(fullPath, updated);
				return textResult(`Updated ${relPath} (replaced target snippet).`);
			}
			const content = options.input.content ?? '';
			fs.mkdirSync(path.dirname(fullPath), { recursive: true });
			await writeSyncedFile(fullPath, content);
			return textResult(`Wrote ${relPath} (${content.split(/\r?\n/).length} lines).`);
		}
	}));

	// 4. rv_search_workspace
	context.subscriptions.push(vscode.lm.registerTool<{
		query?: string;
		isRegex?: boolean;
		filePattern?: string;
		maxResults?: number;
	}>('rv_search_workspace', {
		prepareInvocation(options) {
			return { invocationMessage: options.input.query ? `正在搜索 "${options.input.query}"…` : '正在列出工程文件…' };
		},
		async invoke(options) {
			const root = getWorkspaceRoot();
			const maxResults = Math.min(200, Math.max(1, options.input.maxResults ?? 60));
			let files = collectProjectFiles(root, undefined, 500);
			if (options.input.filePattern?.trim()) {
				const pat = options.input.filePattern.trim().toLowerCase();
				files = files.filter(f => f.toLowerCase().includes(pat));
			}
			const query = options.input.query?.trim();
			if (!query) {
				return textResult(`Matched ${files.length} files:\n` + files.slice(0, maxResults).join('\n'));
			}
			const regex = options.input.isRegex ? new RegExp(query, 'i') : undefined;
			const queryLower = query.toLowerCase();
			const matches: string[] = [];
			for (const rel of files) {
				if (matches.length >= maxResults) { break; }
				const full = path.join(root, rel);
				try {
					const stat = fs.statSync(full);
					if (stat.size > 512 * 1024) { continue; }
					const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
					for (let i = 0; i < lines.length && matches.length < maxResults; i++) {
						const hit = regex ? regex.test(lines[i]) : lines[i].toLowerCase().includes(queryLower);
						if (hit) {
							matches.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
						}
					}
				} catch { /* skip unreadable */ }
			}
			return textResult(matches.length ? matches.join('\n') : `No matches found for "${query}".`);
		}
	}));

	// 5. rv_build
	context.subscriptions.push(vscode.lm.registerTool<{ action?: 'build' | 'clean'; projectPath?: string }>('rv_build', {
		prepareInvocation(options) {
			const act = options.input.action === 'clean' ? '清理' : '编译';
			return { invocationMessage: `正在${act} RISC-V 固件…` };
		},
		async invoke(options, token) {
			await vscode.workspace.saveAll(false);
			const ctx = await resolveProjectContext(options.input.projectPath);
			const action = options.input.action === 'clean' ? 'clean' : 'build-output';
			const res = await runSubprocess(ctx.corePath, [action, ctx.rvprjPath], { cwd: ctx.root, timeoutMs: 180_000 }, token);
			let memorySummary = '';
			if (action !== 'clean' && res.exitCode === 0 && fs.existsSync(ctx.sizeJsonPath)) {
				try {
					const mem = JSON.parse(fs.readFileSync(ctx.sizeJsonPath, 'utf8'));
					memorySummary = `\nMemory JSON: ${JSON.stringify(mem)}`;
				} catch { /* ignore */ }
			}
			const out = [
				`Action: ${action === 'clean' ? 'clean' : 'build'}`,
				`Project: ${ctx.rvprjPath}`,
				`Exit code: ${res.exitCode}${res.timedOut ? ' (TIMED OUT)' : ''}${res.cancelled ? ' (CANCELLED)' : ''}`,
				res.stdout.trim() ? `\n--- STDOUT ---\n${res.stdout.trim()}` : '',
				res.stderr.trim() ? `\n--- STDERR ---\n${res.stderr.trim()}` : '',
				memorySummary
			].filter(Boolean).join('\n');
			return textResult(out);
		}
	}));

	// 6. rv_analyze
	context.subscriptions.push(vscode.lm.registerTool<{ projectPath?: string }>('rv_analyze', {
		prepareInvocation() {
			return { invocationMessage: '正在运行 clang-tidy 静态分析…' };
		},
		async invoke(options, token) {
			await vscode.workspace.saveAll(false);
			const ctx = await resolveProjectContext(options.input.projectPath);
			const res = await runSubprocess(ctx.corePath, ['analyze', ctx.rvprjPath], { cwd: ctx.root, timeoutMs: 180_000 }, token);
			const logTail = readFileTail(ctx.analysisLogPath, 100);
			const out = [
				`Static Analysis (clang-tidy) Exit code: ${res.exitCode}`,
				res.stdout.trim() ? `\n--- STDOUT ---\n${res.stdout.trim()}` : '',
				res.stderr.trim() ? `\n--- STDERR ---\n${res.stderr.trim()}` : '',
				logTail ? `\n--- analysis.log (tail) ---\n${logTail}` : ''
			].filter(Boolean).join('\n');
			return textResult(out);
		}
	}));

	// 7. rv_flash
	context.subscriptions.push(vscode.lm.registerTool<{
		action?: 'flash' | 'list_probes' | 'reset';
		buildFirst?: boolean;
		erase?: boolean;
		projectPath?: string;
	}>('rv_flash', {
		prepareInvocation(options) {
			const action = options.input.action ?? 'flash';
			if (action === 'list_probes') {
				return { invocationMessage: '正在扫描已连接的 WCH-Link 调试探针…' };
			}
			return {
				invocationMessage: action === 'reset' ? '正在复位目标芯片…' : '正在烧录固件到目标芯片…',
				confirmationMessages: {
					title: action === 'reset' ? '复位目标芯片 (wlink)' : '烧录固件到硬件目标 (wlink)',
					message: new vscode.MarkdownString(
						action === 'reset'
							? '将通过 `wlink reset` 复位当前连接的 WCH RISC-V 芯片。'
							: '将编译并通过 `wlink flash` 向已连接的 WCH RISC-V 芯片烧录固件。'
					)
				}
			};
		},
		async invoke(options, token) {
			const ctx = await resolveProjectContext(options.input.projectPath);
			if (!fs.existsSync(ctx.wlinkPath)) {
				throw new Error(`Bundled wlink not found at ${ctx.wlinkPath}`);
			}
			const action = options.input.action ?? 'flash';
			if (action === 'list_probes') {
				const res = await runSubprocess(ctx.wlinkPath, ['list', '--json'], { cwd: ctx.root, timeoutMs: 20_000 }, token);
				return textResult(`wlink list exit=${res.exitCode}\n${res.stdout}\n${res.stderr}`.trim());
			}
			if (action === 'reset') {
				const res = await runSubprocess(ctx.wlinkPath, ['reset'], { cwd: ctx.root, timeoutMs: 20_000 }, token);
				return textResult(`wlink reset exit=${res.exitCode}\n${res.stdout}\n${res.stderr}`.trim());
			}
			const chunks: string[] = [];
			const shouldBuild = options.input.buildFirst ?? (ctx.config.download?.buildBeforeFlash !== false);
			if (shouldBuild) {
				await vscode.workspace.saveAll(false);
				const buildRes = await runSubprocess(ctx.corePath, ['build-output', ctx.rvprjPath], { cwd: ctx.root, timeoutMs: 180_000 }, token);
				chunks.push(`Build exit=${buildRes.exitCode}`);
				if (buildRes.exitCode !== 0) {
					chunks.push(buildRes.stdout.trim(), buildRes.stderr.trim());
					return textResult(chunks.filter(Boolean).join('\n'));
				}
			}
			if (!fs.existsSync(ctx.elfPath)) {
				throw new Error(`Firmware ELF not found: ${ctx.elfPath}. Build the project first.`);
			}
			const speed = ctx.config.download?.speed || 'high';
			const erase = options.input.erase ?? (ctx.config.download?.erase === true);
			const wlinkArgs = ['--speed', speed, 'flash'];
			if (erase) { wlinkArgs.push('--erase'); }
			wlinkArgs.push(ctx.elfPath);
			const flashRes = await runSubprocess(ctx.wlinkPath, wlinkArgs, { cwd: ctx.root, timeoutMs: 60_000 }, token);
			chunks.push(`wlink ${wlinkArgs.join(' ')} exit=${flashRes.exitCode}`);
			if (flashRes.stdout.trim()) { chunks.push(flashRes.stdout.trim()); }
			if (flashRes.stderr.trim()) { chunks.push(flashRes.stderr.trim()); }
			if (flashRes.exitCode === 0 && ctx.config.download?.runAfterFlash !== false) {
				const rst = await runSubprocess(ctx.wlinkPath, ['reset'], { cwd: ctx.root, timeoutMs: 20_000 }, token);
				chunks.push(`wlink reset exit=${rst.exitCode} ${rst.stdout.trim()}`);
			}
			return textResult(chunks.filter(Boolean).join('\n'));
		}
	}));

	// 8. rv_run_test
	context.subscriptions.push(vscode.lm.registerTool<{
		mode?: 'qemu' | 'command';
		buildFirst?: boolean;
		qemuPath?: string;
		extraArgs?: string[];
		command?: string;
		timeoutSeconds?: number;
		projectPath?: string;
	}>('rv_run_test', {
		prepareInvocation(options) {
			const mode = options.input.mode ?? 'qemu';
			return { invocationMessage: mode === 'command' ? `正在运行测试命令…` : '正在使用外部 QEMU 运行固件测试…' };
		},
		async invoke(options, token) {
			const ctx = await resolveProjectContext(options.input.projectPath);
			const timeoutMs = Math.min(120, Math.max(2, options.input.timeoutSeconds ?? 15)) * 1000;
			const mode = options.input.mode ?? 'qemu';

			if (mode === 'command') {
				const cmd = (options.input.command || '').trim();
				if (!cmd) { throw new Error('command is required when mode is "command".'); }
				const res = await runSubprocess(cmd, [], { cwd: ctx.root, timeoutMs, shell: true }, token);
				return textResult([
					`Command: ${cmd}`,
					`Exit code: ${res.exitCode}${res.timedOut ? ' (TIMED OUT)' : ''}`,
					res.stdout.trim() ? `\n--- STDOUT ---\n${res.stdout.trim()}` : '',
					res.stderr.trim() ? `\n--- STDERR ---\n${res.stderr.trim()}` : ''
				].filter(Boolean).join('\n'));
			}

			const out: string[] = [];
			if (options.input.buildFirst !== false) {
				await vscode.workspace.saveAll(false);
				const buildRes = await runSubprocess(ctx.corePath, ['build-output', ctx.rvprjPath], { cwd: ctx.root, timeoutMs: 180_000 }, token);
				out.push(`Build exit=${buildRes.exitCode}`);
				if (buildRes.exitCode !== 0) {
					out.push(buildRes.stdout.trim(), buildRes.stderr.trim());
					return textResult(out.filter(Boolean).join('\n'));
				}
			}
			if (!fs.existsSync(ctx.elfPath)) {
				throw new Error(`Firmware ELF not found: ${ctx.elfPath}`);
			}
			const qemuExe = (options.input.qemuPath || '').trim()
				|| vscode.workspace.getConfiguration('rvcode.ai').get<string>('qemuPath')?.trim()
				|| 'qemu-system-riscv32';
			const args = [
				'-machine', 'virt',
				'-bios', 'none',
				'-nographic',
				'-kernel', ctx.elfPath,
				...(options.input.extraArgs ?? [])
			];
			const res = await runSubprocess(qemuExe, args, { cwd: ctx.root, timeoutMs }, token);
			out.push(`QEMU command: ${qemuExe} ${args.join(' ')}`);
			out.push(`Exit code: ${res.exitCode}${res.timedOut ? ' (reached timeout — normal if firmware loops forever)' : ''}`);
			if (res.stdout.trim()) { out.push(`\n--- QEMU UART / STDOUT ---\n${res.stdout.trim()}`); }
			if (res.stderr.trim()) { out.push(`\n--- QEMU STDERR ---\n${res.stderr.trim()}`); }
			return textResult(out.join('\n'));
		}
	}));

	// 9. rv_debug_session
	context.subscriptions.push(vscode.lm.registerTool<{
		action: 'status' | 'start' | 'stop' | 'set_breakpoint' | 'remove_breakpoint' | 'clear_breakpoints' | 'list_breakpoints';
		profileId?: string;
		file?: string;
		line?: number;
		condition?: string;
		projectPath?: string;
	}>('rv_debug_session', {
		prepareInvocation(options) {
			return { invocationMessage: `正在执行调试会话操作 (${options.input.action})…` };
		},
		async invoke(options) {
			const action = options.input.action;
			if (action === 'status') {
				const session = getActiveRvDebugSession();
				if (!session) {
					return textResult('No active debug session.');
				}
				let stackSummary = '';
				try {
					const { threadId, frames } = await resolveThreadAndStack(session);
					const top = frames[0];
					stackSummary = top
						? `\nPaused: thread=${threadId}, topFrame=${top.name}, PC=${top.instructionPointerReference ?? '?'}, location=${top.source?.path ?? ''}:${top.line ?? ''}`
						: `\nThread ${threadId} active (no frames — target may be running).`;
				} catch {
					stackSummary = '\nTarget appears to be running (not paused).';
				}
				return textResult(`Active debug session: id=${session.id}, name="${session.name}", type=${session.type}${stackSummary}`);
			}
			if (action === 'start') {
				const ctx = await resolveProjectContext(options.input.projectPath);
				const api = await getRvProjectApi();
				if (api) {
					void api.runHardware('debug', ctx.rvprjUri, options.input.profileId);
				} else {
					void vscode.commands.executeCommand('rvProject.debug', ctx.rvprjUri);
				}
				// Wait briefly for debug session to register
				for (let i = 0; i < 20; i++) {
					if (getActiveRvDebugSession()) { break; }
					await new Promise(r => setTimeout(r, 300));
				}
				const active = getActiveRvDebugSession();
				return textResult(active
					? `Debug session started: "${active.name}" (id=${active.id}). Use rv_debug_inspect or rv_debug_control to interact.`
					: 'Debug launch triggered (initializing build/server/GDB). Poll rv_debug_session(action="status") in a moment.');
			}
			if (action === 'stop') {
				const session = getActiveRvDebugSession();
				if (!session) { return textResult('No active debug session to stop.'); }
				await vscode.debug.stopDebugging(session);
				return textResult(`Stopped debug session "${session.name}".`);
			}
			if (action === 'list_breakpoints') {
				const bps = vscode.debug.breakpoints.map(bp => {
					if (bp instanceof vscode.SourceBreakpoint) {
						return `${bp.location.uri.fsPath}:${bp.location.range.start.line + 1}${bp.condition ? ` if (${bp.condition})` : ''} [${bp.enabled ? 'enabled' : 'disabled'}]`;
					}
					if (bp instanceof vscode.FunctionBreakpoint) {
						return `fn:${bp.functionName}`;
					}
					return `bp:${bp.id}`;
				});
				return textResult(bps.length ? bps.join('\n') : 'No breakpoints set.');
			}
			if (action === 'clear_breakpoints') {
				const count = vscode.debug.breakpoints.length;
				vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
				return textResult(`Cleared ${count} breakpoint(s).`);
			}
			if (action === 'set_breakpoint' || action === 'remove_breakpoint') {
				if (!options.input.file || !options.input.line || options.input.line < 1) {
					throw new Error('Both file and 1-based line are required.');
				}
				const fullPath = resolveSafeWorkspacePath(options.input.file);
				const uri = vscode.Uri.file(fullPath);
				const lineZero = options.input.line - 1;
				if (action === 'set_breakpoint') {
					const bp = new vscode.SourceBreakpoint(new vscode.Location(uri, new vscode.Position(lineZero, 0)), true, options.input.condition);
					vscode.debug.addBreakpoints([bp]);
					return textResult(`Added breakpoint at ${options.input.file}:${options.input.line}.`);
				}
				const matching = vscode.debug.breakpoints.filter(bp =>
					bp instanceof vscode.SourceBreakpoint
					&& bp.location.uri.fsPath.toLowerCase() === fullPath.toLowerCase()
					&& bp.location.range.start.line === lineZero
				);
				vscode.debug.removeBreakpoints(matching);
				return textResult(`Removed ${matching.length} breakpoint(s) at ${options.input.file}:${options.input.line}.`);
			}
			throw new Error(`Unsupported action: ${action}`);
		}
	}));

	// 10. rv_debug_control
	context.subscriptions.push(vscode.lm.registerTool<{
		action: 'continue' | 'pause' | 'step_in' | 'step_over' | 'step_out' | 'step_instruction' | 'next_instruction' | 'evaluate';
		expression?: string;
		waitMs?: number;
	}>('rv_debug_control', {
		prepareInvocation(options) {
			return { invocationMessage: `正在执行调试控制 (${options.input.action})…` };
		},
		async invoke(options) {
			const session = getActiveRvDebugSession();
			if (!session) {
				throw new Error('No active debug session. Start one with rv_debug_session(action="start").');
			}
			const { threadId, frames } = await resolveThreadAndStack(session);
			const action = options.input.action;
			if (action === 'evaluate') {
				const expr = (options.input.expression || '').trim();
				if (!expr) { throw new Error('expression is required when action is "evaluate".'); }
				const evalRes = await session.customRequest('evaluate', {
					expression: expr,
					frameId: frames[0]?.id,
					context: 'repl'
				}) as { result?: string; type?: string };
				return textResult(`${expr} => ${evalRes?.result ?? '(empty)'}${evalRes?.type ? ` (${evalRes.type})` : ''}`);
			}
			switch (action) {
				case 'continue': await session.customRequest('continue', { threadId }); break;
				case 'pause': await session.customRequest('pause', { threadId }); break;
				case 'step_in': await session.customRequest('stepIn', { threadId }); break;
				case 'step_over': await session.customRequest('next', { threadId }); break;
				case 'step_out': await session.customRequest('stepOut', { threadId }); break;
				case 'step_instruction': await session.customRequest('stepIn', { threadId, granularity: 'instruction' }); break;
				case 'next_instruction': await session.customRequest('next', { threadId, granularity: 'instruction' }); break;
			}
			const waitMs = Math.min(5000, Math.max(100, options.input.waitMs ?? 600));
			await new Promise(r => setTimeout(r, waitMs));
			try {
				const after = await resolveThreadAndStack(session);
				const top = after.frames[0];
				if (top) {
					return textResult(`Executed ${action}. Now paused at ${top.name} (PC ${top.instructionPointerReference ?? '?'}) ${top.source?.path ?? ''}:${top.line ?? ''}`);
				}
			} catch { /* target still running */ }
			return textResult(`Executed ${action}. Target is currently running (not yet paused).`);
		}
	}));

	// 11. rv_debug_inspect
	context.subscriptions.push(vscode.lm.registerTool<{
		what?: 'summary' | 'stack' | 'registers' | 'variables' | 'memory' | 'disassembly';
		memoryAddress?: string;
		memoryCount?: number;
		disasmCount?: number;
		frameIndex?: number;
	}>('rv_debug_inspect', {
		prepareInvocation(options) {
			return { invocationMessage: `正在检查调试状态 (${options.input.what ?? 'summary'})…` };
		},
		async invoke(options, token) {
			const session = getActiveRvDebugSession();
			if (!session) {
				throw new Error('No active debug session. Start one with rv_debug_session(action="start").');
			}
			const what = options.input.what ?? 'summary';
			const { frames } = await resolveThreadAndStack(session);
			const frameIdx = Math.min(Math.max(0, options.input.frameIndex ?? 0), Math.max(0, frames.length - 1));
			const frame = frames[frameIdx];

			const formatStack = () => frames.map((f, i) =>
				`#${i} ${f.name} @ ${f.instructionPointerReference ?? '?'} (${f.source?.path ?? f.source?.name ?? 'unknown'}:${f.line ?? '?'})`
			).join('\n') || '(empty stack)';

			if (what === 'stack') {
				return textResult(`## Call Stack\n${formatStack()}`);
			}
			if (what === 'registers') {
				if (!frame) { throw new Error('No stack frame available.'); }
				return textResult(await readScopesVariables(session, frame.id, 'registers'));
			}
			if (what === 'variables') {
				if (!frame) { throw new Error('No stack frame available.'); }
				return textResult(await readScopesVariables(session, frame.id, 'variables'));
			}
			if (what === 'memory') {
				const addr = (options.input.memoryAddress || '').trim();
				if (!addr) { throw new Error('memoryAddress (e.g. "0x80000000") is required.'); }
				const count = Math.min(1024, Math.max(4, options.input.memoryCount ?? 64));
				const memRes = await session.customRequest('readMemory', { memoryReference: addr, offset: 0, count }) as {
					address?: string;
					data?: string;
				};
				if (!memRes?.data) { throw new Error(`readMemory returned no data for ${addr}`); }
				const bytes = Buffer.from(memRes.data, 'base64');
				const base = BigInt(memRes.address || addr);
				return textResult(`## Memory @ ${memRes.address || addr} (${bytes.length} bytes)\n${formatHexDump(base, bytes)}`);
			}
			if (what === 'disassembly') {
				const pc = frame?.instructionPointerReference;
				if (!pc) { throw new Error('Current stack frame has no PC address.'); }
				const count = Math.min(120, Math.max(10, options.input.disasmCount ?? 40));
				const program = typeof session.configuration.program === 'string' ? session.configuration.program : '';
				const objdump = typeof session.configuration.rvObjdump === 'string' ? session.configuration.rvObjdump : '';
				if (program && objdump && fs.existsSync(program) && fs.existsSync(objdump)) {
					const dump = await runSubprocess(objdump, ['-d', '-l', program], { cwd: path.dirname(program), timeoutMs: 15_000, maxOutputChars: 2 * 1024 * 1024 }, token);
					if (dump.exitCode === 0) {
						const sliced = sliceObjdumpAroundPc(dump.stdout, pc, count);
						if (sliced) {
							return textResult(`## Static ELF Disassembly around PC ${pc}\n${sliced}`);
						}
					}
				}
				// Forward-only DAP fallback (instructionOffset: 0 avoids GDB 16 negative-offset slice bug)
				const disRes = await session.customRequest('disassemble', {
					memoryReference: pc,
					offset: 0,
					instructionOffset: 0,
					instructionCount: count,
					resolveSymbols: true
				}) as { instructions?: Array<{ address: string; instructionBytes?: string; instruction: string; symbol?: string }> };
				const rows = (disRes?.instructions ?? []).map((inst, idx) =>
					`${idx === 0 ? '==>' : '   '} ${inst.address}  ${(inst.instructionBytes ?? '').padEnd(10)} ${inst.instruction}${inst.symbol ? `  <${inst.symbol}>` : ''}`
				);
				return textResult(`## Live Disassembly from PC ${pc}\n${rows.join('\n') || '(no instructions)'}`);
			}

			// Default: summary (stack + registers + variables)
			const parts = [`## Call Stack\n${formatStack()}`];
			if (frame) {
				parts.push(await readScopesVariables(session, frame.id));
			}
			return textResult(parts.join('\n\n'));
		}
	}));

	// 12. rv_read_logs
	context.subscriptions.push(vscode.lm.registerTool<{
		source?: 'all' | 'diagnostics' | 'build' | 'analysis' | 'size' | 'map' | 'output' | 'serial';
		tailLines?: number;
		projectPath?: string;
	}>('rv_read_logs', {
		prepareInvocation(options) {
			return { invocationMessage: `正在读取日志与诊断信息 (${options.input.source ?? 'all'})…` };
		},
		async invoke(options) {
			const source = options.input.source ?? 'all';
			const tailLines = Math.min(400, Math.max(20, options.input.tailLines ?? 120));
			const sections: string[] = [];
			const api = await getRvProjectApi();
			let ctx: Awaited<ReturnType<typeof resolveProjectContext>> | undefined;
			try { ctx = await resolveProjectContext(options.input.projectPath); } catch { /* workspace may not have .rvprj */ }

			const want = (s: string) => source === 'all' || source === s;

			if (want('diagnostics')) {
				const diags: string[] = [];
				for (const [uri, list] of vscode.languages.getDiagnostics()) {
					for (const d of list) {
						if (diags.length >= 100) { break; }
						const sev = d.severity === vscode.DiagnosticSeverity.Error ? 'ERROR'
							: d.severity === vscode.DiagnosticSeverity.Warning ? 'WARN' : 'INFO';
						const rel = ctx ? path.relative(ctx.root, uri.fsPath).replaceAll('\\', '/') : uri.fsPath;
						diags.push(`[${sev}] ${rel}:${d.range.start.line + 1}:${d.range.start.character + 1} (${d.source ?? 'ide'}): ${d.message}`);
					}
				}
				sections.push(`## IDE Diagnostics (${diags.length})\n${diags.length ? diags.join('\n') : '(none)'}`);
			}
			if (want('size') && ctx) {
				if (fs.existsSync(ctx.sizeJsonPath)) {
					sections.push(`## Firmware.size.json\n${fs.readFileSync(ctx.sizeJsonPath, 'utf8').trim()}`);
				} else if (source === 'size') {
					sections.push('## Firmware.size.json\n(not found — build firmware first)');
				}
			}
			if (want('build') && ctx) {
				const log = readFileTail(ctx.buildLogPath, tailLines);
				if (log || source === 'build') {
					sections.push(`## build.log (tail ${tailLines})\n${log || '(empty or not found)'}`);
				}
			}
			if (want('analysis') && ctx) {
				const log = readFileTail(ctx.analysisLogPath, tailLines);
				if (log || source === 'analysis') {
					sections.push(`## analysis.log (tail ${tailLines})\n${log || '(empty or not found)'}`);
				}
			}
			if (want('map') && ctx) {
				const summary = summarizeMapFile(ctx.mapPath);
				if (summary || source === 'map') {
					sections.push(`## Firmware.map (summary)\n${summary || '(not found)'}`);
				}
			}
			if (want('output')) {
				const outLog = api?.getOutputLog(tailLines) || '';
				if (outLog || source === 'output') {
					sections.push(`## RV-Code OutputChannel (recent)\n${outLog || '(empty)'}`);
				}
			}
			if (want('serial')) {
				const serialLog = api?.getSerialLog(16_000) || '';
				if (serialLog || source === 'serial') {
					sections.push(`## Serial Monitor Log (recent)\n${serialLog || '(empty or not connected)'}`);
				}
			}

			return textResult(sections.join('\n\n') || 'No logs available.');
		}
	}));
}

async function writeSyncedFile(fullPath: string, content: string): Promise<void> {
	const uri = vscode.Uri.file(fullPath);
	const openDoc = vscode.workspace.textDocuments.find(d => d.uri.fsPath.toLowerCase() === fullPath.toLowerCase());
	if (openDoc) {
		const edit = new vscode.WorkspaceEdit();
		const lastLine = openDoc.lineCount > 0 ? openDoc.lineAt(openDoc.lineCount - 1) : undefined;
		const fullRange = new vscode.Range(0, 0, lastLine ? lastLine.lineNumber : 0, lastLine ? lastLine.text.length : 0);
		edit.replace(uri, fullRange, content);
		await vscode.workspace.applyEdit(edit);
		await openDoc.save();
		return;
	}
	await fs.promises.writeFile(fullPath, content, 'utf8');
}
