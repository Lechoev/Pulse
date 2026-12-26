// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {paintIcon, paintLabel} from './detailRows.js';

function styleClass(actor) {
    return String(actor?.style_class ?? '');
}

function childrenOf(actor) {
    try {
        return actor?.get_children?.() ?? [];
    } catch (_e) {
        return [];
    }
}

function labelText(actor) {
    if (!actor)
        return '';
    if (typeof actor.text === 'string')
        return actor.text;
    try {
        return actor.label?.text ?? '';
    } catch (_e) {
        return '';
    }
}

export function menuItems(menu) {
    try {
        return menu?._getMenuItems?.() ?? [];
    } catch (_e) {
        return [];
    }
}

function allMenuItems(menu) {
    const out = [];
    const walk = item => {
        if (!item || out.includes(item))
            return;
        out.push(item);
        let nested = [];
        try {
            nested = item._getMenuItems?.() ?? [];
        } catch (_e) {
            nested = [];
        }
        for (const child of nested)
            walk(child);
    };
    for (const item of menuItems(menu))
        walk(item);
    return out;
}

export function isSeparatorItem(item) {
    const style = styleClass(item) + styleClass(item?.actor);
    return style.includes('popup-separator-menu-item');
}

export function isSettingsItem(item, items = []) {
    if (!item || isSeparatorItem(item))
        return false;
    const text = labelText(item).toLowerCase();
    if (text.includes('settings') || text.includes('настрой') ||
        text.includes('all networks') || text.includes('все сети'))
        return true;
    const index = items.indexOf(item);
    if (index < 0)
        return false;
    return items.slice(0, index).some(entry => isSeparatorItem(entry));
}

export function settingsTitle(menu, fallback = 'Settings') {
    const items = menuItems(menu);
    for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (isSeparatorItem(item))
            continue;
        if (isSettingsItem(item, items))
            return labelText(item) || fallback;
    }
    return fallback;
}

function deviceState(item) {
    const device = item?._device;
    if (device && typeof device.connected === 'boolean') {
        return {
            connected: !!device.connected,
            status: device.connected ? 'Connected' : 'Not connected',
            action: device.connected ? 'Disconnect' : 'Connect',
            watch: device,
            signal: 'notify::connected',
        };
    }

    const network = item?._network;
    if (network && typeof network.is_active === 'boolean') {
        return {
            connected: !!network.is_active,
            status: network.is_active ? 'Connected' : 'Not connected',
            action: network.is_active ? 'Disconnect' : 'Connect',
            watch: network,
            signal: 'notify::is-active',
        };
    }

    if (typeof item?.is_active === 'boolean' || item?._activeConnection !== undefined) {
        const connected = !!item.is_active;
        return {
            connected,
            status: connected ? 'Connected' : 'Not connected',
            action: connected ? 'Disconnect' : 'Connect',
            watch: item,
            signal: 'notify::is-active',
        };
    }

    const checked = !!(item?._ornamentChecked || item?.state);
    if (item?._icon && checked) {
        return {
            connected: true,
            status: 'Selected',
            action: null,
            watch: null,
            signal: null,
        };
    }

    return {
        connected: false,
        status: labelText(item?._subtitle) || '',
        action: item?.reactive === false ? null : 'Select',
        watch: null,
        signal: null,
    };
}

function busyState(item) {
    const spinner = item?._spinner;
    return !!(spinner && spinner.visible);
}

