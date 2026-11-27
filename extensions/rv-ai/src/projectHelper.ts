/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

export interface RvProjectExtensionApi {
	getActiveProject(): vscode.Uri | undefined;
	getProjects(): vscode.Uri[];
	getCorePath(): string;
	getExtensionPath(): string;
	getOutputLog(maxLines?: number): string;
	getSerialLog(maxChars?: number): string;
	runHardware(mode: 'flash' | 'debug' | 'toggleSdi', uri?: vscode.Uri, profileId?: string): Promise<void>;
}

export interface RvProjectJson {
	schemaVersion?: number;
	name: string;
	target: { board: string; arch: string; abi: string };
	toolchain: { root: string; prefix?: string };
	build: { directory: string; type: string; generator: string };
	files: { startupFile?: string; sourceDirectories: string[]; includeDirectories: string[]; exclude?: string[] };
	linker: { script: string };
	language?: { cStandard?: number; cppStandard?: number };
	defines?: string[];
	download?: { speed?: string; buildBeforeFlash?: boolean; erase?: boolean; runAfterFlash?: boolean };
	debug?: {
		speed?: string;
		activeProfileId?: string;
		profiles?: Array<{
			id: string;
			name: string;
			mode: string;
			host?: string;
			port?: number;
			program?: string;
			gdbPath?: string;
			serverExecutable?: string;
			serverArgs?: string[];
		}>;
	};
	tools?: Record<string, string>;
}

export interface ResolvedProjectContext {
	rvprjPath: string;
	rvprjUri: vscode.Uri;
	root: string;
	config: RvProjectJson;
	buildDir: string;
	elfPath: string;
	binPath: string;
	hexPath: string;
	mapPath: string;
	sizeJsonPath: string;
	buildLogPath: string;
	analysisLogPath: string;
	corePath: string;
	wlinkPath: string;
	objdumpPath: string;
}

export interface SubprocessResult {
	exitCode: number;
	stdout: string;
	stderr: string;
	timedOut: boolean;
	cancelled: boolean;
}

const IGNORED_DIRS = new Set(['.git', '.vscode', '.rv-code', 'node_modules', 'Build', 'build']);
const EXE = process.platform === 'win32' ? '.exe' : '';

export async function getRvProjectApi(): Promise<RvProjectExtensionApi | undefined> {
	const ext = vscode.extensions.getExtension<RvProjectExtensionApi>('rvcode.rv-project');
	if (!ext) { return undefined; }
	try {
		return ext.isActive ? ext.exports : await ext.activate();
	} catch {
		return undefined;
	}
}

export function getWorkspaceRoot(): string {
	const folder = vscode.workspace.workspaceFolders?.[0];
	if (folder) { return folder.uri.fsPath; }
	const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
	if (activeFile) { return path.dirname(activeFile); }
	throw new Error('No workspace folder is open.');
}

export function resolveSafeWorkspacePath(inputPath: string, baseDir?: string): string {
	const root = baseDir || getWorkspaceRoot();
	const resolved = path.isAbsolute(inputPath) ? path.resolve(inputPath) : path.resolve(root, inputPath);
	const allowedRoots = (vscode.workspace.workspaceFolders ?? []).map(f => path.resolve(f.uri.fsPath));
	if (baseDir) { allowedRoots.push(path.resolve(baseDir)); }
	const norm = (p: string) => process.platform === 'win32' ? p.toLowerCase() : p;
	const ok = allowedRoots.some(allowed => {
		const rel = path.relative(norm(allowed), norm(resolved));
		return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
	});
	if (!ok) {
		throw new Error(`Path "${inputPath}" is outside the open workspace.`);
	}
	return resolved;
}

export function resolveToolchainTool(config: RvProjectJson, toolName: string): string {
	const root = (config.toolchain?.root || '').trim();
	if (!root) { return ''; }
	const binDir = fs.existsSync(path.join(root, 'bin')) ? path.join(root, 'bin') : root;
	if (!fs.existsSync(binDir)) { return ''; }
	let prefix = (config.toolchain?.prefix || '').trim();
	if (!prefix) {
		try {
			const gcc = fs.readdirSync(binDir).find(f => /.*riscv.*-gcc(?:\.exe)?$/i.test(f));
			if (gcc) { prefix = gcc.replace(/gcc(?:\.exe)?$/i, ''); }
		} catch { /* ignore */ }
	}
	if (!prefix) { return ''; }
	const candidate = path.join(binDir, `${prefix}${toolName}${EXE}`);
	return fs.existsSync(candidate) ? candidate : '';
}

