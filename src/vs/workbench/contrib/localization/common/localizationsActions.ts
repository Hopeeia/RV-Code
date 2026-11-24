/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize, localize2 } from '../../../../nls.js';
import { Language } from '../../../../base/common/platform.js';
import { IQuickInputService, IQuickPickSeparator } from '../../../../platform/quickinput/common/quickInput.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { Action2, MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { ILanguagePackItem, ILanguagePackService } from '../../../../platform/languagePacks/common/languagePacks.js';
import { ILocaleService } from '../../../services/localization/common/locale.js';
import { IExtensionsWorkbenchService } from '../../extensions/common/extensions.js';
import { IJSONEditingService } from '../../../services/configuration/common/jsonEditing.js';
import { IEnvironmentService } from '../../../../platform/environment/common/environment.js';
import { IDialogService } from '../../../../platform/dialogs/common/dialogs.js';
import { IHostService } from '../../../services/host/browser/host.js';
import { IProductService } from '../../../../platform/product/common/productService.js';

export const MenubarHelpLanguageMenu = new MenuId('MenubarHelpLanguageMenu');

MenuRegistry.appendMenuItem(MenuId.MenubarHelpMenu, {
	submenu: MenubarHelpLanguageMenu,
	title: localize('miHelpLanguage', "Language / 语言"),
	group: '1_welcome',
	order: 8
});

async function switchDisplayLanguage(accessor: ServicesAccessor, targetLocale: 'en' | 'zh-cn', label: string): Promise<void> {
	const current = Language.value().toLowerCase();
	if ((targetLocale === 'en' && (current === 'en' || current.startsWith('en-'))) ||
		(targetLocale === 'zh-cn' && current.startsWith('zh'))) {
		return;
	}
	const languagePackService = accessor.get(ILanguagePackService);
	const localeService = accessor.get(ILocaleService);

	const installed = await languagePackService.getInstalledLanguages();
	const installedMatch = installed.find(item => item.id?.toLowerCase() === targetLocale);
	if (installedMatch) {
		await localeService.setLocale(installedMatch);
		return;
	}

	const available = await languagePackService.getAvailableLanguages().catch(() => []);
	const availableMatch = available.find(item => item.id?.toLowerCase() === targetLocale && item.galleryExtension?.publisher.toLowerCase() === 'ms-ceintl');
	if (availableMatch) {
		await localeService.setLocale(availableMatch);
		return;
	}

	// Offline / no-marketplace fallback: persist locale in argv.json and restart.
	const dialogService = accessor.get(IDialogService);
	const productService = accessor.get(IProductService);
	const { confirmed } = await dialogService.confirm({
		message: localize('restartDisplayLanguageMessage1', "Restart {0} to switch to {1}?", productService.nameLong, label),
		detail: localize('restartDisplayLanguageDetail1', "To change the display language to {0}, {1} needs to restart.", label, productService.nameLong),
		primaryButton: localize({ key: 'restart', comment: ['&& denotes a mnemonic character'] }, "&&Restart"),
	});
	if (!confirmed) {
		return;
	}
	const jsonEditingService = accessor.get(IJSONEditingService);
	const environmentService = accessor.get(IEnvironmentService);
	const hostService = accessor.get(IHostService);
	await jsonEditingService.write(environmentService.argvResource, [{ path: ['locale'], value: targetLocale }], true);
	await hostService.restart();
}

const isChineseLocale = Language.value().toLowerCase().startsWith('zh');

export class SwitchLanguageEnglishAction extends Action2 {
	public static readonly ID = 'workbench.action.setLanguageEnglish';

	constructor() {
		super({
			id: SwitchLanguageEnglishAction.ID,
			title: { value: 'English', original: 'English' },
			toggled: isChineseLocale ? ContextKeyExpr.false() : ContextKeyExpr.true(),
			menu: {
				id: MenubarHelpLanguageMenu,
				group: '1_languages',
				order: 1
			}
		});
	}

	public async run(accessor: ServicesAccessor): Promise<void> {
		await switchDisplayLanguage(accessor, 'en', 'English');
	}
}

export class SwitchLanguageChineseAction extends Action2 {
	public static readonly ID = 'workbench.action.setLanguageChinese';

