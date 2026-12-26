// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {dismissSheet, presentSheet} from './animation.js';
import {
    attachDetailChrome,
    clipDetailToMonitor,
    resolveDetailTone,
    syncDetailChrome,
} from './detailChrome.js';
import {
    makeDeviceCard,
    makeDivider,
    makeSettingsRow,
    paintIcon,
    paintLabel,
} from './detailRows.js';
import {
    activateSettingsItem,
    isSeparatorItem,
    isSettingsItem,
    menuItems,
    polishStockMenu,
} from './detailStock.js';
import {getQuickSettings} from './utils.js';

/**
 * Hosts a stock QuickToggleMenu (or a custom item list) inside Pulse,
 * instead of launching gnome-control-center.
 */
export const PulseDetailOverlay = GObject.registerClass({
    Signals: {
        'closed': {},
    },
}, class PulseDetailOverlay extends St.BoxLayout {
    _init() {
        super._init({
            style_class: 'pulse-detail-overlay',
            orientation: Clutter.Orientation.VERTICAL,
            visible: false,
            x_expand: true,
            y_expand: true,
            reactive: true,
            clip_to_allocation: true,
        });

        this._activeMenu = null;
        this._openStateId = 0;
        this._activateIds = [];
        this._customItems = [];
        this._actorAddedIds = [];
        this._watchedActors = new Set();
        this._adoptedSpinner = null;
        this._spinnerParent = null;
        this._polishIdleId = 0;
        this._polishing = false;
        this._allocId = 0;
        this._tone = resolveDetailTone();
        this._radiusFrac = 0.566667;
        this._blur = 0.55;
        this._chrome = {blur: null, round: null};

        this._header = new St.BoxLayout({
            style_class: 'pulse-detail-header',
            x_expand: true,
        });
        this.add_child(this._header);

        this._backButton = new St.Button({
            style_class: 'pulse-detail-back',
            child: new St.Icon({
                icon_name: 'go-previous-symbolic',
                icon_size: 16,
            }),
            can_focus: true,
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
            accessible_name: 'Back',
        });
        this._header.add_child(this._backButton);
        this._backButton.connect('clicked', () => this.close());

        this._titleIcon = new St.Icon({
            style_class: 'pulse-detail-title-icon',
            icon_size: 18,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._header.add_child(this._titleIcon);

        this._titleLabel = new St.Label({
            style_class: 'pulse-detail-title',
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._header.add_child(this._titleLabel);

        this._scroll = new St.ScrollView({
            style_class: 'pulse-detail-scroll',
            x_expand: true,
            y_expand: true,
            overlay_scrollbars: true,
            clip_to_allocation: true,
        });
        try {
            this._scroll.hscrollbar_policy = St.PolicyType.NEVER;
            this._scroll.vscrollbar_policy = St.PolicyType.AUTOMATIC;
        } catch (_e) {
            // Older St builds expose policies only via style.
        }
        this.add_child(this._scroll);

        this._menuHost = new St.BoxLayout({
            style_class: 'pulse-detail-host',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        try {
            this._scroll.child = this._menuHost;
        } catch (_e) {
            this._scroll.add_actor?.(this._menuHost);
            if (!this._menuHost.get_parent())
                this._scroll.add_child(this._menuHost);
        }

        this._divider = makeDivider(this._tone);
        this._divider.visible = false;
        this.add_child(this._divider);

        this._settingsHost = new St.BoxLayout({
            style_class: 'pulse-detail-footer',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            visible: false,
        });
        this.add_child(this._settingsHost);

        this._chrome = attachDetailChrome(this);
        this._allocId = this.connect('notify::allocation', () => this._syncChrome());
        this._applyTone();
    }

    get isOpen() {
        return this.visible;
    }

    setChrome({
        luminance = 0.18,
        autoScrim = true,
        thin = false,
        radiusFrac = this._radiusFrac,
        blur = this._blur,
    } = {}) {
        this._radiusFrac = radiusFrac;
        this._blur = blur;
        this._tone = resolveDetailTone({luminance, autoScrim, thin});
        this._applyTone();
        if (this._activeMenu)
            this._polishStockMenu(this._activeMenu);
        this._syncChrome();
    }

    /**
     * Show the stock QuickMenuToggle.menu inside Pulse.
     * @returns {boolean} true if opened
     */
    openStockMenu(toggle, {title = null, iconName = null} = {}) {
        const menu = toggle?.menu;
        if (!menu)
            return false;

        this.close({silent: true});

        this._titleLabel.text = title || toggle.title || '';
        this._titleIcon.icon_name = iconName ||
            toggle.icon_name || toggle.iconName || 'preferences-system-symbolic';
        this._titleIcon.visible = !!this._titleIcon.icon_name;

        const actor = menu.actor;
        this._stripYConstraints(actor);

        const parent = actor.get_parent();
        if (parent)
            parent.remove_child(actor);

        actor.visible = true;
        actor.height = -1;
        actor.opacity = 255;
        if (menu.box)
            menu.box.opacity = 255;

        this._menuHost.add_child(actor);
        this._activeMenu = menu;
        this._setStockHeaderForPulse(menu, true);
        this._adoptScanningSpinner(toggle);

        this._openStateId = menu.connect('open-state-changed', (_m, isOpen) => {
            if (!isOpen)
                this.close();
        });
        this._watchMenuActivations(menu);

        this._prepareOpen();
        presentSheet(this);

        try {
            if (!menu.isOpen)
                menu.open();
            else
                menu.emit('open-state-changed', true);
        } catch (_e) {
            // Menu already visible as a static host child.
        }

        this._setStockHeaderForPulse(menu, true);
        this._adoptScanningSpinner(toggle);
        this._polishStockMenu(menu);
        this._queueStockPolish(menu);

        return true;
    }

    /**
     * Fallback list when there is no stock QuickMenuToggle.
     * items: [{title, subtitle?, iconName?, checked?, activate, isSettings?, keepOpen?}]
     */
    openItemList({title, iconName}, items) {
        this.close({silent: true});

        this._titleLabel.text = title || '';
        this._titleIcon.icon_name = iconName || 'preferences-system-symbolic';
        this._titleIcon.visible = !!iconName;

        this._clearCustomItems();
        let settingsEntry = null;
        for (const entry of items) {
            if (entry.isSettings) {
                settingsEntry = entry;
                continue;
            }
            const connected = !!entry.checked;
            const row = makeDeviceCard({
                iconName: entry.iconName,
                title: entry.title || '',
                status: entry.subtitle || (connected ? 'Selected' : ''),
                connected,
                actionLabel: entry.actionLabel || null,
                tone: this._tone,
                onActivate: () => this._runCustomAction(entry),
                onAction: () => this._runCustomAction(entry),
            });
            this._menuHost.add_child(row);
            this._customItems.push(row);
        }

        if (settingsEntry)
            this._showSettingsFooter(settingsEntry.title, () => this._runCustomAction(settingsEntry));
        else
            this._hideSettingsFooter();

        this._prepareOpen();
        presentSheet(this);
        return true;
    }

    close({silent = false} = {}) {
        const wasOpen = this.visible;
        const finish = () => {
            this._disconnectWatchers();
            this._clearCustomItems();
            this._releaseScanningSpinner();
            this._cancelStockPolish();
            this._hideSettingsFooter();

            const menu = this._activeMenu;
            this._activeMenu = null;

            if (menu) {
                try {
                    if (menu.isOpen)
                        menu.close();
                } catch (_e) {
                    // ignore
                }

                const actor = menu.actor;
                if (actor?.get_parent() === this._menuHost)
                    this._menuHost.remove_child(actor);

                this._setStockHeaderForPulse(menu, false);
                this._restoreToQuickSettings(menu);
            }

            const leftovers = this._menuHost.get_children();
            for (const child of leftovers)
                this._menuHost.remove_child(child);

            this.visible = false;
            this.opacity = 255;
            this.translation_y = 0;
            if (wasOpen && !silent)
                this.emit('closed');
        };

        if (!wasOpen) {
            finish();
            return;
        }

        if (silent) {
            this.remove_all_transitions();
            finish();
            return;
        }

        dismissSheet(this, {duration: 180, onComplete: finish});
    }

    _prepareOpen() {
        this._applyTone();
        clipDetailToMonitor(this, this.get_parent());
        this._syncChrome();
    }

    _applyTone() {
        const tone = this._tone;
        this.remove_style_class_name('pulse-detail-light');
        this.remove_style_class_name('pulse-detail-dark');
        this.add_style_class_name(tone.light ? 'pulse-detail-light' : 'pulse-detail-dark');

        this._backButton.set_style(`background-color: ${tone.well};`);
        paintIcon(this._backButton.child, tone.icon);
        paintIcon(this._titleIcon, tone.icon);
        paintLabel(this._titleLabel, tone.ink);
        if (this._divider)
            this._divider.set_style(`background-color: ${tone.divider};`);
    }

    _syncChrome() {
        clipDetailToMonitor(this, this.get_parent());
        syncDetailChrome(this, this._chrome, {
            tone: this._tone,
            radiusFrac: this._radiusFrac,
            blur: this._blur,
        });
    }

    _runCustomAction(entry) {
        try {
            entry.activate?.();
        } catch (e) {
            console.warn(`Pulse: menu action failed: ${e.message}`);
        }
        if (!entry.keepOpen)
            this.close();
    }

    _showSettingsFooter(title, onActivate) {
        this._settingsHost.destroy_all_children();
        this._settingsHost.add_child(makeSettingsRow({
            title,
            tone: this._tone,
            onActivate,
        }));
        this._divider.visible = true;
        this._settingsHost.visible = true;
    }

    _hideSettingsFooter() {
        this._settingsHost.destroy_all_children();
        this._settingsHost.visible = false;
        this._divider.visible = false;
    }

    _watchMenuActivations(menu) {
        this._activateIds = [];
        const items = menuItems(menu);
        for (const item of items) {
            if (!isSettingsItem(item, items) && !this._isTrailingAction(item, items))
                continue;
            try {
                const id = item.connect('activate', () => {
                    this.close();
                });
                this._activateIds.push([item, id]);
            } catch (_e) {
                // non-reactive placeholders
            }
        }
    }

    _isTrailingAction(item, items) {
        const index = items.indexOf(item);
        if (index < 0)
            return false;
        const before = items.slice(0, index);
        return before.some(entry => isSeparatorItem(entry));
    }

    _disconnectWatchers() {
        if (this._openStateId && this._activeMenu) {
            try {
                this._activeMenu.disconnect(this._openStateId);
            } catch (_e) {
                // gone
            }
        }
        this._openStateId = 0;

        for (const [item, id] of this._activateIds) {
            try {
                item.disconnect(id);
            } catch (_e) {
                // gone
            }
        }
        this._activateIds = [];

        for (const [actor, id] of this._actorAddedIds) {
            try {
                actor.disconnect(id);
            } catch (_e) {
                // gone
            }
        }
        this._actorAddedIds = [];
        this._watchedActors = new Set();
    }

    _clearCustomItems() {
        for (const row of this._customItems)
            row.destroy();
        this._customItems = [];
    }

    _stripYConstraints(actor) {
        if (!actor?.get_constraints)
            return;
        const constraints = [...actor.get_constraints()];
        for (const constraint of constraints) {
            try {
                if (constraint instanceof Clutter.BindConstraint)
                    actor.remove_constraint(constraint);
            } catch (_e) {
                // ignore
            }
        }
        actor.x = 0;
        actor.y = 0;
        actor.x_expand = true;
    }

    /**
     * Pulse already shows Back plus the tile name. Hide the stock
     * QuickToggleMenu header so the name is not drawn twice.
     */
    _setStockHeaderForPulse(menu, pulseOpen) {
        const header = menu?._header;
        if (!header)
            return;
        try {
            const icon = menu._headerIcon;
            const title = menu._headerTitle;
            const subtitle = menu._headerSubtitle;
            if (pulseOpen) {
                if (icon)
                    icon.visible = false;
                if (title)
                    title.visible = false;
                if (subtitle)
                    subtitle.visible = false;
                header.visible = false;
            } else {
                header.visible = true;
                if (icon)
                    icon.visible = true;
                if (title)
                    title.visible = true;
                if (subtitle)
                    subtitle.visible = !!subtitle.text;
            }
        } catch (_e) {
            // Header may already be gone with the menu.
        }
    }

    _adoptScanningSpinner(toggle) {
        const spinner = toggle?._scanningSpinner;
        if (!spinner)
            return;
        if (this._adoptedSpinner === spinner && spinner.get_parent() === this._header)
            return;

        this._releaseScanningSpinner();
        try {
            const parent = spinner.get_parent();
            this._adoptedSpinner = spinner;
            this._spinnerParent = parent;
            if (parent)
                parent.remove_child(spinner);
            spinner.y_align = Clutter.ActorAlign.CENTER;
            this._header.add_child(spinner);
        } catch (_e) {
            this._adoptedSpinner = null;
            this._spinnerParent = null;
        }
    }

    _releaseScanningSpinner() {
        const spinner = this._adoptedSpinner;
        const parent = this._spinnerParent;
        this._adoptedSpinner = null;
        this._spinnerParent = null;
        if (!spinner)
            return;
        try {
            if (spinner.get_parent() === this._header)
                this._header.remove_child(spinner);
            if (parent && !spinner.get_parent())
                parent.add_child(spinner);
        } catch (_e) {
            // Stock header may already be gone.
        }
    }

    _queueStockPolish(menu) {
        this._cancelStockPolish();
        this._polishIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._polishIdleId = 0;
            if (this._activeMenu === menu)
                this._polishStockMenu(menu);
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelStockPolish() {
        if (!this._polishIdleId)
            return;
        GLib.source_remove(this._polishIdleId);
        this._polishIdleId = 0;
    }

    _polishStockMenu(menu) {
        const root = menu?.box ?? menu?.actor;
        if (!root || this._polishing)
            return;
        this._polishing = true;
        try {
            this._polishStockMenuNow(menu, root);
        } finally {
            this._polishing = false;
        }
    }

    _polishStockMenuNow(menu, root) {
        this._alignStockTree(root);
        this._watchStockActors(root);
        const result = polishStockMenu(menu, this._tone, {
            onDeviceAction: () => {
                this._queueStockPolish(menu);
            },
        });
        if (result.hasSettings) {
            this._showSettingsFooter(result.settingsTitle, () => {
                activateSettingsItem(menu);
                this.close();
            });
        } else {
            this._hideSettingsFooter();
        }
    }

    _alignStockTree(actor) {
        if (!actor)
            return;

        const style = actor.style_class ?? '';
        const isRow = style.includes('popup-menu-item') ||
            style.includes('nm-network-item') ||
            style.includes('bt-device-item');
        if (isRow) {
            try {
                actor.y_align = Clutter.ActorAlign.CENTER;
            } catch (_e) {
                // ignore
            }
        }

        let children = [];
        try {
            children = actor.get_children?.() ?? [];
        } catch (_e) {
            children = [];
        }

        for (const child of children) {
            try {
                child.y_align = Clutter.ActorAlign.CENTER;
            } catch (_e) {
                // ignore
            }
            try {
                if (child.has_style_class_name?.('wireless-secure-icon'))
                    child.icon_size = 10;
                else if (child instanceof St.Icon)
                    child.icon_size = 16;
            } catch (_e) {
                // ignore
            }
            this._alignStockTree(child);
        }
    }

    _watchStockActors(actor) {
        if (!actor?.connect || this._watchedActors.has(actor))
            return;
        this._watchedActors.add(actor);
        try {
            const id = actor.connect('actor-added', () => {
                if (this._activeMenu)
                    this._polishStockMenu(this._activeMenu);
            });
            this._actorAddedIds.push([actor, id]);
        } catch (_e) {
            // Actor has no children signal.
        }

        let children = [];
        try {
            children = actor.get_children?.() ?? [];
        } catch (_e) {
            children = [];
        }
        for (const child of children)
            this._watchStockActors(child);
    }

    _restoreToQuickSettings(menu) {
        const qs = getQuickSettings();
        const overlay = qs?.menu?._overlay;
        const actor = menu?.actor;
        if (!overlay || !actor)
            return;
        if (actor.get_parent())
            return;
        try {
            overlay.add_child(actor);
            actor.hide();
            actor.height = 0;
        } catch (_e) {
            // Overlay may be gone during disable.
        }
    }
});
