/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ChildProcess, execFile } from 'node:child_process';
import { LanguageClient, LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node';

interface LanguageConfiguration {
	root: string;
	compilationDatabase: string;
	queryDrivers: string[];
	clangd: string;
	signature: string;
}

/** Starts a real clangd client for each project, using configuration exported by the C++ core. */
export class CppLanguageService implements vscode.Disposable {
	private readonly output = vscode.window.createOutputChannel('RV-Code C/C++', { log: true });
	private readonly status = vscode.languages.createLanguageStatusItem('rvcode.cpp', [{ language: 'c' }, { language: 'cpp' }]);
	private readonly clients = new Map<string, { client: LanguageClient; signature: string }>();
	private readonly pending = new Map<string, Promise<void>>();
	private readonly children = new Set<ChildProcess>();
	private disposed = false;
	private error: string | undefined;

	constructor(private readonly context: vscode.ExtensionContext, private readonly getCore: () => string) {
		this.status.name = vscode.l10n.t('RV-Code C/C++');
		this.status.text = vscode.l10n.t('C/C++: Preparing');
	}

	getState(): { running: number; error: string | undefined } {
		return { running: this.clients.size, error: this.error };
	}

	refresh(project: vscode.Uri): Promise<void> {
		if (this.disposed) { return Promise.resolve(); }
		const key = project.toString();
		const previous = this.pending.get(key);
		if (previous) { return previous.then(() => this.refresh(project)); }
		const operation = this.start(project).catch(error => {
			if (this.disposed) { return; }
			this.error = error instanceof Error ? error.message : String(error);
			this.output.error(this.error);
			this.status.text = vscode.l10n.t('C/C++: Unavailable');
			this.status.detail = this.error;
			this.status.severity = vscode.LanguageStatusSeverity.Error;
		}).finally(() => { this.pending.delete(key); });
		this.pending.set(key, operation);
		return operation;
	}

	private async start(project: vscode.Uri): Promise<void> {
		const configuration = await new Promise<LanguageConfiguration>((resolve, reject) => {
			const child = execFile(this.getCore(), ['language-config', project.fsPath], { cwd: path.dirname(project.fsPath), encoding: 'utf8', windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
				this.children.delete(child);
				if (error) { reject(new Error(stderr || stdout || error.message)); return; }
				const line = stdout.split(/\r?\n/).find(line => line.startsWith('RV_LANGUAGE_CONFIG='));
				if (!line) { reject(new Error(vscode.l10n.t('The C++ core did not return a language configuration.'))); return; }
				try { resolve(JSON.parse(line.slice('RV_LANGUAGE_CONFIG='.length))); }
				catch (parseError) { reject(parseError); }
			});
			this.children.add(child);
		});
		if (this.disposed) { return; }
		const bundledClangd = this.context.asAbsolutePath(path.join('tools', 'clangd', 'bin', process.platform === 'win32' ? 'clangd.exe' : 'clangd'));
		const selected = configuration.clangd || vscode.workspace.getConfiguration('rvcode').get<string>('clangdPath') || '';
		let executable = bundledClangd;
		if (selected) {
			const candidate = path.isAbsolute(selected) ? selected : path.resolve(configuration.root, selected);
			if (fs.existsSync(candidate)) {
				executable = candidate;
			}
		}
		try { await vscode.workspace.fs.stat(vscode.Uri.file(executable)); }
		catch { throw new Error(vscode.l10n.t('clangd is missing. Run npm run rv:setup-language and npm run rv:build, or set rvcode.clangdPath.')); }
		const signature = JSON.stringify([configuration, executable]);
		const existing = this.clients.get(project.toString());
		if (existing?.signature === signature) { return; }
		if (existing) { await existing.client.stop(); this.clients.delete(project.toString()); }
		const server: ServerOptions = {
			command: executable,
			args: ['--background-index', '--clang-tidy=false', '--header-insertion=never', '--log=error', `--compile-commands-dir=${configuration.compilationDatabase}`],
			options: { cwd: configuration.root }
		};
		const selector = ['c', 'cpp'].map(language => ({ language, scheme: 'file', pattern: { baseUri: vscode.Uri.file(configuration.root).toString(), pattern: '**/*' } }));
		const options: LanguageClientOptions = {
			documentSelector: selector,
			workspaceFolder: vscode.workspace.getWorkspaceFolder(project),
			outputChannel: this.output,
			diagnosticCollectionName: `rvcode-clangd-${project.toString()}`,
			middleware: {
				handleDiagnostics: (uri, diagnostics, next) => {
					for (const diagnostic of diagnostics) { diagnostic.source = 'RV-Code C/C++ (clangd)'; }
					next(uri, diagnostics);
				}
			}
		};
		const client = new LanguageClient(`rvcode-cpp-${project.toString()}`, 'RV-Code C/C++', server, options);
		try {
			await client.start();
			if (this.disposed) { await client.stop(); return; }
			this.clients.set(project.toString(), { client, signature });
			this.error = undefined;
			this.status.text = vscode.l10n.t('C/C++: Ready');
			this.status.detail = vscode.l10n.t('Completion, navigation and diagnostics use the project toolchain.');
			this.status.severity = vscode.LanguageStatusSeverity.Information;
		} catch (error) { await client.dispose(); throw error; }
	}

	dispose(): void {
		this.disposed = true;
		for (const child of this.children) { child.kill(); }
		for (const { client } of this.clients.values()) { void client.stop().catch(() => { }); }
		this.clients.clear();
		this.status.dispose();
		this.output.dispose();
	}
}
