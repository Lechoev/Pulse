// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export function getQuickSettings() {
    return Main.panel.statusArea?.quickSettings ?? null;
}

export function openSettingsPanel(desktopFile) {
    const app = Shell.AppSystem.get_default().lookup_app(desktopFile);
    if (!app) {
        console.warn(`Pulse: settings panel ${desktopFile} could not be loaded`);
        return;
    }

    Main.overview.hide();
    Main.panel.closeQuickSettings();
    app.activate();
}

export function openControlCenter() {
    const appSystem = Shell.AppSystem.get_default();
    const app = appSystem.lookup_app('org.gnome.Settings.desktop') ??
        appSystem.lookup_app('gnome-control-center.desktop');
    if (!app) {
        console.warn('Pulse: GNOME Settings not found');
        return;
    }

    Main.overview.hide();
    Main.panel.closeQuickSettings();
    app.activate();
}

export function firstQuickItem(indicator) {
    return indicator?.quickSettingsItems?.[0] ?? null;
}

export function findNetworkToggle(kind) {
    const network = getQuickSettings()?._network;
    if (!network)
        return null;

    if (kind === 'wifi' && network._wirelessToggle)
        return network._wirelessToggle;
    if (kind === 'vpn' && network._vpnToggle)
        return network._vpnToggle;

    const items = network.quickSettingsItems ?? [];
    if (kind === 'wifi') {
        return items.find(item => {
            const icon = String(item.icon_name ?? item.iconName ?? '');
            return icon.includes('network-wireless') || icon.includes('wifi');
        }) ?? null;
    }
    if (kind === 'vpn') {
        return items.find(item => {
            const icon = String(item.icon_name ?? item.iconName ?? '');
            const title = String(item.title ?? '').toLowerCase();
            return icon.includes('network-vpn') || title.includes('vpn');
        }) ?? null;
    }
    return null;
}

export function bindToggleSignals(toggle, callback) {
    if (!toggle || !callback)
        return [];

    const ids = [];
    for (const signal of [
        'notify::checked',
        'notify::title',
        'notify::subtitle',
        'notify::icon-name',
        'notify::visible',
        'notify::reactive',
    ]) {
        try {
            ids.push(toggle.connect(signal, callback));
        } catch (_e) {
            // Some stock items omit individual properties.
        }
    }
    return ids;
}

export function disconnectIds(object, ids) {
    if (!object || !ids)
        return;
    for (const id of ids) {
        try {
            object.disconnect(id);
        } catch (_e) {
            // Actor may already be destroyed.
        }
    }
}

export function setStyleClass(actor, name, active) {
    if (!actor)
        return;
    if (active)
        actor.add_style_class_name(name);
    else
        actor.remove_style_class_name(name);
}

export function disconnectSignal(object, id) {
    if (!object || !id)
        return 0;
    try {
        object.disconnect(id);
    } catch (_e) {
        // Actor may already be destroyed.
    }
    return 0;
}

export function themedIcon(name) {
    return Gio.ThemedIcon.new(name);
}
