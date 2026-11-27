/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, IDisposable } from '../../../../base/common/lifecycle.js';
import { isWindows } from '../../../../base/common/platform.js';
import { URI } from '../../../../base/common/uri.js';
import { CommandsRegistry } from '../../../../platform/commands/common/commands.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../platform/registry/common/platform.js';

export const enum ExplorerExtensions {
	FileContributionRegistry = 'workbench.registry.explorer.fileContributions'
}

/**
 * Contributes to the rendering of a file in the explorer.
 */
export interface IExplorerFileContribution extends IDisposable {
	/**
	 * Called to render a file in the container. The implementation should
	 * remove any rendered elements if `resource` is undefined.
	 */
	setResource(resource: URI | undefined): void;
}

export interface IExplorerFileContributionDescriptor {
	create(insta: IInstantiationService, container: HTMLElement): IExplorerFileContribution;
}

export interface IExplorerFileContributionRegistry {
	/**
	 * Registers a new contribution. A new instance of the contribution will be
	 * instantiated for each template in the explorer.
	 */
	register(descriptor: IExplorerFileContributionDescriptor): void;
}

class ExplorerFileContributionRegistry extends Disposable implements IExplorerFileContributionRegistry {
	private readonly _onDidRegisterDescriptor = this._register(new Emitter<IExplorerFileContributionDescriptor>());
	public readonly onDidRegisterDescriptor = this._onDidRegisterDescriptor.event;

	private readonly descriptors: IExplorerFileContributionDescriptor[] = [];

	/** @inheritdoc */
	public register(descriptor: IExplorerFileContributionDescriptor): void {
		this.descriptors.push(descriptor);
		this._onDidRegisterDescriptor.fire(descriptor);
	}

	/**
	 * Creates a new instance of all registered contributions.
	 */
	public create(insta: IInstantiationService, container: HTMLElement, store: DisposableStore): IExplorerFileContribution[] {
		return this.descriptors.map(d => {
			const i = d.create(insta, container);
			store.add(i);
			return i;
		});
	}
}

export const explorerFileContribRegistry = new ExplorerFileContributionRegistry();
Registry.add(ExplorerExtensions.FileContributionRegistry, explorerFileContribRegistry);

interface IRVBuildProjectMarkers {
	root: string;
	buildDir: string;
	exclude: string[];
	startupFile?: string;
	linkerScript?: string;
	folders: string[];
}

const rvBuildMarkersChanged = new Emitter<void>();
let rvBuildProjects: IRVBuildProjectMarkers[] = [];

const normalizePath = (value: string) => {
	const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '');
	return isWindows ? normalized.toLowerCase() : normalized;
};

const isWithinPath = (parent: string, child: string) => {
	if (!parent) { return false; }
	return child === parent || child.startsWith(`${parent}/`);
};

const systemIgnoredNames = new Set(['.git', '.vscode', '.rv-code', 'node_modules', 'build']);

CommandsRegistry.registerCommand('_rvcode.setExplorerBuildMarkers', (_accessor, projects: IRVBuildProjectMarkers[] = []) => {
	rvBuildProjects = Array.isArray(projects) ? projects.map(item => ({
		root: normalizePath(item.root || ''),
		buildDir: normalizePath(item.buildDir || ''),
		exclude: Array.isArray(item.exclude) ? item.exclude.map(normalizePath).filter(Boolean) : [],
		startupFile: item.startupFile ? normalizePath(item.startupFile) : '',
		linkerScript: item.linkerScript ? normalizePath(item.linkerScript) : '',
		folders: Array.isArray(item.folders) ? item.folders.map(normalizePath).filter(Boolean) : []
	})) : [];
	rvBuildMarkersChanged.fire();
});

class RVBuildMarkerContribution extends Disposable implements IExplorerFileContribution {
	private readonly element: HTMLElement;
	private currentResource: URI | undefined;

	constructor(private readonly container: HTMLElement) {
		super();
		this.element = document.createElement('span');
		this.element.className = 'rv-build-marker';
		this.element.setAttribute('aria-hidden', 'true');
		this.container.appendChild(this.element);
		this._register(rvBuildMarkersChanged.event(() => this.update()));
	}

	setResource(resource: URI | undefined): void {
		this.currentResource = resource;
		this.update();
	}

	private update(): void {
		this.container.classList.remove('rv-build-excluded-row');
		this.element.className = 'rv-build-marker';
		this.element.textContent = '';
		this.element.removeAttribute('title');

		if (!this.currentResource || this.currentResource.scheme !== 'file' || !rvBuildProjects.length) {
			return;
		}
		const fsPath = normalizePath(this.currentResource.fsPath);
		const project = rvBuildProjects
			.filter(item => item.root && isWithinPath(item.root, fsPath) && fsPath !== item.root)
			.sort((a, b) => b.root.length - a.root.length)[0];
		if (!project) {
			return;
		}
		const rel = fsPath.slice(project.root.length + 1);
		if (!rel) { return; }
		const segments = rel.split('/');
		if (segments.some(seg => seg.startsWith('.') || systemIgnoredNames.has(seg))) {
			return;
		}
		if (project.buildDir && isWithinPath(project.buildDir, rel)) {
			return;
		}

		if (project.startupFile && rel === project.startupFile) {
			this.element.classList.add('rv-build-startup');
			this.element.textContent = 'S';
			this.element.title = '启动文件 (Startup File)';
			return;
		}
		if (project.linkerScript && rel === project.linkerScript) {
			this.element.classList.add('rv-build-linker');
			this.element.textContent = 'LD';
			this.element.title = '链接脚本 (Linker Script)';
			return;
		}

		const isExcluded = project.exclude.some(rule => isWithinPath(rule, rel));
		if (isExcluded) {
			this.container.classList.add('rv-build-excluded-row');
			this.element.classList.add('rv-build-excluded');
			this.element.textContent = '×';
			this.element.title = '已排除编译 (Excluded from Build)';
			return;
		}

		if (project.folders.includes(rel) || /\.(c|cpp|cc|cxx|s)$/i.test(rel)) {
			this.element.classList.add('rv-build-included');
			this.element.title = '参与编译 (Included in Build)';
		}
	}

	override dispose(): void {
		this.element.remove();
		super.dispose();
	}
}

explorerFileContribRegistry.register({
	create: (_insta, container) => new RVBuildMarkerContribution(container)
});