function ensureWell(item, tone) {
    const actor = item?.actor ?? item;
    if (!actor || actor._pulseWell)
        return actor?._pulseWell ?? null;

    let icon = item._icon ?? item._signalIcon ?? null;
    if (!icon) {
        icon = childrenOf(actor).find(child => child instanceof St.Icon) ?? null;
    }
    if (!icon)
        return null;

    const well = new St.Bin({
        style_class: 'pulse-detail-icon-well',
        style: `background-color: ${tone.well};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    try {
        const parent = icon.get_parent();
        parent?.remove_child(icon);
        well.set_child(icon);
        actor.insert_child_at_index(well, 0);
        actor._pulseWell = well;
        actor._pulseIcon = icon;
    } catch (_e) {
        return null;
    }
    return well;
}

function ensureTextColumn(item, tone) {
    const actor = item?.actor ?? item;
    if (!actor)
        return null;
    if (actor._pulseText)
        return actor._pulseText;

    const title = item._label ?? item.label ??
        childrenOf(actor).find(child => child instanceof St.Label) ?? null;
    if (!title)
        return null;

    const textCol = new St.BoxLayout({
        style_class: 'pulse-detail-card-text',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const statusRow = new St.BoxLayout({
        style_class: 'pulse-detail-status',
    });
    const dot = new St.Widget({
        style_class: 'pulse-detail-status-dot',
        y_align: Clutter.ActorAlign.CENTER,
    });
    const status = new St.Label({
        style_class: 'pulse-detail-status-off',
        y_align: Clutter.ActorAlign.CENTER,
    });
    statusRow.add_child(dot);
    statusRow.add_child(status);

    try {
        title.get_parent()?.remove_child(title);
        textCol.add_child(title);
        textCol.add_child(statusRow);
        const well = actor._pulseWell;
        const index = well ? 1 : 0;
        actor.insert_child_at_index(textCol, index);
    } catch (_e) {
        return null;
    }

    actor._pulseText = textCol;
    actor._pulseTitle = title;
    actor._pulseDot = dot;
    actor._pulseStatus = status;
    paintLabel(title, tone.ink);
    return textCol;
}

function ensurePill(item, tone, onAction) {
    const actor = item?.actor ?? item;
    if (!actor)
        return null;
    if (actor._pulsePill)
        return actor._pulsePill;

    const pill = new St.Button({
        style_class: 'pulse-detail-pill',
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    pill.connect('clicked', event => {
        onAction?.(item);
        return Clutter.EVENT_STOP;
    });
    try {
        actor.add_child(pill);
        actor._pulsePill = pill;
    } catch (_e) {
        pill.destroy();
        return null;
    }
    return pill;
}

function hideStockChrome(item) {
    const extras = [
        item?._subtitle,
        item?._secureIcon,
    ];
    for (const actor of extras) {
        if (!actor)
            continue;
        try {
            actor.visible = false;
        } catch (_e) {
            // ignore
        }
    }
}

function paintCard(item, tone) {
    const actor = item?.actor ?? item;
    if (!actor)
        return;

    const state = deviceState(item);
    const busy = busyState(item);
    actor.add_style_class_name('pulse-detail-card');
    if (state.connected)
        actor.add_style_class_name('pulse-detail-card-on');
    else
        actor.remove_style_class_name('pulse-detail-card-on');
    actor.set_style(
        `background-color: ${state.connected ? tone.cardOn : tone.card};` +
        'border: none;' +
        `color: ${tone.ink};`);

    if (actor._pulseWell)
        actor._pulseWell.set_style(`background-color: ${tone.well};`);
    if (actor._pulseIcon)
        paintIcon(actor._pulseIcon, tone.icon);
    if (actor._pulseTitle)
        paintLabel(actor._pulseTitle, tone.ink);

    if (item._selectedIcon) {
        try {
            item._selectedIcon.visible = !!state.connected;
            paintIcon(item._selectedIcon, tone.statusOn);
        } catch (_e) {
            // ignore
        }
    }

    if (actor._pulseDot) {
        actor._pulseDot.visible = !!state.connected;
        actor._pulseDot.set_style(`background-color: ${tone.statusOn};`);
    }
    if (actor._pulseStatus) {
        actor._pulseStatus.text = state.status || '';
        actor._pulseStatus.visible = !!state.status;
        actor._pulseStatus.style_class = state.connected
            ? 'pulse-detail-status-on'
            : 'pulse-detail-status-off';
        paintLabel(actor._pulseStatus, state.connected ? tone.statusOn : tone.muted);
    }

    const pill = actor._pulsePill;
    if (pill) {
        const show = !!state.action;
        pill.visible = show;
        pill.reactive = show && !busy;
        pill.label = busy ? '…' : (state.action || '');
        pill.style_class = state.connected
            ? 'pulse-detail-pill pulse-detail-pill-on'
            : 'pulse-detail-pill';
        pill.set_style(
            `background-color: ${state.connected ? tone.pillOn : tone.pill};` +
            `color: ${tone.ink};`);
    }

    if (item._spinner) {
        try {
            item._spinner.y_align = Clutter.ActorAlign.CENTER;
        } catch (_e) {
            // ignore
        }
    }
}

function watchItem(item, refresh) {
    const actor = item?.actor ?? item;
    if (!actor || actor._pulseWatchIds)
        return;

    const ids = [];
    const state = deviceState(item);
    if (state.watch && state.signal) {
        try {
            ids.push(state.watch.connect(state.signal, refresh));
        } catch (_e) {
            // ignore
        }
    }
    if (item._spinner) {
        try {
            ids.push(item._spinner.connect('notify::visible', refresh));
        } catch (_e) {
            // ignore
        }
    }
    actor._pulseWatchIds = ids;
    actor._pulseWatchTarget = state.watch;
}

export function activateStockItem(item) {
    if (!item)
        return;
    try {
        if (typeof item.activate === 'function')
            item.activate(Clutter.get_current_event?.() ?? null);
        else
            item.emit?.('activate');
    } catch (e) {
        console.warn(`Pulse: stock menu action failed: ${e.message}`);
    }
}

export function activateSettingsItem(menu) {
    const items = menuItems(menu);
    for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (isSeparatorItem(item))
            continue;
        if (isSettingsItem(item, items)) {
            activateStockItem(item);
            return true;
        }
    }
    return false;
}

/**
 * Restyle live stock rows into Pulse cards. GNOME keeps ownership of
 * the items, so new scan results are decorated the same way.
 */
function clearStockFrame(actor) {
    if (!actor)
        return;
    try {
        actor.set_style(
            'background-color: transparent; border: none; box-shadow: none;' +
            'padding: 0; margin: 0; border-radius: 0;');
    } catch (_e) {
        // ignore
    }
}

export function polishStockMenu(menu, tone, {onDeviceAction = null} = {}) {
    if (!menu || !tone)
        return {hasSettings: false, settingsTitle: 'Settings'};

    clearStockFrame(menu.actor);
    clearStockFrame(menu.box);
    try {
        for (const child of menu.box?.get_children?.() ?? [])
            clearStockFrame(child);
    } catch (_e) {
        // ignore
    }
    const items = menuItems(menu);
    const refresh = () => polishStockMenu(menu, tone, {onDeviceAction});

    for (const item of items) {
        const actor = item?.actor ?? item;
        if (!actor)
            continue;

        if (isSeparatorItem(item) || isSettingsItem(item, items)) {
            try {
                actor.visible = false;
            } catch (_e) {
                // ignore
            }
            continue;
        }

        if (item.reactive === false) {
            actor.add_style_class_name('pulse-detail-placeholder');
            paintLabel(item.label, tone.muted);
            continue;
        }

        hideStockChrome(item);
        ensureWell(item, tone);
        ensureTextColumn(item, tone);
        ensurePill(item, tone, target => {
            onDeviceAction?.(target);
            activateStockItem(target);
        });
        paintCard(item, tone);
        watchItem(item, refresh);
    }

    const title = settingsTitle(menu, '');
    return {
        hasSettings: !!title,
        settingsTitle: title || 'Settings',
    };
}

function clearPulseWatch(actor) {
    const target = actor?._pulseWatchTarget;
    for (const id of actor?._pulseWatchIds ?? []) {
        try {
            target?.disconnect(id);
        } catch (_e) {
            // ignore
        }
    }
    if (actor) {
        actor._pulseWatchIds = null;
        actor._pulseWatchTarget = null;
    }
}

function detachChild(parent, child) {
    if (!parent || !child)
        return;
    try {
        if (child.get_parent() === parent)
            parent.remove_child(child);
    } catch (_e) {
        // ignore
    }
}

function restoreStockItem(item) {
    const actor = item?.actor ?? item;
    if (!actor)
        return;

    clearPulseWatch(actor);

    const icon = actor._pulseIcon ?? null;
    const label = actor._pulseTitle ?? null;
    const well = actor._pulseWell ?? null;
    const text = actor._pulseText ?? null;
    const pill = actor._pulsePill ?? null;

    if (well && icon && icon.get_parent() === well) {
        try {
            well.set_child(null);
        } catch (_e) {
            detachChild(well, icon);
        }
    }
    if (text && label)
        detachChild(text, label);

    for (const extra of [pill, text, well]) {
        if (!extra)
            continue;
        detachChild(actor, extra);
        try {
            extra.destroy();
        } catch (_e) {
            // ignore
        }
    }

    if (icon && !icon.get_parent()) {
        try {
            if (item._signalIcon === icon && item._secureIcon?.get_parent() &&
                item._secureIcon.get_parent() !== actor) {
                item._secureIcon.get_parent().insert_child_at_index(icon, 0);
            } else {
                actor.insert_child_at_index(icon, 0);
            }
        } catch (_e) {
            // ignore
        }
    }
    if (label && !label.get_parent()) {
        try {
            const children = childrenOf(actor);
            const anchor = icon?.get_parent() === actor
                ? icon
                : icon?.get_parent();
            const index = anchor ? children.indexOf(anchor) + 1 : 0;
            actor.insert_child_at_index(label, Math.max(0, index));
        } catch (_e) {
            // ignore
        }
    }

    actor._pulseWell = null;
    actor._pulseIcon = null;
    actor._pulseText = null;
    actor._pulseTitle = null;
    actor._pulseDot = null;
    actor._pulseStatus = null;
    actor._pulsePill = null;

    try {
        actor.set_style(null);
        if (!isHintItem(item))
            actor.visible = true;
        actor.remove_style_class_name('pulse-detail-card');
        actor.remove_style_class_name('pulse-detail-card-on');
        actor.remove_style_class_name('pulse-detail-placeholder');
        actor.remove_style_class_name('pulse-detail-settings');
    } catch (_e) {
        // ignore
    }

    for (const child of [item._label, item.label, item._icon, item._signalIcon,
        item._secureIcon, item._subtitle, item._selectedIcon]) {
        try {
            child?.set_style(null);
        } catch (_e) {
            // ignore
        }
    }
    for (const child of [item._secureIcon, item._subtitle]) {
        try {
            if (child)
                child.visible = true;
        } catch (_e) {
            // ignore
        }
    }
}

/** Undo the old card restyle so stock rows keep their native popup layout. */
export function restoreStockMenu(menu) {
    if (!menu)
        return;
    try {
        menu.actor?.set_style(null);
        menu.box?.set_style(null);
        for (const child of menu.box?.get_children?.() ?? [])
            child.set_style?.(null);
    } catch (_e) {
        // ignore
    }
    for (const item of allMenuItems(menu))
        restoreStockItem(item);
    hideSystemHints(menu);
    compactMenuLabels(menu);
}

/** Put stock empty-state rows back after Pulse releases the menus. */
export function releaseSystemHints(menu) {
    if (!menu)
        return;
    const restore = actor => {
        if (!actor?._pulseHintWatch && !actor?._pulseHintHidden)
            return;
        if (actor._pulseHintWatch) {
            try {
                actor.disconnect(actor._pulseHintWatch);
            } catch (_e) {
                // Actor may already be destroyed.
            }
        }
        actor._pulseHintWatch = 0;
        actor._pulseHintHidden = false;
        try {
            actor.visible = true;
        } catch (_e) {
            // ignore
        }
    };
    for (const item of allMenuItems(menu))
        restore(item?.actor ?? item);
    const walk = actor => {
        restore(actor);
        for (const child of childrenOf(actor))
            walk(child);
    };
    walk(menu.box ?? menu.actor);
}

function isHintItem(item) {
    if (!item || isSeparatorItem(item))
        return false;
    const style = styleClass(item) + styleClass(item?.actor);
    if (style.includes('bt-menu-placeholder') || style.includes('pulse-detail-placeholder'))
        return true;
    if (isSettingsItem(item))
        return false;
    return item.reactive === false;
}

function hideHintItem(item) {
    const actor = item?.actor ?? item;
    if (!actor)
        return;
    try {
        actor.visible = false;
    } catch (_e) {
        // ignore
    }
    actor._pulseHintHidden = true;
    if (actor._pulseHintWatch)
        return;
    try {
        actor._pulseHintWatch = actor.connect('notify::visible', () => {
            if (actor.visible)
                actor.visible = false;
        });
    } catch (_e) {
        actor._pulseHintWatch = 0;
    }
}

/** Hide stock empty-state lines such as Bluetooth “No available devices”. */
export function hideSystemHints(menu) {
    if (!menu)
        return;
    const items = allMenuItems(menu);
    for (const item of items) {
        if (isHintItem(item))
            hideHintItem(item);
    }
    const walk = actor => {
        const style = styleClass(actor);
        if (style.includes('bt-menu-placeholder')) {
            try {
                actor.visible = false;
                actor._pulseHintHidden = true;
            } catch (_e) {
                // ignore
            }
        }
        for (const child of childrenOf(actor))
            walk(child);
    };
    walk(menu.box ?? menu.actor);
}

function compactLabel(label) {
    if (!label)
        return;
    try {
        label.clutter_text?.set({
            ellipsize: Pango.EllipsizeMode.END,
            line_wrap: false,
        });
    } catch (_e) {
        // ignore
    }
}

function compactMenuLabels(menu) {
    for (const item of allMenuItems(menu)) {
        compactLabel(item.label);
        compactLabel(item._label);
        compactLabel(item._subtitle);
    }
}
