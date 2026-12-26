// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

/** The board is always four tiles wide, in normal mode and in edit mode. */
export const COLUMNS = 4;
/** Current design size. The live cell never grows past this. */
export const CELL_MAX = 96;
export const CELL_MIN = 56;
export const GAP_RATIO = 14 / 96;
export const LAYOUT_ANIM_MS = 420;
export const PREVIEW_ANIM_MS = 340;

/** Live cell geometry. Updated by setCellSize() and read by layout code. */
export let CELL = CELL_MAX;
export let GAP = 14;
export let STEP = CELL + GAP;

export function getCell() {
    return CELL;
}

export function getGap() {
    return GAP;
}

export function getStep() {
    return STEP;
}

export function cellScale() {
    return CELL / CELL_MAX;
}

/** Design radius at CELL_MAX. Half of CELL_MAX is a full circle on a 1×1 tile. */
export const TILE_RADIUS_DEFAULT = 28;
export const TILE_RADIUS_FRAC_DEFAULT = TILE_RADIUS_DEFAULT / (CELL_MAX / 2);

/** Live corner-radius fraction. 0 is square, 1 is a circle on a 1×1 tile. */
export let TILE_RADIUS_FRAC = TILE_RADIUS_FRAC_DEFAULT;

export function getTileRadiusFrac() {
    return TILE_RADIUS_FRAC;
}

/** @returns {boolean} true when the live radius fraction actually changed */
export function setTileRadiusFrac(frac) {
    const next = Math.max(0, Math.min(1, Number(frac)));
    const value = Number.isFinite(next) ? next : TILE_RADIUS_FRAC_DEFAULT;
    if (Math.abs(value - TILE_RADIUS_FRAC) < 0.0005)
        return false;
    TILE_RADIUS_FRAC = value;
    return true;
}

/**
 * Corner radius tracks the cell and the edit-mode Radius slider.
 * A fixed 28px radius turns a shrunk square into a circle; scaling with
 * the cell keeps the same rounded-rectangle shape.
 */
export function tileRadius() {
    const maxRadius = Math.max(0, CELL / 2);
    return Math.round(TILE_RADIUS_FRAC * maxRadius);
}

/**
 * Largest cell that still fits a 4-column board into availableWidth,
 * never larger than the current design size.
 */
export function maxCellForWidth(availableWidth) {
    const width = Number(availableWidth) || 0;
    if (width <= 0)
        return CELL_MAX;
    const fitted = Math.floor(width / (COLUMNS + (COLUMNS - 1) * GAP_RATIO));
    return Math.max(CELL_MIN, Math.min(CELL_MAX, fitted));
}

/** @returns {boolean} true when the live cell size actually changed */
export function setCellSize(cell) {
    const next = Math.max(CELL_MIN, Math.min(CELL_MAX, Math.round(cell) || CELL_MAX));
    const gap = Math.max(6, Math.round(next * GAP_RATIO));
    if (next === CELL && gap === GAP)
        return false;
    CELL = next;
    GAP = gap;
    STEP = CELL + GAP;
    return true;
}

/** Horizontal sliders stay 2–4 columns wide; vertical sliders stay one column. */
function packedColSpan(entry) {
    let colSpan = Math.max(1, entry.colSpan || 1);
    if (entry.orientation === 'vertical')
        colSpan = 1;
    else if (entry.kind === 'slider')
        colSpan = Math.max(2, Math.min(COLUMNS, colSpan));
    return Math.min(COLUMNS, colSpan);
}

function packedRowSpan(entry) {
    if (entry.orientation === 'vertical')
        return Math.max(2, Math.min(4, entry.rowSpan || 2));
    if (entry.kind === 'slider' || entry.orientation === 'horizontal')
        return 1;
    return Math.max(1, entry.rowSpan || 1);
}

export function packLayout(entries) {
    const occupied = [];
    const placed = [];
    let maxRow = 0;

    for (const entry of entries) {
        const colSpan = packedColSpan(entry);
        const rowSpan = packedRowSpan(entry);
        const spot = findSpot(occupied, colSpan, rowSpan);
        occupy(occupied, spot.col, spot.row, colSpan, rowSpan);
        placed.push({
            ...entry,
            col: spot.col,
            row: spot.row,
            colSpan,
            rowSpan,
        });
        maxRow = Math.max(maxRow, spot.row + rowSpan);
    }

    return {placed, rows: Math.max(1, maxRow)};
}

