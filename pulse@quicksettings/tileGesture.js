// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';

export const TILE_DRAG_THRESHOLD = 4;
export const SLIDER_DRAG_THRESHOLD = 8;

export function isPrimaryPress(event) {
    const type = event.type();
    if (type === Clutter.EventType.TOUCH_BEGIN)
        return true;
    if (type === Clutter.EventType.BUTTON_PRESS)
        return event.get_button() === Clutter.BUTTON_PRIMARY;
    return false;
}

/** Right click, and GNOME touchpad two-finger tap which maps to button 3. */
export function isSecondaryPress(event) {
    return event?.type?.() === Clutter.EventType.BUTTON_PRESS &&
        event.get_button() === Clutter.BUTTON_SECONDARY;
}

export function isReleaseEvent(event) {
    const type = event.type();
    if (type === Clutter.EventType.TOUCH_END ||
        type === Clutter.EventType.TOUCH_CANCEL)
        return true;
    if (type === Clutter.EventType.BUTTON_RELEASE)
        return event.get_button() === Clutter.BUTTON_PRIMARY;
    return false;
}

/** Mouse/trackpad must keep button1 down. Touch stays held until TOUCH_END. */
export function isStillHolding(tile, event) {
    if (!tile._held)
        return false;
    const type = event.type();
    if (type === Clutter.EventType.TOUCH_UPDATE ||
        type === Clutter.EventType.TOUCH_BEGIN)
        return true;
    if (tile._heldViaTouch)
        return true;
    try {
        return (event.get_state() & Clutter.ModifierType.BUTTON1_MASK) !== 0;
    } catch (_e) {
        return tile._held;
    }
}

export function gestureActive(tile) {
    return tile._held || tile._dragging || tile._dragArmed ||
        tile._resizing || tile._resizeArmed || !!tile._extractArmed;
}

export function eventHitsActor(event, target) {
    let actor = event?.get_source?.() ?? null;
    while (actor) {
        if (actor === target)
            return true;
        actor = actor.get_parent?.() ?? null;
    }
    return false;
}

export function eventHitsResize(tile, event) {
    let actor = event?.get_source?.() ?? null;
    const handles = Object.values(tile._resizeHandles || {});
    while (actor) {
        if (handles.includes(actor))
            return true;
        actor = actor.get_parent?.() ?? null;
    }
    return false;
}

export function grabStage(tile, ungrabOptions = {}) {
    ungrabStage(tile, ungrabOptions);
    try {
        tile._grab = global.stage.grab(tile);
    } catch (_e) {
        tile._grab = null;
    }
    // Trackpad / touch: finger-up must end the gesture even if release
    // is delivered outside the tile.
    if (!tile._stageCaptureId) {
        tile._stageCaptureId = global.stage.connect(
            'captured-event',
            (_stage, event) => tile._onStageCaptured(event));
    }
}

export function ungrabStage(tile, {
    keepCapture = false,
    syncPointer = 'always',
} = {}) {
    const hadGrab = !!tile._grab;
    try {
        tile._grab?.dismiss();
    } catch (_e) {
        // already gone
    }
    tile._grab = null;
    if (tile._stageCaptureId && !keepCapture) {
        global.stage.disconnect(tile._stageCaptureId);
        tile._stageCaptureId = 0;
    }
    if (syncPointer === 'if-grabbed' && !hadGrab)
        return;
    try {
        global.sync_pointer?.();
    } catch (_e) {
        // Pointer sync is unavailable during teardown.
    }
}

export function armTileDrag(tile, event) {
    const [x, y] = event.get_coords();
    tile._held = true;
    tile._heldViaTouch = event.type() === Clutter.EventType.TOUCH_BEGIN;
    tile._extractArmed = null;
    tile._dragArmed = true;
    tile._dragging = false;
    tile._resizeArmed = false;
    tile._resizing = false;
    tile._resizeEdge = null;
    tile._pressX = x;
    tile._pressY = y;
    tile._grabStage();
    return Clutter.EVENT_STOP;
}

export function armTileResize(tile, edge, event) {
    const [x, y] = event.get_coords();
    tile._held = true;
    tile._heldViaTouch = event.type() === Clutter.EventType.TOUCH_BEGIN;
    tile._extractArmed = null;
    tile._dragArmed = false;
    tile._dragging = false;
    tile._resizeArmed = true;
    tile._resizing = false;
    tile._resizeEdge = edge;
    tile._pressX = x;
    tile._pressY = y;
    tile._grabStage();
    return Clutter.EVENT_STOP;
}

