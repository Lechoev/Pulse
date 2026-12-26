// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';

import {bindToggleSignals, disconnectIds} from '../utils.js';

export class BaseAdapter {
    constructor() {
        this._listeners = new Set();
        this._signalIds = [];
        this._object = null;
        this._attached = false;
    }

    getState() {
        return {
            available: false,
            checked: false,
            title: '',
            subtitle: null,
            iconName: null,
            value: 0,
        };
    }

    connect(callback) {
        if (!callback)
            return callback;
        this._listeners.add(callback);
        this.ensureAttached();
        callback(this.getState());
        return callback;
    }

    /** Bind stock objects again when they appear after the first attach. */
    ensureAttached() {
        if (this._listeners.size === 0)
            return;
        if (this._attached && this._isBound())
            return;
        if (this._attached)
            this._detach();
        this._ensureAttached();
    }

    _isBound() {
        return true;
    }

    disconnect(callback = null) {
        if (callback)
            this._listeners.delete(callback);
        else
            this._listeners.clear();

        if (this._listeners.size === 0)
            this._detach();
    }

    activate() {
    }

    openSettings() {
    }

    /** Stock QuickMenuToggle with an in-shell submenu, if any. */
    getMenuToggle() {
        return null;
    }

    /**
     * Optional fallback rows when getMenuToggle() is null:
     * [{title, subtitle?, iconName?, checked?, activate, isSettings?, keepOpen?}]
     */
    getMenuItems() {
        return null;
    }

    getMenuTitle() {
        return this.getState()?.title || '';
    }

    getMenuIconName() {
        return this.getState()?.iconName || null;
    }

    destroy() {
        this._listeners.clear();
        this._detach();
    }

    _ensureAttached() {
        if (this._attached)
            return;
        this._attached = true;
        this._attach();
    }

    _attach() {
    }

    _detach() {
        disconnectIds(this._object, this._signalIds);
        this._signalIds = [];
        this._object = null;
        this._attached = false;
    }

    _bindToggle(toggle) {
        disconnectIds(this._object, this._signalIds);
        this._signalIds = [];
        this._object = toggle;
        if (!toggle)
            return;
        this._signalIds = bindToggleSignals(toggle, () => this._notify());
    }

    _toggleState(toggle, fallback) {
        if (!toggle) {
            return {
                available: fallback.availableWhenMissing ?? false,
                checked: false,
                title: fallback.title,
                subtitle: null,
                iconName: fallback.iconName,
            };
        }

        return {
            available: fallback.alwaysAvailable ? true : toggle.visible !== false,
            checked: !!toggle.checked,
            title: toggle.title || fallback.title,
            subtitle: fallback.keepSubtitle ? (toggle.subtitle || null) : null,
            iconName: toggle.icon_name || toggle.iconName || fallback.iconName,
        };
    }

    _activateToggle(toggle) {
        if (!toggle)
            return;
        if (typeof toggle.activate === 'function')
            toggle.activate();
        else
            this._emitClick(toggle);
    }

    _bindSlider(item) {
        this._detach();
        this._attached = true;
        this._object = item;
        if (!item)
            return;

        const ids = [];
        ids.push(item.connect('notify::icon-name', () => this._notify()));
        ids.push(item.connect('notify::visible', () => this._notify()));
        if (item.slider)
            ids.push(item.slider.connect('notify::value', () => this._notify()));
        this._signalIds = ids;
    }

    _sliderFraction(item) {
        const slider = item?.slider;
        const max = slider?.maximum_value > 0 ? slider.maximum_value : 1;
        return Math.max(0, Math.min(1, (slider?.value ?? 0) / max));
    }

    _setSliderValue(item, value) {
        const slider = item?.slider;
        if (!slider)
            return;
        const max = slider.maximum_value > 0 ? slider.maximum_value : 1;
        const fraction = Math.max(0, Math.min(1, value));
        slider.value = fraction * max;
    }

    _notify() {
        const state = this.getState();
        for (const listener of this._listeners)
            listener(state);
    }

    _emitClick(actor) {
        if (!actor)
            return;
        actor.emit('clicked', Clutter.BUTTON_PRIMARY);
    }
}
