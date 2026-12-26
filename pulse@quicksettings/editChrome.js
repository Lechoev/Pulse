// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

export const RESIZE_HIT = 26;
export const HIDE_SIZE = 18;
export const RESIZE_EDGES = ['nw', 'ne', 'sw', 'se'];

const ARC_RADIUS = 9;
const ARC_INSET = 5;

let _cursorKind = 'default';
let _cursorOwner = null;

function cursorType(kind) {
    if (kind === 'nwse')
        return Clutter.CursorType.NWSE_RESIZE;
    if (kind === 'nesw')
        return Clutter.CursorType.NESW_RESIZE;
    if (kind === 'grabbing')
        return Clutter.CursorType.GRABBING;
    if (kind === 'grab')
        return Clutter.CursorType.GRAB;
    return Clutter.CursorType.DEFAULT;
}

export function resizeCursorKind(edge) {
    return edge === 'ne' || edge === 'sw' ? 'nesw' : 'nwse';
}

export function setEditCursor(kind, actor = null) {
    try {
        const cursor = cursorType(kind);
        _cursorKind = kind;
        _cursorOwner = kind === 'default' ? null : actor;
        actor?.set_cursor_type?.(cursor);
        global.stage?.set_cursor_type?.(cursor);
    } catch (_e) {
        // Cursor API may be unavailable during shell teardown.
    }
}

export function clearEditCursor(actor = null) {
    setEditCursor('default', actor);
}

function arcAngles(edge) {
    if (edge === 'sw')
        return [Math.PI / 2, Math.PI];
    if (edge === 'nw')
        return [Math.PI, Math.PI * 1.5];
    if (edge === 'ne')
        return [Math.PI * 1.5, Math.PI * 2];
    return [0, Math.PI / 2];
}

function arcCenter(edge, w, h) {
    const inset = ARC_INSET + ARC_RADIUS;
    const x = edge === 'nw' || edge === 'sw' ? inset : w - inset;
    const y = edge === 'nw' || edge === 'ne' ? inset : h - inset;
    return [x, y];
}

export function makeResizeHandle(edge = 'se') {
    const arc = new St.DrawingArea({
        style_class: 'pulse-resize-arc',
        reactive: false,
        x_expand: true,
        y_expand: true,
    });
    arc.connect('repaint', area => {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        cr.setSourceRGBA(1, 1, 1, 0.96);
        cr.setLineWidth(2);
        cr.setLineCap(Cairo.LineCap.ROUND);
        const [cx, cy] = arcCenter(edge, w, h);
        const [start, end] = arcAngles(edge);
        cr.arc(cx, cy, ARC_RADIUS, start, end);
        cr.stroke();
        cr.$dispose();
    });

    const handle = new St.Widget({
        style_class: 'pulse-resize-handle',
        layout_manager: new Clutter.BinLayout(),
        reactive: false,
        track_hover: true,
        visible: false,
        opacity: 0,
    });
    handle.set_size(RESIZE_HIT, RESIZE_HIT);
    handle.add_child(arc);
    handle._pulseEdge = edge;
    handle.set_cursor_type?.(cursorType(resizeCursorKind(edge)));
    return handle;
}

export function attachResizeHandles(tile) {
    tile._resizeHandles = {};
    for (const edge of RESIZE_EDGES) {
        const handle = makeResizeHandle(edge);
        tile.add_child(handle);
        handle.connect('button-press-event', (_a, event) =>
            tile._onResizePress(edge, event));
        handle.connect('touch-event', (_a, event) =>
            tile._onHandleTouch(edge, event));
        handle.connect('notify::hover', () => tile._syncEditChrome());
        tile._resizeHandles[edge] = handle;
    }
    tile._resizeHandle = tile._resizeHandles.se;
}

