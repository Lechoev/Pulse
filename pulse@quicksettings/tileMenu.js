// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {FADE_MS} from './animation.js';
import {restoreStockMenu} from './detailStock.js';
import {getQuickSettings} from './utils.js';

/** Top of the popup, as a fraction of the painted Control Center height. */
const POPUP_TOP_FRACTION = 0.18;
/** Keep the popup inside the monitor by a fraction of the work-area height. */
const POPUP_EDGE_FRACTION = 0.01;

/**
 * Tile menus use the same floating PopupMenu as the header Power button.
 * Stock QuickToggleMenu stays the data source; its box is hosted in that popup.
 */
export class PulseTileMenu {
    constructor() {
        this._menu = null;
        this._manager = null;
        this._source = null;
        this._stock = null;
        this._stockBox = null;
        this._stockBoxParent = null;
        this._stockOpenId = 0;
        this._restoreIdleId = 0;
        this._fitIdleId = 0;
        this._fitLaterId = 0;
        this._revealId = 0;
        this._fitting = false;
        this._revealed = false;
        this._closing = false;
        this._qsId = 0;
        this._watchQuickSettings();
    }

    get isOpen() {
        return !!this._menu?.isOpen;
    }

    openStockMenu(toggle, sourceActor) {
        const stock = toggle?.menu;
        if (!stock || !sourceActor)
            return false;

        this.close();
        this._ensureMenu(sourceActor);
        this._stock = stock;
        restoreStockMenu(stock);
        this._hideStockHeader(stock, true);
        this._adoptStockBox(stock);

        this._stockOpenId = stock.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen)
                this.close();
        });

        try {
            if (!stock.isOpen)
                stock.open({animate: false});
        } catch (_e) {
            // The stock menu still fills its box when opened as a static host.
        }
        try {
            stock.actor?.hide();
        } catch (_e) {
            // ignore
        }

        this._openPlacedMenu();
        this._queueStockRestore(stock);
        return true;
    }

    openItemList(sourceActor, items) {
        if (!sourceActor || !items?.length)
            return false;

        this.close();
        this._ensureMenu(sourceActor);
        for (const entry of items) {
            const item = new PopupMenu.PopupImageMenuItem(
                entry.title || '',
                entry.iconName || 'dialog-information-symbolic');
            if (entry.checked)
                item.setOrnament(PopupMenu.Ornament.CHECK);
            item.connect('activate', () => {
                try {
                    entry.activate?.();
                } catch (e) {
                    console.warn(`Pulse: menu action failed: ${e.message}`);
                }
                if (!entry.keepOpen)
                    this.close();
            });
            this._menu.addMenuItem(item);
        }
        this._openPlacedMenu();
        return true;
    }

    close() {
        if (this._closing)
            return;
        this._closing = true;

        const stock = this._stock;
        if (stock && this._stockOpenId) {
            try {
                stock.disconnect(this._stockOpenId);
            } catch (_e) {
                // ignore
            }
        }
        this._stockOpenId = 0;

        try {
            this._menu?.close();
        } catch (_e) {
            // ignore
        }

        this._cancelStockRestore();
        this._cancelFit();
        this._cancelFitAfterOpen();
        this._cancelReveal();
        this._revealed = false;
        this._releaseStockBox();
        if (stock) {
            restoreStockMenu(stock);
            this._hideStockHeader(stock, false);
            try {
                if (stock.isOpen)
                    stock.close({animate: false});
            } catch (_e) {
                // ignore
            }
            this._restoreStockActor(stock);
        }
        this._stock = null;
        this._destroyMenu();
        this._closing = false;
    }

    destroy() {
        this.close();
        this._unwatchQuickSettings();
    }

    _ensureMenu(sourceActor) {
        this._source = sourceActor;
        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.actor.add_style_class_name('pulse-power-menu');
        this._menu.actor.add_style_class_name('pulse-tile-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();
        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);
        this._menu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen)
                this.close();
        });
        this._menu.actor.connect('notify::allocation', () => {
            if (this._menu?.isOpen)
                this._queueFit();
        });
        this._menu.actor.connect('notify::scale-x', () => {
            if (this._menu?.isOpen)
                this._queueFit();
        });
    }

    _holdBoxPointer() {
        const pointer = this._menu?._boxPointer ?? this._menu?.actor;
        if (!pointer)
            return;
        // BoxPointer rewrites the allocation from the clicked tile on every
        // layout pass, and floors that origin. Drop the source so the popup
        // stays on the Control Center edges.
        try {
            pointer._sourceActor = null;
        } catch (_e) {
            // ignore
        }
    }

    _openPlacedMenu() {
        this._revealed = false;
        this._primePlacement();
        this._menu.actor.opacity = 0;
        this._menu.open({animate: false});
        this._menu.actor.remove_all_transitions();
        this._menu.actor.opacity = 0;
        this._holdBoxPointer();
        this._fitToControlCenter();
        this._queueFit();
        this._queueFitAfterOpen();
        this._queueRevealFallback();
    }

    _primePlacement() {
        const shellActor = this._controlCenterActor();
        const shell = this._paintedBox(shellActor);
        const actor = this._menu?.actor;
        if (!shell || !actor)
            return;
        const width = shell.width;
        actor.set_style(
            `min-width: ${width}px; max-width: ${width}px; width: ${width}px;`);
        const top = this._popupTop(shellActor, shell, null);
        this._placeActor(shell.x, top);
    }

    _placeActor(stageX, stageY) {
        const actor = this._menu?.actor;
        const parent = actor?.get_parent();
        if (!actor)
            return;
        let x = stageX;
        let y = stageY;
        if (parent) {
            try {
                const [ok, px, py] = parent.transform_stage_point(stageX, stageY);
                if (ok) {
                    x = px;
                    y = py;
                }
            } catch (_e) {
                // Parent coordinates match the stage when the menu is on uiGroup.
            }
        }
        actor.set_position(x, y);
    }

    _revealMenu() {
        const actor = this._menu?.actor;
        if (!actor || this._revealed)
            return;
        this._revealed = true;
        this._cancelReveal();
        actor.remove_all_transitions();
        actor.ease({
            opacity: 255,
            duration: FADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _queueRevealFallback() {
        this._cancelReveal();
        this._revealId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FADE_MS, () => {
            this._revealId = 0;
            if (this._menu?.isOpen)
                this._revealMenu();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelReveal() {
        if (!this._revealId)
            return;
        GLib.source_remove(this._revealId);
        this._revealId = 0;
    }

    _queueFitAfterOpen() {
        this._cancelFitAfterOpen();
        this._fitLaterId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            this._fitLaterId = 0;
            if (this._menu?.isOpen)
                this._queueFit();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelFitAfterOpen() {
        if (!this._fitLaterId)
            return;
        GLib.source_remove(this._fitLaterId);
        this._fitLaterId = 0;
    }

    _paintedBox(actor) {
        if (!actor)
            return null;
        try {
            const [x, y] = actor.get_transformed_position();
            const [width, height] = actor.get_transformed_size();
            if (![x, y, width, height].every(Number.isFinite) || width < 2)
                return null;
            return {x, y, width, height};
        } catch (_e) {
            return null;
        }
    }

    _stageDeltaToParent(actor, dx, dy) {
        const parent = actor?.get_parent();
        if (!parent)
            return [dx, dy];
        try {
            const [ok0, x0, y0] = parent.transform_stage_point(0, 0);
            const [ok1, x1, y1] = parent.transform_stage_point(dx, dy);
            if (ok0 && ok1)
                return [x1 - x0, y1 - y0];
        } catch (_e) {
            // Parent may not be mapped yet.
        }
        return [dx, dy];
    }

    _queueFit() {
        if (this._fitIdleId)
            return;
        this._fitIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._fitIdleId = 0;
            this._fitToControlCenter();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelFit() {
        if (!this._fitIdleId)
            return;
        GLib.source_remove(this._fitIdleId);
        this._fitIdleId = 0;
    }

    /** Below the Control Center top by a fraction of its painted height. */
    _popupTop(shellActor, shell, cardBox) {
        let top = shell.y + shell.height * POPUP_TOP_FRACTION;
        const height = cardBox?.height || 0;
        try {
            const index = Main.layoutManager.findIndexForActor(shellActor);
            const work = Main.layoutManager.getWorkAreaForMonitor(index);
            if (work && height > 0) {
                const margin = Math.max(work.height * POPUP_EDGE_FRACTION, 1);
                const minY = work.y + margin;
                const maxY = work.y + work.height - height - margin;
                if (top > maxY)
                    top = Math.max(minY, maxY);
                if (top < minY)
                    top = minY;
            }
        } catch (_e) {
            // Keep the Control Center inset when the work area is unavailable.
        }
        return top;
    }

    _controlCenterActor() {
        let node = this._source;
        while (node) {
            const style = String(node.style_class ?? '');
            if (style.includes('pulse-shell'))
                return node;
            node = node.get_parent?.() ?? null;
        }
        return this._source;
    }

    /** Visible card edges match the painted Control Center. Top sits near the upper part of the card. */
    _fitToControlCenter() {
        const source = this._source;
        const menu = this._menu;
        const shellActor = this._controlCenterActor();
        if (!source || !menu || !shellActor || this._fitting)
            return;
        if (Math.abs((menu.actor.scale_x ?? 1) - 1) > 0.001)
            return;

        this._fitting = true;
        try {
            this._holdBoxPointer();

            const shell = this._paintedBox(shellActor);
            if (!shell)
                return;

            const card = menu.box;
            menu.box.x_expand = true;
            if (this._stockBox)
                this._stockBox.x_expand = true;

            const actorWidth = Math.max(2, menu.actor.width || shell.width);
            const painted = this._paintedBox(card) ?? this._paintedBox(menu.actor);
            const widthDelta = painted ? shell.width - painted.width : shell.width - actorWidth;
            if (Math.abs(widthDelta) > 0.25) {
                const nextWidth = Math.max(2, actorWidth + widthDelta);
                menu.actor.set_style(
                    `min-width: ${nextWidth}px; max-width: ${nextWidth}px; width: ${nextWidth}px;`);
            }

            const cardBox = this._paintedBox(card) ?? this._paintedBox(menu.actor);
            const nextY = this._popupTop(shellActor, shell, cardBox);
            const dx = cardBox ? shell.x - cardBox.x : 0;
            const dy = cardBox ? nextY - cardBox.y : 0;
            if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) {
                const [parentDx, parentDy] = this._stageDeltaToParent(menu.actor, dx, dy);
                menu.actor.set_position(menu.actor.x + parentDx, menu.actor.y + parentDy);
            }

            const placed = this._paintedBox(card) ?? this._paintedBox(menu.actor);
            if (placed &&
                Math.abs(placed.width - shell.width) <= 1 &&
                Math.abs(placed.x - shell.x) <= 1 &&
                Math.abs(placed.y - nextY) <= 1)
                this._revealMenu();
        } finally {
            this._fitting = false;
        }
    }

    _destroyMenu() {
        try {
            this._manager?.removeMenu?.(this._menu);
        } catch (_e) {
            // ignore
        }
        try {
            this._menu?.destroy?.();
        } catch (_e) {
            // ignore
        }
        this._menu = null;
        this._manager = null;
        this._source = null;
    }

    _adoptStockBox(stock) {
        const box = stock?.box;
        const parent = box?.get_parent();
        if (!box || !parent)
            return;
        this._stockBox = box;
        this._stockBoxParent = parent;
        parent.remove_child(box);
        this._menu.box.add_child(box);
        box.x_expand = true;
        box.opacity = 255;
        box.set_style(null);
        box.show();
    }

    _queueStockRestore(stock) {
        this._cancelStockRestore();
        this._restoreIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._restoreIdleId = 0;
            if (this._stock === stock) {
                restoreStockMenu(stock);
                this._queueFit();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelStockRestore() {
        if (!this._restoreIdleId)
            return;
        GLib.source_remove(this._restoreIdleId);
        this._restoreIdleId = 0;
    }

    _releaseStockBox() {
        const box = this._stockBox;
        const parent = this._stockBoxParent;
        this._stockBox = null;
        this._stockBoxParent = null;
        if (!box)
            return;
        try {
            if (this._menu?.box && box.get_parent() === this._menu.box)
                this._menu.box.remove_child(box);
            if (parent && !box.get_parent())
                parent.add_child(box);
        } catch (_e) {
            // Stock menu may already be gone.
        }
    }

    _hideStockHeader(menu, hide) {
        const header = menu?._header;
        if (!header)
            return;
        try {
            header.visible = !hide;
        } catch (_e) {
            // ignore
        }
    }

    _restoreStockActor(menu) {
        const qs = getQuickSettings();
        const overlay = qs?.menu?._overlay;
        const actor = menu?.actor;
        if (!overlay || !actor)
            return;
        try {
            if (!actor.get_parent())
                overlay.add_child(actor);
            actor.hide();
            actor.height = 0;
        } catch (_e) {
            // Overlay may be gone during disable.
        }
    }

    _watchQuickSettings() {
        const menu = getQuickSettings()?.menu;
        if (!menu)
            return;
        try {
            this._qsId = menu.connect('open-state-changed', (_m, isOpen) => {
                if (!isOpen)
                    this.close();
            });
        } catch (_e) {
            this._qsId = 0;
        }
    }

    _unwatchQuickSettings() {
        const menu = getQuickSettings()?.menu;
        if (menu && this._qsId) {
            try {
                menu.disconnect(this._qsId);
            } catch (_e) {
                // ignore
            }
        }
        this._qsId = 0;
    }
}