/**
 * Split an ordered layout into pages that each pack within maxRows.
 * A tile that does not fit on the current page starts the next one.
 */
export function splitPages(entries, maxRows) {
    const limit = Math.max(1, maxRows || 1);
    const pages = [];
    let bucket = [];
    for (const entry of entries ?? []) {
        const next = [...bucket, entry];
        if (bucket.length && packLayout(next).rows > limit) {
            pages.push(bucket);
            bucket = [entry];
        } else {
            bucket = next;
        }
    }
    if (bucket.length || !pages.length)
        pages.push(bucket);
    return pages;
}

/**
 * Place dragId at col/row. Tiles that already have positions keep them when free;
 * only overlapping ones are moved to the next free spot.
 * entries may include col/row from the live grid (preferred) or be order-only.
 */
export function placeWithDisplacement(entries, dragId, col, row) {
    const dragged = entries.find(e => e.id === dragId);
    if (!dragged)
        return packLayout(entries);

    const colSpan = packedColSpan(dragged);
    const rowSpan = packedRowSpan(dragged);
    col = clamp(col, 0, COLUMNS - colSpan);
    row = Math.max(0, row);

    const occupied = [];
    occupy(occupied, col, row, colSpan, rowSpan);

    const placed = [{
        ...dragged,
        col,
        row,
        colSpan,
        rowSpan,
    }];

    const others = entries.filter(e => e.id !== dragId);
    const displaced = [];

    for (const entry of others) {
        const spanC = packedColSpan(entry);
        const spanR = packedRowSpan(entry);
        const hasPos = Number.isInteger(entry.col) && Number.isInteger(entry.row);

        if (hasPos && fits(occupied, entry.col, entry.row, spanC, spanR)) {
            occupy(occupied, entry.col, entry.row, spanC, spanR);
            placed.push({
                ...entry,
                col: entry.col,
                row: entry.row,
                colSpan: spanC,
                rowSpan: spanR,
            });
        } else {
            displaced.push({...entry, colSpan: spanC, rowSpan: spanR});
        }
    }

    for (const entry of displaced) {
        const spot = findSpot(occupied, entry.colSpan, entry.rowSpan);
        occupy(occupied, spot.col, spot.row, entry.colSpan, entry.rowSpan);
        placed.push({
            ...entry,
            col: spot.col,
            row: spot.row,
        });
    }

    placed.sort((a, b) => a.row - b.row || a.col - b.col);
    const rows = placed.reduce((m, e) => Math.max(m, e.row + e.rowSpan), 1);
    return {placed, rows};
}

function findSpot(occupied, colSpan, rowSpan) {
    for (let row = 0; ; row++) {
        for (let col = 0; col <= COLUMNS - colSpan; col++) {
            if (fits(occupied, col, row, colSpan, rowSpan))
                return {col, row};
        }
    }
}

function fits(occupied, col, row, colSpan, rowSpan) {
    for (let r = row; r < row + rowSpan; r++) {
        for (let c = col; c < col + colSpan; c++) {
            if (occupied[r]?.[c])
                return false;
        }
    }
    return true;
}