export async function resolveProjectContext(projectPath?: string): Promise<ResolvedProjectContext> {
	const api = await getRvProjectApi();
	let rvprjUri: vscode.Uri | undefined;
	if (projectPath?.trim()) {
		const resolved = resolveSafeWorkspacePath(projectPath.trim());
		rvprjUri = vscode.Uri.file(resolved);
	} else if (api?.getActiveProject()) {
		rvprjUri = api.getActiveProject();
	} else {
		const found = await vscode.workspace.findFiles('**/*.rvprj', '**/{node_modules,.git,Build,build}/**', 1);
		rvprjUri = found[0];
	}
	if (!rvprjUri || !fs.existsSync(rvprjUri.fsPath)) {
		throw new Error('No RV-Code .rvprj project found in the workspace.');
	}
	const rvprjPath = rvprjUri.fsPath;
	const root = path.dirname(rvprjPath);
	const config: RvProjectJson = JSON.parse(await fs.promises.readFile(rvprjPath, 'utf8'));
	const buildDir = path.resolve(root, config.build?.directory || 'Build/Debug');

	const rvProjExtPath = api?.getExtensionPath() ?? path.resolve(__dirname, '../../rv-project');
	const corePath = api?.getCorePath()
		|| vscode.workspace.getConfiguration('rvcode').get<string>('corePath')
		|| path.join(rvProjExtPath, 'bin', `rv-project${EXE}`);
	const wlinkPath = vscode.workspace.getConfiguration('rvcode').get<string>('wlinkPath')
		|| path.join(rvProjExtPath, 'tools', 'wlink', `wlink${EXE}`);
	const objdumpPath = resolveToolchainTool(config, 'objdump');

	return {
		rvprjPath,
		rvprjUri,
		root,
		config,
		buildDir,
		elfPath: path.join(buildDir, 'Firmware.elf'),
		binPath: path.join(buildDir, 'Firmware.bin'),
		hexPath: path.join(buildDir, 'Firmware.hex'),
		mapPath: path.join(buildDir, 'Firmware.map'),
		sizeJsonPath: path.join(buildDir, 'Firmware.size.json'),
		buildLogPath: path.join(buildDir, 'build.log'),
		analysisLogPath: path.join(buildDir, 'analysis.log'),
		corePath,
		wlinkPath,
		objdumpPath
	};
}

export function runSubprocess(
	command: string,
	args: string[],
	options: { cwd: string; timeoutMs?: number; shell?: boolean; maxOutputChars?: number },
	token?: vscode.CancellationToken
): Promise<SubprocessResult> {
	const timeoutMs = options.timeoutMs ?? 120_000;
	const maxChars = options.maxOutputChars ?? 32_000;
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd: options.cwd,
			windowsHide: true,
			shell: Boolean(options.shell),
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		let cancelled = false;
		const append = (current: string, chunk: Buffer) => {
			const clean = stripVTControlCharacters(chunk.toString('utf8'));
			const next = current + clean;
			return next.length > maxChars ? next.slice(-maxChars) : next;
		};
		child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
		child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });

		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, timeoutMs);
		const cancelSub = token?.onCancellationRequested(() => {
			cancelled = true;
			child.kill();
		});
		child.once('error', err => {
			clearTimeout(timer);
			cancelSub?.dispose();
			reject(err);
		});
		child.once('close', code => {
			clearTimeout(timer);
			cancelSub?.dispose();
			resolve({
				exitCode: code ?? (timedOut ? 124 : cancelled ? 130 : 1),
				stdout,
				stderr,
				timedOut,
				cancelled
			});
		});
	});
}