export function finishHoldGesture(tile, {emitResizeToggle = false} = {}) {
    if (!tile._gestureActive())
        return Clutter.EVENT_PROPAGATE;

    const wasResizing = tile._resizing;
    const wasDragging = tile._dragging;
    const wasResizeClick = tile._resizeArmed && !tile._resizing;
    const [x, y] = global.get_pointer();

    tile._held = false;
    tile._heldViaTouch = false;
    tile._dragArmed = false;
    tile._dragging = false;
    tile._resizeArmed = false;
    tile._resizing = false;
    tile._resizeEdge = null;
    tile._extractArmed = null;
    tile.remove_style_class_name('pulse-tile-dragging');
    tile.remove_style_class_name('pulse-tile-resizing');
    tile._ungrabStage();
    tile._syncEditChrome();

    if (wasResizing)
        tile.emit('resize-end');
    if (emitResizeToggle && wasResizeClick)
        tile.emit('resize-toggle');
    if (wasDragging)
        tile.emit('drag-end', Math.round(x), Math.round(y));

    return Clutter.EVENT_STOP;
}

export function handleHoldMotion(tile, event, {
    threshold = TILE_DRAG_THRESHOLD,
    syncChromeOnResizeStart = true,
    extractThreshold = 0,
} = {}) {
    if (tile._editMode && !tile._gestureActive()) {
        tile._syncEditChrome();
        return Clutter.EVENT_PROPAGATE;
    }
    if (!tile._editMode || !tile._gestureActive())
        return Clutter.EVENT_PROPAGATE;

    // Released without a proper release event: stop immediately.
    if (!tile._isStillHolding(event))
        return tile._finishHoldGesture();

    const [x, y] = event.get_coords();
    const dist = Math.hypot(x - tile._pressX, y - tile._pressY);

    if (extractThreshold && tile._extractArmed && dist >= extractThreshold) {
        const memberId = tile._extractArmed;
        // Drop the group grab first so the panel can keep the same hold.
        tile._cancelGestures();
        tile.emit('request-extract-member', memberId);
        return Clutter.EVENT_STOP;
    }

    if (tile._resizeArmed && !tile._resizing) {
        if (dist < threshold)
            return Clutter.EVENT_STOP;
        tile._resizing = true;
        tile.add_style_class_name('pulse-tile-resizing');
        if (syncChromeOnResizeStart)
            tile._syncEditChrome();
        tile.emit('resize-begin', tile._resizeEdge);
    }

    if (tile._resizing && tile._resizeEdge) {
        tile.emit('resize-update',
            tile._resizeEdge,
            Math.round(x - tile._pressX),
            Math.round(y - tile._pressY));
        return Clutter.EVENT_STOP;
    }

    if (tile._dragArmed && !tile._dragging) {
        if (dist < threshold)
            return Clutter.EVENT_STOP;
        tile._dragging = true;
        tile.add_style_class_name('pulse-tile-dragging');
        tile._syncEditChrome();
        tile.emit('drag-begin', tile);
    }

    if (tile._dragging) {
        tile.emit('drag-update', Math.round(x), Math.round(y));
        return Clutter.EVENT_STOP;
    }

    return Clutter.EVENT_STOP;
}

export function stageCapturedHold(tile, event) {
    if (!tile._gestureActive())
        return Clutter.EVENT_PROPAGATE;
    if (tile._isReleaseEvent(event))
        return tile._finishHoldGesture();
    const type = event.type();
    if (type === Clutter.EventType.MOTION ||
        type === Clutter.EventType.TOUCH_UPDATE)
        return tile._onMotion(event);
    return Clutter.EVENT_PROPAGATE;
}

export function handleTouchHold(tile, event) {
    const type = event.type();
    if (type === Clutter.EventType.TOUCH_BEGIN)
        return tile._onPress(event);
    if (type === Clutter.EventType.TOUCH_UPDATE)
        return tile._onMotion(event);
    if (type === Clutter.EventType.TOUCH_END ||
        type === Clutter.EventType.TOUCH_CANCEL)
        return tile._finishHoldGesture();
    return Clutter.EVENT_PROPAGATE;
}

export function handleTouchResize(tile, edge, event) {
    const type = event.type();
    if (type === Clutter.EventType.TOUCH_BEGIN)
        return tile._onResizePress(edge, event);
    if (type === Clutter.EventType.TOUCH_UPDATE)
        return tile._onMotion(event);
    if (type === Clutter.EventType.TOUCH_END ||
        type === Clutter.EventType.TOUCH_CANCEL)
        return tile._finishHoldGesture();
    return Clutter.EVENT_PROPAGATE;
}

export function handleHidePress(tile, event) {
    if (!tile._editMode || tile._colorPickMode || !event)
        return Clutter.EVENT_PROPAGATE;
    const type = event.type();
    if (type === Clutter.EventType.TOUCH_END ||
        type === Clutter.EventType.TOUCH_CANCEL ||
        type === Clutter.EventType.TOUCH_UPDATE)
        return Clutter.EVENT_STOP;
    if (type === Clutter.EventType.BUTTON_PRESS &&
        event.get_button() !== Clutter.BUTTON_PRIMARY)
        return Clutter.EVENT_PROPAGATE;
    if (type !== Clutter.EventType.BUTTON_PRESS &&
        type !== Clutter.EventType.TOUCH_BEGIN)
        return Clutter.EVENT_PROPAGATE;
    tile.emit('request-hide');
    return Clutter.EVENT_STOP;
}
