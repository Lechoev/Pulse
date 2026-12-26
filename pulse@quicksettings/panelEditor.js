// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {COLORABLE_TILES} from './tileColors.js';
import {setStyleClass} from './utils.js';

export {setStyleClass};

export const EDITOR_NAV_WIDTH = 220;
export const EDITOR_SECTIONS = [
    {id: 'settings', title: 'Settings', iconName: 'emblem-system-symbolic', keywords: ['size', 'radius', 'panel', 'corners', 'opacity', 'blur', 'preset', 'sound', 'brightness', 'contrast', 'media', 'album', 'art']},
    {id: 'buttons', title: 'Buttons', iconName: 'view-app-grid-symbolic', keywords: ['widget', 'tile', 'module', 'add', 'remove']},
    {id: 'colors', title: 'Colors', iconName: 'applications-graphics-symbolic', keywords: ['color', 'colour', 'paint', 'wifi', 'fill', 'active', 'panel', 'control', 'center']},
];
export const SIZE_PRESETS = [
    {id: 'compact', label: 'Compact', value: 0.4},
    {id: 'default', label: 'Default', value: 1},
];
export const GLASS_PRESETS = [
    {id: 'clear', label: 'Clear', opacity: 0.34, blur: 0.72},
    {id: 'frosted', label: 'Frosted', opacity: 0.88, blur: 0.55},
    {id: 'solid', label: 'Solid', opacity: 1, blur: 0.18},
];
export const SIDEBAR_CATEGORIES = [
    {id: 'connectivity', title: 'Connectivity', ids: ['wifi', 'bluetooth', 'airplane', 'vpn']},
    {id: 'display', title: 'Display', ids: ['brightness', 'night-light', 'dark-mode']},
    {id: 'sound', title: 'Sound', ids: ['volume', 'media']},
    {id: 'clock', title: 'Clock', ids: ['clocks', 'timer', 'stopwatch']},
    {id: 'system', title: 'System', ids: ['power', 'keyboard', 'do-not-disturb', 'settings', 'screenshot', 'screen-record', 'lock']},
    {id: 'apps', title: 'Apps', ids: ['calculator']},
];

export function makeScrollView(styleClass, {showVScrollbar = false} = {}) {
    const scroll = new St.ScrollView({
        style_class: styleClass,
        // Overlay keeps the scrollbar from changing the content width when
        // it appears or disappears.
        overlay_scrollbars: true,
        x_expand: true,
        y_expand: false,
    });
    try {
        // The tile grid never shows a scrollbar. The edit catalog does, so
        // widgets that can still be added stay reachable.
        scroll.vscrollbar_policy = showVScrollbar
            ? St.PolicyType.AUTOMATIC
            : St.PolicyType.NEVER;
        scroll.hscrollbar_policy = St.PolicyType.NEVER;
    } catch (_e) {
        // Older St builds expose policies only via style.
    }
    return scroll;
}

export function setScrollChild(scroll, child) {
    try {
        if (typeof scroll.set_child === 'function')
            scroll.set_child(child);
        else
            scroll.child = child;
    } catch (e) {
        console.error(`Pulse: St.ScrollView child must implement StScrollable: ${e}`);
    }
}

export function catalogRowState(row, canAdd) {
    if (!row.available) {
        return {
            action: 'No app',
            reactive: false,
            extraClass: 'pulse-sidebar-item-missing',
        };
    }
    if (row.placement === 'hidden') {
        if (canAdd) {
            return {
                action: 'Add',
                reactive: true,
                extraClass: null,
            };
        }
        return {
            action: 'Full',
            reactive: false,
            extraClass: 'pulse-sidebar-item-full',
        };
    }
    if (row.placement === 'grouped') {
        return {
            action: 'Grouped',
            reactive: false,
            extraClass: null,
        };
    }
    return {
        action: 'Remove',
        reactive: true,
        extraClass: null,
    };
}

