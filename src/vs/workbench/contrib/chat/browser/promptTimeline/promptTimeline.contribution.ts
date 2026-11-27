/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize, localize2 } from '../../../../../nls.js';
import { Action2, MenuId, MenuRegistry, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IConfigurationRegistry, Extensions as ConfigurationExtensions } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { ContextKeyExpr } from '../../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { ChatViewId } from '../chat.js';
import { CHAT_CATEGORY } from '../actions/chatActions.js';
import { ChatContextKeys } from '../../common/actions/chatContextKeys.js';
import { ChatWidget } from '../widget/chatWidget.js';
import { CHAT_TIMELINE_DISPLAY_SETTING, PROMPT_TIMELINE_DISPLAY_SETTING, PROMPT_TIMELINE_RAIL_STYLES, PROMPT_TIMELINE_STICKY_SCROLL_SETTING, PromptTimelineRailStyle } from '../../common/promptTimeline.js';
import { PromptTimelineWidgetContrib } from './promptTimelineWidgetContrib.js';

const configurationRegistry = Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration);

configurationRegistry.registerConfiguration({
	id: 'chat',
	properties: {
		[PROMPT_TIMELINE_STICKY_SCROLL_SETTING]: {
			type: 'boolean',
			default: true,
			description: localize('chat.stickyScroll.enabled', "Controls whether the current prompt is pinned to the top of the chat transcript while scrolling."),
			experiment: { mode: 'startup' },
		},
		[CHAT_TIMELINE_DISPLAY_SETTING]: {
			type: 'string',
			enum: [...PROMPT_TIMELINE_RAIL_STYLES],
			enumItemLabels: [
				localize('chat.timeline.display.label.off', "Off"),
				localize('chat.timeline.display.label.ruler', "Overview Ruler (Right)"),
				localize('chat.timeline.display.label.gutter', "Gutter Rail (Left)"),
			],
			enumDescriptions: [
				localize('chat.timeline.display.off', "Do not show the prompt timeline."),
				localize('chat.timeline.display.ruler', "Show an overview ruler beside the transcript scrollbar that fans into prompt pills on engagement."),
				localize('chat.timeline.display.gutter', "Show a minimal handle in the transcript's left gutter that opens a list of prompts on hover."),
			],
			default: 'gutter',
			description: localize('chat.timeline.display', "Controls how the prompt timeline is displayed next to the chat transcript."),
		},
	},
});

const ChatTimelineDisplaySubmenu = MenuId.for('ChatTimelineDisplaySubmenu');

MenuRegistry.appendMenuItem(MenuId.ViewTitle, {
	submenu: ChatTimelineDisplaySubmenu,
	title: localize('chat.timeline.menu', "Timeline"),
	group: '3_timeline',
	order: 1,
	when: ContextKeyExpr.and(ChatContextKeys.enabled, ContextKeyExpr.equals('view', ChatViewId)),
});

MenuRegistry.appendMenuItem(MenuId.ChatTitleBarMenu, {
	submenu: ChatTimelineDisplaySubmenu,
	title: localize('chat.timeline.menu', "Timeline"),
	group: 'c_sessions',
	order: 2,
	when: ChatContextKeys.enabled,
});

const timelineMenuItems: ReadonlyArray<{ readonly style: PromptTimelineRailStyle; readonly id: string; readonly title: ReturnType<typeof localize2>; readonly order: number }> = [
	{
		style: 'gutter',
		id: 'workbench.action.chat.timeline.gutter',
		title: localize2('chat.timeline.setGutter', "Left Gutter Timeline"),
		order: 1,
	},
	{
		style: 'ruler',
		id: 'workbench.action.chat.timeline.ruler',
		title: localize2('chat.timeline.setRuler', "Right Overview Ruler Timeline"),
		order: 2,
	},
	{
		style: 'off',
		id: 'workbench.action.chat.timeline.off',
		title: localize2('chat.timeline.setOff', "Hide Timeline"),
		order: 3,
	},
];

for (const item of timelineMenuItems) {
	registerAction2(class extends Action2 {
		constructor() {
			super({
				id: item.id,
				title: item.title,
				category: CHAT_CATEGORY,
				f1: true,
				toggled: ContextKeyExpr.equals(`config.${CHAT_TIMELINE_DISPLAY_SETTING}`, item.style),
				menu: [{
					id: ChatTimelineDisplaySubmenu,
					group: '1_mode',
					order: item.order,
				}],
			});
		}

		override async run(accessor: ServicesAccessor): Promise<void> {
			const configService = accessor.get(IConfigurationService);
			await configService.updateValue(CHAT_TIMELINE_DISPLAY_SETTING, item.style);
		}
	});
}

configurationRegistry.registerConfiguration({
	id: 'sessions',
	properties: {
		[PROMPT_TIMELINE_DISPLAY_SETTING]: {
			type: 'string',
			enum: [...PROMPT_TIMELINE_RAIL_STYLES],
			enumDescriptions: [
				localize('sessions.chatTimeline.display.off', "Do not show the prompt timeline."),
				localize('sessions.chatTimeline.display.ruler', "Show an overview ruler beside the transcript scrollbar that fans into prompt pills on engagement."),
				localize('sessions.chatTimeline.display.gutter', "Show a minimal handle in the transcript's left gutter that opens a list of prompts on hover."),
			],
			default: 'gutter',
			description: localize('sessions.chatTimeline.display', "Controls how the prompt timeline is displayed next to the chat transcript in the Agents window."),
			tags: ['experimental'],
			experiment: { mode: 'startup' },
		},
	},
});

ChatWidget.CONTRIBS.push(PromptTimelineWidgetContrib);
