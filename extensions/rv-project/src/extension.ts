/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { CppLanguageService } from './languageService';
import { DebugConfigurationProfile, DownloadSettings, HardwareDebugSettings, HardwareService, ProbeSpeed, resolveDebugSettings } from './hardwareService';
import { SerialView } from './serialView';
import { DisassemblyView } from './disassemblyView';
import { findSdiHeader, toggleSdi } from './sdiPrint';
import {
	MCU_CATALOG,
	findMcuEntry,
	generateBlankMainC,
	generateBlankStartupS,
	generateBlankLinkerScript,
	generateQemuVirtMainC,
	generateQemuVirtStartupS,
	generateQemuVirtLinkerScript
} from './mcuCatalog';
import { DiscoveredToolchain, NewProjectCreationRequest, NewProjectView } from './newProjectView';

interface BuildSettings {
	targetProcessor?: {
		codeModel?: string;
		smallDataLimit?: number;
		saveRestore?: boolean;
		otherTargetFlags?: string;
	};
	optimization?: {
		level?: string;
		messageLength?: boolean;
		signedChar?: boolean;
		functionSections?: boolean;
		dataSections?: boolean;
		noCommon?: boolean;
		noInlineFunctions?: boolean;
		freestanding?: boolean;
		noBuiltin?: boolean;
		singlePrecisionConstant?: boolean;
		pic?: boolean;
		lto?: boolean;
		noMoveLoopInvariants?: boolean;
		highcodeGenSectionName?: boolean;
		wchSoftLib?: boolean;
		pipe?: boolean;
		noShowCaret?: boolean;
		otherFlags?: string;
	};
	warnings?: {
		allWarnings?: boolean;
		extraWarnings?: boolean;
		unusedWarning?: boolean;
		uninitializedWarning?: boolean;
		missingDeclarations?: boolean;
		pointerArith?: boolean;
		shadow?: boolean;
		pedantic?: boolean;
		warningsAsErrors?: boolean;
		inhibitAllWarnings?: boolean;
		otherFlags?: string;
	};
	debugging?: {
		level?: string;
		format?: string;
		otherFlags?: string;
	};
	assembler?: {
		defines?: string[];
		includeDirectories?: string[];
		otherFlags?: string;
	};
	cCompiler?: {
		gnuExtensions?: boolean;
		otherFlags?: string;
	};
	linker?: {
		nostartfiles?: boolean;
		nodefaultlibs?: boolean;
		nostdlib?: boolean;
		gcSections?: boolean;
		printGcSections?: boolean;
		libraries?: string[];
		libraryPaths?: string[];
		linkerFlags?: string[];
		otherObjects?: string[];
		crossReference?: boolean;
		printMap?: boolean;
		useNewlibNano?: boolean;
		printfFloat?: boolean;
		scanfFloat?: boolean;
		useNosys?: boolean;
		verbose?: boolean;
		printMemoryUsage?: boolean;
		otherFlags?: string;
	};
	flashImage?: {
		format?: string;
	};
	listing?: {
		enabled?: boolean;
		allHeaders?: boolean;
		demangle?: boolean;
		disassemble?: boolean;
		source?: boolean;
		lineNumbers?: boolean;
		wide?: boolean;
	};
}

interface ProjectConfiguration {
	schemaVersion: number;
	name: string;
	target: { board: string; arch: string; abi: string };
	toolchain: { root: string; prefix?: string };
	tools?: { cmake?: string; ninja?: string; make?: string; clangTidy?: string; clangd?: string };
	build: { directory: string; type: string; generator: string };
	files: { autoInclude?: boolean; startupFile?: string; sourceDirectories: string[]; includeDirectories?: string[]; exclude?: string[] };
	linker: { script: string };
	language?: { cStandard?: number; cppStandard?: number };
	defines?: string[];
	buildSettings?: BuildSettings;
	download?: DownloadSettings;
	debug?: HardwareDebugSettings;
}

interface FirmwareSizeReport {
	tool: string;
	board?: string;
	text: number;
	data: number;
	bss: number;
	flashBytes?: number;
	flashCapacityBytes?: number;
	imageBytes: number;
	ramBytes: number;
	ramCapacityBytes?: number;
	ramImage?: boolean;
}

interface BundledToolStatus {
	id: 'cmake' | 'ninja' | 'make' | 'clangTidy' | 'clangd';
	label: string;
	path: string;
	available: boolean;
}

interface EditorMessage {
	type: 'save' | 'toolchain' | 'browseStartup' | 'browseLinker' | 'browseDebugFile' | 'resetDefaults';
	values: Record<string, string>;
	field?: 'serverExecutable' | 'gdbPath' | 'program';
	debugActiveProfileId?: string;
	debugProfiles?: DebugConfigurationProfile[];
}

function createDefaultBuildSettings(): BuildSettings {
	return {
		targetProcessor: {
			codeModel: 'default',
			smallDataLimit: 8,
			saveRestore: false,
			otherTargetFlags: ''
		},
		optimization: {
			level: '-Os',
			messageLength: true,
			signedChar: true,
			functionSections: true,
			dataSections: true,
			noCommon: true,
			noInlineFunctions: false,
			freestanding: false,
			noBuiltin: false,
			singlePrecisionConstant: false,
			pic: false,
			lto: false,
			noMoveLoopInvariants: false,
			highcodeGenSectionName: false,
			wchSoftLib: false,
			pipe: false,
			noShowCaret: false,
			otherFlags: ''
		},
		warnings: {
			allWarnings: true,
			extraWarnings: false,
			unusedWarning: false,
			uninitializedWarning: false,
			missingDeclarations: false,
			pointerArith: false,
			shadow: false,
			pedantic: false,
			warningsAsErrors: false,
			inhibitAllWarnings: false,
			otherFlags: ''
		},
		debugging: {
			level: '-g',
			format: 'default',
			otherFlags: ''
		},
		assembler: {
			defines: [],
			includeDirectories: [],
			otherFlags: ''
		},
		cCompiler: {
			gnuExtensions: true,
			otherFlags: ''
		},
		linker: {
			nostartfiles: true,
			nodefaultlibs: false,
			nostdlib: false,
			gcSections: true,
			printGcSections: false,
			libraries: [],
			libraryPaths: [],
			linkerFlags: [],
			otherObjects: [],
			crossReference: false,
			printMap: false,
			useNewlibNano: true,
			printfFloat: false,
			scanfFloat: false,
			useNosys: true,
			verbose: false,
			printMemoryUsage: false,
			otherFlags: ''
		},
		flashImage: {
			format: 'ihex'
		},
		listing: {
			enabled: false,
			allHeaders: true,
			demangle: true,
			disassemble: true,
			source: false,
			lineNumbers: false,
			wide: false
		}
	};
}

function discoverToolchains(extensionPath: string, ideRoot: string): DiscoveredToolchain[] {
	const zh = isZhLanguage();
	const bundledName = 'xpack-riscv-none-elf-gcc-15.2.0-1';
	const bundledRoots = [
		path.join(path.dirname(process.execPath), 'toolchain', bundledName),
		path.join(path.resolve(vscode.env.appRoot, '../..'), 'toolchain', bundledName),
		path.join(ideRoot, 'toolchain', bundledName),
		path.join(ideRoot, '.build', 'rv-tools', 'toolchain', bundledName),
		path.join(extensionPath, 'tools', 'toolchain', bundledName)
	];
	const candidates: DiscoveredToolchain[] = [];
	const seen = new Set<string>();
	const addIfValid = (item: DiscoveredToolchain) => {
		const normalized = item.root.replaceAll('\\', '/');
		const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
		if (seen.has(key)) { return; }
		const binDir = fs.existsSync(path.join(normalized, 'bin')) ? path.join(normalized, 'bin') : normalized;
		if (!fs.existsSync(binDir)) { return; }
		seen.add(key);
		candidates.push({ ...item, root: normalized });
	};

	for (const bundledRoot of bundledRoots) {
		if (fs.existsSync(path.join(bundledRoot, 'bin', process.platform === 'win32' ? 'riscv-none-elf-gcc.exe' : 'riscv-none-elf-gcc'))) {
			addIfValid({
				label: zh ? '[内置] xPack RISC-V Embedded GCC 15.2.0-1 (riscv-none-elf-)' : '[Bundled] xPack RISC-V Embedded GCC 15.2.0-1 (riscv-none-elf-)',
				root: bundledRoot,
				prefix: 'riscv-none-elf-',
				description: zh ? '随 RV-Code 内置解压到应用目录的 xPack RISC-V GCC 15.2.0-1' : 'Bundled xPack GNU RISC-V Embedded GCC 15.2.0-1 installed under RV-Code',
				bundled: true
			});
			break;
		}
	}

	const knownRoots: DiscoveredToolchain[] = [
		{
			label: 'WCH RISC-V Embedded GCC 12 (riscv-wch-elf-)',
			root: 'C:/MounRiver/MounRiver_Studio3/resources/app/resources/win32/components/WCH/Toolchain/RISC-V Embedded GCC12',
			prefix: 'riscv-wch-elf-',
			description: 'MounRiver Studio 3 官方 WCH GCC 12.2 (原生支持 WCH-Interrupt-fast)'
		},
		{
			label: 'WCH RISC-V Embedded GCC 8 (riscv-none-embed-)',
			root: 'C:/MounRiver/MounRiver_Studio3/resources/app/resources/win32/components/WCH/Toolchain/RISC-V Embedded GCC',
			prefix: 'riscv-none-embed-',
			description: 'MounRiver Studio 官方 WCH GCC 8.2 (原生支持 WCH-Interrupt-fast)'
		},
		{
			label: 'WCH RISC-V Embedded GCC 15 (riscv32-wch-elf-)',
			root: 'C:/MounRiver/MounRiver_Studio3/resources/app/resources/win32/components/WCH/Toolchain/RISC-V Embedded GCC15',
			prefix: 'riscv32-wch-elf-',
			description: 'MounRiver Studio 3 官方 WCH GCC 15.2'
		},
		{
			label: 'xPack RISC-V Embedded GCC 15.2.0-1 (riscv-none-elf-)',
			root: 'E:/ToolChains/xpack-riscv-none-elf-gcc-15.2.0-1',
			prefix: 'riscv-none-elf-',
			description: 'xPack GNU RISC-V Embedded GCC 15.2.0'
		},
		{
			label: 'xPack RISC-V Embedded GCC 12.5.0-1 (riscv-none-elf-)',
			root: 'E:/ToolChains/xpack-riscv-none-elf-gcc-12.5.0-1',
			prefix: 'riscv-none-elf-',
			description: 'xPack GNU RISC-V Embedded GCC 12.5.0'
		}
	];
	for (const item of knownRoots) { addIfValid(item); }
	return candidates;
}

function detectBundledToolsInfo(extensionPath: string): BundledToolStatus[] {
	const ext = process.platform === 'win32' ? '.exe' : '';
	const toolsDir = path.join(extensionPath, 'tools');
	const resolveFirst = (candidates: string[]) => candidates.find(p => fs.existsSync(p)) ?? candidates[0];
	const defs: { id: BundledToolStatus['id']; label: string; candidates: string[] }[] = [
		{ id: 'cmake', label: 'CMake', candidates: [path.join(toolsDir, 'cmake', 'bin', `cmake${ext}`), path.join(toolsDir, 'cmake', `cmake${ext}`)] },
		{ id: 'ninja', label: 'Ninja', candidates: [path.join(toolsDir, 'ninja', `ninja${ext}`), path.join(toolsDir, 'ninja', 'bin', `ninja${ext}`)] },
		{ id: 'make', label: 'GNU Make', candidates: [path.join(toolsDir, 'make', 'bin', `make${ext}`), path.join(toolsDir, 'make', `make${ext}`)] },
		{ id: 'clangTidy', label: 'clang-tidy', candidates: [path.join(toolsDir, 'clangd', 'bin', `clang-tidy${ext}`), path.join(toolsDir, 'clang-tidy', 'bin', `clang-tidy${ext}`)] },
		{ id: 'clangd', label: 'clangd', candidates: [path.join(toolsDir, 'clangd', 'bin', `clangd${ext}`)] }
	];
	return defs.map(d => {
		const resolved = resolveFirst(d.candidates);
		return {
			id: d.id,
			label: d.label,
			path: resolved.replaceAll('\\', '/'),
			available: fs.existsSync(resolved)
		};
	});
}

function defaultBundledTools(_ideRoot: string): ProjectConfiguration['tools'] {
	// Leave tool overrides empty so rv-project core and clangd automatically use RV-Code's bundled tools by default.
	return {};
}

function serializeForScript(value: unknown): string {
	return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function detectWchLayout(folder: string): {
	isWch: boolean;
	mcuId: string;
	sourceDirs: string[];
	includeDirs: string[];
	linkerScript: string;
	libraries: string[];
	libraryPaths: string[];
} {
	let mcuId = 'CH32X035F8U6';
	const templateFile = path.join(folder, '.template');
	if (fs.existsSync(templateFile)) {
		const text = fs.readFileSync(templateFile, 'utf8');
		const mcuMatch = text.match(/^MCU\s*=\s*([A-Za-z0-9_]+)/m) || text.match(/^Mcu Type\s*=\s*([A-Za-z0-9_]+)/m);
		if (mcuMatch) {
			const rawMcu = mcuMatch[1].trim();
			const matched = findMcuEntry(rawMcu);
			mcuId = matched ? matched.id : rawMcu;
		}
	}

	const candidateSourceDirs = [
		'User', 'src', 'Core', 'Debug', 'Peripheral/src', 'RVMSIS', 'StdPeriphDriver', 'Startup',
		'SRC/Core', 'SRC/Debug', 'SRC/Peripheral/src', 'SRC/Startup', 'HAL'
	];
	const candidateIncludeDirs = [
		'User', 'src', 'Core', 'Debug', 'Peripheral/inc', 'RVMSIS', 'StdPeriphDriver/inc', 'StdPeriphDriver', 'Flashlib',
		'SRC/Core', 'SRC/Debug', 'SRC/Peripheral/inc', 'HAL'
	];
	const sourceDirs = candidateSourceDirs.filter(rel => fs.existsSync(path.join(folder, rel)));
	const includeDirs = candidateIncludeDirs.filter(rel => fs.existsSync(path.join(folder, rel)));

	const parentSrc = path.resolve(folder, '../../SRC');
	if (!sourceDirs.some(d => d.includes('Peripheral') || d.includes('StdPeriphDriver')) && fs.existsSync(path.join(parentSrc, 'Peripheral/src'))) {
		for (const sub of ['Core', 'Debug', 'Peripheral/src', 'Startup']) {
			const full = path.join(parentSrc, sub);
			if (fs.existsSync(full)) {
				sourceDirs.push(path.relative(folder, full).replaceAll('\\', '/'));
			}
		}
		for (const sub of ['Core', 'Debug', 'Peripheral/inc']) {
			const full = path.join(parentSrc, sub);
			if (fs.existsSync(full)) {
				includeDirs.push(path.relative(folder, full).replaceAll('\\', '/'));
			}
		}
	}

	let linkerScript = 'Ld/Link.ld';
	for (const candidate of ['Ld/Link.ld', 'LD/Link.ld', 'LD/link.ld', '.ld', 'SRC/Ld/Link.ld', '../../SRC/Ld/Link.ld']) {
		if (fs.existsSync(path.resolve(folder, candidate))) {
			linkerScript = candidate;
			break;
		}
	}

	const libraries: string[] = [];
	const libraryPaths: string[] = [];
	for (const rel of ['StdPeriphDriver', 'Flashlib', 'LIB', 'BLE/LIB', 'HAL/LIB']) {
		const dir = path.join(folder, rel);
		if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { continue; }
		const archives = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.a'));
		if (archives.length > 0) {
			libraryPaths.push(rel);
			for (const archive of archives) {
				const libName = archive.replace(/^lib/i, '').replace(/\.a$/i, '');
				if (libName && !libraries.includes(libName)) {
					libraries.push(libName);
				}
			}
		}
	}

	const isWch = fs.existsSync(templateFile) || sourceDirs.includes('Peripheral/src') || sourceDirs.includes('StdPeriphDriver') || fs.existsSync(path.resolve(folder, linkerScript));
	return {
		isWch,
		mcuId,
		sourceDirs: sourceDirs.length > 0 ? sourceDirs : ['User'],
		includeDirs: includeDirs.length > 0 ? includeDirs : ['User'],
		linkerScript,
		libraries,
		libraryPaths
	};
}

function extractArchive(zipPath: string, targetFolder: string): Promise<void> {
	return new Promise((resolve, reject) => {
		fs.mkdirSync(targetFolder, { recursive: true });
		execFile('tar', ['-xf', zipPath, '-C', targetFolder], { windowsHide: true }, (error, _stdout, stderr) => {
			if (error) {
				reject(new Error(stderr || error.message));
				return;
			}
			for (const legacy of ['.cproject', '.project', '.launch']) {
				fs.rmSync(path.join(targetFolder, legacy), { force: true });
			}
			resolve();
		});
	});
}

function isZhLanguage(): boolean {
	const configured = vscode.workspace.getConfiguration('rvcode').get<string>('language', 'auto');
	if (configured === 'zh-cn') { return true; }
	if (configured === 'en') { return false; }
	return vscode.env.language.toLowerCase().startsWith('zh');
}

function updateIdeLocale(locale: 'zh-cn' | 'en'): void {
	const candidates = [
		path.join(os.homedir(), '.rv-code', 'argv.json'),
		path.join(os.homedir(), '.vscode-oss', 'argv.json'),
		path.join(os.homedir(), '.vscode', 'argv.json')
	];
	for (const argvPath of candidates) {
		try {
			const dir = path.dirname(argvPath);
			if ((argvPath.includes('.rv-code') || argvPath.includes('.vscode-oss')) && !fs.existsSync(dir)) {
				fs.mkdirSync(dir, { recursive: true });
			}
			if (!fs.existsSync(dir)) { continue; }
			if (fs.existsSync(argvPath)) {
				const raw = fs.readFileSync(argvPath, 'utf8');
				if (/"locale"\s*:\s*"[^"]*"/.test(raw)) {
					fs.writeFileSync(argvPath, raw.replace(/"locale"\s*:\s*"[^"]*"/, `"locale": "${locale}"`), 'utf8');
				} else {
					const updated = raw.replace(/\}\s*$/, (raw.includes(':') ? ',\n' : '\n') + `\t"locale": "${locale}"\n}\n`);
					fs.writeFileSync(argvPath, updated, 'utf8');
				}
			} else if (argvPath.includes('.rv-code') || argvPath.includes('.vscode-oss')) {
				fs.writeFileSync(argvPath, `{\n\t"locale": "${locale}"\n}\n`, 'utf8');
			}
		} catch {
			// Best-effort sync to IDE argv.json
		}
	}
}

