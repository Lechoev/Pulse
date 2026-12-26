// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {fadeActorTo, softPop} from './animation.js';
import {PulseBatteryIndicator} from './battery.js';
import {
    CELL,
    COLUMNS,
    GAP,
    PREVIEW_ANIM_MS,
    PulseGrid,
    gridSize,
    placeWithDisplacement,
    snapToCell,
    snapToCellHysteresis,
} from './grid.js';
import {PulseDetailOverlay} from './detailOverlay.js';
import {PulseGroupTile} from './groupTile.js';
import {
    GROUP_MAX_MEMBERS,
    groupSizeForMembers,
    isGroupEntry,
} from './layoutStore.js';
import {PulsePowerButton} from './powerMenu.js';
import {PulseMediaTile} from './mediaTileSeg.js';
import {PulseSliderTile} from './sliderTile.js';
import {PulseTile} from './tile.js';

export const PulsePanel = GObject.registerClass(
class PulsePanel extends St.BoxLayout {
    _init({registry, layoutStore, extension = null}) {
        super._init({
            style_class: 'pulse-panel',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });

        this._registry = registry;
        this._store = layoutStore;
        this._extension = extension;
        this._editMode = false;
        this._adapters = new Map();
        this._dragId = null;
        this._dragOrigin = null;
        this._dragPointerOffset = null;
        this._dragBaseline = null;
        this._dragPreview = null;
        this._dragSnap = null;
        this._mergeHoverId = null;
        this._resizeId = null;
        this._resizeEdge = null;
        this._resizeStart = null;
        this._resizeOrigin = null;
        this._resizePreview = null;
        this._resizeBaseline = null;
        this._resizePacked = null;
        this._resizePixelStart = null;
        this._reloading = false;
        this._reloadQueued = false;
        this._suppressStoreReload = false;

        this._header = new St.BoxLayout({
            style_class: 'pulse-header',
            x_expand: true,
        });
        this.add_child(this._header);

        // Left: battery percent. Right: Edit + Power menu.
        this._battery = new PulseBatteryIndicator();
        this._header.add_child(this._battery);
        this._header.add_child(new St.Widget({x_expand: true}));

        this._editIcon = new St.Icon({
            style_class: 'pulse-edit-icon',
            icon_size: 16,
        });
        this._editButton = new St.Button({
            style_class: 'pulse-edit-button',
            child: this._editIcon,
            can_focus: true,
            reactive: true,
            accessible_name: 'Edit',
        });
        this._header.add_child(this._editButton);
        this._editButton.connect('clicked', () => this.setEditMode(!this._editMode));
        this._syncEditIcon();

        this._powerButton = new PulsePowerButton();
        this._header.add_child(this._powerButton);

        this._content = new St.Widget({
            style_class: 'pulse-content',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
        });
        this.add_child(this._content);

        this._grid = new PulseGrid();
        this._grid.x_expand = true;
        this._grid.y_expand = true;
        this._grid.x_align = Clutter.ActorAlign.FILL;
        this._grid.y_align = Clutter.ActorAlign.START;
        this._content.add_child(this._grid);

        this._detail = new PulseDetailOverlay();
        this._detail.x_expand = true;
        this._detail.y_expand = true;
        this._detail.x_align = Clutter.ActorAlign.FILL;
        this._detail.y_align = Clutter.ActorAlign.FILL;
        this._content.add_child(this._detail);
        this._detail.connect('closed', () => {
            this._grid.reactive = true;
            fadeActorTo(this._grid, 255, {duration: 220});
        });

        this._tray = new St.BoxLayout({
            style_class: 'pulse-tray',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            visible: false,
        });
        this.add_child(this._tray);

        this._trayLabel = new St.Label({
            text: 'Hidden',
            style_class: 'pulse-tray-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._tray.add_child(this._trayLabel);

        this._trayIcons = new St.BoxLayout({
            style_class: 'pulse-tray-icons',
            x_expand: true,
        });
        this._tray.add_child(this._trayIcons);

        this._layoutChanged = () => {
            if (this._suppressStoreReload)
                return;
            this.reload({animate: true});
        };
        this._store.connect(this._layoutChanged);
        this.reload({animate: false});
    }

    destroy() {
        this._detail?.close({silent: true});
        this._store.disconnect(this._layoutChanged);
        for (const adapter of this._adapters.values())
            adapter.destroy();
        this._adapters.clear();
        this._grid.clearTiles();
        try {
            this._battery?.destroy?.();
        } catch (_e) {
            // ignore
        }
        try {
            this._powerButton?.destroy?.();
        } catch (_e) {
            // ignore
        }
        super.destroy();
    }

    setEditMode(editMode) {
        this._editMode = !!editMode;
        this._editButton.accessible_name = this._editMode ? 'Done' : 'Edit';
        this._syncEditIcon();
        if (this._editMode) {
            this._detail?.close({silent: true});
            this.add_style_class_name('pulse-panel-edit');
        } else {
            this.remove_style_class_name('pulse-panel-edit');
        }

        this._grid.forEachActor(actor => actor.setEditMode?.(this._editMode));
        this._rebuildTray();
    }

    _openTileMenu(id) {
        if (this._editMode)
            return;

        const adapter = this._ensureAdapter(id);
        if (!adapter)
            return;

        const title = adapter.getMenuTitle?.() || adapter.getState()?.title || id;
        const iconName = adapter.getMenuIconName?.() || adapter.getState()?.iconName;

        const toggle = adapter.getMenuToggle?.();
        if (toggle?.menu) {
            this._grid.reactive = false;
            fadeActorTo(this._grid, 72, {duration: 200});
            if (this._detail.openStockMenu(toggle, {title, iconName}))
                return;
            this._grid.reactive = true;
            fadeActorTo(this._grid, 255, {duration: 160});
        }

        const items = adapter.getMenuItems?.();
        if (items?.length) {
            this._grid.reactive = false;
            fadeActorTo(this._grid, 72, {duration: 200});
            this._detail.openItemList({title, iconName}, items);
            return;
        }

        // Last resort: keep previous settings navigation.
        adapter.openSettings?.();
    }

    _syncEditIcon() {
        const fileName = this._editMode ? 'check-symbolic.svg' : 'edit-symbolic.svg';
        const gicon = this._loadIcon(fileName);
        if (gicon) {
            this._editIcon.gicon = gicon;
            return;
        }
        this._editIcon.icon_name = this._editMode
            ? 'object-select-symbolic'
            : 'document-edit-symbolic';
    }

    _loadIcon(fileName) {
        try {
            const file = this._extension?.dir?.get_child('icons')?.get_child(fileName);
            if (!file || !file.query_exists(null))
                return null;
            return new Gio.FileIcon({file});
        } catch (_e) {
            return null;
        }
    }

    reload({animate = true} = {}) {
        if (this._reloading) {
            this._reloadQueued = true;
            return;
        }

        this._reloading = true;
        try {
            const visible = this._store.getVisibleLayout().filter(entry =>
                this._entryIsAvailable(entry));

            this._grid.setTiles(visible, entry => this._createTile(entry), {animate});

            for (const entry of visible) {
                const actor = this._grid.getActor(entry.id);
                actor?.setEditMode?.(this._editMode);
                actor?.setSpan?.(entry.colSpan, entry.rowSpan);
                this._applyEntryState(entry, actor);
            }

            this._rebuildTray();
        } finally {
            this._reloading = false;
            if (this._reloadQueued) {
                this._reloadQueued = false;
                this.reload({animate});
            }
        }
    }

    _ensureAdapter(id) {
        if (!this._registry.has(id))
            return null;
        let adapter = this._adapters.get(id);
        if (!adapter) {
            adapter = this._registry.createAdapter(id);
            if (adapter) {
                this._adapters.set(id, adapter);
                adapter.connect(state => this._onAdapterAvailability(id, state));
            }
        } else {
            adapter.ensureAttached?.();
        }
        return adapter;
    }

    _entryIsAvailable(entry) {
        if (isGroupEntry(entry)) {
            return entry.members.some(id => {
                const adapter = this._ensureAdapter(id);
                return adapter?.getState()?.available !== false;
            });
        }
        const adapter = this._ensureAdapter(entry.id);
        return adapter?.getState()?.available !== false;
    }

    _applyEntryState(entry, actor) {
        if (!actor)
            return;
        if (isGroupEntry(entry) || actor.kind === 'group') {
            // Reused group actors must pick up new members (3rd+ merge bug).
            actor.setMembers?.(
                entry.members ?? actor.members ?? [],
                this._memberAdapters(entry.members ?? []));
            actor.refresh?.();
            actor.applyState?.(null);
            return;
        }
        actor.applyState?.(this._ensureAdapter(entry.id)?.getState());
    }

    _onAdapterAvailability(id, state) {
        if (this._reloading || this._editMode)
            return;
        // Member may live inside a group tile.
        const layout = this._store.getLayout();
        const host = layout.find(e =>
            e.id === id || (isGroupEntry(e) && e.members.includes(id)));
        if (!host)
            return;
        const actor = this._grid.getActor(host.id);
        const shouldShow = this._entryIsAvailable(host) && !host.hidden;
        if (!!actor === shouldShow) {
            if (actor?.kind === 'group')
                actor.refresh?.();
            return;
        }
        this.reload({animate: true});
    }

    _memberAdapters(members) {
        const map = new Map();
        for (const id of members) {
            const adapter = this._ensureAdapter(id);
            if (adapter)
                map.set(id, adapter);
        }
        return map;
    }

    _createTile(entry) {
        let actor;

        if (isGroupEntry(entry)) {
            actor = new PulseGroupTile({
                id: entry.id,
                members: entry.members,
                adapters: this._memberAdapters(entry.members),
                editMode: this._editMode,
                colSpan: entry.colSpan,
                rowSpan: entry.rowSpan,
            });
            actor.connect('request-activate-member', (_a, memberId) => {
                this._activateMember(memberId);
            });
            actor.connect('request-extract-member', (_a, memberId) => {
                this._extractMember(actor.tileId, memberId);
            });
        } else {
            const def = this._registry.get(entry.id);
            const adapter = this._ensureAdapter(entry.id);
            if (!def)
                return null;

            if (def.kind === 'slider') {
                actor = new PulseSliderTile({
                    id: entry.id,
                    adapter,
                    editMode: this._editMode,
                });
            } else if (def.kind === 'media') {
                actor = new PulseMediaTile({
                    id: entry.id,
                    adapter,
                    editMode: this._editMode,
                    colSpan: entry.colSpan,
                    rowSpan: entry.rowSpan,
                });
            } else {
                actor = new PulseTile({
                    id: entry.id,
                    kind: def.kind,
                    adapter,
                    editMode: this._editMode,
                    colSpan: entry.colSpan,
                    rowSpan: entry.rowSpan,
                });
            }

            if (def.kind === 'hybrid') {
                actor.connect('request-menu', () => {
                    this._openTileMenu(entry.id);
                });
            }
        }

        actor.connect('request-hide', () => {
            this._store.updateEntry(entry.id, {hidden: true});
        });
        actor.connect('drag-begin', () => {
            if (!this._editMode)
                return;
            this._beginDrag(entry.id);
        });
        actor.connect('drag-update', (_a, x, y) => {
            if (!this._editMode || !this._dragId)
                return;
            this._onDragUpdate(x, y);
        });
        actor.connect('drag-end', (_a, x, y) => {
            if (!this._editMode)
                return;
            this._onDragEnd(x, y);
        });

        actor.connect('resize-begin', (_a, edge) => {
            if (!this._editMode)
                return;
            this._resizeId = entry.id;
            this._resizeEdge = edge;
            const live = this._grid.getPlaced().find(e => e.id === entry.id);
            this._resizeOrigin = live
                ? {col: live.col, row: live.row}
                : {col: 0, row: 0};
            this._resizeStart = live
                ? {colSpan: live.colSpan, rowSpan: live.rowSpan}
                : {colSpan: 1, rowSpan: 1};
            this._resizePreview = {...this._resizeStart};
            this._resizeBaseline = this._grid.getPlaced();
            this._resizePacked = null;
            const tile = this._grid.getActor(entry.id);
            this._resizePixelStart = tile
                ? {x: tile.x, y: tile.y, width: tile.width, height: tile.height}
                : null;
            this._grid.clearPreviewKey();
        });
        actor.connect('resize-update', (_a, edge, dx, dy) => {
            if (!this._editMode)
                return;
            this._onResizeUpdate(edge, dx, dy);
        });
        actor.connect('resize-end', () => {
            if (!this._editMode)
                return;
            this._onResizeEnd();
        });

        return actor;
    }

    _beginDrag(id) {
        this._dragId = id;
        const tile = this._grid.getActor(id);
        if (!tile)
            return;
        const [px, py] = global.get_pointer();
        const local = this._grid.transform_stage_point(px, py);
        this._dragOrigin = {x: tile.x, y: tile.y};
        this._dragPointerOffset = local[0]
            ? {x: local[1] - tile.x, y: local[2] - tile.y}
            : {x: tile.width / 2, y: tile.height / 2};
        this._dragBaseline = this._grid.getPlaced();
        this._dragPreview = null;
        this._dragSnap = snapToCell(tile.x, tile.y);
        this._grid.clearPreviewKey();
        tile.remove_all_transitions();
        tile.set_pivot_point(0.5, 0.5);
        tile.ease({
            opacity: 230,
            scale_x: 1.03,
            scale_y: 1.03,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        this._grid.set_child_above_sibling(tile, null);
    }

    _activateMember(memberId) {
        if (this._editMode)
            return;
        const adapter = this._ensureAdapter(memberId);
        adapter?.activate?.();
    }

    _extractMember(groupId, memberId) {
        if (!this._editMode)
            return;
        const def = this._registry.get(memberId);
        this._store.extractMember(groupId, memberId, {
            colSpan: def?.defaultColSpan ?? 1,
            rowSpan: def?.defaultRowSpan ?? 1,
        });
    }

    _onDragUpdate(stageX, stageY) {
        const actor = this._grid.getActor(this._dragId);
        if (!actor || !this._dragPointerOffset || !this._dragBaseline)
            return;
        const local = this._grid.transform_stage_point(stageX, stageY);
        if (!local[0])
            return;

        actor.remove_all_transitions();
        actor.set_position(
            Math.round(local[1] - this._dragPointerOffset.x),
            Math.round(local[2] - this._dragPointerOffset.y));
        this._grid.clampActorPosition(actor);

        const mergeTarget = this._findMergeTarget(this._dragId, actor);
        this._setMergeHover(mergeTarget);

        if (mergeTarget) {
            // macOS-style: freeze neighbors, don't shove the target away.
            actor.opacity = 200;
            actor.scale_x = 0.92;
            actor.scale_y = 0.92;
            this._dragPreview = null;
            this._grid.applyPreviewLayout(this._dragBaseline, {
                skipIds: [this._dragId],
                animate: true,
                duration: PREVIEW_ANIM_MS,
            });
            return;
        }

        actor.opacity = 230;
        actor.scale_x = 1.03;
        actor.scale_y = 1.03;

        const snap = snapToCellHysteresis(actor.x, actor.y, this._dragSnap);
        this._dragSnap = snap;
        const packed = placeWithDisplacement(
            this._dragBaseline, this._dragId, snap.col, snap.row);
        this._dragPreview = packed;
        this._grid.applyPreviewLayout(packed.placed, {
            skipIds: [this._dragId],
            animate: true,
            duration: PREVIEW_ANIM_MS,
        });
    }

    _onDragEnd(_stageX, _stageY) {
        const dragId = this._dragId;
        const preview = this._dragPreview;
        const baseline = this._dragBaseline;
        const snap = this._dragSnap;
        const mergeTarget = this._mergeHoverId;
        this._dragId = null;
        this._dragOrigin = null;
        this._dragPointerOffset = null;
        this._dragBaseline = null;
        this._dragPreview = null;
        this._dragSnap = null;
        this._setMergeHover(null);
        this._grid.clearPreviewKey();
        if (!dragId)
            return;

        const actor = this._grid.getActor(dragId);
        if (!actor) {
            this.reload({animate: true});
            return;
        }

        if (mergeTarget) {
            actor.remove_all_transitions();
            actor.set_pivot_point(0.5, 0.5);
            const targetActor = this._grid.getActor(mergeTarget);
            if (targetActor)
                softPop(targetActor, {duration: 180});
            actor.ease({
                opacity: 0,
                scale_x: 0.8,
                scale_y: 0.8,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_IN_CUBIC,
            });
            const groupId = this._store.mergeEntries(dragId, mergeTarget);
            if (groupId) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
                    const group = this._grid.getActor(groupId);
                    if (group)
                        softPop(group);
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
        }

        actor.scale_x = 1;
        actor.scale_y = 1;
        actor.opacity = 255;

        const cell = snap ?? snapToCell(actor.x, actor.y);
        const packed = preview ?? placeWithDisplacement(
            baseline ?? this._grid.getPlaced(), dragId, cell.col, cell.row);
        this._commitPackedLayout(packed);
    }

    _setMergeHover(targetId) {
        if (this._mergeHoverId === targetId)
            return;
        if (this._mergeHoverId) {
            this._grid.getActor(this._mergeHoverId)?.setMergeHover?.(false);
        }
        this._mergeHoverId = targetId;
        if (targetId)
            this._grid.getActor(targetId)?.setMergeHover?.(true);
    }

    _findMergeTarget(dragId, actor) {
        const cx = actor.x + actor.width / 2;
        const cy = actor.y + actor.height / 2;
        let best = null;
        let bestDist = Infinity;
        const layout = this._store.getLayout();
        const source = layout.find(e => e.id === dragId);
        const sourceCount = isGroupEntry(source)
            ? source.members.length
            : 1;

        for (const entry of this._grid.getPlaced()) {
            if (entry.id === dragId)
                continue;
            const otherKind = this._registry.get(entry.id)?.kind;
            if (otherKind === 'slider' || otherKind === 'media')
                continue;
            const other = this._grid.getActor(entry.id);
            if (!other || other.kind === 'slider' || other.kind === 'media')
                continue;

            const live = layout.find(e => e.id === entry.id) ?? entry;
            const targetCount = isGroupEntry(live) ? live.members.length : 1;
            if (targetCount + sourceCount > GROUP_MAX_MEMBERS)
                continue;

            // Center of dragged tile must land inside target (with slight inset).
            const inset = 8;
            if (cx < other.x + inset || cx > other.x + other.width - inset ||
                cy < other.y + inset || cy > other.y + other.height - inset)
                continue;

            const ox = other.x + other.width / 2;
            const oy = other.y + other.height / 2;
            const dist = Math.hypot(cx - ox, cy - oy);
            if (dist < bestDist) {
                bestDist = dist;
                best = entry.id;
            }
        }
        return best;
    }

    _onResizeUpdate(edge, dx, dy) {
        if (!this._resizeId || !this._resizeStart || !this._resizeOrigin)
            return;
        const entry = this._store.getLayout().find(e => e.id === this._resizeId);
        const def = this._registry.get(this._resizeId);
        // Groups: only 2×1 (2 icons) or 2×2 (3–4 icons). Size follows member count.
        let minColSpan;
        let maxColSpan;
        let minRowSpan;
        let maxRowSpan;
        if (isGroupEntry(entry)) {
            const forced = groupSizeForMembers(entry.members?.length ?? 2);
            minColSpan = forced.colSpan;
            maxColSpan = forced.colSpan;
            minRowSpan = forced.rowSpan;
            maxRowSpan = forced.rowSpan;
        } else {
            minColSpan = def?.minColSpan ?? 1;
            maxColSpan = def?.maxColSpan ?? 4;
            minRowSpan = def?.minRowSpan ?? 1;
            maxRowSpan = def?.maxRowSpan ?? 2;
        }

        const step = CELL + GAP;
        const start = this._resizePixelStart ?? {
            x: this._resizeOrigin.col * step,
            y: this._resizeOrigin.row * step,
            ...gridSize(this._resizeStart.colSpan, this._resizeStart.rowSpan),
        };

        // Live pixel follow under the finger.
        let px = start.x;
        let py = start.y;
        let pw = start.width;
        let ph = start.height;
        if (edge === 'e')
            pw = start.width + dx;
        else if (edge === 'w') {
            px = start.x + dx;
            pw = start.width - dx;
        } else if (edge === 's')
            ph = start.height + dy;
        else if (edge === 'n') {
            py = start.y + dy;
            ph = start.height - dy;
        }

        const minSize = gridSize(minColSpan, minRowSpan);
        const maxSize = gridSize(maxColSpan, maxRowSpan);
        pw = clamp(pw, minSize.width, maxSize.width);
        ph = clamp(ph, minSize.height, maxSize.height);
        if (edge === 'w')
            px = start.x + start.width - pw;
        if (edge === 'n')
            py = start.y + start.height - ph;

        this._grid.previewActorPixels(this._resizeId, px, py, pw, ph);

        // Discrete grid snap for displacement (with hysteresis via hold).
        let colSpan = this._resizeStart.colSpan;
        let rowSpan = this._resizeStart.rowSpan;
        if (edge === 'e')
            colSpan = this._resizeStart.colSpan + Math.round(dx / step);
        else if (edge === 'w')
            colSpan = this._resizeStart.colSpan + Math.round(-dx / step);
        else if (edge === 's')
            rowSpan = this._resizeStart.rowSpan + Math.round(dy / step);
        else if (edge === 'n')
            rowSpan = this._resizeStart.rowSpan + Math.round(-dy / step);

        colSpan = clamp(colSpan, minColSpan, maxColSpan);
        rowSpan = clamp(rowSpan, minRowSpan, maxRowSpan);

        let col = this._resizeOrigin.col;
        let row = this._resizeOrigin.row;
        if (edge === 'w')
            col = this._resizeOrigin.col + this._resizeStart.colSpan - colSpan;
        if (edge === 'n')
            row = this._resizeOrigin.row + this._resizeStart.rowSpan - rowSpan;
        col = clamp(col, 0, COLUMNS - colSpan);
        row = Math.max(0, row);

        this._resizePreview = {colSpan, rowSpan, col, row};

        const baseline = (this._resizeBaseline ?? []).map(entry => {
            if (entry.id !== this._resizeId)
                return {...entry};
            return {...entry, colSpan, rowSpan, col, row};
        });
        const packed = placeWithDisplacement(baseline, this._resizeId, col, row);
        this._resizePacked = packed;
        this._grid.applyPreviewLayout(packed.placed, {
            skipIds: [this._resizeId],
            animate: true,
            duration: PREVIEW_ANIM_MS,
        });
    }

    _onResizeEnd() {
        const id = this._resizeId;
        const packed = this._resizePacked;
        const preview = this._resizePreview;
        const baseline = this._resizeBaseline;
        this._resizeId = null;
        this._resizeEdge = null;
        this._resizeStart = null;
        this._resizeOrigin = null;
        this._resizePreview = null;
        this._resizeBaseline = null;
        this._resizePacked = null;
        this._resizePixelStart = null;
        this._grid.clearPreviewKey();

        if (!id)
            return;

        if (packed) {
            this._commitPackedLayout(packed);
            return;
        }

        if (!preview) {
            this.reload({animate: true});
            return;
        }

        const entries = (baseline ?? this._grid.getPlaced()).map(entry => {
            if (entry.id !== id)
                return {...entry};
            return {
                ...entry,
                colSpan: preview.colSpan,
                rowSpan: preview.rowSpan,
                col: preview.col ?? entry.col,
                row: preview.row ?? entry.row,
            };
        });
        const col = preview.col ?? 0;
        const row = preview.row ?? 0;
        this._commitPackedLayout(placeWithDisplacement(entries, id, col, row));
    }

    _commitPackedLayout(packed) {
        const byId = new Map(this._store.getLayout().map(e => [e.id, e]));
        const nextLayout = [
            ...packed.placed.map(e => {
                const prev = byId.get(e.id);
                if (isGroupEntry(prev) || isGroupEntry(e)) {
                    const members = [...(e.members || prev?.members || [])]
                        .slice(0, GROUP_MAX_MEMBERS);
                    const size = groupSizeForMembers(members.length);
                    return {
                        id: e.id,
                        type: 'group',
                        members,
                        colSpan: size.colSpan,
                        rowSpan: size.rowSpan,
                        hidden: false,
                    };
                }
                return {
                    id: e.id,
                    colSpan: e.colSpan,
                    rowSpan: e.rowSpan,
                    hidden: false,
                };
            }),
            ...this._store.getHiddenLayout(),
        ];

        this._suppressStoreReload = true;
        this._store.setLayout(nextLayout);
        this._suppressStoreReload = false;

        this._grid.setTiles(
            nextLayout.filter(e => !e.hidden),
            entry => this._createTile(entry),
            {animate: true, placed: packed});

        for (const entry of packed.placed) {
            const tile = this._grid.getActor(entry.id);
            tile?.setEditMode?.(this._editMode);
            tile?.setSpan?.(entry.colSpan, entry.rowSpan);
            this._applyEntryState(
                nextLayout.find(e => e.id === entry.id) ?? entry,
                tile);
            if (tile)
                tile.opacity = 255;
        }
        this._rebuildTray();
    }

    _rebuildTray() {
        this._trayIcons.destroy_all_children();
        const hidden = this._store.getHiddenLayout();
        this._tray.visible = this._editMode;

        if (!this._editMode)
            return;

        if (hidden.length === 0) {
            this._trayLabel.text = 'No hidden tiles';
            return;
        }

        this._trayLabel.text = 'Add';
        for (const entry of hidden) {
            const def = this._registry.get(entry.id);
            const button = new St.Button({
                style_class: 'pulse-tray-item',
                child: new St.Icon({
                    icon_name: def?.iconName || 'application-x-addon-symbolic',
                    icon_size: 18,
                }),
                reactive: true,
                can_focus: true,
            });
            button.connect('clicked', () => {
                this._store.updateEntry(entry.id, {hidden: false});
            });
            this._trayIcons.add_child(button);
        }
    }
});

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
