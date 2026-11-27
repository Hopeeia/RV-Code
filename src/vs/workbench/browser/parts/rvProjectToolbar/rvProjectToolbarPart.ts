/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/rvProjectToolbar.css';
import { localize } from '../../../../nls.js';
import { equals } from '../../../../base/common/arrays.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Event } from '../../../../base/common/event.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { ICommandAction } from '../../../../platform/action/common/action.js';
import { HiddenItemStrategy, MenuWorkbenchToolBar } from '../../../../platform/actions/browser/toolbar.js';
import { MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IStorageService } from '../../../../platform/storage/common/storage.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { Part } from '../../part.js';

const toolbarMenu = new MenuId('RVProjectToolbar');
const stateKey = 'rvcode.projectToolbarState';
const idle = ContextKeyExpr.equals(stateKey, 'idle');
const running = ContextKeyExpr.equals(stateKey, 'busy');
const projectAvailable = ContextKeyExpr.or(idle, running);

const toolbarActions = [
	{ id: 'create', group: '1_project', when: ContextKeyExpr.has(stateKey) },
	{ id: 'open', group: '1_project', when: ContextKeyExpr.has(stateKey) },
	{ id: 'select', group: '2_settings', when: projectAvailable },
	{ id: 'selectMcu', group: '2_settings', when: idle },
	{ id: 'selectToolchain', group: '2_settings', when: idle },
	{ id: 'configure', group: '2_settings', when: idle },
	{ id: 'build', group: '3_build', when: idle },
	{ id: 'clean', group: '3_build', when: idle },
	{ id: 'analyze', group: '3_build', when: idle },
	{ id: 'memory', group: '3_build', when: idle },
	{ id: 'flash', group: '4_hardware', when: idle },
	{ id: 'debug', group: '4_hardware', when: idle },
	{ id: 'debugConfig', group: '4_hardware', when: idle },
	{ id: 'stop', group: '4_hardware', when: running }
];

export class RVProjectToolbarPart extends Part {

	readonly minimumWidth = 0;
	readonly maximumWidth = Number.POSITIVE_INFINITY;
	readonly minimumHeight = 32;
	readonly maximumHeight = 32;

	private readonly menuItems = this._register(new DisposableStore());
	private commands: (ICommandAction | undefined)[] = [];

	constructor(
		@IThemeService themeService: IThemeService,
		@IStorageService storageService: IStorageService,
		@IWorkbenchLayoutService private readonly workbenchLayout: IWorkbenchLayoutService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
	) {
		super(Parts.RV_PROJECT_TOOLBAR_PART, { hasTitle: false }, themeService, storageService, workbenchLayout);
	}

	protected override createContentArea(parent: HTMLElement): HTMLElement {
		this.element = parent;
		const toolbar = this._register(this.instantiationService.createInstance(MenuWorkbenchToolBar, parent, toolbarMenu, {
			ariaLabel: localize('rvProjectToolbar', "RV-Code Project Actions"),
			hiddenItemStrategy: HiddenItemStrategy.NoHide,
			toolbarOptions: { primaryGroup: () => true, useSeparatorsInPrimaryActions: true }
		}));
		// Publish toolbar menu changes after the command palette notification has finished.
		const updateMenuSoon = this._register(new RunOnceScheduler(() => this.updateMenu(), 0));
		this._register(Event.filter(MenuRegistry.onDidChangeMenu, event => event.has(MenuId.CommandPalette))(() => updateMenuSoon.schedule()));
		this.updateMenu();

		let zenMode = false;
		let visible = false;
		const updateVisibility = () => {
			const show = !zenMode && toolbar.getItemsLength() > 0;
			if (visible !== show) {
				visible = show;
				this.workbenchLayout.setPartHidden(!show, Parts.RV_PROJECT_TOOLBAR_PART);
			}
		};
		this._register(toolbar.onDidChangeMenuItems(updateVisibility));
		this._register(Event.once(this.workbenchLayout.onDidLayoutMainContainer)(updateVisibility));
		this._register(this.workbenchLayout.onDidChangeZenMode(active => {
			zenMode = active;
			updateVisibility();
		}));
		return parent;
	}

	private updateMenu(): void {
		const commands = toolbarActions.map(({ id }) => MenuRegistry.getCommand(`rvProject.${id}`));
		if (equals(this.commands, commands)) {
			return;
		}
		this.commands = commands;
		this.menuItems.clear();
		toolbarActions.forEach(({ group, when }, order) => {
			const command = commands[order];
			if (command) {
				this.menuItems.add(MenuRegistry.appendMenuItem(toolbarMenu, { command, group, when, order }));
			}
		});
	}

	toJSON(): object {
		return { type: Parts.RV_PROJECT_TOOLBAR_PART };
	}
}