export function placeResizeHandles(tile, width, height) {
    const handles = tile._resizeHandles;
    if (!handles)
        return;
    const right = Math.round(width - RESIZE_HIT + 2);
    const bottom = Math.round(height - RESIZE_HIT + 2);
    const spots = {
        nw: [-2, -2],
        ne: [right, -2],
        sw: [-2, bottom],
        se: [right, bottom],
    };
    for (const edge of RESIZE_EDGES) {
        const handle = handles[edge];
        if (!handle)
            continue;
        handle.set_position(spots[edge][0], spots[edge][1]);
        handle.set_size(RESIZE_HIT, RESIZE_HIT);
    }
}

export function raiseResizeHandles(tile) {
    for (const handle of Object.values(tile._resizeHandles || {})) {
        if (handle.visible)
            tile.set_child_above_sibling(handle, null);
    }
}

export function placeHideButton(button, width) {
    if (!button)
        return;
    button.set_size(HIDE_SIZE, HIDE_SIZE);
    button.set_position(
        Math.round(width - HIDE_SIZE / 2),
        Math.round(-HIDE_SIZE / 2));
}

export function syncPointer() {
    try {
        global.sync_pointer?.();
    } catch (_e) {
        // Pointer sync is unavailable during teardown.
    }
}

function pointerInside(actor) {
    if (!actor)
        return false;
    try {
        const [px, py] = global.get_pointer();
        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        if (![px, py, x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0)
            return false;
        return px >= x && py >= y && px < x + w && py < y + h;
    } catch (_e) {
        return false;
    }
}

function hoveredResizeEdge(tile) {
    if (tile._resizing && tile._resizeEdge)
        return tile._resizeEdge;
    for (const edge of RESIZE_EDGES) {
        if (pointerInside(tile._resizeHandles?.[edge]))
            return edge;
    }
    return null;
}

function chromeActive(tile) {
    if (tile._dragging || tile._resizing)
        return true;
    if (pointerInside(tile) || pointerInside(tile._hideButton))
        return true;
    for (const handle of Object.values(tile._resizeHandles || {})) {
        if (pointerInside(handle))
            return true;
    }
    return false;
}

export function syncEditChrome(tile, {showResize = true} = {}) {
    const editing = !!tile._editMode && !tile._colorPickMode;
    const show = editing && chromeActive(tile);
    if (show)
        tile.add_style_class_name('pulse-tile-chrome');
    else
        tile.remove_style_class_name('pulse-tile-chrome');

    if (tile._hideButton) {
        tile._hideButton.visible = show;
        tile._hideButton.opacity = show ? 255 : 0;
        tile._hideButton.reactive = show;
        if (show)
            tile._hideButton.set_cursor_type?.(Clutter.CursorType.GRAB);
        if (!tile._hideButton._pulseHoverBound) {
            tile._hideButton._pulseHoverBound = true;
            tile._hideButton.connect('notify::hover', () => tile._syncEditChrome());
        }
    }

    const handles = tile._resizeHandles;
    if (handles) {
        const visible = editing && showResize;
        for (const handle of Object.values(handles)) {
            handle.visible = visible;
            handle.opacity = visible && show ? 255 : 0;
            // Keep corners hittable in edit mode so a grab can start on the
            // accent even before the tile hover flag has settled.
            handle.reactive = visible;
        }
    } else if (tile._resizeHandle) {
        const visible = editing && showResize;
        tile._resizeHandle.visible = visible;
        tile._resizeHandle.opacity = visible && show ? 255 : 0;
        tile._resizeHandle.reactive = visible;
    }

    const resizeEdge = showResize && editing ? hoveredResizeEdge(tile) : null;
    if (!editing) {
        if (_cursorKind !== 'default')
            clearEditCursor(tile);
    } else if (resizeEdge) {
        setEditCursor(resizeCursorKind(resizeEdge), tile);
    } else if (tile._dragging) {
        setEditCursor('grabbing', tile);
    } else if (show) {
        setEditCursor('grab', tile);
    } else if (_cursorKind !== 'default' &&
        (_cursorOwner === tile || _cursorOwner == null)) {
        clearEditCursor(tile);
    }
}
