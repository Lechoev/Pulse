// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {getQuickSettings} from './utils.js';

/**
 * Header battery readout in the stock GNOME style:
 * fill-level icon plus percentage, without a custom pill background.
 */
export const PulseBatteryIndicator = GObject.registerClass(
class PulseBatteryIndicator extends St.BoxLayout {
    _init() {
        super._init({
            style_class: 'pulse-battery',
            orientation: Clutter.Orientation.HORIZONTAL,
            reactive: false,
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._icon = new St.Icon({
            style_class: 'pulse-battery-icon',
            icon_name: 'battery-symbolic',
            icon_size: 16,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._icon);

        this._label = new St.Label({
            style_class: 'pulse-battery-label',
            text: '',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._label);

        this._proxy = null;
        this._signalIds = [];
        this._destroyed = false;

        this._bindPower();
        this._sync();
    }

    destroy() {
        this._destroyed = true;
        this._unbindPower();
        super.destroy();
    }

    _bindPower() {
        this._unbindPower();
        const proxy = this._findPowerProxy();
        this._proxy = proxy;
        if (!proxy)
            return;

        for (const signal of [
            'notify::icon-name',
            'notify::gicon',
            'notify::fallback-icon-name',
            'notify::title',
            'notify::visible',
        ]) {
            try {
                this._signalIds.push({obj: proxy, id: proxy.connect(signal, () => this._sync())});
            } catch (_e) {
                // property may be missing
            }
        }

        const upower = proxy._proxy;
        if (upower) {
            for (const signal of ['g-properties-changed', 'notify::Percentage', 'notify::State']) {
                try {
                    this._signalIds.push({obj: upower, id: upower.connect(signal, () => this._sync())});
                } catch (_e) {
                    // ignore
                }
            }
        }
    }

    _unbindPower() {
        for (const entry of this._signalIds) {
            try {
                entry.obj.disconnect(entry.id);
            } catch (_e) {
                // gone
            }
        }
        this._signalIds = [];
        this._proxy = null;
    }

    _findPowerProxy() {
        const qs = getQuickSettings();
        const system = qs?._system;
        if (!system)
            return null;

        return system._systemItem?._powerToggle ??
            system._powerToggle ??
            system.quickSettingsItems?.find?.(item => {
                const icon = String(item.icon_name ?? item.iconName ?? '');
                return icon.includes('battery') || icon.includes('power');
            }) ??
            null;
    }

    _sync() {
        if (this._destroyed)
            return;
        if (!this._proxy)
            this._bindPower();

        const proxy = this._proxy;
        if (!proxy || proxy.visible === false) {
            this.visible = false;
            return;
        }

        this.visible = true;

        if (proxy.gicon)
            this._icon.gicon = proxy.gicon;
        else
            this._icon.icon_name = proxy.icon_name || proxy.iconName ||
                proxy.fallback_icon_name || 'battery-symbolic';

        const title = String(proxy.title || '').trim();
        if (title) {
            this._label.text = title;
        } else {
            const percent = this._readPercent(proxy);
            this._label.text = percent == null ? '' : `${percent}%`;
        }
        this._label.visible = this._label.text.length > 0;
    }

    setInk(color) {
        const ink = color || null;
        this._icon.set_style(ink ? `color: ${ink};` : null);
        this._label.set_style(ink ? `color: ${ink};` : null);
    }

    _readPercent(proxy) {
        try {
            if (typeof proxy._proxy?.Percentage === 'number')
                return Math.round(proxy._proxy.Percentage);
        } catch (_e) {
            // ignore
        }
        try {
            const device = proxy._device || proxy._powerDevice;
            if (typeof device?.percentage === 'number')
                return Math.round(device.percentage);
            if (typeof device?.Percentage === 'number')
                return Math.round(device.Percentage);
        } catch (_e) {
            // ignore
        }

        const fallback = proxy.subtitle || proxy.title || '';
        const match = String(fallback).match(/(\d+)\s*%/);
        if (match)
            return Number(match[1]);
        return null;
    }
});
