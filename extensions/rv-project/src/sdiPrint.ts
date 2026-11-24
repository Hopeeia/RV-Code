/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as path from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import * as vscode from 'vscode';

const definition = /^[\t ]*#[\t ]*define[\t ]+SDI_PRINT[\t ]+(SDI_PR_(?:OPEN|CLOSE))\b/gm;
const ignoredDirs = new Set(['.git', '.vscode', '.rv-code', 'node_modules', 'build']);

function readSwitch(text: string) {
	const matches = [...text.matchAll(definition)];
	if (matches.length !== 1) { return undefined; }
	const match = matches[0];
	return { enabled: match[1] === 'SDI_PR_OPEN', value: match[1], offset: match.index + match[0].length - match[1].length };
}

function normalizePathKey(filePath: string): string {
	const resolved = path.resolve(filePath);
	return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isExcludedPath(root: string, candidate: string, exclude: string[]): boolean {
	const rel = path.relative(root, candidate).replace(/\\/g, '/');
	if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) { return true; }
	const normRel = process.platform === 'win32' ? rel.toLowerCase() : rel;
	return exclude.some(rule => {
		const normRule = (process.platform === 'win32' ? rule.toLowerCase() : rule).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
		return Boolean(normRule) && (normRel === normRule || normRel.startsWith(`${normRule}/`));
	});
}

async function discoverDebugHeaders(root: string, exclude: string[]): Promise<string[]> {
	const found: string[] = [];
	const walk = async (dir: string, depth: number): Promise<void> => {
		if (depth > 6) { return; }
		let entries;
		try { entries = await readdir(dir, { withFileTypes: true }); }
		catch { return; }
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				const lower = entry.name.toLowerCase();
				if (lower.startsWith('.') || ignoredDirs.has(lower) || isExcludedPath(root, full, exclude)) { continue; }
				await walk(full, depth + 1);
			} else if (entry.isFile() && entry.name.toLowerCase() === 'debug.h' && !isExcludedPath(root, full, exclude)) {
				found.push(full);
			}
		}
	};
	await walk(root, 0);
	return found;
}

export async function findSdiHeader(root: string, files: { sourceDirectories: string[]; includeDirectories?: string[]; exclude?: string[]; autoInclude?: boolean }, strict = false) {
	const exclude = files.exclude ?? [];
	const candidates = [
		...(files.includeDirectories ?? []),
		...files.sourceDirectories
	].map(dir => path.resolve(root, dir, 'debug.h'));
	if (files.autoInclude !== false) {
		candidates.push(...await discoverDebugHeaders(root, exclude));
	}

	const seen = new Set<string>();
	const matches = [];
	for (const candidate of candidates) {
		const key = normalizePathKey(candidate);
		if (seen.has(key)) { continue; }
		seen.add(key);
		if (isExcludedPath(root, candidate, exclude)) { continue; }
		const text = await readFile(candidate, 'utf8').catch(error => {
			if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') { throw error; }
			return '';
		});
		const state = readSwitch(text);
		if (state) { matches.push({ uri: vscode.Uri.file(candidate), enabled: state.enabled }); }
	}
	if (matches.length === 1) { return matches[0]; }
	if (strict) {
		throw new Error(matches.length
			? vscode.l10n.t('Several project headers define SDI_PRINT. Keep a single SDI debug.h in the project directories.')
			: vscode.l10n.t('No project debug.h defines SDI_PRINT as SDI_PR_OPEN or SDI_PR_CLOSE.'));
	}
	return undefined;
}

export async function toggleSdi(header: { uri: vscode.Uri }, setProbe: (enabled: boolean) => Promise<void>): Promise<boolean> {
	const document = await vscode.workspace.openTextDocument(header.uri);
	const state = readSwitch(document.getText());
	if (document.isDirty || !state) {
		throw new Error(vscode.l10n.t('Save debug.h with a valid SDI_PRINT definition before toggling SDI.'));
	}
	const replace = async (from: string, to: string) => {
		const current = readSwitch(document.getText());
		if (!current || current.value !== from) { return false; }
		const edit = new vscode.WorkspaceEdit();
		edit.replace(document.uri, new vscode.Range(document.positionAt(current.offset), document.positionAt(current.offset + from.length)), to);
		return await vscode.workspace.applyEdit(edit) && await document.save();
	};

	const next = state.enabled ? 'SDI_PR_CLOSE' : 'SDI_PR_OPEN';
	if (!await replace(state.value, next)) {
		if (document.isDirty) { await replace(next, state.value); }
		throw new Error(vscode.l10n.t('Could not save the SDI_PRINT setting in debug.h.'));
	}
	try {
		await setProbe(!state.enabled);
	} catch (error) {
		if (document.isDirty || !await replace(next, state.value)) {
			throw new Error(vscode.l10n.t('SDI probe command failed and debug.h could not be restored. Check the RV-Code output and SDI_PRINT.'));
		}
		throw error;
	}
	return !state.enabled;
}
