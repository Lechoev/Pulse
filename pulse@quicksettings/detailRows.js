// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import St from 'gi://St';

export function paintLabel(label, color) {
    if (!label || !color)
        return;
    try {
        label.set_style(`color: ${color};`);
    } catch (_e) {
        // ignore
    }
}

export function paintIcon(icon, color) {
    if (!icon || !color)
        return;
    try {
        icon.set_style(`color: ${color};`);
    } catch (_e) {
        // ignore
    }
}

export function makeDivider(tone) {
    return new St.Widget({
        style_class: 'pulse-detail-divider',
        style: `background-color: ${tone.divider};`,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

export function makeSettingsRow({title, tone, onActivate}) {
    const row = new St.Button({
        style_class: 'pulse-detail-settings',
        style: 'background-color: transparent; border: none;',
        x_expand: true,
        can_focus: true,
        reactive: true,
    });
    const box = new St.BoxLayout({
        style_class: 'pulse-detail-settings-box',
        x_expand: true,
    });
    row.set_child(box);

    const gear = new St.Icon({
        icon_name: 'emblem-system-symbolic',
        icon_size: 16,
        style: `color: ${tone.icon};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    box.add_child(gear);

    const label = new St.Label({
        text: title || 'Settings',
        style_class: 'pulse-detail-settings-title',
        style: `color: ${tone.ink};`,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    box.add_child(label);

    const chevron = new St.Icon({
        icon_name: 'go-next-symbolic',
        icon_size: 14,
        style: `color: ${tone.muted};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    box.add_child(chevron);

    row.connect('clicked', () => onActivate?.());
    row.connect('notify::hover', () => {
        row.set_style(
            `background-color: ${row.hover ? tone.cardHover : 'transparent'};` +
            'border: none;');
    });
    return row;
}

export function makeDeviceCard({
    iconName = null,
    title = '',
    status = '',
    connected = false,
    actionLabel = null,
    busy = false,
    tone,
    onActivate = null,
    onAction = null,
}) {
    const fill = connected ? tone.cardOn : tone.card;
    const row = new St.Button({
        style_class: connected ? 'pulse-detail-card pulse-detail-card-on' : 'pulse-detail-card',
        style: `background-color: ${fill}; border: none;`,
        x_expand: true,
        can_focus: true,
        reactive: !busy,
    });
    const box = new St.BoxLayout({
        style_class: 'pulse-detail-card-box',
        x_expand: true,
    });
    row.set_child(box);

    const well = new St.Bin({
        style_class: 'pulse-detail-icon-well',
        style: `background-color: ${tone.well};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    if (iconName) {
        well.set_child(new St.Icon({
            icon_name: iconName,
            icon_size: 16,
            style: `color: ${tone.icon};`,
        }));
    }
    box.add_child(well);

    const textCol = new St.BoxLayout({
        style_class: 'pulse-detail-card-text',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    textCol.add_child(new St.Label({
        text: title || '',
        style_class: 'pulse-detail-card-title',
        style: `color: ${tone.ink};`,
    }));

    const statusRow = new St.BoxLayout({
        style_class: 'pulse-detail-status',
        y_align: Clutter.ActorAlign.CENTER,
    });
    if (connected) {
        statusRow.add_child(new St.Widget({
            style_class: 'pulse-detail-status-dot',
            style: `background-color: ${tone.statusOn};`,
            y_align: Clutter.ActorAlign.CENTER,
        }));
    }
    statusRow.add_child(new St.Label({
        text: status || '',
        style_class: connected
            ? 'pulse-detail-status-on'
            : 'pulse-detail-status-off',
        style: `color: ${connected ? tone.statusOn : tone.muted};`,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    textCol.add_child(statusRow);
    box.add_child(textCol);

    if (connected) {
        box.add_child(new St.Icon({
            icon_name: 'object-select-symbolic',
            icon_size: 16,
            style_class: 'pulse-detail-check',
            style: `color: ${tone.statusOn};`,
            y_align: Clutter.ActorAlign.CENTER,
        }));
    }

    if (actionLabel) {
        const pill = new St.Button({
            style_class: connected
                ? 'pulse-detail-pill pulse-detail-pill-on'
                : 'pulse-detail-pill',
            style:
                `background-color: ${connected ? tone.pillOn : tone.pill};` +
                `color: ${tone.ink};`,
            label: busy ? '…' : actionLabel,
            can_focus: true,
            reactive: !busy,
            y_align: Clutter.ActorAlign.CENTER,
        });
        pill.connect('clicked', () => {
            if (!busy)
                onAction?.();
        });
        box.add_child(pill);
    }

    row.connect('clicked', () => {
        if (!busy)
            onActivate?.();
    });
    row.connect('notify::hover', () => {
        const idle = connected ? tone.cardOn : tone.card;
        row.set_style(
            `background-color: ${row.hover ? tone.cardHover : idle};` +
            'border: none;');
    });
    return row;
}