export function collectProjectFiles(root: string, buildDir?: string, maxFiles = 200): string[] {
	const files: string[] = [];
	const normBuild = buildDir ? path.resolve(buildDir).toLowerCase() : '';
	const walk = (dir: string, depth: number) => {
		if (depth > 8 || files.length >= maxFiles) { return; }
		let entries: fs.Dirent[];
		try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
		for (const entry of entries) {
			if (files.length >= maxFiles) { break; }
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) { continue; }
				if (normBuild && path.resolve(full).toLowerCase() === normBuild) { continue; }
				walk(full, depth + 1);
			} else if (entry.isFile()) {
				files.push(path.relative(root, full).replaceAll('\\', '/'));
			}
		}
	};
	walk(root, 0);
	return files.sort();
}

export function readFileTail(filePath: string, maxLines = 120): string | undefined {
	if (!fs.existsSync(filePath)) { return undefined; }
	try {
		const content = stripVTControlCharacters(fs.readFileSync(filePath, 'utf8'));
		const lines = content.split(/\r?\n/);
		if (lines.length <= maxLines) { return content.trimEnd(); }
		return `[... truncated ${lines.length - maxLines} earlier lines ...]\n` + lines.slice(-maxLines).join('\n').trimEnd();
	} catch {
		return undefined;
	}
}

export function summarizeMapFile(mapPath: string): string | undefined {
	if (!fs.existsSync(mapPath)) { return undefined; }
	try {
		const lines = fs.readFileSync(mapPath, 'utf8').split(/\r?\n/);
		const sections: string[] = [];
		let inMem = false;
		for (const line of lines) {
			if (line.startsWith('Memory Configuration')) { inMem = true; sections.push(line); continue; }
			if (inMem) {
				sections.push(line);
				if (line.startsWith('Linker script and memory map')) { inMem = false; }
				continue;
			}
			if (/^\.(init|text|rodata|data|sdata|bss|sbss|stack)\s+0x[0-9a-fA-F]+\s+0x[0-9a-fA-F]+/.test(line)) {
				sections.push(line);
			}
		}
		return sections.length ? sections.slice(0, 80).join('\n') : readFileTail(mapPath, 60);
	} catch {
		return undefined;
	}
}

export function formatHexDump(baseAddress: bigint, bytes: Buffer): string {
	const rows: string[] = [];
	for (let offset = 0; offset < bytes.length; offset += 16) {
		const slice = bytes.subarray(offset, Math.min(bytes.length, offset + 16));
		const addr = '0x' + (baseAddress + BigInt(offset)).toString(16).padStart(8, '0');
		const hex = Array.from(slice).map(b => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
		const ascii = Array.from(slice).map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
		rows.push(`${addr}:  ${hex}  |${ascii}|`);
	}
	return rows.join('\n');
}

export function sliceObjdumpAroundPc(stdout: string, targetPcHex: string, count = 40): string {
	const lines = stdout.split(/\r?\n/);
	let targetNorm = targetPcHex.trim().toLowerCase().replace(/^0x/, '');
	targetNorm = targetNorm.replace(/^0+/, '') || '0';
	const instLineIndices: number[] = [];
	let matchLineIdx = -1;
	for (let i = 0; i < lines.length; i++) {
		const m = /^\s*([0-9a-fA-F]+):\s+[0-9a-fA-F]+/.exec(lines[i]);
		if (m) {
			instLineIndices.push(i);
			const addrNorm = m[1].toLowerCase().replace(/^0+/, '') || '0';
			if (addrNorm === targetNorm) { matchLineIdx = i; }
		}
	}
	if (matchLineIdx === -1) { return ''; }
	const before = Math.floor(count / 3);
	const after = count - before;
	const matchPos = instLineIndices.indexOf(matchLineIdx);
	const startInstIdx = instLineIndices[Math.max(0, matchPos - before)];
	const endInstIdx = instLineIndices[Math.min(instLineIndices.length - 1, matchPos + after)];
	// Pull up to 3 header/source lines above startInstIdx
	const startLine = Math.max(0, startInstIdx - 3);
	return lines.slice(startLine, endInstIdx + 1).map((line, offset) => {
		const abs = startLine + offset;
		return abs === matchLineIdx ? `==> ${line}` : `    ${line}`;
	}).join('\n');
}