function escapeHtml(value: string): string {
	const entities: Record<number, string> = { 38: '&amp;', 60: '&lt;', 62: '&gt;', 34: '&quot;', 39: '&#39;' };
	return value.replace(/[&<>"']/g, character => entities[character.charCodeAt(0)]);
}

function renderCheck(id: string, label: string, checked: boolean): string {
	return `<label class="mrs-check-row ${checked ? 'checked-highlight' : ''}"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}><span>${escapeHtml(label)}</span></label>`;
}

function renderSelect(id: string, options: { value: string; label: string }[], selectedValue: string): string {
	return `<select id="${id}">${options.map(opt => `<option value="${escapeHtml(opt.value)}" ${opt.value === selectedValue ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}</select>`;
}

function probeSpeed(value: string | undefined): ProbeSpeed {
	return value === 'low' || value === 'medium' ? value : 'high';
}

function renderListBox(id: string, title: string, lines: string[], placeholder: string): string {
	const count = lines.filter(line => line.trim().length > 0).length;
	return `
		<div class="mrs-list-box">
			<div class="mrs-list-header">
				<span class="mrs-list-title"><span>${escapeHtml(title)}</span><span class="mrs-list-count" data-list-count="${id}">${count}</span></span>
				<div class="mrs-list-actions">
					<button type="button" class="mrs-btn mrs-btn-sm mrs-btn-primary" data-list-add="${id}" data-placeholder="${escapeHtml(placeholder)}">+ 添加</button>
					<button type="button" class="mrs-btn mrs-btn-sm" data-list-clear="${id}">清空</button>
				</div>
			</div>
			<div class="mrs-list-body">
				<textarea id="${id}" rows="3" spellcheck="false" placeholder="每行一项 (${escapeHtml(placeholder)})">${escapeHtml(lines.join('\n'))}</textarea>
			</div>
		</div>`;
}

const iconGear = '<svg class="mrs-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.1 4.4L8.6 2H7.4l-.5 2.4-.7.3-2-1.3-.9.8 1.3 2-.3.7-2.4.5v1.2l2.4.5.3.7-1.3 2 .8.9 2-1.3.7.3.5 2.4h1.2l.5-2.4.7-.3 2 1.3.9-.8-1.3-2 .3-.7 2.4-.5V7.4l-2.4-.5-.3-.7 1.3-2-.8-.9-2 1.3-.7-.3zM8 10.2A2.2 2.2 0 1 1 8 5.8a2.2 2.2 0 0 1 0 4.4z"/></svg>';
const iconFolder = '<svg class="mrs-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1.5 3A1.5 1.5 0 0 1 3 1.5h3.1c.4 0 .8.2 1.1.5l.8 1h5A1.5 1.5 0 0 1 14.5 4.5v7A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5V3z"/></svg>';

function buildMounRiverPropertiesHtml(
	project: ProjectConfiguration,
	webview: vscode.Webview,
	extensionUri: vscode.Uri,
	toolchains: DiscoveredToolchain[] = [],
	bundledTools: BundledToolStatus[] = [],
	initialCategory?: string
): string {
	const nonce = randomBytes(16).toString('hex');
	const resource = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', name));
	const speeds = [{ value: 'low', label: '低速' }, { value: 'medium', label: '中速' }, { value: 'high', label: '高速' }];

	const defaults = createDefaultBuildSettings();
	const bs = project.buildSettings ?? {};
	const tp = { ...defaults.targetProcessor, ...bs.targetProcessor };
	const opt = { ...defaults.optimization, ...bs.optimization };
	const warn = { ...defaults.warnings, ...bs.warnings };
	const dbg = { ...defaults.debugging, ...bs.debugging };
	const asm = { ...defaults.assembler, ...bs.assembler };
	const cc = { ...defaults.cCompiler, ...bs.cCompiler };
	const ld = { ...defaults.linker, ...bs.linker };
	const fi = { ...defaults.flashImage, ...bs.flashImage };
	const lst = { ...defaults.listing, ...bs.listing };

	const archLower = project.target.arch.toLowerCase();
	const isRv32e = archLower.startsWith('rv32e');
	const hasM = archLower.includes('im') || archLower.includes('em');
	const hasA = archLower.slice(4).includes('a');
	const hasD = archLower.slice(4).includes('d');
	const hasF = archLower.slice(4).includes('f');
	const hasC = archLower.slice(4).includes('c');
	const hasZicsr = archLower.includes('_zicsr');
	const hasZifencei = archLower.includes('_zifencei');

	const cStd = String(project.language?.cStandard ?? 99);
	const cppStd = String(project.language?.cppStandard ?? 17);

	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width,initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
	<link rel="stylesheet" href="${resource('project.css')}">
</head>
<body>
	<!-- Top Configuration Bar -->
	<div class="mrs-topbar">
		<div class="mrs-topbar-left">
			<div class="mrs-project-brand">
				<span class="tool-icon">${iconGear}</span>
				<span class="mrs-topbar-title">${escapeHtml(project.name)} 工程属性</span>
				<span class="mrs-board-badge">${escapeHtml(project.target.board)}</span>
			</div>
			<div class="mrs-topbar-field">
				<span class="mrs-topbar-label">编译配置</span>
				<div class="mrs-topbar-select">
					${renderSelect('type', [
						{ value: 'Debug', label: 'Debug (obj)' },
						{ value: 'Release', label: 'Release' },
						{ value: 'MinSizeRel', label: 'MinSizeRel' },
						{ value: 'RelWithDebInfo', label: 'RelWithDebInfo' }
					], project.build.type)}
				</div>
			</div>
			<div class="mrs-topbar-field">
				<span class="mrs-topbar-label">输出目录</span>
				<input type="text" id="directory" class="mrs-topbar-input" value="${escapeHtml(project.build.directory)}" spellcheck="false">
			</div>
		</div>
	</div>

	<!-- Main Workspace -->
	<div class="mrs-workspace">
		<!-- Left Sidebar Tree -->
		<div class="mrs-left-sidebar">
			<div class="mrs-search-box">
				<input type="text" id="mrsTreeSearch" placeholder="搜索编译选项…">
			</div>
			<div class="mrs-nav-tree">
				<div class="mrs-nav-group-title">通用 (General)</div>
				<div class="mrs-nav-item" data-category="mcu">目标芯片与工具链</div>
				<div class="mrs-nav-item" data-category="resources">资源与目录管理</div>
				<div class="mrs-nav-group-title">C/C++ 编译 (Build)</div>
				<div class="mrs-nav-item active" data-category="build-settings">编译设置 (Tool Settings)</div>
				<div class="mrs-nav-item" data-category="tools-paths">构建工具与静态分析</div>
				<div class="mrs-nav-group-title">硬件 (Hardware)</div>
				<div class="mrs-nav-item" data-category="download">下载设置</div>
				<div class="mrs-nav-item" data-category="debug">调试设置</div>
			</div>
		</div>

		<!-- Right Main Area -->
		<div class="mrs-main-area">
			<!-- CATEGORY 1: C/C++ 编译 -> 编译设置 (Tool Settings / Build Artifact) -->
			<div class="mrs-category-page active" id="cat-build-settings">
				<div class="mrs-subtabs">
					<button type="button" class="mrs-subtab-btn active" data-subtab="tool-settings">Tool Settings</button>
					<button type="button" class="mrs-subtab-btn" data-subtab="build-artifact">Build Artifact</button>
				</div>

				<!-- Subtab 1: Tool Settings -->
				<div class="mrs-subtab-pane active" id="subtab-tool-settings">
					<div class="mrs-tool-split">
						<!-- Middle Tool Tree -->
						<div class="mrs-tool-tree">
							<div class="mrs-tool-node" data-panel="target-processor" data-desc-title="Target Processor" data-desc-text="Configure RISC-V ISA architecture (-march), ABI (-mabi), code model (-mcmodel) and small data limit (-msmall-data-limit).">
								<span class="folder-icon">${iconFolder}</span> Target Processor
							</div>
							<div class="mrs-tool-node active" data-panel="optimization" data-desc-title="Optimization" data-desc-text="Global optimization option settings, which can change the optimization level and individual optimization parameters.">
								<span class="folder-icon">${iconFolder}</span> Optimization
							</div>
							<div class="mrs-tool-node" data-panel="warnings" data-desc-title="Warnings" data-desc-text="Configure compiler diagnostic warning levels (-Wall, -Wextra, -Werror, etc.).">
								<span class="folder-icon">${iconFolder}</span> Warnings
							</div>
							<div class="mrs-tool-node" data-panel="debugging" data-desc-title="Debugging" data-desc-text="Configure DWARF debug symbol level (-g, -g3) and format.">
								<span class="folder-icon">${iconFolder}</span> Debugging
							</div>

							<div class="mrs-tool-group-header"><span class="tool-icon">${iconGear}</span> GNU RISC-V Cross Assembler</div>
							<div class="mrs-tool-node subnode" data-panel="asm-preprocessor" data-desc-title="Assembler Preprocessor" data-desc-text="Preprocessor macro definitions (-D) for assembly files (.S).">
								<span class="folder-icon">${iconFolder}</span> Preprocessor
							</div>
							<div class="mrs-tool-node subnode" data-panel="asm-includes" data-desc-title="Assembler Includes" data-desc-text="Header include directories (-I) for assembly files (.S).">
								<span class="folder-icon">${iconFolder}</span> Includes
							</div>
							<div class="mrs-tool-node subnode" data-panel="asm-misc" data-desc-title="Assembler Miscellaneous" data-desc-text="Additional assembler flags.">
								<span class="folder-icon">${iconFolder}</span> Miscellaneous
							</div>

							<div class="mrs-tool-group-header"><span class="tool-icon">${iconGear}</span> GNU RISC-V Cross C Compiler</div>
							<div class="mrs-tool-node subnode" data-panel="c-preprocessor" data-desc-title="C/C++ Preprocessor" data-desc-text="Defined symbols (-D) passed to the C/C++ compiler (e.g. CH32X035).">
								<span class="folder-icon">${iconFolder}</span> Preprocessor
							</div>
							<div class="mrs-tool-node subnode" data-panel="c-includes" data-desc-title="C/C++ Includes" data-desc-text="Include paths (-I) passed to the C/C++ compiler.">
								<span class="folder-icon">${iconFolder}</span> Includes
							</div>
							<div class="mrs-tool-node subnode" data-panel="c-misc" data-desc-title="C Compiler Miscellaneous" data-desc-text="C/C++ language standards (-std=gnu99) and other compiler flags.">
								<span class="folder-icon">${iconFolder}</span> Miscellaneous
							</div>

							<div class="mrs-tool-group-header"><span class="tool-icon">${iconGear}</span> GNU RISC-V Cross C Linker</div>
							<div class="mrs-tool-node subnode" data-panel="ld-general" data-desc-title="Linker General" data-desc-text="Linker script (-T), start files (-nostartfiles) and unused section garbage collection (-Wl,--gc-sections).">
								<span class="folder-icon">${iconFolder}</span> General
							</div>
							<div class="mrs-tool-node subnode" data-panel="ld-libraries" data-desc-title="Linker Libraries" data-desc-text="Libraries (-l) and library search paths (-L).">
								<span class="folder-icon">${iconFolder}</span> Libraries
							</div>
							<div class="mrs-tool-node subnode" data-panel="ld-misc" data-desc-title="Miscellaneous" data-desc-text="Other settings include runtime libraries (newlib-nano, nosys.specs), map generation, float printf/scanf, etc.">
								<span class="folder-icon">${iconFolder}</span> Miscellaneous
							</div>

							<div class="mrs-tool-group-header"><span class="tool-icon">${iconGear}</span> GNU RISC-V Cross Create Flash Image</div>
							<div class="mrs-tool-node subnode" data-panel="flash-general" data-desc-title="Create Flash Image General" data-desc-text="Output format for objcopy flash image generation (.hex and .bin).">
								<span class="folder-icon">${iconFolder}</span> General
							</div>

							<div class="mrs-tool-group-header"><span class="tool-icon">${iconGear}</span> GNU RISC-V Cross Create Listing</div>
							<div class="mrs-tool-node subnode" data-panel="listing-general" data-desc-title="Create Listing General" data-desc-text="Configure objdump extended disassembly listing (Firmware.lst) generation.">
								<span class="folder-icon">${iconFolder}</span> General
							</div>
						</div>

						<!-- Right Option Panels -->
						<div class="mrs-tool-detail-wrap">
							<!-- Panel: Target Processor -->
							<div class="mrs-tool-panel" id="panel-target-processor">
								<div class="mrs-grid-2">
									<div class="mrs-field-group">
										<label class="mrs-field-label">Architecture Base</label>
										${renderSelect('tp_baseArch', [
											{ value: 'rv32i', label: 'RV32I (32-bit Base Integer)' },
											{ value: 'rv32e', label: 'RV32E (16 Registers Embedded)' }
										], isRv32e ? 'rv32e' : 'rv32i')}
									</div>
									<div class="mrs-field-group">
										<label class="mrs-field-label">Integer ABI (-mabi)</label>
										${renderSelect('abi', [
											{ value: 'ilp32', label: 'ILP32 (32-bit Integer)' },
											{ value: 'ilp32e', label: 'ILP32E (RV32E 16-reg)' },
											{ value: 'ilp32f', label: 'ILP32F (Single Float Hardware)' },
											{ value: 'ilp32d', label: 'ILP32D (Double Float Hardware)' }
										], project.target.abi)}
									</div>
								</div>
								${renderCheck('tp_mul', 'Multiply extension (RVM)', hasM)}
								${renderCheck('tp_atomic', 'Atomic extension (RVA)', hasA)}
								${renderCheck('tp_compressed', 'Compressed extension (RVC)', hasC)}
								${renderCheck('tp_zicsr', 'Control and Status Register instructions (_zicsr)', hasZicsr)}
								${renderCheck('tp_zifencei', 'Instruction-Fetch Fence (_zifencei)', hasZifencei)}
								<div class="mrs-grid-2" style="margin-top:10px;">
									<div class="mrs-field-group">
										<label class="mrs-field-label">Floating point</label>
										${renderSelect('tp_float', [
											{ value: 'none', label: 'None (Software FP)' },
											{ value: 'single', label: 'Single precision (RVF)' },
											{ value: 'double', label: 'Double precision (RVD)' }
										], hasD ? 'double' : (hasF ? 'single' : 'none'))}
									</div>
									<div class="mrs-field-group">
										<label class="mrs-field-label">Code model (-mcmodel)</label>
										${renderSelect('tp_codeModel', [
											{ value: 'default', label: 'Default' },
											{ value: 'medlow', label: 'Medium-low (-mcmodel=medlow)' },
											{ value: 'medany', label: 'Medium-any (-mcmodel=medany)' }
										], tp.codeModel ?? 'default')}
									</div>
								</div>
								<div class="mrs-grid-2">
									<div class="mrs-field-group">
										<label class="mrs-field-label">Effective RISC-V ISA (-march)</label>
										<input type="text" id="arch" value="${escapeHtml(project.target.arch)}" spellcheck="false">
									</div>
									<div class="mrs-field-group">
										<label class="mrs-field-label">Small data limit (-msmall-data-limit)</label>
										<input type="number" id="tp_smallDataLimit" value="${tp.smallDataLimit ?? 8}">
									</div>
								</div>
								${renderCheck('tp_saveRestore', 'Use library calls for save/restore (-msave-restore)', Boolean(tp.saveRestore))}
								<div class="mrs-field-group" style="margin-top:8px;">
									<label class="mrs-field-label">Other target flags</label>
									<input type="text" id="tp_otherTargetFlags" value="${escapeHtml(tp.otherTargetFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: Optimization (Matches MounRiver Screenshot 2) -->
							<div class="mrs-tool-panel active" id="panel-optimization">
								<div class="mrs-field-group">
									<label class="mrs-field-label">Optimization Level</label>
									${renderSelect('opt_level', [
										{ value: '-Os', label: 'Optimize size (-Os)' },
										{ value: '-O0', label: 'None (-O0)' },
										{ value: '-O1', label: 'Optimize (-O1)' },
										{ value: '-O2', label: 'Optimize more (-O2)' },
										{ value: '-O3', label: 'Optimize most (-O3)' },
										{ value: '-Og', label: 'Optimize for debug (-Og)' },
										{ value: '-Ofast', label: 'Disregard strict standards compliance (-Ofast)' }
									], opt.level ?? '-Os')}
								</div>
								${renderCheck('opt_messageLength', 'Message length (-fmessage-length=0)', opt.messageLength ?? true)}
								${renderCheck('opt_signedChar', "'char' is signed (-fsigned-char)", opt.signedChar ?? true)}
								${renderCheck('opt_functionSections', 'Function sections (-ffunction-sections)', opt.functionSections ?? true)}
								${renderCheck('opt_dataSections', 'Data sections (-fdata-sections)', opt.dataSections ?? true)}
								${renderCheck('opt_noCommon', 'No common unitialized (-fno-common)', opt.noCommon ?? true)}
								${renderCheck('opt_noInlineFunctions', 'Do not inline functions (-fno-inline-functions)', Boolean(opt.noInlineFunctions))}
								${renderCheck('opt_freestanding', 'Assume freestanding environment (-ffreestanding)', Boolean(opt.freestanding))}
								${renderCheck('opt_noBuiltin', 'Disable builtin (-fno-builtin)', Boolean(opt.noBuiltin))}
								${renderCheck('opt_singlePrecisionConstant', 'Single precision constants (-fsingle-precision-constant)', Boolean(opt.singlePrecisionConstant))}
								${renderCheck('opt_pic', 'Position independent code (-fPIC)', Boolean(opt.pic))}
								${renderCheck('opt_lto', 'Link-time optimizer (-flto)', Boolean(opt.lto))}
								${renderCheck('opt_noMoveLoopInvariants', 'Disable loop invariant move (-fno-move-loop-invariants)', Boolean(opt.noMoveLoopInvariants))}
								${renderCheck('opt_highcodeGenSectionName', 'Optimize unused sections declared as high code (--param=highcode-gen-section-name=1)', Boolean(opt.highcodeGenSectionName))}
								${renderCheck('opt_wchSoftLib', 'Use wchsoftlib when generate library (-Xassembler -wchsoftlib)', Boolean(opt.wchSoftLib))}
								${renderCheck('opt_pipe', 'Use pipeline to replace temporary files (-pipe)', Boolean(opt.pipe))}
								${renderCheck('opt_noShowCaret', 'Show caret indicating the column (-fno-diagnostics-show-caret)', Boolean(opt.noShowCaret))}
								<div class="mrs-field-group" style="margin-top:10px;">
									<label class="mrs-field-label">Other optimization flags</label>
									<input type="text" id="opt_otherFlags" value="${escapeHtml(opt.otherFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: Warnings -->
							<div class="mrs-tool-panel" id="panel-warnings">
								${renderCheck('warn_allWarnings', 'Enable all common warnings (-Wall)', warn.allWarnings ?? true)}
								${renderCheck('warn_extraWarnings', 'Enable extra warnings (-Wextra)', Boolean(warn.extraWarnings))}
								${renderCheck('warn_unusedWarning', 'Warn on unused variables/functions (-Wunused)', Boolean(warn.unusedWarning))}
								${renderCheck('warn_uninitializedWarning', 'Warn on uninitialized variables (-Wuninitialized)', Boolean(warn.uninitializedWarning))}
								${renderCheck('warn_missingDeclarations', 'Warn on missing global declarations (-Wmissing-declarations)', Boolean(warn.missingDeclarations))}
								${renderCheck('warn_pointerArith', 'Warn on pointer arithmetic (-Wpointer-arith)', Boolean(warn.pointerArith))}
								${renderCheck('warn_shadow', 'Warn on variable shadowing (-Wshadow)', Boolean(warn.shadow))}
								${renderCheck('warn_pedantic', 'Pedantic ISO warnings (-Wpedantic)', Boolean(warn.pedantic))}
								${renderCheck('warn_warningsAsErrors', 'Treat warnings as errors (-Werror)', Boolean(warn.warningsAsErrors))}
								${renderCheck('warn_inhibitAllWarnings', 'Inhibit all warning messages (-w)', Boolean(warn.inhibitAllWarnings))}
								<div class="mrs-field-group" style="margin-top:10px;">
									<label class="mrs-field-label">Other warning flags</label>
									<input type="text" id="warn_otherFlags" value="${escapeHtml(warn.otherFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: Debugging -->
							<div class="mrs-tool-panel" id="panel-debugging">
								<div class="mrs-field-group">
									<label class="mrs-field-label">Debug level</label>
									${renderSelect('dbg_level', [
										{ value: 'none', label: 'None' },
										{ value: '-g1', label: 'Minimal (-g1)' },
										{ value: '-g', label: 'Default (-g)' },
										{ value: '-g3', label: 'Maximum (-g3, includes macro definitions)' }
									], dbg.level ?? '-g')}
								</div>
								<div class="mrs-field-group">
									<label class="mrs-field-label">Debug format</label>
									${renderSelect('dbg_format', [
										{ value: 'default', label: 'Toolchain Default' },
										{ value: '-gdwarf-2', label: 'DWARF-2 (-gdwarf-2)' },
										{ value: '-gdwarf-4', label: 'DWARF-4 (-gdwarf-4)' },
										{ value: '-gdwarf-5', label: 'DWARF-5 (-gdwarf-5)' }
									], dbg.format ?? 'default')}
								</div>
								<div class="mrs-field-group">
									<label class="mrs-field-label">Other debugging flags</label>
									<input type="text" id="dbg_otherFlags" value="${escapeHtml(dbg.otherFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: Assembler Preprocessor -->
							<div class="mrs-tool-panel" id="panel-asm-preprocessor">
								${renderListBox('asm_defines', 'Defined symbols (-D) for Assembler', asm.defines ?? [], 'ASM_MACRO=1')}
							</div>

							<!-- Panel: Assembler Includes -->
							<div class="mrs-tool-panel" id="panel-asm-includes">
								${renderListBox('asm_includes', 'Include paths (-I) for Assembler', asm.includeDirectories ?? [], 'Startup')}
							</div>

							<!-- Panel: Assembler Miscellaneous -->
							<div class="mrs-tool-panel" id="panel-asm-misc">
								<div class="mrs-field-group">
									<label class="mrs-field-label">Other assembler flags</label>
									<input type="text" id="asm_otherFlags" value="${escapeHtml(asm.otherFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: C Compiler Preprocessor -->
							<div class="mrs-tool-panel" id="panel-c-preprocessor">
								${renderListBox('defines', 'Defined symbols (-D)', project.defines ?? [], 'CH32X035')}
							</div>

							<!-- Panel: C Compiler Includes -->
							<div class="mrs-tool-panel" id="panel-c-includes">
								${renderListBox('includes', 'Include paths (-I)', project.files.includeDirectories ?? [], 'Peripheral/inc')}
							</div>

							<!-- Panel: C Compiler Miscellaneous -->
							<div class="mrs-tool-panel" id="panel-c-misc">
								<div class="mrs-grid-2">
									<div class="mrs-field-group">
										<label class="mrs-field-label">C Language Standard</label>
										${renderSelect('cStandard', [
											{ value: '90', label: 'ISO C90 / GNU90' },
											{ value: '99', label: 'ISO C99 / GNU99 (-std=gnu99)' },
											{ value: '11', label: 'ISO C11 / GNU11 (-std=gnu11)' },
											{ value: '17', label: 'ISO C17 / GNU17 (-std=gnu17)' },
											{ value: '23', label: 'ISO C23 / GNU23' }
										], cStd)}
									</div>
									<div class="mrs-field-group">
										<label class="mrs-field-label">C++ Language Standard</label>
										${renderSelect('cppStandard', [
											{ value: '11', label: 'ISO C++11 / GNU++11' },
											{ value: '14', label: 'ISO C++14 / GNU++14' },
											{ value: '17', label: 'ISO C++17 / GNU++17' },
											{ value: '20', label: 'ISO C++20 / GNU++20' },
											{ value: '23', label: 'ISO C++23 / GNU++23' }
										], cppStd)}
									</div>
								</div>
								${renderCheck('c_gnuExtensions', 'Enable GNU language extensions (gnu99 / gnu++17)', cc.gnuExtensions ?? true)}
								<div class="mrs-field-group" style="margin-top:10px;">
									<label class="mrs-field-label">Other compiler flags</label>
									<input type="text" id="c_otherFlags" value="${escapeHtml(cc.otherFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: Linker General -->
							<div class="mrs-tool-panel" id="panel-ld-general">
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="script">Script files (-T)</label>
									<div class="mrs-inline-input">
										<input type="text" id="script" value="${escapeHtml(project.linker.script)}" spellcheck="false">
										<button type="button" class="mrs-btn" data-action="browseLinker">浏览脚本…</button>
									</div>
								</div>
								${renderCheck('ld_nostartfiles', 'Do not use standard start files (-nostartfiles)', ld.nostartfiles ?? true)}
								${renderCheck('ld_nodefaultlibs', 'Do not use default libraries (-nodefaultlibs)', Boolean(ld.nodefaultlibs))}
								${renderCheck('ld_nostdlib', 'Do not use standard start files or libraries (-nostdlib)', Boolean(ld.nostdlib))}
								${renderCheck('ld_gcSections', 'Remove unused sections (-Xlinker --gc-sections)', ld.gcSections ?? true)}
								${renderCheck('ld_printGcSections', 'Print removed sections (-Xlinker --print-gc-sections)', Boolean(ld.printGcSections))}
							</div>

							<!-- Panel: Linker Libraries -->
							<div class="mrs-tool-panel" id="panel-ld-libraries">
								${renderListBox('ld_libraries', 'Libraries (-l)', ld.libraries ?? [], 'm')}
								${renderListBox('ld_libraryPaths', 'Library search path (-L)', ld.libraryPaths ?? [], 'Ld')}
							</div>

							<!-- Panel: Linker Miscellaneous (Matches MounRiver Screenshot 1) -->
							<div class="mrs-tool-panel" id="panel-ld-misc">
								${renderListBox('ld_linkerFlags', 'Linker flags (-Xlinker [option])', ld.linkerFlags ?? [], '--defsym=__stack_size=2048')}
								${renderListBox('ld_otherObjects', 'Other objects', ld.otherObjects ?? [], 'Lib/custom.a')}
								<div class="mrs-field-group">
									<label class="mrs-field-label">Generate map</label>
									<input type="text" value="Firmware.map" readonly>
								</div>
								${renderCheck('ld_crossReference', 'Cross reference (-Xlinker --cref)', Boolean(ld.crossReference))}
								${renderCheck('ld_printMap', 'Print link map (-Xlinker --print-map)', Boolean(ld.printMap))}
								${renderCheck('ld_useNewlibNano', 'Use newlib-nano (--specs=nano.specs)', ld.useNewlibNano ?? true)}
								${renderCheck('ld_printfFloat', 'Use float with nano printf (-u _printf_float)', Boolean(ld.printfFloat))}
								${renderCheck('ld_scanfFloat', 'Use float with nano scanf (-u _scanf_float)', Boolean(ld.scanfFloat))}
								${renderCheck('ld_useNosys', 'Do not use syscalls (--specs=nosys.specs)', ld.useNosys ?? true)}
								${renderCheck('ld_verbose', 'Verbose (-v)', Boolean(ld.verbose))}
								${renderCheck('ld_printMemoryUsage', 'Print memory usage (-Xlinker --print-memory-usage)', Boolean(ld.printMemoryUsage))}
								<div class="mrs-field-group" style="margin-top:8px;">
									<label class="mrs-field-label">Other linker flags</label>
									<input type="text" id="ld_otherFlags" value="${escapeHtml(ld.otherFlags ?? '')}" spellcheck="false">
								</div>
							</div>

							<!-- Panel: Create Flash Image General -->
							<div class="mrs-tool-panel" id="panel-flash-general">
								<div class="mrs-field-group">
									<label class="mrs-field-label">Output file format (-O)</label>
									${renderSelect('fi_format', [
										{ value: 'ihex', label: 'Intel HEX (.hex) & Raw Binary (.bin)' },
										{ value: 'binary', label: 'Raw Binary (.bin)' }
									], fi.format ?? 'ihex')}
								</div>
							</div>

							<!-- Panel: Create Listing General -->
							<div class="mrs-tool-panel" id="panel-listing-general">
								${renderCheck('lst_enabled', 'Create extended listing file (Firmware.lst via objdump)', Boolean(lst.enabled))}
								${renderCheck('lst_allHeaders', 'Display all headers (--all-headers|-x)', lst.allHeaders ?? true)}
								${renderCheck('lst_demangle', 'Demangle names (--demangle|-C)', lst.demangle ?? true)}
								${renderCheck('lst_disassemble', 'Disassemble (--disassemble|-d)', lst.disassemble ?? true)}
								${renderCheck('lst_source', 'Display source (--source|-S)', Boolean(lst.source))}
								${renderCheck('lst_lineNumbers', 'Display line numbers (--line-numbers|-l)', Boolean(lst.lineNumbers))}
								${renderCheck('lst_wide', 'Wide lines (--wide|-w)', Boolean(lst.wide))}
							</div>

							<!-- Bottom Description Box -->
							<div class="mrs-desc-box">
								<div class="mrs-desc-title" id="mrsDescTitle">Optimization</div>
								<div class="mrs-desc-text" id="mrsDescText">Global optimization option settings, which can change the optimization level and individual optimization parameters.</div>
							</div>
						</div>
					</div>
				</div>

				<!-- Subtab 2: Build Artifact -->
				<div class="mrs-subtab-pane" id="subtab-build-artifact">
					<div class="mrs-page-pad">
						<div class="mrs-field-group">
							<label class="mrs-field-label">Project Name</label>
							<input type="text" id="name" value="${escapeHtml(project.name)}" spellcheck="false">
						</div>
						<div class="mrs-field-group">
							<label class="mrs-field-label">CMake Generator</label>
							${renderSelect('generator', [
								{ value: 'Ninja', label: 'Ninja (Fast Parallel Build)' },
								{ value: 'MinGW Makefiles', label: 'MinGW Makefiles (GNU Make)' },
								{ value: 'Unix Makefiles', label: 'Unix Makefiles' }
							], project.build.generator)}
						</div>
						<div class="mrs-field-group">
							<label class="mrs-field-label">Artifact Output Files</label>
							<input type="text" value="Firmware.elf / Firmware.hex / Firmware.bin / Firmware.map" readonly>
						</div>
					</div>
				</div>
			</div>

			<!-- CATEGORY 2: 通用 -> 目标芯片与工具链 -->
			<div class="mrs-category-page" id="cat-mcu">
				<div class="mrs-page-pad">
					<div class="mrs-section-head">
						<h3>目标芯片型号与交叉编译工具链</h3>
						<p>配置目标 MCU 型号以及 RISC-V GCC 交叉编译工具链根目录与前缀。</p>
					</div>
					<div class="mrs-card">
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="mcu_preset">快速切换目标 MCU / 开发板（含 QEMU virt / WCH / 标准 RV32）</label>
							<select id="mcu_preset">
								<option value="">— 选择预设芯片 / 开发板以自动填充架构参数 —</option>
								${MCU_CATALOG.map(m => `<option value="${escapeHtml(m.id)}" data-arch="${escapeHtml(m.arch)}" data-abi="${escapeHtml(m.abi)}" data-code-model="${escapeHtml(m.codeModel ?? 'default')}" ${m.id.toUpperCase() === project.target.board.toUpperCase() ? 'selected' : ''}>${escapeHtml(m.id)} · ${escapeHtml(m.core)} (${escapeHtml(m.arch)}/${escapeHtml(m.abi)})</option>`).join('')}
							</select>
						</div>
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="board">Target MCU / Board (如 QEMU-virt-rv32, CH32X035F8U6)</label>
							<input type="text" id="board" value="${escapeHtml(project.target.board)}" spellcheck="false">
						</div>
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="toolchain_preset">快速选择内置 / 本机已检测工具链</label>
							<select id="toolchain_preset">
								<option value="">— 选择已检测的 RISC-V GCC 工具链 —</option>
								${toolchains.map(tc => `<option value="${escapeHtml(tc.root)}" data-prefix="${escapeHtml(tc.prefix)}" ${tc.root.toLowerCase() === (project.toolchain.root || '').replaceAll('\\', '/').toLowerCase() ? 'selected' : ''}>${escapeHtml(tc.label)} [${escapeHtml(tc.root)}]</option>`).join('')}
							</select>
						</div>
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="root">Toolchain Root Directory</label>
							<div class="mrs-inline-input">
								<input type="text" id="root" value="${escapeHtml(project.toolchain.root)}" placeholder="请选择或浏览 RISC-V GCC 工具链目录" spellcheck="false">
								<button type="button" class="mrs-btn" data-action="toolchain">浏览文件夹…</button>
							</div>
						</div>
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="prefix">Toolchain Prefix (留空自动识别 riscv-wch-elf- / riscv-none-embed- / riscv-none-elf-)</label>
							<input type="text" id="prefix" value="${escapeHtml(project.toolchain.prefix ?? '')}" spellcheck="false">
						</div>
					</div>
				</div>
			</div>

			<!-- CATEGORY 3: 通用 -> 资源与目录管理 -->
			<div class="mrs-category-page" id="cat-resources">
				<div class="mrs-page-pad">
					<div class="mrs-section-head">
						<h3>工程源码目录、启动文件与排除项管理</h3>
						<p>工程目录下所有非排除目录会自动参与编译；可指定唯一启动汇编文件，或在资源管理器右键目录切换包含/排除状态。</p>
					</div>
					<div class="mrs-card">
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="startupFile">启动文件 (Startup File，留空自动使用工程内启动汇编)</label>
							<div class="mrs-inline-input">
								<input type="text" id="startupFile" value="${escapeHtml(project.files.startupFile ?? '')}" placeholder="如 Startup/startup_ch32x035.S" spellcheck="false">
								<button type="button" class="mrs-btn" data-action="browseStartup">浏览文件…</button>
							</div>
						</div>
					</div>
					${renderListBox('sources', 'Source Directories (额外源码目录，每行一个)', project.files.sourceDirectories, 'User')}
					${renderListBox('exclude', 'Excluded Paths (排除编译的文件或子目录，每行一个)', project.files.exclude ?? [], 'User/unused.c')}
				</div>
			</div>

			<div class="mrs-category-page" id="cat-download">
				<div class="mrs-page-pad">
					<div class="mrs-section-head">
						<h3>WCH-Link 下载设置</h3>
						<p>配置固件烧录速度、整片擦除以及下载后自动复位运行行为。</p>
					</div>
					<div class="mrs-card">
						<div class="mrs-field-group">
							<label class="mrs-field-label" for="download_speed">WCH-Link 下载速度</label>
							${renderSelect('download_speed', speeds, probeSpeed(project.download?.speed))}
						</div>
						${renderCheck('download_buildBeforeFlash', '下载前自动重新编译固件（默认开启）', project.download?.buildBeforeFlash !== false)}
						${renderCheck('download_erase', '下载前擦除整个代码 Flash', project.download?.erase === true)}
						${renderCheck('download_run', '单独下载完成后复位并运行', project.download?.runAfterFlash !== false)}
					</div>
				</div>
			</div>

			<div class="mrs-category-page" id="cat-debug">
				<div class="mrs-debug-toolbar">
					<span class="mrs-debug-toolbar-title">多重调试配置（WCH-Link / 自定义端口 GDB / 外部 GDB Server）</span>
					<div class="mrs-debug-toolbar-actions">
						<button type="button" class="mrs-btn mrs-btn-sm" id="dbg_addWchBtn">+ WCH-Link</button>
						<button type="button" class="mrs-btn mrs-btn-sm" id="dbg_addPortBtn">+ 自定义端口</button>
						<button type="button" class="mrs-btn mrs-btn-sm" id="dbg_addServerBtn">+ 外部 GDB 服务</button>
						<button type="button" class="mrs-btn mrs-btn-sm mrs-btn-primary" id="dbg_setActiveBtn">设为活动配置</button>
					</div>
				</div>
				<div class="mrs-debug-split">
					<div class="mrs-debug-sidebar">
						<div class="mrs-debug-list" id="dbg_profileList" role="listbox"></div>
						<div class="mrs-debug-sidebar-actions">
							<button type="button" class="mrs-btn mrs-btn-sm" id="dbg_dupBtn">复制</button>
							<button type="button" class="mrs-btn mrs-btn-sm" id="dbg_delBtn">删除</button>
						</div>
					</div>
					<div class="mrs-debug-editor">
						<div class="mrs-card">
							<div class="mrs-grid-2">
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="dbg_profName">配置名称</label>
									<input type="text" id="dbg_profName" spellcheck="false">
								</div>
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="dbg_profMode">调试方式</label>
									<select id="dbg_profMode">
										<option value="wchlink">WCH-Link 硬件调试 (wlink + ch32rv)</option>
										<option value="remote-gdb">自定义端口远程 GDB (QEMU / OpenOCD / J-Link / IP:Port)</option>
										<option value="custom-server">启动外部 GDB Server 并连接端口 (自定义命令)</option>
									</select>
								</div>
							</div>
						</div>

						<div class="mrs-card mrs-debug-mode-section" id="dbg_sectionWchlink">
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="dbg_wchSpeed">WCH-Link 调试速率</label>
								${renderSelect('dbg_wchSpeed', speeds, 'high')}
							</div>
							${renderCheck('dbg_wchDownload', '启动调试前自动编译并下载固件到 Flash', true)}
							${renderCheck('dbg_wchReset', '连接后复位并在复位入口暂停', true)}
							${renderCheck('dbg_wchUnderReset', '保持 NRST 低电平时连接（需接复位线）', false)}
						</div>

						<div class="mrs-card mrs-debug-mode-section" id="dbg_sectionRemote">
							<div class="mrs-debug-presets">
								<span class="mrs-debug-preset-label">常用端口预设：</span>
								<button type="button" class="mrs-debug-chip" data-port-preset="1234" data-host="127.0.0.1">QEMU :1234</button>
								<button type="button" class="mrs-debug-chip" data-port-preset="3333" data-host="127.0.0.1">OpenOCD :3333</button>
								<button type="button" class="mrs-debug-chip" data-port-preset="2331" data-host="127.0.0.1">J-Link :2331</button>
								<button type="button" class="mrs-debug-chip" data-port-preset="4242" data-host="127.0.0.1">ST-Link / Custom :4242</button>
							</div>
							<div class="mrs-grid-2">
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="dbg_remoteHost">目标主机地址 (Host / IP)</label>
									<input type="text" id="dbg_remoteHost" placeholder="127.0.0.1" spellcheck="false">
								</div>
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="dbg_remotePort">自定义调试端口 (Port, 1~65535)</label>
									<input type="number" id="dbg_remotePort" min="1" max="65535" value="1234">
								</div>
							</div>
							${renderCheck('dbg_remoteBuild', '连接调试前自动编译工程生成最新 Firmware.elf', true)}
							<div class="mrs-debug-hint">示例：使用外部 QEMU 调试时，请先在终端运行 qemu-system-riscv32 -machine virt -bios none -nographic -s -S -kernel Build/Debug/Firmware.elf，点击下方“应用并保存”后通过工具栏启动调试。</div>
						</div>

						<div class="mrs-card mrs-debug-mode-section" id="dbg_sectionCustomServer">
							<div class="mrs-debug-presets">
								<span class="mrs-debug-preset-label">外部 GDB Server 参数模板（不内置 QEMU/OpenOCD）：</span>
								<button type="button" class="mrs-debug-chip" id="dbg_tplQemuBtn">QEMU virt (-s -S)</button>
								<button type="button" class="mrs-debug-chip" id="dbg_tplOpenocdBtn">OpenOCD (:3333)</button>
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="dbg_serverExe">GDB Server 可执行文件路径</label>
								<div class="mrs-inline-input">
									<input type="text" id="dbg_serverExe" placeholder="如 C:/Program Files/qemu/qemu-system-riscv32.exe" spellcheck="false">
									<button type="button" class="mrs-btn" data-debug-browse="serverExecutable">浏览…</button>
								</div>
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="dbg_serverArgs">启动参数（每行一个参数，支持 \${program} / \${buildDir} / \${projectRoot} / \${host} / \${port}）</label>
								<textarea id="dbg_serverArgs" rows="4" spellcheck="false"></textarea>
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="dbg_serverReadyPattern">就绪日志匹配正则（可选，留空自动轮询 TCP 端口）</label>
								<input type="text" id="dbg_serverReadyPattern" spellcheck="false">
							</div>
						</div>

						<div class="mrs-card">
							<div class="mrs-grid-2">
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="dbg_advProgram">ELF 固件路径覆盖（留空使用 Build/.../Firmware.elf）</label>
									<div class="mrs-inline-input">
										<input type="text" id="dbg_advProgram" placeholder="Build/Debug/Firmware.elf" spellcheck="false">
										<button type="button" class="mrs-btn" data-debug-browse="program">浏览…</button>
									</div>
								</div>
								<div class="mrs-field-group">
									<label class="mrs-field-label" for="dbg_advGdbPath">GDB 可执行文件覆盖（留空自动使用工程工具链 GDB）</label>
									<div class="mrs-inline-input">
										<input type="text" id="dbg_advGdbPath" spellcheck="false">
										<button type="button" class="mrs-btn" data-debug-browse="gdbPath">浏览…</button>
									</div>
								</div>
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="dbg_advInitCommands">GDB 附加初始化命令（每行一条 -ex 命令，可选）</label>
								<textarea id="dbg_advInitCommands" rows="2" placeholder="set pagination off" spellcheck="false"></textarea>
							</div>
						</div>
					</div>
				</div>
			</div>

			<!-- CATEGORY 4: C/C++ 编译 -> 构建工具与静态分析 -->
			<div class="mrs-category-page" id="cat-tools-paths">
				<div class="mrs-page-pad">
					<div class="mrs-section-head">
						<h3>内置构建与分析工具（默认免配置）</h3>
						<p>RV-Code 已内置 CMake、Ninja、GNU Make、clang-tidy 与 clangd，不依赖宿主机环境变量。下方路径留空即默认使用内置工具，仅在需要自定义替换时填写。</p>
					</div>
					<div class="mrs-bundled-grid">
						${bundledTools.map(tool => `
							<div class="mrs-bundled-item">
								<div class="mrs-bundled-head">
									<span class="mrs-bundled-name">${escapeHtml(tool.label)}</span>
									<span class="mrs-bundled-pill ${tool.available ? 'ok' : 'miss'}">${tool.available ? '已内置 · 默认' : '未检出'}</span>
								</div>
								<div class="mrs-bundled-path">${escapeHtml(tool.available ? tool.path : '将回退至宿主机 PATH')}</div>
							</div>
						`).join('')}
					</div>
					<div class="mrs-card">
						<div class="mrs-grid-2">
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="cmake">CMake 路径覆盖（留空默认内置）</label>
								<input type="text" id="cmake" value="${escapeHtml(project.tools?.cmake ?? '')}" placeholder="${escapeHtml(bundledTools.find(t => t.id === 'cmake')?.available ? '默认使用内置 CMake' : 'cmake')}" spellcheck="false">
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="ninja">Ninja 路径覆盖（留空默认内置）</label>
								<input type="text" id="ninja" value="${escapeHtml(project.tools?.ninja ?? '')}" placeholder="${escapeHtml(bundledTools.find(t => t.id === 'ninja')?.available ? '默认使用内置 Ninja' : 'ninja')}" spellcheck="false">
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="make">GNU Make 路径覆盖（留空默认内置）</label>
								<input type="text" id="make" value="${escapeHtml(project.tools?.make ?? '')}" placeholder="${escapeHtml(bundledTools.find(t => t.id === 'make')?.available ? '默认使用内置 GNU Make' : 'make')}" spellcheck="false">
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="clangTidy">clang-tidy 路径覆盖（留空默认内置）</label>
								<input type="text" id="clangTidy" value="${escapeHtml(project.tools?.clangTidy ?? '')}" placeholder="${escapeHtml(bundledTools.find(t => t.id === 'clangTidy')?.available ? '默认使用内置 clang-tidy' : 'clang-tidy')}" spellcheck="false">
							</div>
							<div class="mrs-field-group">
								<label class="mrs-field-label" for="clangd">clangd 路径覆盖（留空默认内置）</label>
								<input type="text" id="clangd" value="${escapeHtml(project.tools?.clangd ?? '')}" placeholder="${escapeHtml(bundledTools.find(t => t.id === 'clangd')?.available ? '默认使用内置 clangd' : 'clangd')}" spellcheck="false">
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	</div>

	<!-- Bottom Footer -->
	<div class="mrs-footer">
		<div class="mrs-footer-left">
			<button type="button" class="mrs-btn" data-action="resetDefaults">恢复默认</button>
			<span id="status" role="status" aria-live="polite"></span>
		</div>
		<div class="mrs-footer-right">
			<button type="button" class="mrs-btn mrs-btn-primary" data-action="save">应用并保存</button>
		</div>
	</div>

	${(() => {
		const isQemu = Boolean(findMcuEntry(project.target.board)?.isQemuVirt);
		const resolvedDbg = resolveDebugSettings(project.debug, isQemu);
		return `<script nonce="${nonce}">window.__RV_DEBUG_CONFIG_DATA__ = ${serializeForScript({ activeProfileId: resolvedDbg.activeProfileId, profiles: resolvedDbg.profiles })};${initialCategory ? `window.__RV_INITIAL_CATEGORY__ = ${JSON.stringify(initialCategory)};` : ''}</script>`;
	})()}
	<script nonce="${nonce}" src="${resource('project.js')}"></script>
</body>
</html>`;
}

export interface RvProjectExtensionApi {
	getActiveProject(): vscode.Uri | undefined;
	getProjects(): vscode.Uri[];
	getCorePath(): string;
	getExtensionPath(): string;
	getOutputLog(maxLines?: number): string;
	getSerialLog(maxChars?: number): string;
	runHardware(mode: 'flash' | 'debug' | 'toggleSdi', uri?: vscode.Uri, profileId?: string): Promise<void>;
}

/** Connects the built-in project UI to the native C++ core. */
export function activate(context: vscode.ExtensionContext): RvProjectExtensionApi {
	const serial = new SerialView(context.extensionUri);
	context.subscriptions.push(serial, vscode.window.registerWebviewViewProvider('rvcode.serialMonitor', serial, { webviewOptions: { retainContextWhenHidden: true } }));
	const ideRoot = path.resolve(context.extensionPath, '../..');
	const guard = <T>(operation: () => Promise<T>) => async () => {
		try { return await operation(); }
		catch (error) {
			void vscode.window.showErrorMessage(vscode.l10n.t('RV-Code: {0}', error instanceof Error ? error.message : String(error)));
			return undefined;
		}
	};
	const getCore = () => vscode.workspace.getConfiguration('rvcode').get<string>('corePath') || context.asAbsolutePath(path.join('bin', process.platform === 'win32' ? 'rv-project.exe' : 'rv-project'));
	const languageService = new CppLanguageService(context, getCore);
	context.subscriptions.push(languageService);
	const buildDiagnostics = vscode.languages.createDiagnosticCollection('rvcode-build');
	const rawOutput = vscode.window.createOutputChannel('RV-Code', 'ansi-output');
	const outputBuffer: string[] = [];
	const pushOutputLog = (text: string) => {
		for (const line of stripVTControlCharacters(text).split(/\r?\n/)) {
			outputBuffer.push(line);
		}
		if (outputBuffer.length > 600) {
			outputBuffer.splice(0, outputBuffer.length - 600);
		}
	};
	const output: vscode.OutputChannel = {
		get name() { return rawOutput.name; },
		append(value: string) { pushOutputLog(value); rawOutput.append(value); },
		appendLine(value: string) { pushOutputLog(value); rawOutput.appendLine(value); },
		replace(value: string) { outputBuffer.length = 0; pushOutputLog(value); rawOutput.replace(value); },
		clear() { outputBuffer.length = 0; rawOutput.clear(); },
		show: rawOutput.show.bind(rawOutput),
		hide() { rawOutput.hide(); },
		dispose() { rawOutput.dispose(); }
	};
	const disassembly = new DisassemblyView(context.extensionUri);
	context.subscriptions.push(disassembly, vscode.commands.registerCommand('rvProject.openDisassembly', () => disassembly.open(false)));
	const hardware = new HardwareService(context, output, disassembly);
	const operations = new Map<string, vscode.CancellationTokenSource>();
	const buildFiles = new Map<string, Set<string>>();
	context.subscriptions.push(buildDiagnostics, output, new vscode.Disposable(() => {
		for (const operation of operations.values()) { operation.cancel(); }
	}));
	context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => {
		if (event.contentChanges.length && vscode.languages.getDiagnostics(event.document.uri).some(diagnostic => diagnostic.source === 'RV-Code Build')) {
			buildDiagnostics.delete(event.document.uri);
		}
	}));
	let projects: vscode.Uri[] = [];
	let currentProject: vscode.Uri | undefined;

	const projectItem = vscode.window.createStatusBarItem('rvcode.project', vscode.StatusBarAlignment.Left, 123);
	context.subscriptions.push(projectItem);
	projectItem.name = vscode.l10n.t('RV-Code Active Project');

	const propertiesItem = vscode.window.createStatusBarItem('rvcode.properties', vscode.StatusBarAlignment.Left, 120);
	context.subscriptions.push(propertiesItem);
	propertiesItem.name = isZhLanguage() ? 'RV-Code 工程属性' : 'RV-Code Project Properties';
	propertiesItem.command = 'rvProject.configure';

	const memoryItem = vscode.window.createStatusBarItem('rvcode.memory', vscode.StatusBarAlignment.Left, 113);
	context.subscriptions.push(memoryItem);
	memoryItem.name = vscode.l10n.t('RV-Code Firmware Memory');
	memoryItem.command = 'rvProject.memory';

	const sdiItem = vscode.window.createStatusBarItem('rvcode.sdi', vscode.StatusBarAlignment.Left, 112);
	context.subscriptions.push(sdiItem);
	sdiItem.name = vscode.l10n.t('RV-Code SDI Print');
	sdiItem.command = 'rvProject.toggleSdi';

	const activeUri = () => {
		const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		return tab instanceof vscode.TabInputCustom ? tab.uri : vscode.window.activeTextEditor?.document.uri;
	};
	const containingProject = (uri: vscode.Uri | undefined) => {
		if (!uri || uri.scheme !== 'file') { return undefined; }
		const candidates = projects.filter(project => {
			const relative = path.relative(path.dirname(project.fsPath), uri.fsPath);
			return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
		}).sort((a, b) => b.fsPath.length - a.fsPath.length);
		return candidates.find(project => project.toString() === uri.toString()) ?? candidates.find(project => project.toString() === currentProject?.toString()) ?? candidates[0];
	};
	const projectKey = (project: vscode.Uri) => process.platform === 'win32' ? project.fsPath.toLowerCase() : project.fsPath;
	const running = (project: vscode.Uri) => operations.has(projectKey(project));

	const normalizeRel = (root: string, target: string) => path.relative(root, target).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
	const sameRel = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
	const withinRel = (parent: string, child: string) => {
		if (!parent) { return true; }
		const p = process.platform === 'win32' ? parent.toLowerCase() : parent;
		const c = process.platform === 'win32' ? child.toLowerCase() : child;
		return c === p || c.startsWith(`${p}/`);
	};
	const systemIgnoredNames = new Set(['.git', '.vscode', '.rv-code', 'node_modules', 'Build', 'build']);
	const collectProjectFolders = (root: string, buildDir: string): string[] => {
		const folders: string[] = [];
		const walk = (dir: string, depth: number) => {
			if (depth > 6 || folders.length > 500) { return; }
			let entries: fs.Dirent[];
			try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
			catch { return; }
			for (const entry of entries) {
				if (!entry.isDirectory()) { continue; }
				if (entry.name.startsWith('.') || systemIgnoredNames.has(entry.name)) { continue; }
				const full = path.join(dir, entry.name);
				const rel = normalizeRel(root, full);
				if (!rel || (buildDir && withinRel(buildDir, rel))) { continue; }
				folders.push(rel);
				walk(full, depth + 1);
			}
		};
		walk(root, 0);
		return folders;
	};
	interface ExplorerBuildMarkers {
		root: string;
		buildDir: string;
		exclude: string[];
		startupFile?: string;
		linkerScript?: string;
		folders: string[];
	}
	const projectMarkerCache = new Map<string, ExplorerBuildMarkers>();
	const collectExcludedResourcePaths = (): string[] => {
		const paths = new Set<string>();
		const addPathVariants = (absPath: string) => {
			let resolved = absPath;
			try { resolved = fs.realpathSync.native(absPath); } catch { /* ignore */ }
			for (const candidate of [resolved, absPath]) {
				const uriPath = vscode.Uri.file(candidate).fsPath;
				paths.add(uriPath);
				if (process.platform === 'win32' && /^[a-zA-Z]:/.test(uriPath)) {
					paths.add(uriPath[0].toUpperCase() + uriPath.slice(1));
					paths.add(uriPath[0].toLowerCase() + uriPath.slice(1));
				}
			}
		};
		const walkExcluded = (absPath: string, depth: number) => {
			if (depth > 8 || paths.size > 4000) { return; }
			addPathVariants(absPath);
			let stat: fs.Stats;
			try { stat = fs.statSync(absPath); } catch { return; }
			if (!stat.isDirectory()) { return; }
			let entries: fs.Dirent[];
			try { entries = fs.readdirSync(absPath, { withFileTypes: true }); } catch { return; }
			for (const entry of entries) {
				if (entry.name.startsWith('.') || systemIgnoredNames.has(entry.name)) { continue; }
				walkExcluded(path.join(absPath, entry.name), depth + 1);
			}
		};
		for (const marker of projectMarkerCache.values()) {
			for (const rule of marker.exclude) {
				if (!rule) { continue; }
				walkExcluded(path.resolve(marker.root, rule), 0);
			}
		}
		return [...paths];
	};
	const syncExplorerBuildMarkers = () => {
		void vscode.commands.executeCommand('_rvcode.setExplorerBuildMarkers', [...projectMarkerCache.values()]).then(undefined, () => undefined);
		void vscode.commands.executeCommand('setContext', 'rvcode.excludedPaths', collectExcludedResourcePaths()).then(undefined, () => undefined);
	};

	const updateProjectJson = async (projectUri: vscode.Uri, mutator: (config: ProjectConfiguration) => void): Promise<void> => {
		const raw = Buffer.from(await vscode.workspace.fs.readFile(projectUri)).toString('utf8');
		const config: ProjectConfiguration = JSON.parse(raw);
		mutator(config);
		await vscode.workspace.fs.writeFile(projectUri, Buffer.from(JSON.stringify(config, null, '\t') + '\n', 'utf8'));
		await updateStatus();
		if (!running(projectUri)) {
			await languageService.refresh(projectUri);
		}
	};

	let toolbarState: 'empty' | 'idle' | 'busy' | undefined;
	let statusUpdate = 0;
	const updateStatus = async () => {
		const update = ++statusUpdate;
		const project = currentProject;
		const state = project ? (running(project) ? 'busy' : 'idle') : 'empty';
		if (toolbarState !== state) {
			toolbarState = state;
			void vscode.commands.executeCommand('setContext', 'rvcode.projectToolbarState', state);
		}
		if (!project) {
			projectItem.hide(); propertiesItem.hide(); memoryItem.hide(); sdiItem.hide();
			return;
		}
		projectItem.text = `$(circuit-board) ${path.basename(project.fsPath, '.rvprj')}`;
		projectItem.tooltip = project.fsPath;
		projectItem.show();
		propertiesItem.text = isZhLanguage() ? '$(settings-gear) 工程属性' : '$(settings-gear) Project Properties';
		propertiesItem.tooltip = isZhLanguage() ? '在独立窗口中配置目标芯片、工具链、编译选项与调试配置' : 'Open unified Project Properties (MCU, toolchain, build & debug) in a standalone window';
		propertiesItem.show();

		let configuration: ProjectConfiguration | undefined;
		try {
			configuration = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(project)).toString('utf8'));
		} catch {
			configuration = undefined;
		}
		if (update !== statusUpdate) { return; }

		if (configuration) {
			const projRoot = path.dirname(project.fsPath);
			const buildDir = configuration.build.directory.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
			projectMarkerCache.set(projectKey(project), {
				root: projRoot,
				buildDir,
				exclude: (configuration.files.exclude ?? []).map(item => item.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')).filter(Boolean),
				startupFile: configuration.files.startupFile?.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || undefined,
				linkerScript: configuration.linker.script?.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || undefined,
				folders: collectProjectFolders(projRoot, buildDir)
			});
			syncExplorerBuildMarkers();
			const optLevel = configuration.buildSettings?.optimization?.level ?? '-Os';
			const tcRoot = (configuration.toolchain.root || '').trim();
			const tcName = !tcRoot
				? (isZhLanguage() ? '未配置' : 'Not configured')
				: (configuration.toolchain.prefix
					? configuration.toolchain.prefix.replace(/-$/, '')
					: path.basename(tcRoot.replace(/[\\/]+$/, '')));

			const root = path.dirname(project.fsPath);
			const board = configuration.target.board.toUpperCase();
			const boardMcu = findMcuEntry(board);
			const resolvedDebug = resolveDebugSettings(configuration.debug, Boolean(boardMcu?.isQemuVirt));
			const activeDbg = resolvedDebug.active;
			propertiesItem.tooltip = isZhLanguage()
				? `点击打开统一工程属性窗口\nMCU：${configuration.target.board} (${configuration.target.arch} / ${configuration.target.abi}, ${optLevel})\n工具链：${tcName}\n调试配置：${activeDbg.name}`
				: `Click to open Project Properties\nMCU: ${configuration.target.board} (${configuration.target.arch} / ${configuration.target.abi}, ${optLevel})\nToolchain: ${tcName}\nDebug: ${activeDbg.name}`;
			const wchSupported = Boolean(boardMcu?.wlinkChip && boardMcu.sdiSupported !== false);
			const sdiHeader = wchSupported ? await findSdiHeader(root, configuration.files, false).catch(() => undefined) : undefined;
			if (update !== statusUpdate) { return; }
			if (sdiHeader) {
				const isZh = isZhLanguage();
				if (running(project)) {
					sdiItem.text = isZh ? '$(sync~spin) SDI…' : '$(sync~spin) SDI...';
					sdiItem.backgroundColor = undefined;
					sdiItem.tooltip = isZh ? '正在执行硬件或构建任务' : 'An RV-Code operation is currently running';
				} else if (sdiHeader.enabled) {
					sdiItem.text = isZh ? '$(broadcast) SDI: 开' : '$(broadcast) SDI: ON';
					sdiItem.backgroundColor = new vscode.ThemeColor('statusBarItem.prominentBackground');
					sdiItem.tooltip = isZh
						? `SDI 打印已开启 (${path.relative(root, sdiHeader.uri.fsPath)})，点击关闭`
						: `SDI printing is enabled (${path.relative(root, sdiHeader.uri.fsPath)}). Click to disable.`;
				} else {
					sdiItem.text = isZh ? '$(circle-slash) SDI: 关' : '$(circle-slash) SDI: OFF';
					sdiItem.backgroundColor = undefined;
					sdiItem.tooltip = isZh
						? `SDI 打印已关闭 (${path.relative(root, sdiHeader.uri.fsPath)})，点击开启`
						: `SDI printing is disabled (${path.relative(root, sdiHeader.uri.fsPath)}). Click to enable.`;
				}
				sdiItem.show();
			} else {
				sdiItem.hide();
			}
		} else {
			sdiItem.hide();
		}

		try {
			if (!configuration) { memoryItem.hide(); return; }
			const build = path.resolve(path.dirname(project.fsPath), configuration.build.directory);
			await vscode.workspace.fs.stat(vscode.Uri.file(path.join(build, 'rv-project.success.json')));
			const memory: FirmwareSizeReport = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(build, 'Firmware.size.json')))).toString('utf8'));
			if (update !== statusUpdate) { return; }

			const flashBytes = memory.flashBytes ?? memory.imageBytes;
			const flashCap = memory.flashCapacityBytes ?? 0;
			const ramBytes = memory.ramBytes;
			const ramCap = memory.ramCapacityBytes ?? 0;

			if (flashCap > 0 && ramCap > 0) {
				const flashPct = ((flashBytes * 100) / flashCap).toFixed(1);
				const ramPct = ((ramBytes * 100) / ramCap).toFixed(1);
				memoryItem.text = `$(database) Flash ${flashPct}% (${(flashBytes / 1024).toFixed(1)}K/${(flashCap / 1024).toFixed(0)}K) | RAM ${ramPct}% (${(ramBytes / 1024).toFixed(1)}K/${(ramCap / 1024).toFixed(0)}K)`;
			} else {
				memoryItem.text = `$(database) Flash ${(flashBytes / 1024).toFixed(1)} KiB | RAM ${(ramBytes / 1024).toFixed(1)} KiB`;
			}
			memoryItem.tooltip = vscode.l10n.t('Last build size: text {0} B, data {1} B, bss {2} B, Flash {3} B, RAM {4} B. Click for details.', memory.text, memory.data, memory.bss, flashBytes, ramBytes);
			memoryItem.show();
		} catch { if (update === statusUpdate) { memoryItem.hide(); } }
	};

	const refreshProjects = async () => {
		projects = await vscode.workspace.findFiles('**/*.rvprj', '**/{node_modules,.git,Build,build}/**');
		const previous = currentProject?.toString() ?? context.workspaceState.get<string>('rvcode.activeProject');
		currentProject = projects.find(project => project.toString() === previous) ?? containingProject(activeUri()) ?? projects[0];
		await updateStatus();
		for (const project of projects) { if (!running(project)) { await languageService.refresh(project); } }
	};

	const selectProject = async (uri?: vscode.Uri): Promise<vscode.Uri | undefined> => {
		if (uri?.scheme === 'file' && uri.path.endsWith('.rvprj')) { currentProject = uri; return uri; }
		const active = activeUri();
		const project = currentProject ?? containingProject(active);
		if (project) { return project; }
		if (active?.scheme === 'file' && active.path.endsWith('.rvprj')) { return active; }
		if (projects.length === 1) { return projects[0]; }
		if (projects.length > 1) {
			const selection = await vscode.window.showQuickPick(projects.map(project => ({ label: path.basename(project.fsPath), description: project.fsPath, uri: project })), { placeHolder: vscode.l10n.t('Select an RV-Code project') });
			return selection?.uri;
		}
		return (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'RV-Code': ['rvprj'] } }))?.[0];
	};

	const execute = async (action: 'build' | 'clean' | 'analyze', uri?: vscode.Uri, existingOperation?: vscode.CancellationTokenSource): Promise<number | undefined> => {
		const project = await selectProject(uri);
		if (!project) { return; }
		if (!await vscode.workspace.saveAll(false)) { return; }
		if (!existingOperation && running(project)) {
			throw new Error(vscode.l10n.t('A task is already running for this project. Stop it before starting another.'));
		}
		const key = projectKey(project);
		const cancellation = existingOperation ?? new vscode.CancellationTokenSource();
		if (!existingOperation) {
			operations.set(key, cancellation);
			void updateStatus();
		}
		const labels = {
			build: vscode.l10n.t('Build Firmware'),
			clean: vscode.l10n.t('Clean Firmware'),
			analyze: vscode.l10n.t('Analyze Project')
		};
		const root = path.dirname(project.fsPath);
		const publishOutput = action !== 'analyze';
		const diagnostics = new Map<string, vscode.Diagnostic[]>();
		try {
			const core = getCore();
			try { await vscode.workspace.fs.stat(vscode.Uri.file(core)); }
			catch { throw new Error(vscode.l10n.t('The C++ core is missing. Run npm run rv:build in the RV-Code source checkout, or configure rvcode.corePath.')); }
			if (cancellation.token.isCancellationRequested) { return; }
			if (publishOutput) {
				output.appendLine(`\n=== ${labels[action]} · ${project.fsPath} ===`);
				output.show(true);
				for (const file of buildFiles.get(key) ?? []) { buildDiagnostics.delete(vscode.Uri.file(file)); }
				buildFiles.delete(key);
			}
			const child = spawn(core, [action === 'build' ? 'build-output' : action, project.fsPath], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
			const stop = cancellation.token.onCancellationRequested(() => child.kill());
			let errorLine = '';
			for (const stream of [child.stdout, child.stderr]) {
				createInterface({ input: stream }).on('line', line => {
					if (publishOutput) { output.appendLine(line); }
					line = stripVTControlCharacters(line);
					if (/error:/i.test(line)) { errorLine = line; }
					if (action !== 'build') { return; }
					const match = /^(?<file>.+?):(?<line>\d+):(?:(?<column>\d+):)?\s+(?<severity>fatal error|error|warning):\s+(?<message>.*)$/.exec(line)?.groups;
					if (!match) { return; }
					const file = path.resolve(root, match.file);
					const column = Math.max(0, Number(match.column ?? 1) - 1);
					const row = Math.max(0, Number(match.line) - 1);
					const diagnostic = new vscode.Diagnostic(new vscode.Range(row, column, row, column + 1), match.message, match.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
					diagnostic.source = 'RV-Code Build';
					const entries = diagnostics.get(file) ?? [];
					entries.push(diagnostic);
					diagnostics.set(file, entries);
				});
			}
			let result: number;
			try {
				result = await new Promise<number>((resolve, reject) => {
					child.once('error', reject);
					child.once('close', code => resolve(code ?? 1));
				});
			} finally {
				stop.dispose();
			}
			if (cancellation.token.isCancellationRequested) {
				if (publishOutput) { output.appendLine(vscode.l10n.t('Cancelled.')); }
				return;
			}
			if (action === 'build') {
				buildFiles.set(key, new Set(diagnostics.keys()));
				buildDiagnostics.set([...diagnostics].map(([file, entries]) => [vscode.Uri.file(file), entries]));
			}
			if (publishOutput) {
				output.appendLine(vscode.l10n.t('{0} finished with exit code {1}.', labels[action], result));
			} else if (result !== 0) {
				void vscode.window.showErrorMessage(vscode.l10n.t('Static analysis failed. {0}', errorLine));
			}
			return result;
		} finally {
			if (!existingOperation) {
				operations.delete(key);
				cancellation.dispose();
			}
			await updateStatus();
			if (action !== 'analyze') { void languageService.refresh(project); }
		}
	};

	let hardwareBusy = false;
	const runHardware = async (mode: 'flash' | 'debug' | 'toggleSdi', uri?: vscode.Uri, explicitProfileId?: string) => {
		const project = await selectProject(uri);
		if (!project) { return; }
		if (hardwareBusy || running(project) || vscode.debug.activeDebugSession?.type === 'rvcode-hardware') { throw new Error(vscode.l10n.t('An RV-Code operation is already running. Stop it before accessing the probe.')); }
		const cancellation = new vscode.CancellationTokenSource();
		const key = projectKey(project);
		hardwareBusy = true;
		operations.set(key, cancellation);
		void updateStatus();
		try {
			if ((mode !== 'toggleSdi' && !await vscode.workspace.saveAll(false)) || cancellation.token.isCancellationRequested) { return; }
			const projectJson = Buffer.from(await vscode.workspace.fs.readFile(project));
			const config: ProjectConfiguration = JSON.parse(projectJson.toString('utf8'));
			const board = config.target.board.toUpperCase();
			const mcuEntry = findMcuEntry(board);
			const root = path.dirname(project.fsPath);
			const build = path.resolve(root, config.build.directory);

			if (mode === 'debug') {
				const resolvedDebug = resolveDebugSettings(config.debug, Boolean(mcuEntry?.isQemuVirt));
				const profile = (explicitProfileId ? resolvedDebug.profiles.find(p => p.id === explicitProfileId) : undefined) ?? resolvedDebug.active;
				const program = profile.program?.trim()
					? (path.isAbsolute(profile.program) ? profile.program : path.resolve(root, profile.program))
					: path.join(build, 'Firmware.elf');

				if (profile.mode === 'remote-gdb' || profile.mode === 'custom-server') {
					const gdb = await hardware.gdbExecutable(getCore(), project, profile.gdbPath);
					const shouldBuild = profile.buildBeforeDebug !== false;
					if (cancellation.token.isCancellationRequested || (shouldBuild && await execute('build', project, cancellation) !== 0)) { return; }
					if (!fs.existsSync(program)) {
						throw new Error(isZhLanguage() ? `未找到调试目标 ELF 文件：${program}，请先编译工程。` : `ELF program not found: ${program}. Build the project first.`);
					}
					const host = (profile.host || '127.0.0.1').trim();
					const port = Number(profile.port) || 1234;
					if (profile.mode === 'remote-gdb') {
						await hardware.debugRemote(gdb, program, host, port, profile.name, project, cancellation.token, profile.initCommands);
						return;
					}
					const serverExe = (profile.serverExecutable || '').trim();
					if (!serverExe) {
						throw new Error(isZhLanguage() ? '外部 GDB Server 路径为空，请在调试配置独立窗口中设置可执行文件路径。' : 'External GDB Server executable is empty. Configure it in Debug Configurations.');
					}
					const expand = (arg: string) => arg
						.replaceAll('${program}', program)
						.replaceAll('${buildDir}', build)
						.replaceAll('${projectRoot}', root)
						.replaceAll('${host}', host)
						.replaceAll('${port}', String(port));
					const serverArgs = (profile.serverArgs ?? []).map(expand);
					await hardware.debugCustomServer(serverExe, serverArgs, host, port, profile.serverReadyPattern, gdb, program, profile.name, project, cancellation.token, profile.initCommands);
					return;
				}

				// WCH-Link profile
				const chip = mcuEntry?.wlinkChip;
				if (!chip) { throw new Error(vscode.l10n.t('WCH-Link hardware operations do not support the configured target: {0}.', board)); }
				const download = profile.downloadBeforeDebug !== false;
				const wlink = download ? await hardware.tool('wlink') : undefined;
				const server = await hardware.tool('ch32rv');
				const gdb = await hardware.gdbExecutable(getCore(), project, profile.gdbPath);
				if (cancellation.token.isCancellationRequested || (download && await execute('build', project, cancellation) !== 0)) { return; }
				if (!projectJson.equals(Buffer.from(await vscode.workspace.fs.readFile(project)))) {
					throw new Error(vscode.l10n.t('Project settings changed during the build. Run the hardware command again.'));
				}
				if (wlink) {
					const size: FirmwareSizeReport = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(build, 'Firmware.size.json')))).toString('utf8'));
					if (size.ramImage) { throw new Error(vscode.l10n.t('The firmware is linked to RAM and cannot be programmed into Flash.')); }
				} else {
					const built: ProjectConfiguration | undefined = await fs.promises.readFile(path.join(build, 'rv-project.success.json'), 'utf8').then(JSON.parse).catch(() => undefined);
					if (!built || built.target.board !== config.target.board || built.target.arch !== config.target.arch || built.target.abi !== config.target.abi
						|| built.build.type !== config.build.type || !fs.existsSync(program)) {
						throw new Error(vscode.l10n.t('Build the configured target before attaching without downloading.'));
					}
					output.show(true);
				}
				const probe = await hardware.selectDebugProbe(server, root);
				if (wlink && !await hardware.flash(wlink, path.join(build, 'Firmware.hex'), chip, root, true, cancellation.token, config.download, false)) { return; }
				await hardware.debug(server, probe, gdb, program, board, project, cancellation.token, {
					speed: profile.speed ?? config.debug?.speed,
					downloadBeforeDebug: profile.downloadBeforeDebug,
					resetOnAttach: profile.resetOnAttach,
					connectUnderReset: profile.connectUnderReset
				});
				return;
			}

			const chip = mcuEntry?.wlinkChip;
			if (!chip) { throw new Error(vscode.l10n.t('WCH-Link hardware operations do not support the configured target: {0}.', board)); }
			if (mode === 'toggleSdi') {
				const wlink = await hardware.tool('wlink');
				const header = await findSdiHeader(root, config.files, true);
				if (cancellation.token.isCancellationRequested) { return; }
				const enabled = await toggleSdi(header!, state => {
					output.show(true);
					return hardware.setSdiPrint(wlink, chip, root, config.download?.speed ?? 'high', state);
				});
				void vscode.window.showInformationMessage(enabled
					? vscode.l10n.t('SDI printing enabled in the project and on WCH-Link. Download the firmware to apply the change and use Serial Monitor with the WCH-Link port.')
					: vscode.l10n.t('SDI printing disabled in the project and on WCH-Link. Download the firmware to apply the change.'));
				return;
			}
			const wlink = await hardware.tool('wlink');
			const shouldBuildBeforeFlash = config.download?.buildBeforeFlash !== false;
			if (cancellation.token.isCancellationRequested || (shouldBuildBeforeFlash && await execute('build', project, cancellation) !== 0)) { return; }
			if (shouldBuildBeforeFlash && !projectJson.equals(Buffer.from(await vscode.workspace.fs.readFile(project)))) {
				throw new Error(vscode.l10n.t('Project settings changed during the build. Run the hardware command again.'));
			}
			const hexPath = path.join(build, 'Firmware.hex');
			if (!fs.existsSync(hexPath)) {
				throw new Error(isZhLanguage()
					? `未找到烧录文件：${hexPath}。请先编译固件或在工程属性中开启“下载前自动重新编译固件”。`
					: `Firmware image not found: ${hexPath}. Build the firmware first or enable Build Before Flash in Project Properties.`);
			}
			const sizeJsonPath = path.join(build, 'Firmware.size.json');
			if (fs.existsSync(sizeJsonPath)) {
				const size: FirmwareSizeReport = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(sizeJsonPath))).toString('utf8'));
				if (size.ramImage) { throw new Error(vscode.l10n.t('The firmware is linked to RAM and cannot be programmed into Flash.')); }
			}
			const enableSdi = config.download?.runAfterFlash !== false && (await findSdiHeader(root, config.files))?.enabled === true;
			await hardware.flash(wlink, hexPath, chip, root, false, cancellation.token, config.download, enableSdi);
		} finally {
			hardwareBusy = false;
			operations.delete(key);
			cancellation.dispose();
			await updateStatus();
		}
	};

	// Standalone New Project Wizard Window (explicit MCU & toolchain selection, no pre-filled default toolchain)
	const createProjectFromRequest = async (req: NewProjectCreationRequest): Promise<void> => {
		const selectedMcu = findMcuEntry(req.mcuId);
		if (!selectedMcu) {
			throw new Error(isZhLanguage() ? `未找到目标芯片或开发板：${req.mcuId}` : `Unknown target MCU or board: ${req.mcuId}`);
		}
		const targetFolder = req.targetFolder.trim();
		const projectName = req.projectName.trim();
		if (!targetFolder || !projectName) {
			throw new Error(isZhLanguage() ? '工程名称和保存目录不能为空。' : 'Project name and destination folder are required.');
		}
		fs.mkdirSync(targetFolder, { recursive: true });

		const hasMain = fs.existsSync(path.join(targetFolder, 'User/main.c')) || fs.existsSync(path.join(targetFolder, 'src/Main.c'));
		let extractedSdk = false;
		if (!req.isBlank && !selectedMcu.isQemuVirt && selectedMcu.templateZip && fs.existsSync(selectedMcu.templateZip) && !hasMain) {
			await extractArchive(selectedMcu.templateZip, targetFolder);
			extractedSdk = true;
		}

		if (selectedMcu.isQemuVirt || req.isBlank || !extractedSdk) {
			const userDir = path.join(targetFolder, 'User');
			const startupDir = path.join(targetFolder, 'Startup');
			const ldDir = path.join(targetFolder, 'Ld');
			fs.mkdirSync(userDir, { recursive: true });
			fs.mkdirSync(startupDir, { recursive: true });
			fs.mkdirSync(ldDir, { recursive: true });
			const mainPath = path.join(userDir, 'main.c');
			const startupPath = path.join(startupDir, 'startup.S');
			const linkPath = path.join(ldDir, 'Link.ld');
			if (!hasMain && !fs.existsSync(mainPath)) {
				fs.writeFileSync(
					mainPath,
					selectedMcu.isQemuVirt
						? generateQemuVirtMainC(projectName, selectedMcu.id)
						: generateBlankMainC(projectName, selectedMcu.id),
					'utf8'
				);
			}
			if (!fs.existsSync(startupPath) && fs.readdirSync(startupDir).every(f => !f.toLowerCase().endsWith('.s'))) {
				fs.writeFileSync(
					startupPath,
					selectedMcu.isQemuVirt ? generateQemuVirtStartupS() : generateBlankStartupS(),
					'utf8'
				);
			}
			if (!fs.existsSync(linkPath)) {
				fs.writeFileSync(
					linkPath,
					selectedMcu.isQemuVirt
						? generateQemuVirtLinkerScript(selectedMcu.ramKB)
						: generateBlankLinkerScript(selectedMcu.flashKB, selectedMcu.ramKB),
					'utf8'
				);
			}
		}

		const layout = detectWchLayout(targetFolder);
		const buildSettings = createDefaultBuildSettings();
		if (selectedMcu.codeModel && selectedMcu.codeModel !== 'default' && buildSettings.targetProcessor) {
			buildSettings.targetProcessor.codeModel = selectedMcu.codeModel;
		}
		if (layout.libraries.length > 0 && buildSettings.linker) {
			buildSettings.linker.libraries = layout.libraries;
			buildSettings.linker.libraryPaths = layout.libraryPaths;
		}

		const rvprjConfig: ProjectConfiguration = {
			schemaVersion: 1,
			name: projectName,
			target: {
				board: selectedMcu.id,
				arch: selectedMcu.arch,
				abi: selectedMcu.abi
			},
			toolchain: {
				root: req.toolchainRoot.replaceAll('\\', '/'),
				prefix: req.toolchainPrefix
			},
			build: {
				directory: 'Build/Debug',
				type: 'Debug',
				generator: 'Ninja'
			},
			files: {
				sourceDirectories: layout.sourceDirs,
				includeDirectories: layout.includeDirs,
				exclude: []
			},
			linker: {
				script: layout.linkerScript
			},
			language: {
				cStandard: 99,
				cppStandard: 17
			},
			defines: (req.isBlank && !selectedMcu.isQemuVirt) ? [] : [selectedMcu.series],
			buildSettings,
			tools: defaultBundledTools(ideRoot)
		};

		const rvprjPath = path.join(targetFolder, `${projectName}.rvprj`);
		fs.writeFileSync(rvprjPath, JSON.stringify(rvprjConfig, null, '\t') + '\n', 'utf8');
		const rvprjUri = vscode.Uri.file(rvprjPath);

		const inCurrentWorkspace = (vscode.workspace.workspaceFolders ?? []).some(
			folder => path.resolve(folder.uri.fsPath).toLowerCase() === path.resolve(targetFolder).toLowerCase()
		);
		if (!inCurrentWorkspace) {
			await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetFolder), false);
			return;
		}

		await refreshProjects();
		currentProject = rvprjUri;
		await context.workspaceState.update('rvcode.activeProject', currentProject.toString());
		await updateStatus();
		const mainCandidate = path.join(targetFolder, 'User', 'main.c');
		if (fs.existsSync(mainCandidate)) {
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(mainCandidate));
			await vscode.window.showTextDocument(doc);
		}
	};

	const newProjectView = new NewProjectView(
		context.extensionUri,
		() => discoverToolchains(context.extensionPath, ideRoot),
		isZhLanguage,
		createProjectFromRequest
	);
	context.subscriptions.push(newProjectView);

	// Command: Create New Project (opens standalone configuration window)
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.create', guard(async () => {
		await newProjectView.open();
	})));

	// Command: Open Existing .rvprj or WCH EVT Example Folder
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.open', guard(async () => {
		const mode = await vscode.window.showQuickPick(
			[
				{
					id: 'rvprj',
					label: `$(file-code) ${vscode.l10n.t('Open .rvprj Project File...')}`,
					description: vscode.l10n.t('Select an existing RV-Code .rvprj configuration file')
				},
				{
					id: 'folder',
					label: `$(folder-opened) ${vscode.l10n.t('Open / Import WCH Example or Project Folder...')}`,
					description: vscode.l10n.t('Open a folder (auto-generates .rvprj if importing a WCH EVT / MounRiver example)')
				}
			],
			{ placeHolder: vscode.l10n.t('Open RV-Code Project or WCH Example Folder') }
		);
		if (!mode) { return; }

		if (mode.id === 'rvprj') {
			const picked = (await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, filters: { 'RV-Code': ['rvprj'] } }))?.[0];
			if (!picked) { return; }
			const projectDir = path.dirname(picked.fsPath);
			const inWorkspace = (vscode.workspace.workspaceFolders ?? []).some(
				f => path.resolve(f.uri.fsPath).toLowerCase() === path.resolve(projectDir).toLowerCase()
			);
			if (!inWorkspace) {
				await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(projectDir), false);
				return;
			}
			currentProject = picked;
			await context.workspaceState.update('rvcode.activeProject', currentProject.toString());
			await updateStatus();
			await openProjectPropertiesWindow(picked);
			return;
		}

		const folderUri = (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false }))?.[0];
		if (!folderUri) { return; }
		const folderPath = folderUri.fsPath;
		const existingRvprj = fs.readdirSync(folderPath).find((f: string) => f.endsWith('.rvprj'));
		let targetRvprjPath: string;
		let createdFreshRvprj = false;

		if (existingRvprj) {
			targetRvprjPath = path.join(folderPath, existingRvprj);
		} else {
			const layout = detectWchLayout(folderPath);
			const mcuEntry = findMcuEntry(layout.mcuId) ?? MCU_CATALOG[0];
			const rawName = path.basename(folderPath).replace(/[^A-Za-z0-9_-]/g, '_') || 'WCH_Project';
			const projName = /^[A-Za-z_]/.test(rawName) ? rawName : `Project_${rawName}`;
			const buildSettings = createDefaultBuildSettings();
			if (mcuEntry.codeModel && mcuEntry.codeModel !== 'default' && buildSettings.targetProcessor) {
				buildSettings.targetProcessor.codeModel = mcuEntry.codeModel;
			}
			if (layout.libraries.length > 0 && buildSettings.linker) {
				buildSettings.linker.libraries = layout.libraries;
				buildSettings.linker.libraryPaths = layout.libraryPaths;
			}
			const config: ProjectConfiguration = {
				schemaVersion: 1,
				name: projName,
				target: {
					board: mcuEntry.id,
					arch: mcuEntry.arch,
					abi: mcuEntry.abi
				},
				toolchain: {
					root: '',
					prefix: ''
				},
				build: {
					directory: 'Build/Debug',
					type: 'Debug',
					generator: 'Ninja'
				},
				files: {
					sourceDirectories: layout.sourceDirs,
					includeDirectories: layout.includeDirs,
					exclude: []
				},
				linker: {
					script: layout.linkerScript
				},
				language: {
					cStandard: 99,
					cppStandard: 17
				},
				defines: [mcuEntry.series],
				buildSettings,
				tools: defaultBundledTools(ideRoot)
			};
			targetRvprjPath = path.join(folderPath, `${projName}.rvprj`);
			fs.writeFileSync(targetRvprjPath, JSON.stringify(config, null, '\t') + '\n', 'utf8');
			createdFreshRvprj = true;
		}

		const inWorkspace = (vscode.workspace.workspaceFolders ?? []).some(
			f => path.resolve(f.uri.fsPath).toLowerCase() === path.resolve(folderPath).toLowerCase()
		);
		if (!inWorkspace) {
			await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folderPath), false);
			return;
		}
		await refreshProjects();
		currentProject = vscode.Uri.file(targetRvprjPath);
		await context.workspaceState.update('rvcode.activeProject', currentProject.toString());
		await updateStatus();
		if (createdFreshRvprj) {
			await openProjectPropertiesWindow(currentProject, 'mcu');
		}
	})));

	// Command: Select Target MCU -> opens unified Project Properties on MCU & Toolchain page
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.selectMcu', (uri?: vscode.Uri) => guard(async () => {
		const project = await selectProject(uri);
		if (project) { await openProjectPropertiesWindow(project, 'mcu'); }
	})()));

	// Command: Select Toolchain -> opens unified Project Properties on MCU & Toolchain page
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.selectToolchain', (uri?: vscode.Uri) => guard(async () => {
		const project = await selectProject(uri);
		if (project) { await openProjectPropertiesWindow(project, 'mcu'); }
	})()));

	context.subscriptions.push(vscode.commands.registerCommand('rvProject.select', guard(async () => {
		const selected = await vscode.window.showQuickPick(projects.map(uri => ({ label: path.basename(uri.fsPath), description: uri.fsPath, uri })), { placeHolder: vscode.l10n.t('Select the active RV-Code project') });
		if (selected) { currentProject = selected.uri; await context.workspaceState.update('rvcode.activeProject', currentProject.toString()); await updateStatus(); }
	})));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.stop', () => {
		if (currentProject) {
			operations.get(projectKey(currentProject))?.cancel();
		}
	}));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.languageStatus', () => languageService.getState()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.memory', guard(async () => {
		const project = await selectProject();
		if (!project) { return; }
		const configuration: ProjectConfiguration = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(project)).toString());
		const directory = path.resolve(path.dirname(project.fsPath), configuration.build.directory);
		const report = vscode.Uri.file(path.join(directory, 'Firmware.size.json'));
		try {
			await vscode.workspace.fs.stat(vscode.Uri.file(path.join(directory, 'rv-project.success.json')));
			await vscode.workspace.fs.stat(report);
		} catch (error) {
			if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
				void vscode.window.showInformationMessage(vscode.l10n.t('Build the firmware to view Flash and RAM usage.'));
				return;
			}
			throw error;
		}
		await vscode.commands.executeCommand('vscode.open', report);
	})));
	const activeEditorChanged = () => { currentProject = containingProject(activeUri()) ?? currentProject; void updateStatus(); };
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(activeEditorChanged));
	context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(activeEditorChanged));
	context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(document => {
		if (document.uri.path.endsWith('.rvprj')) {
			void updateStatus();
			if (!running(document.uri)) { void languageService.refresh(document.uri); }
		}
		if (path.basename(document.uri.fsPath).toLowerCase() === 'debug.h') { void updateStatus(); }
	}));
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration('rvcode')) { void guard(refreshProjects)(); } }));
	context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { void guard(refreshProjects)(); }));
	const sourceRefreshTimers = new Map<string, NodeJS.Timeout>();
	const scheduleSourceRefresh = (uri: vscode.Uri) => {
		const project = containingProject(uri);
		if (!project) { return; }
		const rel = normalizeRel(path.dirname(project.fsPath), uri.fsPath);
		if (!rel || rel.split('/').some(seg => seg.startsWith('.') || systemIgnoredNames.has(seg))) { return; }
		const key = projectKey(project);
		const prev = sourceRefreshTimers.get(key);
		if (prev) { clearTimeout(prev); }
		sourceRefreshTimers.set(key, setTimeout(() => {
			sourceRefreshTimers.delete(key);
			void updateStatus();
			if (!running(project)) {
				void languageService.refresh(project);
			}
		}, 400));
	};
	context.subscriptions.push(new vscode.Disposable(() => {
		for (const timer of sourceRefreshTimers.values()) { clearTimeout(timer); }
		sourceRefreshTimers.clear();
	}));
	for (const folder of vscode.workspace.workspaceFolders ?? []) {
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*.rvprj'));
		context.subscriptions.push(watcher, watcher.onDidCreate(() => { void guard(refreshProjects)(); }), watcher.onDidDelete(() => { void guard(refreshProjects)(); }));
		const sourceWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*.{c,cpp,cc,cxx,h,hpp,hh,hxx,S,s}'));
		context.subscriptions.push(
			sourceWatcher,
			sourceWatcher.onDidCreate(uri => scheduleSourceRefresh(uri)),
			sourceWatcher.onDidDelete(uri => scheduleSourceRefresh(uri))
		);
	}
	context.subscriptions.push(vscode.workspace.onDidRenameFiles(event => {
		for (const file of event.files) {
			scheduleSourceRefresh(file.oldUri);
			scheduleSourceRefresh(file.newUri);
		}
	}));
	void guard(refreshProjects)();

	for (const action of ['build', 'clean', 'analyze'] as const) {
		context.subscriptions.push(vscode.commands.registerCommand(`rvProject.${action}`, (uri?: vscode.Uri) => guard(() => execute(action, uri))()));
	}
	for (const mode of ['flash', 'debug', 'toggleSdi'] as const) {
		context.subscriptions.push(vscode.commands.registerCommand(`rvProject.${mode}`, (uri?: vscode.Uri) => guard(() => runHardware(mode, uri))()));
	}
	const setBuildInclusion = async (include: boolean, uri?: vscode.Uri, uris?: vscode.Uri[]) => {
		const targets = Array.isArray(uris) && uris.length ? uris : uri ? [uri] : [];
		if (!targets.length) { return; }
		const byProject = new Map<string, { project: vscode.Uri; rels: string[] }>();
		for (const target of targets) {
			const project = containingProject(target);
			if (!project) { continue; }
			const root = path.dirname(project.fsPath);
			const rel = normalizeRel(root, target.fsPath);
			if (!rel || rel.startsWith('..')) { continue; }
			const key = projectKey(project);
			const bucket = byProject.get(key) ?? { project, rels: [] };
			if (!bucket.rels.some(existing => sameRel(existing, rel))) { bucket.rels.push(rel); }
			byProject.set(key, bucket);
		}
		if (!byProject.size) {
			void vscode.window.showWarningMessage(vscode.l10n.t('The selected path is not inside an RV-Code project.'));
			return;
		}
		for (const { project, rels } of byProject.values()) {
			await updateProjectJson(project, config => {
				const current = (config.files.exclude ?? []).map(item => item.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')).filter(Boolean);
				if (include) {
					config.files.exclude = current.filter(rule => !rels.some(rel => sameRel(rule, rel) || withinRel(rule, rel) || withinRel(rel, rule)));
				} else {
					const next = [...current];
					for (const rel of rels) {
						if (!next.some(rule => sameRel(rule, rel))) { next.push(rel); }
					}
					config.files.exclude = next;
				}
			});
		}
	};
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.includeInBuild', (uri?: vscode.Uri, uris?: vscode.Uri[]) => guard(() => setBuildInclusion(true, uri, uris))()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.excludeFromBuild', (uri?: vscode.Uri, uris?: vscode.Uri[]) => guard(() => setBuildInclusion(false, uri, uris))()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.setStartupFile', (uri?: vscode.Uri) => guard(async () => {
		const target = uri ?? vscode.window.activeTextEditor?.document.uri;
		if (!target) { return; }
		const project = containingProject(target);
		if (!project) {
			void vscode.window.showWarningMessage(vscode.l10n.t('The selected file is not inside an RV-Code project.'));
			return;
		}
		const rel = normalizeRel(path.dirname(project.fsPath), target.fsPath);
		await updateProjectJson(project, config => {
			config.files.startupFile = rel;
			config.files.exclude = (config.files.exclude ?? []).filter(rule => !sameRel(rule.replace(/\\/g, '/'), rel));
		});
		void vscode.window.showInformationMessage(vscode.l10n.t('Startup file set to: {0}', rel));
	})()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.setLinkerScript', (uri?: vscode.Uri) => guard(async () => {
		const target = uri ?? vscode.window.activeTextEditor?.document.uri;
		if (!target) { return; }
		const project = containingProject(target);
		if (!project) {
			void vscode.window.showWarningMessage(vscode.l10n.t('The selected file is not inside an RV-Code project.'));
			return;
		}
		const rel = normalizeRel(path.dirname(project.fsPath), target.fsPath);
		await updateProjectJson(project, config => {
			config.linker = { ...config.linker, script: rel };
		});
		void vscode.window.showInformationMessage(vscode.l10n.t('Linker script set to: {0}', rel));
	})()));
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.switchLanguage', guard(async () => {
		const isZh = isZhLanguage();
		const current = isZh ? 'zh-cn' : 'en';
		const pick = await vscode.window.showQuickPick(
			[
				{
					id: 'zh-cn' as const,
					label: '$(globe) 简体中文 (zh-cn)',
					description: current === 'zh-cn' ? (isZh ? '当前语言' : 'Current') : 'Simplified Chinese'
				},
				{
					id: 'en' as const,
					label: '$(globe) English (en)',
					description: current === 'en' ? (isZh ? '当前语言' : 'Current') : '英语'
				}
			],
			{
				title: isZh ? '切换 RV-Code 显示语言' : 'Switch RV-Code Display Language',
				placeHolder: isZh ? '选择语言后将重启 RV-Code 使界面语言生效' : 'RV-Code will restart to apply the selected display language'
			}
		);
		if (!pick) { return; }
		await vscode.workspace.getConfiguration('rvcode').update('language', 'auto', vscode.ConfigurationTarget.Global);
		updateIdeLocale(pick.id);
		const command = pick.id === 'zh-cn' ? 'workbench.action.setLanguageChinese' : 'workbench.action.setLanguageEnglish';
		try {
			await vscode.commands.executeCommand(command);
		} catch {
			await vscode.commands.executeCommand('workbench.action.reloadWindow');
		}
	})));

	context.subscriptions.push(vscode.commands.registerCommand('rvProject.reloadWindow', guard(async () => {
		await vscode.commands.executeCommand('workbench.action.reloadWindow');
	})));

	// Debug Configurations command -> opens unified Project Properties window directly on Debug category
	context.subscriptions.push(vscode.commands.registerCommand('rvProject.debugConfig', (uri?: vscode.Uri) => guard(async () => {
		const project = await selectProject(uri);
		if (project) { await openProjectPropertiesWindow(project, 'debug'); }
	})()));

	// Unified Standalone Project Properties Window Manager (MCU, Toolchain, Resources, Build, Tools, Download, Multi-Profile Debug)
	const propertiesPanels = new Map<string, vscode.WebviewPanel>();
	const openProjectPropertiesWindow = async (projectUri: vscode.Uri, initialCategory?: string): Promise<void> => {
		const key = projectKey(projectUri);
		const existing = propertiesPanels.get(key);
		if (existing) {
			existing.reveal(undefined, false);
			if (initialCategory) {
				void existing.webview.postMessage({ type: 'switchCategory', category: initialCategory });
			}
			return;
		}
		const media = vscode.Uri.joinPath(context.extensionUri, 'media');
		const panel = vscode.window.createWebviewPanel(
			'rvcode.projectProperties',
			isZhLanguage() ? `${path.basename(projectUri.fsPath, '.rvprj')} — 工程属性` : `${path.basename(projectUri.fsPath, '.rvprj')} — Project Properties`,
			{ viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] }
		);
		panel.iconPath = vscode.Uri.joinPath(media, 'rv-code-icon.png');
		propertiesPanels.set(key, panel);

		const render = async (cat?: string) => {
			try {
				const raw = await fs.promises.readFile(projectUri.fsPath, 'utf8');
				const project: ProjectConfiguration = JSON.parse(raw);
				const toolchains = discoverToolchains(context.extensionPath, ideRoot);
				const bundledTools = detectBundledToolsInfo(context.extensionPath);
				panel.webview.html = buildMounRiverPropertiesHtml(project, panel.webview, context.extensionUri, toolchains, bundledTools, cat);
			} catch (error) {
				panel.webview.html = `<html><body><p>${escapeHtml(vscode.l10n.t('Invalid project configuration: {0}. Use Reopen Editor With… → Text Editor to repair the JSON.', error instanceof Error ? error.message : String(error)))}</p></body></html>`;
			}
		};

		const messages = panel.webview.onDidReceiveMessage((message: EditorMessage) => guard(async () => {
			if (message.type === 'browseDebugFile') {
				const filters: Record<string, string[]> = message.field === 'program'
					? { 'ELF Firmware': ['elf', 'axf', 'out'], 'All Files': ['*'] }
					: (process.platform === 'win32' ? { 'Executables': ['exe', 'cmd', 'bat'], 'All Files': ['*'] } : { 'All Files': ['*'] });
				const picked = (await vscode.window.showOpenDialog({
					canSelectFiles: true,
					canSelectFolders: false,
					canSelectMany: false,
					defaultUri: vscode.Uri.file(path.dirname(projectUri.fsPath)),
					filters
				}))?.[0];
				if (picked && message.field) {
					let value = picked.fsPath.replaceAll('\\', '/');
					if (message.field === 'program') {
						const rel = path.relative(path.dirname(projectUri.fsPath), picked.fsPath).replaceAll('\\', '/');
						if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) { value = rel; }
					}
					void panel.webview.postMessage({ type: 'debugFilePicked', field: message.field, value });
				}
				return;
			}
			const raw = await fs.promises.readFile(projectUri.fsPath, 'utf8');
			const project: ProjectConfiguration = JSON.parse(raw);

			if (message.type === 'resetDefaults') {
				project.buildSettings = createDefaultBuildSettings();
				await fs.promises.writeFile(projectUri.fsPath, JSON.stringify(project, null, '\t') + '\n', 'utf8');
				await render();
				await updateStatus();
				await panel.webview.postMessage({ status: vscode.l10n.t('Restored MounRiver default build settings.') });
				return;
			}

			if (message.type === 'toolchain') {
				const selection = (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false }))?.[0];
				if (!selection) { return; }
				message.values.root = selection.fsPath.replaceAll('\\', '/');
				message.values.prefix = '';
			} else if (message.type === 'browseStartup') {
				const selection = (await vscode.window.showOpenDialog({
					canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
					defaultUri: vscode.Uri.file(path.dirname(projectUri.fsPath)),
					filters: { 'Assembly Startup': ['S', 's'] }
				}))?.[0];
				if (!selection) { return; }
				message.values.startupFile = normalizeRel(path.dirname(projectUri.fsPath), selection.fsPath);
			} else if (message.type === 'browseLinker') {
				const selection = (await vscode.window.showOpenDialog({
					canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
					defaultUri: vscode.Uri.file(path.dirname(projectUri.fsPath)),
					filters: { 'Linker Script': ['ld'] }
				}))?.[0];
				if (!selection) { return; }
				message.values.script = normalizeRel(path.dirname(projectUri.fsPath), selection.fsPath);
			}

			const values = message.values;
			const lines = (id: string) => (values[id] ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
			const bool = (id: string) => values[id] === 'true';
			if ('download_speed' in values) {
				project.download = {
					speed: probeSpeed(values.download_speed),
					buildBeforeFlash: bool('download_buildBeforeFlash'),
					erase: bool('download_erase'),
					runAfterFlash: bool('download_run')
				};
			}
			if (Array.isArray(message.debugProfiles) && message.debugProfiles.length > 0) {
				const sanitized = message.debugProfiles.map((p, idx) => {
					const mode = p.mode === 'remote-gdb' || p.mode === 'custom-server' ? p.mode : 'wchlink';
					const clean: DebugConfigurationProfile = {
						id: (p.id || `profile-${idx + 1}`).trim(),
						name: (p.name || `Debug ${idx + 1}`).trim(),
						mode
					};
					if (p.program?.trim()) { clean.program = p.program.trim(); }
					if (p.gdbPath?.trim()) { clean.gdbPath = p.gdbPath.trim().replaceAll('\\', '/'); }
					if (mode === 'wchlink') {
						clean.speed = p.speed === 'low' || p.speed === 'medium' ? p.speed : 'high';
						clean.downloadBeforeDebug = p.downloadBeforeDebug !== false;
						clean.resetOnAttach = p.resetOnAttach !== false;
						clean.connectUnderReset = p.connectUnderReset === true;
					} else {
						clean.buildBeforeDebug = p.buildBeforeDebug !== false;
						clean.host = (p.host || '127.0.0.1').trim();
						const parsedPort = Number(p.port);
						clean.port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 1234;
						if (mode === 'custom-server') {
							clean.serverExecutable = (p.serverExecutable || '').trim().replaceAll('\\', '/');
							clean.serverArgs = Array.isArray(p.serverArgs) ? p.serverArgs.map(s => String(s).trim()).filter(Boolean) : [];
							if (p.serverReadyPattern?.trim()) { clean.serverReadyPattern = p.serverReadyPattern.trim(); }
						}
					}
					const initCmds = Array.isArray(p.initCommands) ? p.initCommands.map(s => String(s).trim()).filter(Boolean) : [];
					if (initCmds.length > 0) { clean.initCommands = initCmds; }
					return clean;
				});
				const nextActiveId = message.debugActiveProfileId && sanitized.some(p => p.id === message.debugActiveProfileId)
					? message.debugActiveProfileId
					: sanitized[0].id;
				const activeWch = sanitized.find(p => p.id === nextActiveId && p.mode === 'wchlink')
					?? sanitized.find(p => p.mode === 'wchlink');
				project.debug = {
					...(activeWch ? {
						speed: activeWch.speed ?? 'high',
						downloadBeforeDebug: activeWch.downloadBeforeDebug !== false,
						resetOnAttach: activeWch.resetOnAttach !== false,
						connectUnderReset: activeWch.connectUnderReset === true
					} : {}),
					activeProfileId: nextActiveId,
					profiles: sanitized
				};
			}

			project.name = values.name || project.name;
			project.target = {
				...project.target,
				board: values.board || project.target.board,
				arch: values.arch || project.target.arch,
				abi: values.abi || project.target.abi
			};
			project.toolchain = {
				...project.toolchain,
				root: (values.root ?? '').replaceAll('\\', '/'),
				prefix: values.prefix ?? ''
			};
			project.build = {
				...project.build,
				directory: values.directory || project.build.directory,
				type: values.type || project.build.type,
				generator: values.generator || project.build.generator
			};
			project.linker = { ...project.linker, script: values.script || project.linker.script };
			const startupFile = (values.startupFile ?? '').trim().replace(/\\/g, '/');
			project.files = {
				...project.files,
				startupFile: startupFile || undefined,
				sourceDirectories: lines('sources').length ? lines('sources') : project.files.sourceDirectories,
				includeDirectories: lines('includes'),
				exclude: lines('exclude')
			};
			project.defines = lines('defines');
			project.language = {
				cStandard: Number(values.cStandard || 99),
				cppStandard: Number(values.cppStandard || 17)
			};

			project.buildSettings = {
				targetProcessor: {
					codeModel: values.tp_codeModel || 'default',
					smallDataLimit: Number(values.tp_smallDataLimit ?? 8),
					saveRestore: bool('tp_saveRestore'),
					otherTargetFlags: (values.tp_otherTargetFlags ?? '').trim()
				},
				optimization: {
					level: values.opt_level || '-Os',
					messageLength: bool('opt_messageLength'),
					signedChar: bool('opt_signedChar'),
					functionSections: bool('opt_functionSections'),
					dataSections: bool('opt_dataSections'),
					noCommon: bool('opt_noCommon'),
					noInlineFunctions: bool('opt_noInlineFunctions'),
					freestanding: bool('opt_freestanding'),
					noBuiltin: bool('opt_noBuiltin'),
					singlePrecisionConstant: bool('opt_singlePrecisionConstant'),
					pic: bool('opt_pic'),
					lto: bool('opt_lto'),
					noMoveLoopInvariants: bool('opt_noMoveLoopInvariants'),
					highcodeGenSectionName: bool('opt_highcodeGenSectionName'),
					wchSoftLib: bool('opt_wchSoftLib'),
					pipe: bool('opt_pipe'),
					noShowCaret: bool('opt_noShowCaret'),
					otherFlags: (values.opt_otherFlags ?? '').trim()
				},
				warnings: {
					allWarnings: bool('warn_allWarnings'),
					extraWarnings: bool('warn_extraWarnings'),
					unusedWarning: bool('warn_unusedWarning'),
					uninitializedWarning: bool('warn_uninitializedWarning'),
					missingDeclarations: bool('warn_missingDeclarations'),
					pointerArith: bool('warn_pointerArith'),
					shadow: bool('warn_shadow'),
					pedantic: bool('warn_pedantic'),
					warningsAsErrors: bool('warn_warningsAsErrors'),
					inhibitAllWarnings: bool('warn_inhibitAllWarnings'),
					otherFlags: (values.warn_otherFlags ?? '').trim()
				},
				debugging: {
					level: values.dbg_level || '-g',
					format: values.dbg_format || 'default',
					otherFlags: (values.dbg_otherFlags ?? '').trim()
				},
				assembler: {
					defines: lines('asm_defines'),
					includeDirectories: lines('asm_includes'),
					otherFlags: (values.asm_otherFlags ?? '').trim()
				},
				cCompiler: {
					gnuExtensions: bool('c_gnuExtensions'),
					otherFlags: (values.c_otherFlags ?? '').trim()
				},
				linker: {
					nostartfiles: bool('ld_nostartfiles'),
					nodefaultlibs: bool('ld_nodefaultlibs'),
					nostdlib: bool('ld_nostdlib'),
					gcSections: bool('ld_gcSections'),
					printGcSections: bool('ld_printGcSections'),
					libraries: lines('ld_libraries'),
					libraryPaths: lines('ld_libraryPaths'),
					linkerFlags: lines('ld_linkerFlags'),
					otherObjects: lines('ld_otherObjects'),
					crossReference: bool('ld_crossReference'),
					printMap: bool('ld_printMap'),
					useNewlibNano: bool('ld_useNewlibNano'),
					printfFloat: bool('ld_printfFloat'),
					scanfFloat: bool('ld_scanfFloat'),
					useNosys: bool('ld_useNosys'),
					verbose: bool('ld_verbose'),
					printMemoryUsage: bool('ld_printMemoryUsage'),
					otherFlags: (values.ld_otherFlags ?? '').trim()
				},
				flashImage: {
					format: values.fi_format || 'ihex'
				},
				listing: {
					enabled: bool('lst_enabled'),
					allHeaders: bool('lst_allHeaders'),
					demangle: bool('lst_demangle'),
					disassemble: bool('lst_disassemble'),
					source: bool('lst_source'),
					lineNumbers: bool('lst_lineNumbers'),
					wide: bool('lst_wide')
				}
			};

			project.tools = { ...project.tools };
			for (const id of ['cmake', 'ninja', 'make', 'clangTidy', 'clangd'] as const) {
				if (values[id]) { project.tools[id] = values[id]; } else { delete project.tools[id]; }
			}
			await fs.promises.writeFile(projectUri.fsPath, JSON.stringify(project, null, '\t') + '\n', 'utf8');
			if (message.type === 'toolchain' || message.type === 'browseStartup' || message.type === 'browseLinker') {
				await render();
			}
			await panel.webview.postMessage({ status: vscode.l10n.t('Configuration applied.') });
			await updateStatus();
			if (!running(projectUri)) {
				void languageService.refresh(projectUri);
			}
		})());

		panel.onDidDispose(() => {
			messages.dispose();
			if (propertiesPanels.get(key) === panel) {
				propertiesPanels.delete(key);
			}
		});

		await render(initialCategory);
		// Pop out into a dedicated independent OS window.
		try {
			await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
		} catch {
			// Fallback to active editor group if auxiliary windows are unsupported.
		}
	};

	context.subscriptions.push(new vscode.Disposable(() => {
		for (const panel of propertiesPanels.values()) { panel.dispose(); }
		propertiesPanels.clear();
	}));

	context.subscriptions.push(vscode.commands.registerCommand('rvProject.configure', (uri?: vscode.Uri) => guard(async () => {
		const project = await selectProject(uri);
		if (project) { await openProjectPropertiesWindow(project); }
	})()));

	// Default custom readonly editor for *.rvprj so clicking a .rvprj file never opens it as raw JSON.
	context.subscriptions.push(vscode.window.registerCustomEditorProvider('rvcode.project', {
		openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
			return { uri, dispose: () => { } };
		},
		async resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): Promise<void> {
			panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] };
			const renderSummary = async () => {
				const zh = isZhLanguage();
				const nonce = randomBytes(16).toString('hex');
				let project: ProjectConfiguration | undefined;
				let parseErr = '';
				try {
					project = JSON.parse(await fs.promises.readFile(document.uri.fsPath, 'utf8'));
				} catch (error) {
					parseErr = error instanceof Error ? error.message : String(error);
				}
				const board = project?.target?.board ?? '-';
				const arch = project ? `${project.target.arch} / ${project.target.abi}` : '-';
				const tc = project?.toolchain?.root || (zh ? '未配置（请打开工程属性选择）' : 'Not configured (open Project Properties)');
				const buildType = project?.build?.type ?? '-';
				panel.webview.html = `<!DOCTYPE html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'">
	<style>
		body { margin: 0; padding: 28px; font-family: var(--vscode-font-family, "Microsoft YaHei", sans-serif); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
		.card { max-width: 640px; border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.25)); border-radius: 10px; padding: 22px 24px; background: var(--vscode-sideBar-background); }
		h2 { margin: 0 0 6px; font-size: 16px; }
		p { margin: 0 0 16px; font-size: 12.5px; color: var(--vscode-descriptionForeground); }
		.grid { display: grid; grid-template-columns: 120px 1fr; gap: 8px 12px; font-size: 13px; margin-bottom: 18px; }
		.k { color: var(--vscode-descriptionForeground); }
		.v { font-family: var(--vscode-editor-font-family, Consolas, monospace); word-break: break-all; }
		.actions { display: flex; flex-wrap: wrap; gap: 10px; }
		button { padding: 7px 14px; border-radius: 5px; border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.3)); background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); cursor: pointer; font-size: 12.5px; }
		button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: var(--vscode-button-background); font-weight: 600; }
		.err { color: var(--vscode-errorForeground); margin-bottom: 12px; }
	</style>
</head>
<body>
	<div class="card">
		<h2>${escapeHtml(project?.name || path.basename(document.uri.fsPath, '.rvprj'))}</h2>
		<p>${escapeHtml(zh ? 'RV-Code 工程文件（默认不作为 JSON 打开）。请点击下方按钮或工具栏/状态栏中的“工程属性”弹出统一独立配置窗口。' : 'RV-Code project file (not opened as raw JSON by default). Click below or use Project Properties in the toolbar/status bar to open the unified standalone configuration window.')}</p>
		${parseErr ? `<div class="err">${escapeHtml(parseErr)}</div>` : ''}
		<div class="grid">
			<span class="k">${escapeHtml(zh ? '目标 MCU / 板卡' : 'Target MCU / Board')}</span><span class="v">${escapeHtml(board)}</span>
			<span class="k">${escapeHtml(zh ? '架构 / ABI' : 'ISA / ABI')}</span><span class="v">${escapeHtml(arch)}</span>
			<span class="k">${escapeHtml(zh ? 'GCC 工具链' : 'GCC Toolchain')}</span><span class="v">${escapeHtml(tc)}</span>
			<span class="k">${escapeHtml(zh ? '构建配置' : 'Build Config')}</span><span class="v">${escapeHtml(buildType)}</span>
		</div>
		<div class="actions">
			<button type="button" class="primary" id="openProps">${escapeHtml(zh ? '打开工程属性（独立窗口）' : 'Open Project Properties (Standalone Window)')}</button>
		</div>
	</div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		document.getElementById('openProps').addEventListener('click', () => vscode.postMessage({ type: 'configure' }));
	</script>
</body>
</html>`;
			};
			const messages = panel.webview.onDidReceiveMessage((msg: { type?: string }) => guard(async () => {
				if (msg.type === 'configure') { await openProjectPropertiesWindow(document.uri); }
			})());
			const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(document.uri.fsPath), path.basename(document.uri.fsPath)));
			const onChange = watcher.onDidChange(() => { void renderSummary(); });
			panel.onDidDispose(() => { messages.dispose(); onChange.dispose(); watcher.dispose(); });
			await renderSummary();
		}
	}, { webviewOptions: { retainContextWhenHidden: true } }));

	// Fresh install: when launched into an empty window for the first time, open the New Project wizard automatically.
	const hasWorkspace = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
	if (hasWorkspace) {
		void context.globalState.update('rvcode.firstLaunchWizardShown', true);
	} else if (!context.globalState.get<boolean>('rvcode.firstLaunchWizardShown')) {
		void context.globalState.update('rvcode.firstLaunchWizardShown', true);
		const timer = setTimeout(() => {
			void vscode.commands.executeCommand('rvProject.create');
		}, 500);
		context.subscriptions.push({ dispose: () => clearTimeout(timer) });
	}

	return {
		getActiveProject: () => currentProject ?? projects[0],
		getProjects: () => [...projects],
		getCorePath: getCore,
		getExtensionPath: () => context.extensionPath,
		getOutputLog: (maxLines = 200) => outputBuffer.slice(-Math.max(1, maxLines)).join('\n'),
		getSerialLog: (maxChars = 16000) => serial.getLogText(maxChars),
		runHardware: (mode, uri, profileId) => runHardware(mode, uri, profileId)
	};
}