export function sectionMatchesQuery(panel, section, query) {
    if (!query)
        return true;
    if (section.title.toLowerCase().includes(query) || section.id.includes(query))
        return true;
    if (section.keywords.some(word => word.includes(query) || query.includes(word)))
        return true;
    if (section.id === 'colors') {
        return COLORABLE_TILES.some(tile =>
            tile.title.toLowerCase().includes(query) || tile.id.includes(query));
    }
    if (section.id !== 'buttons')
        return false;
    for (const def of panel._registry.list()) {
        const title = (def.title || def.id).toLowerCase();
        if (title.includes(query) || def.id.includes(query))
            return true;
    }
    return false;
}

function makeEditorSectionButton(panel, section) {
    const button = new St.Button({
        style_class: 'pulse-editor-section',
        can_focus: true,
        reactive: true,
        x_expand: true,
    });
    const box = new St.BoxLayout({
        style_class: 'pulse-editor-section-box',
        x_expand: true,
    });
    box.add_child(new St.Icon({
        icon_name: section.iconName,
        icon_size: 16,
        style_class: 'pulse-editor-section-icon',
    }));
    box.add_child(new St.Label({
        text: section.title,
        style_class: 'pulse-editor-section-title',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    button.set_child(box);
    button.connect('clicked', () => panel._selectEditorSection(section.id));
    return button;
}

function makeSliderRow(label, slider) {
    const row = new St.BoxLayout({
        style_class: 'pulse-size-row',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    row.add_child(new St.Label({
        text: label,
        style_class: 'pulse-size-label',
    }));
    slider.add_style_class_name('pulse-size-slider');
    slider.x_expand = true;
    row.add_child(slider);
    return row;
}

function makePresetRow(presets, onPick) {
    const row = new St.BoxLayout({
        style_class: 'pulse-editor-presets',
        x_expand: true,
    });
    for (const preset of presets) {
        const button = new St.Button({
            style_class: 'pulse-theme-button pulse-editor-preset',
            label: preset.label,
            can_focus: true,
            reactive: true,
            x_expand: true,
        });
        button.connect('clicked', () => onPick(preset));
        row.add_child(button);
    }
    return row;
}

export function buildSettingsPage(panel) {
    const page = new St.BoxLayout({
        style_class: 'pulse-editor-page',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });

    panel._sizeSlider = new Slider(panel._tileScale);
    panel._sizeSlider.connect('notify::value', () => {
        if (panel._updatingSizeSlider)
            return;
        panel._applyTileScale(panel._sizeSlider.value, {persist: true});
    });
    page.add_child(makeSliderRow('Size', panel._sizeSlider));
    page.add_child(makePresetRow(SIZE_PRESETS, preset => {
        panel._applyTileScale(preset.value, {persist: true});
    }));

    panel._radiusSlider = new Slider(panel._tileRadius);
    panel._radiusSlider.connect('notify::value', () => {
        if (panel._updatingRadiusSlider)
            return;
        panel._applyTileRadius(panel._radiusSlider.value, {persist: true});
    });
    page.add_child(makeSliderRow('Tile radius', panel._radiusSlider));

    panel._panelRadiusSlider = new Slider(panel._panelRadius);
    panel._panelRadiusSlider.connect('notify::value', () => {
        if (panel._updatingPanelRadiusSlider)
            return;
        panel._applyPanelRadius(panel._panelRadiusSlider.value, {persist: true});
    });
    page.add_child(makeSliderRow('Panel radius', panel._panelRadiusSlider));

    panel._opacitySlider = new Slider(panel._panelOpacity);
    panel._opacitySlider.connect('notify::value', () => {
        if (panel._updatingOpacitySlider)
            return;
        panel._applyPanelOpacity(panel._opacitySlider.value, {persist: true});
    });
    page.add_child(makeSliderRow('Opacity', panel._opacitySlider));

    panel._blurSlider = new Slider(panel._panelBlur);
    panel._blurSlider.connect('notify::value', () => {
        if (panel._updatingBlurSlider)
            return;
        panel._applyPanelBlur(panel._blurSlider.value, {persist: true});
    });
    page.add_child(makeSliderRow('Blur', panel._blurSlider));
    page.add_child(makePresetRow(GLASS_PRESETS, preset => {
        panel._applyPanelOpacity(preset.opacity, {persist: true});
        panel._applyPanelBlur(preset.blur, {persist: true});
    }));

    panel._autoScrimButton = new St.Button({
        style_class: 'pulse-theme-button',
        label: 'Auto contrast: On',
        can_focus: true,
        reactive: true,
        x_expand: true,
    });
    panel._autoScrimButton.connect('clicked', () => {
        panel._applyAutoScrim(!panel._autoScrim, {persist: true});
    });
    panel._syncAutoScrimButton();
    page.add_child(panel._autoScrimButton);

    panel._mediaArtColorButton = new St.Button({
        style_class: 'pulse-theme-button',
        label: 'Media color: On',
        can_focus: true,
        reactive: true,
        x_expand: true,
    });
    panel._mediaArtColorButton.connect('clicked', () => {
        panel._applyMediaArtColor(!panel._mediaArtColor, {persist: true});
    });
    panel._syncMediaArtColorButton();
    page.add_child(panel._mediaArtColorButton);

    panel._volumeOrientButton = panel._makeOrientSidebarButton('volume', 'Sound');
    panel._brightnessOrientButton = panel._makeOrientSidebarButton('brightness', 'Brightness');
    page.add_child(panel._volumeOrientButton);
    page.add_child(panel._brightnessOrientButton);
    panel._syncOrientSidebarButtons();
    return page;
}

export function buildButtonsPage(panel) {
    const page = new St.BoxLayout({
        style_class: 'pulse-editor-page',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    panel._sidebarList = new St.BoxLayout({
        style_class: 'pulse-sidebar-list',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: false,
    });
    page.add_child(panel._sidebarList);
    return page;
}

export function buildEditorSidebar(panel) {
    const sidebar = new St.BoxLayout({
        style_class: 'pulse-sidebar',
        orientation: Clutter.Orientation.HORIZONTAL,
        visible: false,
        x_expand: true,
        y_expand: true,
    });

    panel._editorNav = new St.BoxLayout({
        style_class: 'pulse-editor-nav',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: false,
        y_expand: true,
    });
    panel._editorNav.set_style(`width: ${EDITOR_NAV_WIDTH}px;`);
    sidebar.add_child(panel._editorNav);

    panel._search = new St.Entry({
        style_class: 'pulse-sidebar-search',
        hint_text: 'Search',
        can_focus: true,
        track_hover: true,
        x_expand: true,
    });
    panel._editorNav.add_child(panel._search);

    panel._sectionList = new St.BoxLayout({
        style_class: 'pulse-editor-sections',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    panel._editorNav.add_child(panel._sectionList);

    panel._sectionButtons = new Map();
    for (const section of EDITOR_SECTIONS) {
        const button = makeEditorSectionButton(panel, section);
        panel._sectionButtons.set(section.id, button);
        panel._sectionList.add_child(button);
    }

    const onSearch = () => {
        panel._searchQuery = panel._search.get_text()?.trim().toLowerCase() ?? '';
        panel._syncEditorNav();
        panel._rebuildSidebar();
    };
    try {
        panel._search.clutter_text.connect('text-changed', onSearch);
    } catch (_e) {
        panel._search.get_clutter_text?.()?.connect('text-changed', onSearch);
    }

    const content = new St.BoxLayout({
        style_class: 'pulse-editor-content',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    sidebar.add_child(content);

    const header = new St.BoxLayout({
        style_class: 'pulse-editor-header',
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
    });
    content.add_child(header);

    panel._editorTitle = new St.Label({
        text: 'Settings',
        style_class: 'pulse-sidebar-heading',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    header.add_child(panel._editorTitle);

    panel._editorActions = new St.BoxLayout({
        style_class: 'pulse-editor-actions',
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: false,
        y_align: Clutter.ActorAlign.CENTER,
        reactive: false,
        opacity: 0,
    });
    panel._editorCancelButton = new St.Button({
        style_class: 'pulse-editor-cancel',
        label: 'Cancel',
        can_focus: true,
        reactive: true,
    });
    panel._editorCancelButton.set_style(
        'height: 22px; min-height: 22px; padding: 0 8px;');
    panel._editorCancelButton.connect('clicked', () => panel._revertEditChanges());
    panel._editorDoneButton = new St.Button({
        style_class: 'pulse-editor-done',
        label: 'Done',
        can_focus: true,
        reactive: true,
    });
    panel._editorDoneButton.set_style(
        'height: 22px; min-height: 22px; padding: 0 8px;');
    panel._editorDoneButton.connect('clicked', () => panel.setEditMode(false));
    panel._editorActions.add_child(panel._editorCancelButton);
    panel._editorActions.add_child(panel._editorDoneButton);
    header.add_child(panel._editorActions);

    panel._editorScroll = makeScrollView('pulse-sidebar-scroll', {showVScrollbar: true});
    panel._editorScroll.x_expand = true;
    panel._editorScroll.y_expand = true;
    content.add_child(panel._editorScroll);

    panel._editorPages = new Map();
    panel._editorStack = new St.BoxLayout({
        style_class: 'pulse-editor-stack',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: false,
    });
    setScrollChild(panel._editorScroll, panel._editorStack);

    panel._editorPages.set('settings', panel._buildSettingsPage());
    panel._editorPages.set('buttons', panel._buildButtonsPage());
    panel._editorPages.set('colors', panel._buildColorsPage());
    for (const page of panel._editorPages.values())
        panel._editorStack.add_child(page);

    panel._selectEditorSection('settings');
    return sidebar;
}

export function rebuildButtonsCatalog(panel) {
    panel._syncEditorNavButtonsOnly();
    if (!panel._sidebarList)
        return;
    panel._sidebarList.destroy_all_children();
    if (!panel._editMode)
        return;

    const query = panel._searchQuery;
    const sections = [];
    for (const category of SIDEBAR_CATEGORIES) {
        const rows = [];
        for (const id of category.ids) {
            const def = panel._registry.get(id);
            if (!def)
                continue;
            const title = def.title || id;
            if (query && !title.toLowerCase().includes(query) && !id.includes(query))
                continue;
            rows.push({
                def,
                title,
                placement: panel._tilePlacement(id),
                available: panel._entryIsAvailable({id}),
            });
        }
        if (rows.length === 0)
            continue;
        sections.push({category, rows});
    }

    for (let index = 0; index < sections.length; index++) {
        const {category, rows} = sections[index];
        panel._sidebarList.add_child(new St.Label({
            text: category.title,
            style_class: 'pulse-sidebar-category',
        }));

        for (const row of rows) {
            const canAdd = row.available &&
                (row.placement !== 'hidden' || panel._canAddTile(row.def.id));
            const state = catalogRowState(row, canAdd);
            const item = new St.Button({
                style_class: `pulse-sidebar-item pulse-sidebar-item-${row.placement}`,
                reactive: state.reactive,
                can_focus: state.reactive,
                x_expand: true,
            });
            const box = new St.BoxLayout({
                style_class: 'pulse-sidebar-item-box',
                x_expand: true,
            });
            box.add_child(new St.Icon({
                icon_name: row.def.iconName || 'application-x-addon-symbolic',
                icon_size: 20,
                style_class: 'pulse-sidebar-item-icon',
            }));
            box.add_child(new St.Label({
                text: row.title,
                style_class: 'pulse-sidebar-item-title',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            if (state.extraClass)
                item.add_style_class_name(state.extraClass);
            box.add_child(new St.Label({
                text: state.action,
                style_class: 'pulse-sidebar-item-action',
                y_align: Clutter.ActorAlign.CENTER,
            }));
            item.set_child(box);
            if (row.available && row.placement === 'hidden' && canAdd) {
                item.connect('clicked', () => {
                    if (!panel._canAddTile(row.def.id))
                        return;
                    panel._revealTileId = row.def.id;
                    panel._store.updateEntry(row.def.id, {hidden: false});
                });
            } else if (row.available && row.placement === 'visible') {
                item.connect('clicked', () => {
                    panel._store.updateEntry(row.def.id, {hidden: true});
                });
            }
            panel._sidebarList.add_child(item);
        }

        if (index < sections.length - 1) {
            panel._sidebarList.add_child(new St.Widget({
                style_class: 'pulse-sidebar-rule',
                x_expand: true,
            }));
        }
    }
}