	constructor() {
		super({
			id: SwitchLanguageChineseAction.ID,
			title: { value: '中文 (简体)', original: '中文 (简体)' },
			toggled: isChineseLocale ? ContextKeyExpr.true() : ContextKeyExpr.false(),
			menu: {
				id: MenubarHelpLanguageMenu,
				group: '1_languages',
				order: 2
			}
		});
	}

	public async run(accessor: ServicesAccessor): Promise<void> {
		await switchDisplayLanguage(accessor, 'zh-cn', '中文 (简体)');
	}
}

export class ConfigureDisplayLanguageAction extends Action2 {
	public static readonly ID = 'workbench.action.configureLocale';

	constructor() {
		super({
			id: ConfigureDisplayLanguageAction.ID,
			title: localize2('configureLocale', "Configure Display Language"),
			menu: [
				{ id: MenuId.CommandPalette },
				{ id: MenubarHelpLanguageMenu, group: '2_more', order: 1 }
			],
			metadata: {
				description: localize2('configureLocaleDescription', "Changes the locale of VS Code based on installed language packs. Common languages include French, Chinese, Spanish, Japanese, German, Korean, and more.")
			}
		});
	}

	public async run(accessor: ServicesAccessor): Promise<void> {
		const languagePackService: ILanguagePackService = accessor.get(ILanguagePackService);
		const quickInputService: IQuickInputService = accessor.get(IQuickInputService);
		const localeService: ILocaleService = accessor.get(ILocaleService);
		const extensionWorkbenchService: IExtensionsWorkbenchService = accessor.get(IExtensionsWorkbenchService);

		const installedLanguages = await languagePackService.getInstalledLanguages();

		const disposables = new DisposableStore();
		const qp = disposables.add(quickInputService.createQuickPick<ILanguagePackItem>({ useSeparators: true }));
		qp.matchOnDescription = true;
		qp.placeholder = localize('chooseLocale', "Select Display Language");

		if (installedLanguages?.length) {
			const items: Array<ILanguagePackItem | IQuickPickSeparator> = [{ type: 'separator', label: localize('installed', "Installed") }];
			qp.items = items.concat(this.withMoreInfoButton(installedLanguages));
		}

		disposables.add(qp.onDidHide(() => {
			disposables.dispose();
		}));

		const installedSet = new Set<string>(installedLanguages?.map(language => language.id!) ?? []);
		languagePackService.getAvailableLanguages().then(availableLanguages => {
			const newLanguages = availableLanguages.filter(l => l.id && !installedSet.has(l.id));
			if (newLanguages.length) {
				qp.items = [
					...qp.items,
					{ type: 'separator', label: localize('available', "Available") },
					...this.withMoreInfoButton(newLanguages)
				];
			}
			qp.busy = false;
		});

		disposables.add(qp.onDidAccept(async () => {
			const selectedLanguage = qp.activeItems[0] as ILanguagePackItem | undefined;
			if (selectedLanguage) {
				qp.hide();
				await localeService.setLocale(selectedLanguage);
			}
		}));

		disposables.add(qp.onDidTriggerItemButton(async e => {
			qp.hide();
			if (e.item.extensionId) {
				await extensionWorkbenchService.open(e.item.extensionId);
			}
		}));

		qp.show();
		qp.busy = true;
	}

	private withMoreInfoButton(items: ILanguagePackItem[]): ILanguagePackItem[] {
		for (const item of items) {
			if (item.extensionId) {
				item.buttons = [{
					tooltip: localize('moreInfo', "More Info"),
					iconClass: 'codicon-info'
				}];
			}
		}
		return items;
	}
}

export class ClearDisplayLanguageAction extends Action2 {
	public static readonly ID = 'workbench.action.clearLocalePreference';
	public static readonly LABEL = localize2('clearDisplayLanguage', "Clear Display Language Preference");

	constructor() {
		super({
			id: ClearDisplayLanguageAction.ID,
			title: ClearDisplayLanguageAction.LABEL,
			menu: {
				id: MenuId.CommandPalette
			}
		});
	}

	public async run(accessor: ServicesAccessor): Promise<void> {
		const localeService: ILocaleService = accessor.get(ILocaleService);
		await localeService.clearLocalePreference();
	}
}
