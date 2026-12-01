// Settings that are written once, as Obsidian 1.13 setting definitions, and
// work on older versions too.
//
// From 1.13, Obsidian renders a settings tab from getSettingDefinitions()
// and indexes it for the settings search. Before 1.13 it calls display()
// instead, which hands the same definitions to renderDefinitions() below.
// Only the parts of the API this plugin uses are handled: groups and lists,
// rows drawn by a `render` callback, and plain text rows.

import { Setting } from 'obsidian';
import type { SettingDefinitionItem, SettingGroup } from 'obsidian';

function isVisible(visible: boolean | (() => boolean) | undefined): boolean {
	return typeof visible === 'function' ? visible() : visible !== false;
}

export function renderDefinitions(containerEl: HTMLElement, items: SettingDefinitionItem[]): void {
	for (const item of items) {
		if (!isVisible(item.visible)) continue;
		if ('type' in item && (item.type === 'group' || item.type === 'list')) {
			if (item.heading) new Setting(containerEl).setName(item.heading).setHeading();
			const children = item.items ?? [];
			children.forEach((child, index) => {
				if (!isVisible(child.visible) || !('name' in child)) return;
				const setting = new Setting(containerEl);
				if (child.name) setting.setName(child.name);
				if (child.desc) setting.setDesc(child.desc);
				// A row without a render callback is a note: just its name and text.
				if ('render' in child && child.render) child.render(setting, undefined as unknown as SettingGroup);
				if (item.type === 'list' && 'onDelete' in item && item.onDelete) {
					const onDelete = item.onDelete;
					setting.addExtraButton((button) =>
						button.setIcon('trash-2').setTooltip('Remove').onClick(() => onDelete(index))
					);
				}
			});
			if (item.type === 'list' && children.length === 0 && 'emptyState' in item && item.emptyState) {
				new Setting(containerEl).setDesc(item.emptyState);
			}
			if (item.type === 'list' && 'addItem' in item && item.addItem) {
				const add = item.addItem;
				new Setting(containerEl).addButton((button) =>
					button.setButtonText(add.name).onClick(() => add.action(button.buttonEl))
				);
			}
			continue;
		}
		if ('render' in item && item.render) {
			const setting = new Setting(containerEl);
			setting.setName(item.name);
			if (item.desc) setting.setDesc(item.desc);
			item.render(setting, undefined as unknown as SettingGroup);
		}
	}
}