function occupy(occupied, col, row, colSpan, rowSpan) {
    for (let r = row; r < row + rowSpan; r++) {
        if (!occupied[r])
            occupied[r] = [];
        for (let c = col; c < col + colSpan; c++)
            occupied[r][c] = true;
    }
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function gridSize(colSpan, rowSpan) {
    const width = colSpan * CELL + (colSpan - 1) * GAP;
    const height = rowSpan * CELL + (rowSpan - 1) * GAP;
    return {width, height};
}

export function boardSize(rows) {
    return {
        width: COLUMNS * CELL + (COLUMNS - 1) * GAP,
        height: rows * CELL + Math.max(0, rows - 1) * GAP,
    };
}

/** How many rows still fit under the panel height cap. */
export function maxRowsForHeight(maxHeight) {
    const height = Math.max(CELL, Number(maxHeight) || CELL);
    return Math.max(1, Math.floor((height + GAP) / STEP));
}

/** Empty 1×1 cells inside a rows×COLUMNS board. */
export function emptyCells(placed, rows) {
    const occupied = [];
    for (const entry of placed ?? []) {
        occupy(
            occupied,
            entry.col,
            entry.row,
            entry.colSpan || 1,
            entry.rowSpan || 1);
    }
    const cells = [];
    const depth = Math.max(1, rows || 1);
    for (let row = 0; row < depth; row++) {
        for (let col = 0; col < COLUMNS; col++) {
            if (!occupied[row]?.[col])
                cells.push({col, row});
        }
    }
    return cells;
}

export function snapToCell(x, y) {
    return {
        col: Math.max(0, Math.round(x / STEP)),
        row: Math.max(0, Math.round(y / STEP)),
    };
}

/** Keep previous cell until the pointer clearly crosses into another one. */
export function snapToCellHysteresis(x, y, prev, hold = 0.58) {
    const rawCol = x / STEP;
    const rawRow = y / STEP;
    let col = Math.round(rawCol);
    let row = Math.round(rawRow);
    if (prev) {
        if (col !== prev.col && Math.abs(rawCol - prev.col) < hold)
            col = prev.col;
        if (row !== prev.row && Math.abs(rawRow - prev.row) < hold)
            row = prev.row;
    }
    return {
        col: Math.max(0, col),
        row: Math.max(0, row),
    };
}

export function hitTest(placed, x, y) {
    for (const entry of placed) {
        const {width, height} = gridSize(entry.colSpan, entry.rowSpan);
        const left = entry.col * STEP;
        const top = entry.row * STEP;
        if (x >= left && x < left + width && y >= top && y < top + height)
            return entry;
    }
    return null;
}

export const PulseGrid = GObject.registerClass(
class PulseGrid extends St.Widget {
    _init() {
        super._init({
            style_class: 'pulse-grid',
            layout_manager: new Clutter.FixedLayout(),
            x_expand: true,
            clip_to_allocation: false,
        });
        this._placed = [];
        this._actors = new Map();
        this._previewKey = '';
        this._rows = 1;
        this._slotHints = false;
        this._slotMaxRows = 1;
        this._slotActors = new Map();
    }

    /**
     * St.ScrollView sizes its child from preferred size, not from actor.width/height.
     * FixedLayout reports 0 unless the grid publishes the packed board size.
     */
    vfunc_get_preferred_width(_forHeight) {
        const width = boardSize(this._displayRows()).width;
        return [width, width];
    }

    vfunc_get_preferred_height(_forWidth) {
        const height = boardSize(this._displayRows()).height;
        return [height, height];
    }

    _boardRows() {
        if (this._previewRows)
            return this._previewRows;
        return Math.max(1, this._rows || 1);
    }

    _displayRows() {
        const packed = this._boardRows();
        if (!this._slotHints)
            return packed;
        return Math.max(packed, this._slotMaxRows || 1);
    }

    setSlotHints(enabled, maxRows = 1) {
        this._slotHints = !!enabled;
        this._slotMaxRows = Math.max(1, maxRows | 0);
        this._syncSlotHints({animate: this.mapped});
    }

    _clearSlotHints() {
        for (const actor of this._slotActors.values())
            actor.destroy();
        this._slotActors.clear();
    }

    _syncSlotHints({animate = false} = {}) {
        if (!this._slotHints) {
            this._clearSlotHints();
            this._applyBoardSize(animate);
            return;
        }

        const rows = this._displayRows();
        const cells = emptyCells(this._placed, rows);
        const keep = new Set(cells.map(cell => `${cell.col},${cell.row}`));
        for (const [key, actor] of this._slotActors) {
            const row = Number(key.split(',')[1]);
            if (row >= rows) {
                actor.destroy();
                this._slotActors.delete(key);
                continue;
            }
            if (!keep.has(key))
                this._hideSlotHint(actor, animate);
        }

        const radius = tileRadius();
        const size = gridSize(1, 1);
        for (const cell of cells) {
            const key = `${cell.col},${cell.row}`;
            let actor = this._slotActors.get(key);
            if (!actor) {
                actor = new St.Widget({
                    style_class: 'pulse-slot-hint',
                    reactive: false,
                    can_focus: false,
                    opacity: 0,
                });
                actor.set_pivot_point(0.5, 0.5);
                actor.scale_x = 0.86;
                actor.scale_y = 0.86;
                this._slotActors.set(key, actor);
                this.add_child(actor);
            }
            actor.set_style(`border-radius: ${radius}px;`);
            actor.set_position(cell.col * STEP, cell.row * STEP);
            actor.set_size(size.width, size.height);
            try {
                this.set_child_below_sibling(actor, null);
            } catch (_e) {
                // The hint may already sit under the tiles.
            }
            this._showSlotHint(actor, animate);
        }

        this._applyBoardSize(animate);
    }

    _showSlotHint(actor, animate) {
        if (!actor)
            return;
        const alreadyShown = actor._pulseSlotShown && actor.visible && actor.opacity > 250;
        actor._pulseSlotShown = true;
        actor.visible = true;
        if (alreadyShown) {
            actor.opacity = 255;
            actor.scale_x = 1;
            actor.scale_y = 1;
            return;
        }
        actor.remove_all_transitions();
        if (!animate || !actor.mapped) {
            actor.opacity = 255;
            actor.scale_x = 1;
            actor.scale_y = 1;
            return;
        }
        actor.ease({
            opacity: 255,
            scale_x: 1,
            scale_y: 1,
            duration: PREVIEW_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _hideSlotHint(actor, animate) {
        if (!actor || actor._pulseSlotShown === false)
            return;
        actor._pulseSlotShown = false;
        actor.remove_all_transitions();
        if (!animate || !actor.mapped) {
            actor.opacity = 0;
            actor.scale_x = 0.86;
            actor.scale_y = 0.86;
            actor.visible = false;
            return;
        }
        actor.ease({
            opacity: 0,
            scale_x: 0.86,
            scale_y: 0.86,
            duration: PREVIEW_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
            onComplete: () => {
                if (actor._pulseSlotShown)
                    return;
                actor.visible = false;
            },
        });
    }

    _applyBoardSize(animate = false) {
        const size = boardSize(this._displayRows());
        if (animate && this.mapped && Math.abs((this.height || 0) - size.height) > 1) {
            this.ease({
                height: size.height,
                duration: LAYOUT_ANIM_MS,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        } else {
            this.remove_all_transitions();
            this.height = size.height;
        }
        this.width = size.width;
        this.queue_relayout();
    }

    clearTiles() {
        for (const actor of this._actors.values())
            actor.destroy();
        this._actors.clear();
        this._placed = [];
        this._clearSlotHints();
    }

    setTiles(entries, createActor, {animate = true, placed: preset = null} = {}) {
        const keep = new Set(entries.map(e => e.id));
        for (const [id, actor] of this._actors) {
            if (!keep.has(id)) {
                actor.destroy();
                this._actors.delete(id);
            }
        }

        const packed = preset ?? packLayout(entries);
        this._placed = packed.placed;
        this._previewKey = '';
        const rows = packed.rows;
        this._rows = rows;

        for (const entry of this._placed) {
            let actor = this._actors.get(entry.id);
            if (!actor) {
                actor = createActor(entry);
                this._actors.set(entry.id, actor);
                this.add_child(actor);
                this._placeActor(actor, entry, false);
            } else {
                this._placeActor(actor, entry, animate);
            }
        }

        this._syncSlotHints({animate});
        const size = boardSize(this._displayRows());
        return {placed: this._placed, rows: this._displayRows(), size};
    }

    /** Reposition the current tiles after CELL/GAP change, without rebuilding actors. */
    relayoutMetrics() {
        const rows = this._placed.reduce((m, e) => Math.max(m, e.row + e.rowSpan), 1);
        this._rows = rows;
        for (const entry of this._placed) {
            const actor = this._actors.get(entry.id);
            if (!actor)
                continue;
            this._placeActor(actor, entry, false);
            actor.setMetrics?.();
        }
        this._syncSlotHints({animate: false});
        return boardSize(this._displayRows());
    }

    /**
     * Live layout preview while dragging/resizing.
     * skipIds keep following the pointer / own size; everyone else animates.
     */
    applyPreviewLayout(placed, {skipIds = [], animate = true, duration = PREVIEW_ANIM_MS} = {}) {
        const skip = new Set(skipIds);
        const key = placed.map(e =>
            `${e.id}:${e.col},${e.row},${e.colSpan}x${e.rowSpan}`).join('|');
        const layoutChanged = key !== this._previewKey;
        if (!layoutChanged) {
            const rows = this._displayRows();
            return {placed, rows, size: boardSize(rows)};
        }

        this._previewKey = key;
        const rows = placed.reduce((m, e) => Math.max(m, e.row + e.rowSpan), 1);
        this._previewRows = rows;
        this._rows = rows;
        this._placed = placed.map(entry => ({...entry}));

        for (const entry of placed) {
            if (skip.has(entry.id))
                continue;
            const actor = this._actors.get(entry.id);
            if (!actor)
                continue;
            this._placeActor(actor, entry, animate, duration);
        }

        this._syncSlotHints({animate});
        const displayRows = this._displayRows();
        return {placed, rows: displayRows, size: boardSize(displayRows)};
    }

    clearPreviewKey() {
        this._previewKey = '';
        this._previewRows = null;
        this._geometryPreview = null;
        this._syncSlotHints({animate: this.mapped});
    }

    previewActorGeometry(id, col, row, colSpan, rowSpan, {
        animate = true,
        duration = PREVIEW_ANIM_MS,
        live = false,
    } = {}) {
        const actor = this._actors.get(id);
        if (!actor)
            return;

        const {width, height} = gridSize(colSpan, rowSpan);
        const x = col * STEP;
        const y = row * STEP;
        const key = `${id}:${x},${y},${width}x${height}`;
        if (!live && this._geometryPreview === key)
            return;
        this._geometryPreview = key;
        actor.setSpan?.(colSpan, rowSpan);

        if (live || !animate || !actor.mapped) {
            actor.remove_all_transitions();
            actor.set_position(x, y);
            actor.set_size(width, height);
            return;
        }

        // Retarget without hard cut: ease from the current mid-animation pose.
        actor.ease({
            x,
            y,
            width,
            height,
            duration,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
        });
    }

    /** Pixel-follow resize while the finger is down; no grid snap yet. */
    previewActorPixels(id, x, y, width, height) {
        const actor = this._actors.get(id);
        if (!actor)
            return;
        this._geometryPreview = null;
        actor.remove_all_transitions();
        actor.set_position(Math.round(x), Math.round(y));
        actor.set_size(Math.round(width), Math.round(height));
    }

    clampActorPosition(actor) {
        if (!actor)
            return;
        const boardW = this.width || boardSize(1).width;
        const boardH = Math.max(this.height || 0, actor.height);
        const maxX = Math.max(0, boardW - actor.width);
        const maxY = Math.max(0, boardH - actor.height);
        actor.x = clamp(Math.round(actor.x), 0, maxX);
        actor.y = clamp(Math.round(actor.y), 0, maxY);
    }

    getPlaced() {
        return this._placed.map(entry => ({...entry}));
    }

    getActor(id) {
        return this._actors.get(id) ?? null;
    }

    /** Drop the id from the map and leave the actor on stage for a crossfade. */
    detachActor(id) {
        const actor = this._actors.get(id) ?? null;
        this._actors.delete(id);
        return actor;
    }

    attachActor(id, actor) {
        if (!id || !actor)
            return;
        this._actors.set(id, actor);
        if (actor.get_parent() !== this)
            this.add_child(actor);
    }

    syncPacked(packed) {
        if (!packed)
            return;
        this._placed = packed.placed;
        this._rows = packed.rows;
        this._previewKey = '';
        this._previewRows = null;
        this._syncSlotHints({animate: this.mapped});
    }

    forEachActor(callback) {
        for (const actor of this._actors.values())
            callback(actor);
    }

    actorAt(x, y) {
        const result = this.transform_stage_point(x, y);
        if (!result[0])
            return null;
        const entry = hitTest(this._placed, result[1], result[2]);
        return entry ? this._actors.get(entry.id) ?? null : null;
    }

    _placeActor(actor, entry, animate, duration = LAYOUT_ANIM_MS) {
        const {width, height} = gridSize(entry.colSpan, entry.rowSpan);
        const x = entry.col * STEP;
        const y = entry.row * STEP;
        actor.setSpan?.(entry.colSpan, entry.rowSpan);

        if (animate && actor.mapped) {
            actor.ease({
                translation_x: 0,
                translation_y: 0,
                opacity: 255,
                scale_x: 1,
                scale_y: 1,
                x,
                y,
                width,
                height,
                duration,
                mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
            });
        } else {
            actor.remove_all_transitions();
            actor.set_position(x, y);
            actor.set_size(width, height);
            actor.translation_x = 0;
            actor.translation_y = 0;
            actor.opacity = 255;
        }
    }
});
