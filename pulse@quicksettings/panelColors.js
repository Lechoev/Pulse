// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {PulseColorPicker} from './colorWheel.js';
import {setStyleClass} from './panelEditor.js';

export function buildColorsPage(panel) {
    const page = new St.BoxLayout({
        style_class: 'pulse-editor-page',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });

    const modeRow = new St.BoxLayout({
        style_class: 'pulse-color-mode-row',
        x_expand: true,
    });
    panel._colorOnButton = new St.Button({
        style_class: 'pulse-theme-button pulse-color-mode',
        label: 'On',
        can_focus: true,
        reactive: true,
        x_expand: true,
    });
    panel._colorOffButton = new St.Button({
        style_class: 'pulse-theme-button pulse-color-mode',
        label: 'Off',
        can_focus: true,
        reactive: true,
        x_expand: true,
    });
    panel._colorPanelButton = new St.Button({
        style_class: 'pulse-theme-button pulse-color-mode',
        label: 'Control Center',
        can_focus: true,
        reactive: true,
        x_expand: true,
    });
    panel._colorOnButton.connect('clicked', () => panel._setColorMode('on'));
    panel._colorOffButton.connect('clicked', () => panel._setColorMode('off'));
    panel._colorPanelButton.connect('clicked', () => panel._setColorMode('panel'));
    modeRow.add_child(panel._colorOnButton);
    modeRow.add_child(panel._colorOffButton);
    modeRow.add_child(panel._colorPanelButton);
    page.add_child(modeRow);

    const swatchHead = new St.BoxLayout({
        style_class: 'pulse-color-swatch-head',
        x_expand: true,
    });
    panel._colorSwatches = new St.BoxLayout({
        style_class: 'pulse-color-swatches',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    swatchHead.add_child(panel._colorSwatches);

    panel._colorActions = new St.BoxLayout({
        style_class: 'pulse-color-actions',
        x_expand: false,
        y_align: Clutter.ActorAlign.START,
        x_align: Clutter.ActorAlign.END,
    });
    panel._colorDeleteButton = new St.Button({
        style_class: 'pulse-color-save',
        label: 'Delete',
        can_focus: true,
        reactive: true,
        x_expand: false,
        visible: false,
    });
    panel._colorDeleteButton.connect('clicked', () => panel._deleteSelectedColor());
    panel._colorActions.add_child(panel._colorDeleteButton);
    panel._colorSaveButton = new St.Button({
        style_class: 'pulse-color-save',
        label: 'Save',
        can_focus: true,
        reactive: true,
        x_expand: false,
        visible: false,
    });
    panel._colorSaveButton.connect('clicked', () => panel._saveCurrentColor());
    panel._colorActions.add_child(panel._colorSaveButton);
    swatchHead.add_child(panel._colorActions);
    page.add_child(swatchHead);

    panel._colorPicker = new PulseColorPicker();
    panel._colorPicker.connect('color-changed', (_picker, hex) => {
        if (panel._updatingColorControls)
            return;
        panel._applyPickerColor(hex, {fromSliders: true});
    });
    page.add_child(panel._colorPicker);

    panel._colorDefaultButton = new St.Button({
        style_class: 'pulse-color-save pulse-color-default',
        label: 'Default',
        can_focus: true,
        reactive: true,
        x_expand: false,
        x_align: Clutter.ActorAlign.END,
        visible: false,
    });
    panel._colorDefaultButton.connect('clicked', () => panel._restoreDefaultOffColor());
    panel._colorPicker.sideBox.insert_child_at_index(panel._colorDefaultButton, 0);

    panel._colorAllButton = new St.Button({
        style_class: 'pulse-color-save pulse-color-all',
        label: 'One color for all',
        can_focus: true,
        reactive: true,
        x_expand: false,
        x_align: Clutter.ActorAlign.END,
    });
    panel._colorAllButton.connect('clicked', () => {
        panel._colorTarget = panel._colorTarget === '*' ? null : '*';
        panel._syncColorsPage();
        panel._syncColorTargetChrome();
    });
    panel._colorPicker.sideBox.insert_child_at_index(panel._colorAllButton, 1);

    panel._syncColorsPage();
    return page;
}

export function makeColorSwatch(panel, item) {
    if (item.kind === 'add') {
        const selected = panel._paletteKind === 'new';
        const button = new St.Button({
            style_class: 'pulse-color-swatch pulse-color-add',
            can_focus: true,
            reactive: true,
            x_expand: false,
            y_expand: false,
        });
        const label = new St.Label({
            text: '+',
            style_class: 'pulse-color-add-label',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
        });
        button.set_child(label);
        button.set_size(28, 28);
        button.set_style(
            'padding: 0; margin: 0;' +
            (selected ? ' box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.95);' : ''));
        button.connect('clicked', () => panel._beginNewColor());
        return button;
    }

    const selected = panel._paletteKind === item.kind && panel._paletteIndex === item.index;
    const button = new St.Button({
        style_class: 'pulse-color-swatch',
        can_focus: true,
        reactive: true,
        x_expand: false,
        y_expand: false,
    });
    button.set_size(28, 28);
    button.set_style(
        `background-color: ${item.hex};` +
        (selected ? ' box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.95);' : ''));
    button.connect('clicked', () => {
        panel._paletteKind = item.kind;
        panel._paletteIndex = item.index;
        panel._applyPickerColor(item.hex);
    });
    return button;
}

export function syncColorModeButtons(panel) {
    setStyleClass(
        panel._colorOnButton,
        'pulse-color-all-active',
        !panel._colorOffMode && !panel._colorPanelMode);
    setStyleClass(panel._colorOffButton, 'pulse-color-all-active', panel._colorOffMode);
    setStyleClass(panel._colorPanelButton, 'pulse-color-all-active', panel._colorPanelMode);
    if (panel._colorAllButton) {
        panel._colorAllButton.visible = !panel._colorPanelMode;
        setStyleClass(panel._colorAllButton, 'pulse-color-all-active', panel._colorTarget === '*');
    }
    if (panel._colorDefaultButton) {
        panel._colorDefaultButton.visible = panel._colorOffMode || panel._colorPanelMode;
        panel._colorDefaultButton.reactive = panel._colorPanelMode || !!panel._colorTarget;
    }
}
