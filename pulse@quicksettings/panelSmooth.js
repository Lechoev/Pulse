// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {fadeActorTo, FADE_MS} from './animation.js';
import {setEditCursor} from './editChrome.js';
import {
    PANEL_AUTO_SCRIM_DEFAULT,
    PANEL_BLUR_DEFAULT,
    PANEL_OPACITY_DEFAULT,
    PANEL_RADIUS_FRAC_DEFAULT,
    readGlassSettings,
} from './glassChrome.js';
import {PulseBatteryIndicator} from './battery.js';
import {
    CELL_MIN,
    COLUMNS,
    PREVIEW_ANIM_MS,
    PulseGrid,
    boardSize,
    getCell,
    getGap,
    getStep,
    GAP_RATIO,
    gridSize,
    maxCellForWidth,
    maxRowsForHeight,
    packLayout,
    placeWithDisplacement,
    splitPages,
    setCellSize,
    setTileRadiusFrac,
    snapToCell,
    snapToCellHysteresis,
    TILE_RADIUS_FRAC_DEFAULT,
} from './grid.js';
import {releaseSystemHints} from './detailStock.js';
import {PulseTileMenu} from './tileMenu.js';
import {PulseGroupTile} from './groupTile.js';
import {
    GROUP_MAX_MEMBERS,
    groupSizeForMembers,
    isGroupEntry,
    mediaSizeForSpan,
    sliderSizeForSpan,
    toggleSliderOrientationSize,
} from './layoutStore.js';
import {PulsePowerButton} from './powerMenu.js';
import {PulseMediaTile} from './mediaTileFill.js';
import {PulseSliderTile} from './sliderTile.js';
import {buildColorsPage, makeColorSwatch, syncColorModeButtons} from './panelColors.js';
import {
    EDITOR_NAV_WIDTH,
    EDITOR_SECTIONS,
    buildButtonsPage,
    buildEditorSidebar,
    buildSettingsPage,
    rebuildButtonsCatalog,
    sectionMatchesQuery,
    setStyleClass,
} from './panelEditor.js';
import {resizeSpanLimits, snapResizeSpans} from './resizeLimits.js';
import {PulseTile} from './tile.js';
import {disconnectSignal} from './utils.js';
import {
    COLORABLE_TILES,
    MAX_SAVED_COLORS,
    clearOffTileColor,
    clearPanelColor,
    contrastInk,
    defaultsOf,
    hasCustomOffTileColor,
    hasCustomTileColor,
    hasOffSurface,
    hexToRgba,
    isColorableTile,
    lightenHex,
    normalizeHex,
    paletteOf,
    panelIsLight,
    readTileColors,
    resolveOffTileColor,
    resolvePanelColor,
    resolveTileColor,
    serializeTileColors,
    setOneOffTileColor,
    setOneTileColor,
    setPanelColor,
    setSavedPalette,
    setSharedOffTileColor,
    setSharedTileColor,
    writeTileColors,
} from './tileColors.js';

const HEADER_BUTTON_STYLE =
    'width: 24px; height: 24px; min-width: 24px; min-height: 24px;' +
    'padding: 0; border-radius: 12px;';
const PANEL_CHROME_PX = 88;
const PANEL_HEIGHT_FRACTION = 0.78;
const PAGE_DOTS_PX = 18;
const PAGE_SWIPE_PX = 28;
const MERGE_ANIM_MS = 420;
const MERGE_CROSSFADE_MS = 280;
const EXTRACT_ANIM_MS = 440;
const EXTRACT_GROW_MS = 340;

export const PulsePanel = GObject.registerClass({
    Signals: {
        'edit-mode-changed': {param_types: [GObject.TYPE_BOOLEAN]},
        'metrics-changed': {},
        'panel-glass-changed': {},
    },
}, class PulsePanel extends St.BoxLayout {
    _init({registry, layoutStore, extension = null}) {
        super._init({
            style_class: 'pulse-panel',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_expand: false,
        });

        this._registry = registry;
        this._store = layoutStore;
        this._extension = extension;
        this._editMode = false;
        this._editSnapshot = null;
        this._pageIndex = 0;
        this._pages = [[]];
        this._revealTileId = null;
        this._pageSwipe = null;
        this._pageSwipeId = 0;
        this._pageAnimating = false;
        this._editorScrollSettle = 0;
        this._editorActionsShown = false;
        this._editPointerId = 0;
        this._destroyed = false;
        this._adapters = new Map();
        this._dragId = null;
        this._dragOrigin = null;
        this._dragPointerOffset = null;
        this._dragBaseline = null;
        this._dragPreview = null;
        this._dragSnap = null;
        this._mergeHoverId = null;
        this._groupAnimTimeout = 0;
        this._groupAnimBusy = false;
        this._extractGrab = null;
        this._extractCaptureId = 0;
        this._extractGrowId = 0;
        this._extractGrow = null;
        this._extractHold = false;
        this._extractHoldId = 0;
        this._extractSawButton = false;
        this._extractSourceRect = null;
        this._extractHandoffAt = 0;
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
        this._searchQuery = '';
        this._editorSection = 'settings';
        this._monitorsChangedId = 0;
        this._settings = extension?.getSettings?.() ?? null;
        this._tileScale = 1;
        this._tileRadius = TILE_RADIUS_FRAC_DEFAULT;
        this._panelOpacity = PANEL_OPACITY_DEFAULT;
        this._panelBlur = PANEL_BLUR_DEFAULT;
        this._panelRadius = PANEL_RADIUS_FRAC_DEFAULT;
        this._autoScrim = PANEL_AUTO_SCRIM_DEFAULT;
        this._mediaArtColor = true;
        this._mediaArtColorId = 0;
        this._backgroundLuminance = 0.18;
        this._glass = null;
        this._updatingSizeSlider = false;
        this._updatingRadiusSlider = false;
        this._updatingPanelRadiusSlider = false;
        this._updatingOpacitySlider = false;
        this._updatingBlurSlider = false;
        this._updatingColorControls = false;
        this._colorSliderWrite = false;
        this._colorTarget = null;
        this._colorOffMode = false;
        this._colorPanelMode = false;
        this._paletteKind = null;
        this._paletteIndex = null;
        this._tileColors = readTileColors(this._settings);
        this._tileColorsId = 0;
        this._applyStoredTileScale();
        this._applyStoredTileRadius();
        this._applyStoredGlass();
        this._applyStoredMediaArtColor();
        this._watchTileColors();
        this._watchMediaArtColor();

        this._header = new St.BoxLayout({
            style_class: 'pulse-header',
            x_expand: true,
            y_expand: false,
        });
        this.add_child(this._header);

        // Left: battery percent. Right: Edit + Power menu.
        this._battery = new PulseBatteryIndicator();
        this._header.add_child(this._battery);
        this._header.add_child(new St.Widget({x_expand: true}));

        this._editIcon = new St.Icon({
            style_class: 'pulse-edit-icon',
            icon_size: 12,
        });
        this._editButton = new St.Button({
            style_class: 'pulse-edit-button',
            child: this._editIcon,
            can_focus: true,
            reactive: true,
            accessible_name: 'Edit',
        });
        this._editButton.set_size(24, 24);
        this._editButton.set_style(HEADER_BUTTON_STYLE);
        this._cancelIcon = new St.Icon({
            style_class: 'pulse-cancel-icon',
            icon_name: 'window-close-symbolic',
            icon_size: 12,
        });
        this._cancelButton = new St.Button({
            style_class: 'pulse-cancel-button',
            child: this._cancelIcon,
            can_focus: true,
            reactive: true,
            visible: false,
            accessible_name: 'Cancel',
        });
        this._cancelButton.set_size(24, 24);
        this._cancelButton.set_style(HEADER_BUTTON_STYLE);
        this._header.add_child(this._cancelButton);
        this._cancelButton.connect('clicked', () => this._onHeaderButton('header-cancel'));

        this._header.add_child(this._editButton);
        this._editButton.connect('clicked', () => this._onHeaderButton('header-edit'));
        this._syncEditIcon();

        this._powerButton = new PulsePowerButton();
        this._header.add_child(this._powerButton);
        this._powerButton.connect('color-pick', () => this._onHeaderButton('header-power'));
        this._bindHeaderColorHover(this._editButton, 'header-edit');
        this._bindHeaderColorHover(this._cancelButton, 'header-cancel');
        this._bindHeaderColorHover(this._powerButton, 'header-power');
        this._paintHeaderColors();
        this._syncPanelContrast();

        // The 4-column grid stays in this panel. The host mounts the edit
        // catalog in a separate window beside the Control Center.
        this._body = new St.BoxLayout({
            style_class: 'pulse-body',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            y_expand: false,
            y_align: Clutter.ActorAlign.START,
        });
        this.add_child(this._body);

        this._sidebar = this._buildSidebar();

        this._content = new St.Widget({
            style_class: 'pulse-content',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: false,
            y_align: Clutter.ActorAlign.START,
            clip_to_allocation: false,
        });
        this._body.add_child(this._content);

        // The tile board is not a scroll view: a scroll viewport clips the
        // right edge and lets the grid be dragged. Only the edit catalog scrolls.
        this._pager = new St.Widget({
            style_class: 'pulse-pager',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            clip_to_allocation: true,
            x_expand: true,
            y_expand: false,
        });
        this._content.add_child(this._pager);

        this._grid = new PulseGrid();
        this._grid.x_expand = false;
        this._grid.y_expand = false;
        this._grid.x_align = Clutter.ActorAlign.START;
        this._grid.y_align = Clutter.ActorAlign.START;
        this._pager.add_child(this._grid);

        this._pageDots = new St.BoxLayout({
            style_class: 'pulse-page-dots',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            visible: false,
        });
        this._content.add_child(this._pageDots);
        this._pager.connect('captured-event', (_actor, event) =>
            this._onPagerCaptured(event));

        this._tileMenu = new PulseTileMenu();

        this._layoutChanged = () => {
            if (this._suppressStoreReload)
                return;
            this.reload({animate: true});
        };
        this._store.connect(this._layoutChanged);

        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._applyTileScale(this._tileScale, {persist: false});
            this._applySizeLimits();
        });

        this._applySizeLimits();
        this.reload({animate: false});
        this.connect('destroy', () => {
            this._destroyed = true;
            this._disconnectSizeWatches();
        });
    }

    destroy() {
        this._destroyed = true;
        this._clearGroupAnim();
        this._endExtractFollow();
        this._watchEditPointer(false);
        this._endPageSwipe();
        if (this._editorScrollSettle) {
            GLib.source_remove(this._editorScrollSettle);
            this._editorScrollSettle = 0;
        }
        this._disconnectSizeWatches();
        this._unwatchTileColors();
        this._unwatchMediaArtColor();
        this._tileMenu?.destroy();
        this._releaseStockHints();
        this._store.disconnect(this._layoutChanged);
        for (const adapter of this._adapters.values())
            adapter.destroy();
        this._adapters.clear();
        this._grid.clearTiles();
        if (this._sidebar) {
            try {
                this._sidebar.get_parent()?.remove_child(this._sidebar);
                this._sidebar.destroy();
            } catch (_e) {
                // Host may already have destroyed the edit window.
            }
            this._sidebar = null;
        }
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

    get editMode() {
        return this._editMode;
    }

    get sidebar() {
        return this._sidebar;
    }

    get boardWidth() {
        return boardSize(1).width;
    }

    /** Edit badges hang past the tile. Keep the board still and unclip them. */
    _syncPagerClip() {
        if (!this._pager)
            return;
        const swiping = !!(this._pageSwipe?.active || this._pageAnimating);
        this._pager.clip_to_allocation = swiping || !this._editMode;
        if (this._pager.get_style())
            this._pager.set_style(null);
    }

    /** Toggle edit: the host opens the settings window beside this panel. */
    toggleEditMode() {
        this.setEditMode(!this._editMode);
    }

    setEditMode(editMode) {
        const next = !!editMode;
        const changed = next !== this._editMode;
        if (next && changed)
            this._captureEditSnapshot();
        this._editMode = next;
        this._editButton.accessible_name = this._editMode ? 'Done' : 'Edit';
        this._syncEditIcon();
        this._paintHeaderColors();
        if (this._cancelButton)
            this._cancelButton.visible = this._editMode;
        if (this._editMode) {
            this._tileMenu?.close();
            this.add_style_class_name('pulse-panel-edit');
        } else {
            this._editSnapshot = null;
            this.remove_style_class_name('pulse-panel-edit');
            this._searchQuery = '';
            if (this._search)
                this._search.set_text('');
        }

        this._sidebar.visible = this._editMode;
        this._grid.forEachActor(actor => actor.setEditMode?.(this._editMode));
        this._watchEditPointer(this._editMode);
        this._refreshEditChrome();
        if (!this._editMode) {
            this._colorTarget = null;
            this._colorOffMode = false;
            this._colorPanelMode = false;
        }
        this._syncColorPickMode();
        this._syncColorTargetChrome();
        if (this._editMode)
            this._selectEditorSection(this._editorSection || 'settings');
        this._rebuildTray();
        this._syncOrientSidebarButtons();
        this._syncPagerClip();
        this._applySizeLimits();
        this._syncSlotHints();
        this._syncEditConfirmBar();
        if (changed)
            this.emit('edit-mode-changed', this._editMode);
    }

    _syncSlotHints() {
        if (!this._grid)
            return;
        if (!this._editMode || this._editorSection === 'colors') {
            this._grid.setSlotHints(false);
            return;
        }
        this._grid.setSlotHints(true, maxRowsForHeight(this._availableGridHeight()));
    }

    _captureEditSnapshot() {
        let tileScale = this._tileScale ?? 1;
        let tileRadius = this._tileRadius ?? TILE_RADIUS_FRAC_DEFAULT;
        let panelOpacity = this._panelOpacity ?? PANEL_OPACITY_DEFAULT;
        let panelBlur = this._panelBlur ?? PANEL_BLUR_DEFAULT;
        let panelRadius = this._panelRadius ?? PANEL_RADIUS_FRAC_DEFAULT;
        let panelAutoScrim = this._autoScrim ?? PANEL_AUTO_SCRIM_DEFAULT;
        let mediaArtColor = this._mediaArtColor ?? true;
        try {
            tileScale = this._settings?.get_double('tile-scale') ?? tileScale;
            tileRadius = this._settings?.get_double('tile-radius') ?? tileRadius;
            const glass = readGlassSettings(this._settings);
            panelOpacity = glass.opacity;
            panelBlur = glass.blur;
            panelRadius = glass.radius;
            panelAutoScrim = glass.autoScrim;
            mediaArtColor = this._settings?.get_boolean('media-art-color') ?? mediaArtColor;
        } catch (_e) {
            // Settings may be unavailable during the first shell start.
        }
        this._editSnapshot = {
            layout: this._store.getLayout(),
            tileScale,
            tileRadius,
            panelOpacity,
            panelBlur,
            panelRadius,
            panelAutoScrim,
            mediaArtColor,
            tileColors: serializeTileColors(this._tileColors),
        };
    }

    cancelEditMode() {
        if (!this._editMode)
            return;
        this._clearGroupAnim();
        this._endExtractFollow();
        this._restoreEditSnapshot();
        this.setEditMode(false);
    }

    _restoreEditSnapshot() {
        const snapshot = this._editSnapshot;
        if (!snapshot)
            return;
        this._suppressStoreReload = true;
        this._store.setLayout(snapshot.layout);
        this._suppressStoreReload = false;
        this._applyTileScale(snapshot.tileScale, {persist: true, relayout: false});
        this._applyTileRadius(snapshot.tileRadius, {persist: true, relayout: false});
        this._applyPanelOpacity(snapshot.panelOpacity, {persist: true, emit: false});
        this._applyPanelBlur(snapshot.panelBlur, {persist: true, emit: false});
        this._applyPanelRadius(snapshot.panelRadius, {persist: true, emit: false});
        this._applyAutoScrim(snapshot.panelAutoScrim, {persist: true, emit: false});
        this._applyMediaArtColor(snapshot.mediaArtColor, {persist: true});
        this.emit('panel-glass-changed');
        this._tileColors = readTileColors(this._settings);
        writeTileColors(this._settings, this._parseSnapshotColors(snapshot.tileColors));
        this._tileColors = readTileColors(this._settings);
        this._applyTileColors();
        this._syncPanelContrast();
        this._syncColorsPage();
        this.reload({animate: true});
    }

    _sameEditNumber(a, b) {
        return Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.0005;
    }

    _editHasChanges() {
        const snapshot = this._editSnapshot;
        if (!this._editMode || !snapshot)
            return false;
        const numbers = [
            [this._tileScale, snapshot.tileScale],
            [this._tileRadius, snapshot.tileRadius],
            [this._panelOpacity, snapshot.panelOpacity],
            [this._panelBlur, snapshot.panelBlur],
            [this._panelRadius, snapshot.panelRadius],
        ];
        if (numbers.some(([live, saved]) => !this._sameEditNumber(live, saved)))
            return true;
        if (!!this._autoScrim !== !!snapshot.panelAutoScrim)
            return true;
        if (!!this._mediaArtColor !== !!snapshot.mediaArtColor)
            return true;
        if (serializeTileColors(this._tileColors) !== (snapshot.tileColors ?? ''))
            return true;
        return JSON.stringify(this._store.getLayout()) !== JSON.stringify(snapshot.layout);
    }

    _writeSetting(write) {
        if (!this._settings)
            return;
        try {
            write(this._settings);
        } catch (_e) {
            // Schema may not be loaded until the next shell start.
        }
    }

    _syncBoundSlider(slider, flag, value) {
        if (!slider || this[flag])
            return;
        this[flag] = true;
        slider.value = value;
        this[flag] = false;
    }

    _resetEditConfirmBar() {
        const bar = this._editorActions;
        this._editorActionsShown = false;
        if (!bar)
            return;
        bar.remove_all_transitions();
        bar.opacity = 0;
        bar.reactive = false;
    }

    _syncEditConfirmBar() {
        const bar = this._editorActions;
        if (!bar)
            return;
        if (!this._editMode) {
            this._resetEditConfirmBar();
            return;
        }
        const dirty = this._editHasChanges();
        if (dirty === this._editorActionsShown)
            return;
        this._editorActionsShown = dirty;
        bar.remove_all_transitions();
        bar.reactive = dirty;
        bar.ease({
            opacity: dirty ? 255 : 0,
            duration: dirty ? FADE_MS : 160,
            mode: dirty
                ? Clutter.AnimationMode.EASE_OUT_CUBIC
                : Clutter.AnimationMode.EASE_IN_CUBIC,
        });
    }

    _revertEditChanges() {
        if (!this._editMode || !this._editHasChanges())
            return;
        this._clearGroupAnim();
        this._endExtractFollow();
        this._restoreEditSnapshot();
        this._syncEditConfirmBar();
    }

    _watchEditPointer(enable) {
        if (enable && !this._editPointerId) {
            this._editPointerId = global.stage.connect(
                'captured-event',
                (_stage, event) => {
                    const type = event.type();
                    if (type === Clutter.EventType.MOTION ||
                        type === Clutter.EventType.TOUCH_UPDATE)
                        this._refreshEditChrome();
                    return Clutter.EVENT_PROPAGATE;
                });
        } else if (!enable && this._editPointerId) {
            this._editPointerId = disconnectSignal(global.stage, this._editPointerId);
        }
    }

    _refreshEditChrome() {
        this._grid?.forEachActor(actor => actor._syncEditChrome?.());
    }

    _disconnectSizeWatches() {
        this._monitorsChangedId = disconnectSignal(
            Main.layoutManager, this._monitorsChangedId);
    }

    _primaryMonitor() {
        return Main.layoutManager.primaryMonitor ?? null;
    }

    /** Width may use 90% of the monitor. Height is a hard 65% cap. */
    _applySizeLimits() {
        const monitor = this._primaryMonitor();
        if (!monitor)
            return;

        const maxH = this._panelMaxHeight();
        const maxW = Math.max(280, Math.floor(monitor.width * 0.9));
        this.set_style(`max-width: ${maxW}px; max-height: ${maxH}px;`);
        const cell = this._cellForScale(this._tileScale ?? 1);
        if (setCellSize(cell))
            this._grid?.relayoutMetrics();

        this._syncPagerClip();
        const gridMax = this._availableGridHeight();
        this._content?.set_style(
            `max-height: ${gridMax + PAGE_DOTS_PX}px; min-width: ${boardSize(1).width}px;`);
        if (this._editInnerW && this._editInnerH)
            this.setEditWindowSize(this._editInnerW, this._editInnerH);
        this._syncSlotHints();
    }

    setSidebarMaxHeight(maxH) {
        this.setEditWindowSize(740, maxH);
    }

    setEditWindowSize(width, height = width) {
        const innerW = Math.max(420, Math.floor(width) || 420);
        const innerH = Math.max(360, Math.floor(height) || 360);
        if (innerW === this._editInnerW && innerH === this._editInnerH)
            return;
        this._editInnerW = innerW;
        this._editInnerH = innerH;
        const scrollH = Math.max(160, innerH - 48);
        this._sidebar?.set_style(
            `width: ${innerW}px; height: ${innerH}px;`);
        this._editorNav?.set_style(`width: ${EDITOR_NAV_WIDTH}px;`);
        this._editorScroll?.set_style(
            `max-height: ${scrollH}px; min-height: ${scrollH}px;`);
        this._settleEditorScroll();
    }

    _settleEditorScroll() {
        const scroll = this._editorScroll;
        if (!scroll)
            return;
        try {
            scroll.vscrollbar_policy = St.PolicyType.NEVER;
        } catch (_e) {
            // Policy may be style-only on this build.
        }
        if (this._editorScrollSettle)
            GLib.source_remove(this._editorScrollSettle);
        this._editorScrollSettle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._editorScrollSettle = 0;
            if (this._destroyed || !this._editorScroll)
                return GLib.SOURCE_REMOVE;
            try {
                this._editorScroll.vscrollbar_policy = St.PolicyType.AUTOMATIC;
            } catch (_e) {
                // ignore
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _panelMaxHeight() {
        const monitor = this._primaryMonitor();
        const monitorH = monitor?.height || 720;
        const fraction = Math.floor(monitorH * PANEL_HEIGHT_FRACTION);
        const top = (monitor?.y || 0) + (Main.panel?.height || 32) + 8;
        const room = (monitor?.y || 0) + monitorH - top - 8;
        return Math.max(240, Math.min(fraction, room));
    }

    _availableGridHeight() {
        const headerH = this._header?.height || 36;
        return Math.max(getCell(),
            this._panelMaxHeight() - headerH - PANEL_CHROME_PX - PAGE_DOTS_PX);
    }

    _maxBoardRows() {
        return maxRowsForHeight(this._availableGridHeight());
    }

    _packedFitsBoard(packed) {
        return !!packed && packed.rows <= this._maxBoardRows();
    }

    _currentPackedRows() {
        const placed = this._grid?.getPlaced?.() ?? [];
        return placed.reduce((rows, entry) =>
            Math.max(rows, (entry.row || 0) + (entry.rowSpan || 1)), 1);
    }

    _fittedMaxCell() {
        const monitor = this._primaryMonitor();
        const maxPanel = Math.floor((monitor?.width || 1280) * 0.9);
        // Shell padding 16×2 and panel padding 2×2.
        let cell = maxCellForWidth(maxPanel - 36);
        const rows = this._currentPackedRows();
        const maxH = this._availableGridHeight();
        while (cell > CELL_MIN) {
            const gap = Math.max(6, Math.round(cell * GAP_RATIO));
            const height = rows * cell + Math.max(0, rows - 1) * gap;
            if (height <= maxH)
                break;
            cell--;
        }
        return cell;
    }

    _cellForScale(scale) {
        const maxCell = this._fittedMaxCell();
        const minCell = Math.min(CELL_MIN, maxCell);
        const t = Math.max(0, Math.min(1, Number(scale) || 0));
        return Math.round(minCell + t * (maxCell - minCell));
    }

    _applyStoredTileScale() {
        let scale = 1;
        try {
            scale = this._settings?.get_double('tile-scale') ?? 1;
        } catch (_e) {
            scale = 1;
        }
        this._applyTileScale(scale, {persist: false, relayout: false});
    }

    /**
     * scale 1 keeps the screen-fitted maximum, which is never larger than the
     * current design size. Smaller values shrink cells, icons, and the panel.
     */
    _applyTileScale(scale, {persist = true, relayout = true} = {}) {
        this._tileScale = Math.max(0, Math.min(1, Number(scale) || 0));
        const changed = setCellSize(this._cellForScale(this._tileScale));
        this._syncBoundSlider(this._sizeSlider, '_updatingSizeSlider', this._tileScale);
        if (persist)
            this._writeSetting(settings => settings.set_double('tile-scale', this._tileScale));
        this._syncEditConfirmBar();
        if (!relayout)
            return changed;
        this._grid.relayoutMetrics();
        this._applySizeLimits();
        this._syncSlotHints();
        this._rebuildSidebar();
        this.emit('metrics-changed');
        return changed;
    }

    _applyStoredTileRadius() {
        let frac = TILE_RADIUS_FRAC_DEFAULT;
        try {
            frac = this._settings?.get_double('tile-radius') ?? TILE_RADIUS_FRAC_DEFAULT;
        } catch (_e) {
            frac = TILE_RADIUS_FRAC_DEFAULT;
        }
        this._applyTileRadius(frac, {persist: false, relayout: false});
    }

    /**
     * 0 is square corners, 1 makes a 1×1 tile a circle. The default keeps
     * the current 28px design radius, scaled with the live cell.
     */
    _applyTileRadius(frac, {persist = true, relayout = true} = {}) {
        const next = Math.max(0, Math.min(1, Number(frac)));
        this._tileRadius = Number.isFinite(next) ? next : TILE_RADIUS_FRAC_DEFAULT;
        const changed = setTileRadiusFrac(this._tileRadius);
        this._syncBoundSlider(this._radiusSlider, '_updatingRadiusSlider', this._tileRadius);
        if (persist)
            this._writeSetting(settings => settings.set_double('tile-radius', this._tileRadius));
        this._syncEditConfirmBar();
        if (!relayout)
            return changed;
        this._grid.relayoutMetrics();
        this._syncSlotHints();
        this.emit('metrics-changed');
        return changed;
    }

    _applyStoredGlass() {
        const stored = readGlassSettings(this._settings);
        this._applyPanelOpacity(stored.opacity, {persist: false, emit: false});
        this._applyPanelBlur(stored.blur, {persist: false, emit: false});
        this._applyPanelRadius(stored.radius, {persist: false, emit: false});
        this._applyAutoScrim(stored.autoScrim, {persist: false, emit: false});
    }

    /** 0 is square glass, 1 is a 60px corner that keeps a rectangular card. */
    _applyPanelRadius(frac, {persist = true, emit = true} = {}) {
        const next = Math.max(0, Math.min(1, Number(frac)));
        this._panelRadius = Number.isFinite(next) ? next : PANEL_RADIUS_FRAC_DEFAULT;
        this._syncBoundSlider(
            this._panelRadiusSlider, '_updatingPanelRadiusSlider', this._panelRadius);
        if (persist)
            this._writeSetting(settings => settings.set_double('panel-radius', this._panelRadius));
        this._syncEditConfirmBar();
        if (emit)
            this.emit('panel-glass-changed');
        this._syncDetailChrome();
        return this._panelRadius;
    }

    /** Scrim density of the frosted panel plane. Tile fills stay unchanged. */
    _applyPanelOpacity(opacity, {persist = true, emit = true} = {}) {
        const next = Math.max(0, Math.min(1, Number(opacity)));
        this._panelOpacity = Number.isFinite(next) ? next : PANEL_OPACITY_DEFAULT;
        this._syncBoundSlider(
            this._opacitySlider, '_updatingOpacitySlider', this._panelOpacity);
        if (persist)
            this._writeSetting(settings => settings.set_double('panel-opacity', this._panelOpacity));
        if (emit)
            this.emit('panel-glass-changed');
        this._syncEditConfirmBar();
        return this._panelOpacity;
    }

    /** Backdrop blur on the shell, independent of the scrim. */
    _applyPanelBlur(blur, {persist = true, emit = true} = {}) {
        const next = Math.max(0, Math.min(1, Number(blur)));
        this._panelBlur = Number.isFinite(next) ? next : PANEL_BLUR_DEFAULT;
        this._syncBoundSlider(this._blurSlider, '_updatingBlurSlider', this._panelBlur);
        if (persist)
            this._writeSetting(settings => settings.set_double('panel-blur', this._panelBlur));
        if (emit)
            this.emit('panel-glass-changed');
        this._syncEditConfirmBar();
        this._syncDetailChrome();
        return this._panelBlur;
    }

    _applyAutoScrim(enabled, {persist = true, emit = true} = {}) {
        this._autoScrim = !!enabled;
        if (this._autoScrimButton)
            this._syncAutoScrimButton();
        if (persist)
            this._writeSetting(settings => settings.set_boolean('panel-auto-scrim', this._autoScrim));
        if (emit)
            this.emit('panel-glass-changed');
        this._syncEditConfirmBar();
        this._syncDetailChrome();
        return this._autoScrim;
    }

    _syncAutoScrimButton() {
        const label = this._autoScrim
            ? 'Auto contrast: On'
            : 'Auto contrast: Off';
        if (this._autoScrimButton)
            this._autoScrimButton.label = label;
    }

    _applyStoredMediaArtColor() {
        let enabled = true;
        try {
            enabled = this._settings?.get_boolean('media-art-color') ?? true;
        } catch (_e) {
            enabled = true;
        }
        this._applyMediaArtColor(enabled, {persist: false});
    }

    _applyMediaArtColor(enabled, {persist = true} = {}) {
        this._mediaArtColor = !!enabled;
        this._syncMediaArtColorButton();
        this._grid?.forEachActor(actor => {
            if (actor.kind === 'media')
                actor.setMediaArtColor?.(this._mediaArtColor);
        });
        if (persist) {
            this._writeSetting(settings =>
                settings.set_boolean('media-art-color', this._mediaArtColor));
        }
        this._syncEditConfirmBar();
        return this._mediaArtColor;
    }

    _syncMediaArtColorButton() {
        const label = this._mediaArtColor
            ? 'Media color: On'
            : 'Media color: Off';
        if (this._mediaArtColorButton)
            this._mediaArtColorButton.label = label;
    }

    _watchMediaArtColor() {
        if (!this._settings || this._mediaArtColorId)
            return;
        try {
            this._mediaArtColorId = this._settings.connect('changed::media-art-color', () => {
                let enabled = true;
                try {
                    enabled = this._settings.get_boolean('media-art-color');
                } catch (_e) {
                    enabled = true;
                }
                if (!!enabled === !!this._mediaArtColor)
                    return;
                this._applyMediaArtColor(enabled, {persist: false});
            });
        } catch (_e) {
            this._mediaArtColorId = 0;
        }
    }

    _unwatchMediaArtColor() {
        this._mediaArtColorId = disconnectSignal(this._settings, this._mediaArtColorId);
    }

    setBackgroundLuminance(luminance) {
        const next = Number(luminance);
        this._backgroundLuminance = Number.isFinite(next) ? next : 0.18;
        this._syncDetailChrome();
    }

    setGlassLevel(glass) {
        this._glass = glass ?? this._glass;
        const thin = !!glass?.thin;
        this.remove_style_class_name('pulse-theme-light');
        setStyleClass(this, 'pulse-glass-thin', thin);
        this._syncDetailChrome();
    }

    _syncDetailChrome() {
    }

    _visibleEntriesWith(id = null) {
        const layout = this._store.getLayout().map(entry => {
            if (id && entry.id === id)
                return {...entry, hidden: false};
            return entry;
        });
        return this._prepareGridEntries(
            layout.filter(entry => !entry.hidden && this._entryIsAvailable(entry)));
    }

    /** True when every tile can sit on a page that fits under the hard height cap. */
    _layoutFitsHeight(entries) {
        const maxRows = this._maxBoardRows();
        return (entries ?? []).every(entry => (entry.rowSpan || 1) <= maxRows);
    }

    _canAddTile(id) {
        const def = this._registry.get(id);
        const rowSpan = def?.defaultRowSpan ?? 1;
        return rowSpan <= this._maxBoardRows();
    }

    _visiblePages() {
        const visible = this._prepareGridEntries(
            this._store.getVisibleLayout().filter(entry =>
                this._entryIsAvailable(entry)));
        return splitPages(visible, this._maxBoardRows());
    }

    _pageEntries() {
        const pages = this._pages?.length ? this._pages : [[]];
        const index = Math.max(0, Math.min(this._pageIndex, pages.length - 1));
        return pages[index] ?? [];
    }

    _buildSidebar() {
        return buildEditorSidebar(this);
    }

    _buildSettingsPage() {
        return buildSettingsPage(this);
    }

    _buildButtonsPage() {
        return buildButtonsPage(this);
    }

    _sectionMatchesQuery(section, query) {
        return sectionMatchesQuery(this, section, query);
    }

    _syncEditorNav() {
        const query = this._searchQuery;
        let firstVisible = null;
        for (const section of EDITOR_SECTIONS) {
            const button = this._sectionButtons?.get(section.id);
            if (!button)
                continue;
            const visible = this._sectionMatchesQuery(section, query);
            button.visible = visible;
            if (visible && !firstVisible)
                firstVisible = section.id;
        }
        if (query && firstVisible && !this._sectionMatchesQuery(
            EDITOR_SECTIONS.find(section => section.id === this._editorSection) ?? EDITOR_SECTIONS[0],
            query))
            this._selectEditorSection(firstVisible);
        else
            this._selectEditorSection(this._editorSection);
    }

    _selectEditorSection(id) {
        const section = EDITOR_SECTIONS.find(entry => entry.id === id) ?? EDITOR_SECTIONS[0];
        this._editorSection = section.id;
        if (this._editorTitle)
            this._editorTitle.text = section.title;
        for (const [pageId, page] of this._editorPages ?? [])
            page.visible = pageId === section.id;
        for (const [sectionId, button] of this._sectionButtons ?? [])
            setStyleClass(button, 'pulse-editor-section-active', sectionId === section.id);
        if (section.id === 'buttons')
            this._rebuildSidebar();
        if (section.id === 'colors')
            this._syncColorsPage();
        if (this._grid) {
            this._syncColorPickMode();
            this._syncSlotHints();
            this._syncColorTargetChrome();
        }
        this._syncLinkedEditorControls();
        this.emit('metrics-changed');
    }

    _syncLinkedEditorControls() {
        this._syncOrientSidebarButtons();
        this._syncColorsPage();
    }

    _watchTileColors() {
        if (!this._settings || this._tileColorsId)
            return;
        try {
            this._tileColorsId = this._settings.connect('changed::tile-colors', () => {
                const next = readTileColors(this._settings);
                if (serializeTileColors(next) === serializeTileColors(this._tileColors))
                    return;
                this._tileColors = next;
                this._applyTileColors();
                this._syncPanelContrast();
                this._syncColorsPage({syncSliders: !this._colorSliderWrite});
                this._syncEditConfirmBar();
            });
        } catch (_e) {
            this._tileColorsId = 0;
        }
    }

    _unwatchTileColors() {
        this._tileColorsId = disconnectSignal(this._settings, this._tileColorsId);
    }

    _parseSnapshotColors(raw) {
        return readTileColors({
            get_string: () => raw ?? '',
        });
    }

    _customColorFor(id) {
        return hasCustomTileColor(this._tileColors, id)
            ? resolveTileColor(this._tileColors, id)
            : null;
    }

    _customOffColorFor(id) {
        return hasCustomOffTileColor(this._tileColors, id)
            ? resolveOffTileColor(this._tileColors, id)
            : null;
    }

    _paintActorColors(actor) {
        if (!actor)
            return;
        if (actor.kind === 'group') {
            for (const memberId of actor.members ?? [])
                actor.setMemberColor?.(memberId, this._customColorFor(memberId));
            const host = actor.hostMemberId?.() ?? actor.members?.[0];
            actor.setGroupOffColor?.(host ? this._customOffColorFor(host) : null);
            return;
        }
        if (actor.tileId) {
            actor.setActiveColor?.(this._customColorFor(actor.tileId));
            actor.setOffColor?.(this._customOffColorFor(actor.tileId));
            if (actor.kind === 'media')
                actor.setMediaArtColor?.(this._mediaArtColor);
        }
    }

    _applyTileColors() {
        this._grid?.forEachActor(actor => this._paintActorColors(actor));
        this._paintHeaderColors();
        this._syncPanelContrast();
        this._syncColorTargetChrome();
    }

    _colorPickPreviewState() {
        if (this._colorPanelMode)
            return 'live';
        return this._colorOffMode ? 'off' : 'on';
    }

    _syncPanelContrast() {
        const light = panelIsLight(this._tileColors);
        setStyleClass(this, 'pulse-panel-light', light);
        const ink = light ? contrastInk(resolvePanelColor(this._tileColors)) : null;
        this._battery?.setInk?.(ink);
        this._paintHeaderColors();
    }

    _headerColorEntries() {
        return [
            {id: 'header-edit', button: this._editButton, icon: this._editIcon},
            {id: 'header-cancel', button: this._cancelButton, icon: this._cancelIcon},
            {id: 'header-power', button: this._powerButton, icon: this._powerButton?.icon},
        ];
    }

    _bindHeaderColorHover(button, id) {
        button?.connect('notify::hover', () => {
            this._paintHeaderColors();
            if (!this._colorPickActive() || !this._colorOffMode || this._dragId)
                return;
            const preview = !!button.hover;
            button.set_pivot_point(0.5, 0.5);
            button.ease({
                scale_x: preview || this._headerColorTargeted(id) ? 1.08 : 1,
                scale_y: preview || this._headerColorTargeted(id) ? 1.08 : 1,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        });
    }

    _headerColorTargeted(id) {
        if (!this._colorPickActive() || !this._colorOffMode || !this._colorTarget)
            return false;
        return this._colorTarget === '*' || this._colorTarget === id;
    }

    _onHeaderButton(id) {
        if (this._colorPickActive()) {
            if (this._colorOffMode && !this._colorPanelMode)
                this._setColorTarget(id);
            return;
        }
        if (id === 'header-edit')
            this.toggleEditMode();
        else if (id === 'header-cancel')
            this.cancelEditMode();
    }

    _syncHeaderColorPick() {
        const pick = this._colorPickActive();
        this._powerButton?.setColorPickMode?.(pick);
        for (const entry of this._headerColorEntries()) {
            if (!entry.button)
                continue;
            if (!pick) {
                entry.button.remove_all_transitions();
                entry.button.set_scale(1, 1);
            }
        }
        this._paintHeaderColors();
    }

    _paintHeaderColors() {
        for (const entry of this._headerColorEntries()) {
            if (!entry.button)
                continue;
            const hex = this._customOffColorFor(entry.id);
            const targeted = this._headerColorTargeted(entry.id);
            let style = HEADER_BUTTON_STYLE;
            if (hex) {
                const fill = entry.button.hover || targeted
                    ? lightenHex(hex, 0.08)
                    : hex;
                style += ` background-color: ${hexToRgba(fill, 0.92)};`;
                entry.icon?.set_style(
                    `icon-size: 12px; width: 12px; height: 12px; color: ${contrastInk(hex)};`);
            } else if (panelIsLight(this._tileColors)) {
                const ink = contrastInk(resolvePanelColor(this._tileColors));
                entry.icon?.set_style(
                    `icon-size: 12px; width: 12px; height: 12px; color: ${ink};`);
            } else {
                entry.icon?.set_style(null);
            }
            if (targeted)
                style += ' border: 2px solid rgba(255, 255, 255, 0.96);';
            else
                style += ' border: none;';
            entry.button.set_style(style);
            setStyleClass(entry.button, 'pulse-header-color-target', targeted);
            if (this._colorPickActive()) {
                const scale = targeted || (this._colorOffMode && entry.button.hover) ? 1.08 : 1;
                entry.button.set_pivot_point(0.5, 0.5);
                entry.button.set_scale(scale, scale);
            }
        }
    }

    _commitTileColors(next, {fromSliders = false} = {}) {
        this._tileColors = next;
        this._colorSliderWrite = fromSliders;
        writeTileColors(this._settings, next);
        this._colorSliderWrite = false;
        this._applyTileColors();
        this._syncColorsPage({syncSliders: !fromSliders});
        this._syncEditConfirmBar();
    }

    _currentPickerColor() {
        if (this._colorPanelMode)
            return resolvePanelColor(this._tileColors);
        if (this._colorOffMode) {
            if (!this._colorTarget)
                return '#ffffff';
            const id = this._colorTarget === '*' ? 'wifi' : this._colorTarget;
            return resolveOffTileColor(this._tileColors, id) || '#ffffff';
        }
        if (this._colorTarget === '*') {
            const id = this._tileColors?.shared ? 'wifi' : COLORABLE_TILES[0].id;
            return resolveTileColor(this._tileColors, id);
        }
        return resolveTileColor(
            this._tileColors, this._colorTarget || COLORABLE_TILES[0].id);
    }

    _restoreDefaultOffColor() {
        if (this._colorPanelMode) {
            this._commitTileColors(clearPanelColor(this._tileColors));
            return;
        }
        if (!this._colorOffMode || !this._colorTarget)
            return;
        this._commitTileColors(clearOffTileColor(this._tileColors, this._colorTarget));
    }

    _applyPickerColor(hex, {fromSliders = false} = {}) {
        const colors = this._tileColors;
        let next = null;
        if (this._colorPanelMode)
            next = setPanelColor(colors, hex);
        else if (!this._colorTarget)
            return;
        else if (this._colorOffMode) {
            next = this._colorTarget === '*'
                ? setSharedOffTileColor(colors, hex)
                : setOneOffTileColor(colors, this._colorTarget, hex);
        } else {
            next = this._colorTarget === '*'
                ? setSharedTileColor(colors, hex)
                : setOneTileColor(colors, this._colorTarget, hex);
        }
        this._commitTileColors(next, {fromSliders});
    }

    _colorPickActive() {
        return this._editMode && this._editorSection === 'colors';
    }

    _syncColorPickMode() {
        const active = this._colorPickActive();
        const state = this._colorPickPreviewState();
        setStyleClass(this, 'pulse-panel-color-pick', active);
        this._grid?.forEachActor(actor => actor.setColorPickMode?.(active, state));
        this._syncHeaderColorPick();
        this._refreshEditChrome();
    }

    _setColorOffMode(off) {
        this._setColorMode(off ? 'off' : 'on');
    }

    _setColorMode(mode) {
        const next = mode === 'off' || mode === 'panel' ? mode : 'on';
        const off = next === 'off';
        const panel = next === 'panel';
        if (this._colorOffMode === off && this._colorPanelMode === panel)
            return;
        this._colorOffMode = off;
        this._colorPanelMode = panel;
        this._colorTarget = panel ? 'panel' : null;
        this._syncColorPickMode();
        this._syncColorsPage();
        this._syncColorTargetChrome();
    }

    _setColorTarget(id) {
        if (!id || this._colorTarget === id)
            return;
        this._colorTarget = id;
        this._syncColorsPage();
        this._syncColorTargetChrome();
    }

    _colorActorEligible(actor) {
        if (!actor || actor.kind === 'group' || this._colorPanelMode)
            return false;
        if (this._colorOffMode)
            return hasOffSurface(actor.tileId);
        if (actor.kind === 'media')
            return false;
        if (actor.kind === 'slider')
            return true;
        return isColorableTile(actor.tileId) &&
            actor.kind !== 'navigate' &&
            !!actor.checked;
    }

    _colorMemberEligible(memberId) {
        if (!memberId || this._colorPanelMode)
            return false;
        if (this._colorOffMode)
            return hasOffSurface(memberId);
        if (!isColorableTile(memberId))
            return false;
        const def = this._registry.get(memberId);
        const actor = this._findGroupActorForMember(memberId);
        const button = actor?._memberButtons?.get(memberId);
        return def?.kind !== 'navigate' && !!button?._pulseChecked;
    }

    _onColorHoverActor(actor) {
        if (!this._colorPickActive() || this._dragId || !actor)
            return;
        actor.setColorHoverPreview?.(!!actor.hover && this._colorActorEligible(actor));
    }

    _onColorPickActor(actor) {
        if (!this._colorPickActive() || !this._colorActorEligible(actor))
            return;
        this._setColorTarget(actor.tileId);
    }

    _onColorHoverMember(memberId) {
        if (!this._colorPickActive() || this._dragId || !memberId)
            return;
        const actor = this._findGroupActorForMember(memberId);
        const button = actor?._memberButtons?.get(memberId);
        const preview = !!button?.hover && this._colorMemberEligible(memberId);
        if (this._colorOffMode) {
            actor?.setGroupHoverPreview?.(preview);
            return;
        }
        actor?.setColorHoverPreview?.(preview ? memberId : null);
    }

    _onColorPickMember(memberId) {
        if (!this._colorPickActive() || !this._colorMemberEligible(memberId))
            return;
        if (this._colorOffMode) {
            const actor = this._findGroupActorForMember(memberId);
            const host = actor?.hostMemberId?.();
            if (host)
                this._setColorTarget(host);
            return;
        }
        this._setColorTarget(memberId);
    }

    _findGroupActorForMember(memberId) {
        let found = null;
        this._grid?.forEachActor(actor => {
            if (actor.kind === 'group' && actor.members?.includes(memberId))
                found = actor;
        });
        return found;
    }

    _syncColorTargetChrome() {
        const active = this._colorPickActive();
        const target = active ? this._colorTarget : null;
        const all = target === '*';
        this._grid?.forEachActor(actor => {
            if (actor.kind === 'group') {
                if (this._colorOffMode) {
                    const host = actor.hostMemberId?.();
                    const on = !!target && !!host && (all || target === host);
                    actor.setColorTarget?.(null);
                    actor.setGroupColorTarget?.(on);
                    return;
                }
                actor.setGroupColorTarget?.(false);
                if (all) {
                    actor.setColorTargetAll?.(true);
                    return;
                }
                const memberId = target && actor.members?.includes(target)
                    ? target
                    : null;
                actor.setColorTarget?.(
                    memberId,
                    memberId ? resolveTileColor(this._tileColors, memberId) : null);
                return;
            }
            const eligible = this._colorOffMode
                ? hasOffSurface(actor.tileId)
                : (actor.kind === 'slider' || !!actor.checked);
            const on = !!target && eligible && (all || actor.tileId === target);
            const hex = on
                ? (this._colorOffMode
                    ? resolveOffTileColor(this._tileColors, actor.tileId)
                    : resolveTileColor(this._tileColors, actor.tileId))
                : null;
            actor.setColorTarget?.(on, hex);
        });
        this._paintHeaderColors();
    }

    _buildColorsPage() {
        return buildColorsPage(this);
    }

    _syncColorsPage({syncSliders = true} = {}) {
        if (!this._colorPicker)
            return;

        syncColorModeButtons(this);
        this._syncColorSwatches();
        this._syncColorSaveButton();
        this._syncColorTargetChrome();

        if (!syncSliders)
            return;
        this._updatingColorControls = true;
        this._colorPicker?.setColor(this._currentPickerColor());
        this._updatingColorControls = false;
    }

    _savedPalette() {
        return paletteOf(this._tileColors);
    }

    _syncColorSwatches() {
        if (!this._colorSwatches)
            return;
        this._colorSwatches.destroy_all_children();
        const palette = this._savedPalette();
        const defaults = defaultsOf(this._tileColors);
        const items = defaults.map((hex, index) => ({kind: 'default', hex, index}));
        palette.forEach((hex, index) => items.push({kind: 'saved', hex, index}));
        if (palette.length < MAX_SAVED_COLORS)
            items.push({kind: 'add'});

        const perRow = 10;
        for (let start = 0; start < items.length; start += perRow) {
            const row = new St.BoxLayout({
                style_class: 'pulse-color-swatch-row',
                x_expand: true,
            });
            for (const item of items.slice(start, start + perRow))
                row.add_child(makeColorSwatch(this, item));
            this._colorSwatches.add_child(row);
        }
    }

    _selectedSwatchHex() {
        if (this._paletteKind === 'default')
            return defaultsOf(this._tileColors)[this._paletteIndex] ?? null;
        if (this._paletteKind === 'saved')
            return this._savedPalette()[this._paletteIndex] ?? null;
        return null;
    }

    _syncColorSaveButton() {
        const current = normalizeHex(this._currentPickerColor());
        const selectedHex = this._selectedSwatchHex();
        const creating = this._paletteKind === 'new';
        const canUpdate = !!selectedHex && !!current && current !== selectedHex;
        const canSaveNew = creating && !!current &&
            this._savedPalette().length < MAX_SAVED_COLORS;
        if (this._colorSaveButton)
            this._colorSaveButton.visible = canUpdate || canSaveNew;
        if (this._colorDeleteButton)
            this._colorDeleteButton.visible = this._paletteKind === 'default' ||
                this._paletteKind === 'saved';
    }

    _beginNewColor() {
        if (this._savedPalette().length >= MAX_SAVED_COLORS)
            return;
        this._paletteKind = 'new';
        this._paletteIndex = null;
        this._syncColorSwatches();
        this._syncColorSaveButton();
    }

    _saveCurrentColor() {
        const current = normalizeHex(this._currentPickerColor());
        if (!current)
            return;
        const palette = this._savedPalette();
        const defaults = defaultsOf(this._tileColors);
        if (this._paletteKind === 'new') {
            if (palette.length >= MAX_SAVED_COLORS)
                return;
            if (!palette.includes(current))
                palette.push(current);
            this._paletteKind = 'saved';
            this._paletteIndex = palette.indexOf(current);
        } else if (this._paletteKind === 'default' && defaults[this._paletteIndex]) {
            defaults[this._paletteIndex] = current;
        } else if (this._paletteKind === 'saved' && palette[this._paletteIndex]) {
            palette[this._paletteIndex] = current;
        } else {
            return;
        }
        this._commitTileColors(setSavedPalette(this._tileColors, palette, defaults));
    }

    _deleteSelectedColor() {
        const palette = this._savedPalette();
        const defaults = defaultsOf(this._tileColors);
        if (this._paletteKind === 'default' && this._paletteIndex != null)
            defaults.splice(this._paletteIndex, 1);
        else if (this._paletteKind === 'saved' && this._paletteIndex != null)
            palette.splice(this._paletteIndex, 1);
        else
            return;
        this._paletteKind = null;
        this._paletteIndex = null;
        this._commitTileColors(setSavedPalette(this._tileColors, palette, defaults));
    }

    _tilePlacement(id) {
        const layout = this._store.getLayout();
        const standalone = layout.find(entry => entry.id === id);
        if (standalone)
            return standalone.hidden ? 'hidden' : 'visible';
        if (layout.some(entry => isGroupEntry(entry) && entry.members.includes(id)))
            return 'grouped';
        return 'hidden';
    }

    _rebuildSidebar() {
        rebuildButtonsCatalog(this);
    }

    _syncEditorNavButtonsOnly() {
        const query = this._searchQuery;
        for (const section of EDITOR_SECTIONS) {
            const button = this._sectionButtons?.get(section.id);
            if (button)
                button.visible = this._sectionMatchesQuery(section, query);
        }
    }

    _prepareGridEntries(entries) {
        return entries.map(entry => {
            if (isGroupEntry(entry))
                return entry;
            const kind = this._registry.get(entry.id)?.kind;
            if (kind === 'slider') {
                const size = sliderSizeForSpan(
                    entry.colSpan, entry.rowSpan, entry.orientation);
                return {
                    ...entry,
                    kind,
                    colSpan: size.colSpan,
                    rowSpan: size.rowSpan,
                    orientation: size.orientation,
                };
            }
            if (kind === 'media') {
                const size = mediaSizeForSpan(entry.colSpan);
                return {...entry, kind, colSpan: size.colSpan, rowSpan: size.rowSpan};
            }
            return {...entry, kind};
        });
    }

    _hideBoardForDetail() {
        this._grid.reactive = false;
        fadeActorTo(this._grid, 0, {duration: 200});
        if (this._pageDots)
            this._pageDots.visible = false;
    }

    _menuSourceActor(id) {
        return this._grid?.getActor(id) || this._findGroupActorForMember(id);
    }

    _openTileMenu(id) {
        if (this._editMode)
            return;

        const adapter = this._ensureAdapter(id);
        if (!adapter)
            return;

        const source = this._menuSourceActor(id);
        const toggle = adapter.getMenuToggle?.();
        if (toggle?.menu) {
            if (this._tileMenu.openStockMenu(toggle, source))
                return;
        }

        const items = adapter.getMenuItems?.();
        if (items?.length) {
            this._tileMenu.openItemList(source, items);
            return;
        }

        // Last resort: keep previous settings navigation.
        adapter.openSettings?.();
    }

    _syncEditIcon() {
        // Symbolic theme icons pick up the Off-color ink. The bundled SVGs stay white.
        this._editIcon.gicon = null;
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
        if (this._destroyed)
            return;
        if (this._reloading) {
            this._reloadQueued = true;
            return;
        }

        this._reloading = true;
        try {
            this._pages = this._visiblePages();
            if (this._revealTileId) {
                const found = this._pages.findIndex(page =>
                    page.some(entry => entry.id === this._revealTileId));
                if (found >= 0)
                    this._pageIndex = found;
                this._revealTileId = null;
            }
            this._pageIndex = Math.max(0, Math.min(this._pageIndex, this._pages.length - 1));
            const visible = this._pageEntries();

            this._grid.setTiles(visible, entry => this._createTile(entry), {animate});
            this._syncPageDots();

            for (const entry of visible) {
                const actor = this._grid.getActor(entry.id);
                actor?.setEditMode?.(this._editMode);
                actor?.setColorPickMode?.(this._colorPickActive(), this._colorPickPreviewState());
                actor?.setSpan?.(entry.colSpan, entry.rowSpan);
                actor?.setOrientation?.(entry.orientation);
                this._applyEntryState(entry, actor);
                this._paintActorColors(actor);
                actor?.setPanelChrome?.(false);
            }
            this._syncColorTargetChrome();

            this._rebuildTray();
            this._syncOrientSidebarButtons();
            this._syncSlotHints();
            this._syncEditConfirmBar();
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

    _releaseStockHints() {
        for (const adapter of this._adapters.values()) {
            const menu = adapter.getMenuToggle?.()?.menu;
            if (menu)
                releaseSystemHints(menu);
        }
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
            this._paintActorColors(actor);
            return;
        }
        actor.applyState?.(this._ensureAdapter(entry.id)?.getState());
        this._paintActorColors(actor);
    }

    _onAdapterAvailability(id, state) {
        if (this._destroyed || this._reloading || this._editMode)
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
        const actor = isGroupEntry(entry)
            ? this._createGroupTile(entry)
            : this._createKindTile(entry);
        if (!actor)
            return null;
        this._bindTileChrome(actor, entry);
        return actor;
    }

    _createGroupTile(entry) {
        const actor = new PulseGroupTile({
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
        actor.connect('request-menu', (_a, memberId) => {
            this._openTileMenu(memberId);
        });
        return actor;
    }

    _createKindTile(entry) {
        const def = this._registry.get(entry.id);
        const adapter = this._ensureAdapter(entry.id);
        if (!def)
            return null;

        let actor;
        if (def.kind === 'slider') {
            actor = new PulseSliderTile({
                id: entry.id,
                adapter,
                editMode: this._editMode,
                colSpan: entry.colSpan,
                rowSpan: entry.rowSpan,
                orientation: entry.orientation,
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
        return actor;
    }

    _bindTileChrome(actor, entry) {
        actor.connect('request-hide', () => {
            if (this._colorPickActive())
                return;
            this._store.updateEntry(entry.id, {hidden: true});
        });
        if (actor.kind === 'slider') {
            actor.connect('request-orientation', () => {
                this._toggleSliderOrientation(entry.id);
            });
        }
        actor.connect('drag-begin', () => {
            if (!this._editMode || this._groupAnimBusy || this._colorPickActive())
                return;
            this._beginDrag(entry.id, {quiet: this._extractHold});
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
            if (!this._editMode || this._colorPickActive())
                return;
            this._beginResize(entry.id, edge);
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
        if (actor.kind === 'media') {
            actor.connect('resize-toggle', () => {
                if (!this._editMode)
                    return;
                this._toggleMediaSize(entry.id);
            });
        }

        this._paintActorColors(actor);
        actor.setColorPickMode?.(this._colorPickActive(), this._colorPickPreviewState());
        if (actor.kind === 'group') {
            actor.connect('color-hover', (_a, memberId) => {
                this._onColorHoverMember(memberId);
            });
            actor.connect('color-pick', (_a, memberId) => {
                this._onColorPickMember(memberId);
            });
            return;
        }
        actor.connect('notify::hover', () => this._onColorHoverActor(actor));
        actor.connect('color-pick', () => this._onColorPickActor(actor));
    }

    _beginResize(id, edge) {
        this._resizeId = id;
        this._resizeEdge = edge;
        const live = this._grid.getPlaced().find(e => e.id === id);
        this._resizeOrigin = live
            ? {col: live.col, row: live.row}
            : {col: 0, row: 0};
        this._resizeStart = live
            ? {colSpan: live.colSpan, rowSpan: live.rowSpan}
            : {colSpan: 1, rowSpan: 1};
        this._resizePreview = {...this._resizeStart};
        this._resizeBaseline = this._prepareGridEntries(this._grid.getPlaced());
        this._resizePacked = null;
        const tile = this._grid.getActor(id);
        this._resizePixelStart = tile
            ? {x: tile.x, y: tile.y, width: tile.width, height: tile.height}
            : null;
        this._grid.clearPreviewKey();
    }

    _beginDrag(id, {quiet = false} = {}) {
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
        this._dragBaseline = this._prepareGridEntries(this._grid.getPlaced());
        this._dragPreview = null;
        this._dragSnap = snapToCell(tile.x, tile.y);
        this._grid.clearPreviewKey();
        tile.remove_all_transitions();
        tile.set_pivot_point(0.5, 0.5);
        if (!quiet) {
            tile.ease({
                opacity: 230,
                scale_x: 1.03,
                scale_y: 1.03,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }
        this._grid.set_child_above_sibling(tile, null);
        setEditCursor('grabbing', tile);
    }

    _activateMember(memberId) {
        if (this._editMode)
            return;
        const adapter = this._ensureAdapter(memberId);
        adapter?.activate?.();
        this._grid?.forEachActor(actor => {
            if (actor.kind === 'group' && actor.members?.includes(memberId))
                actor.refresh?.();
        });
    }

    _extractMember(groupId, memberId) {
        if (!this._editMode || this._groupAnimBusy)
            return;
        const def = this._registry.get(memberId);
        const group = this._grid.getActor(groupId);
        const groupPose = group
            ? {x: group.x, y: group.y, width: group.width, height: group.height}
            : null;
        const memberRect = group?.getMemberRect?.(memberId) ?? null;
        const layout = this._store.getLayout();
        const groupEntry = layout.find(entry => entry.id === groupId);
        const remaining = isGroupEntry(groupEntry)
            ? groupEntry.members.filter(id => id !== memberId)
            : [];

        const dissolving = remaining.length < 2;
        if (dissolving && group)
            this._grid.detachActor(groupId);

        this._suppressStoreReload = true;
        this._store.extractMember(groupId, memberId, {
            colSpan: def?.defaultColSpan ?? 1,
            rowSpan: def?.defaultRowSpan ?? 1,
        });
        this._suppressStoreReload = false;
        this.reload({animate: true});

        if (remaining.length === 1)
            this._morphGroupIntoTile(remaining[0], groupPose, group);

        this._beginExtractFollow(memberId, groupPose, memberRect);
    }

    _morphGroupIntoTile(tileId, groupPose, group) {
        const tile = this._grid.getActor(tileId);
        if (!tile || !groupPose)
            return;

        const dest = this._actorPose(tile);
        tile.remove_all_transitions();
        tile.set_pivot_point(0.5, 0.5);
        tile.set_position(Math.round(groupPose.x), Math.round(groupPose.y));
        tile.set_size(Math.round(groupPose.width), Math.round(groupPose.height));
        tile.opacity = 255;
        tile.scale_x = 1;
        tile.scale_y = 1;

        if (group) {
            group.reactive = false;
            group.remove_all_transitions();
            group.opacity = 255;
            this._grid.set_child_above_sibling(group, null);
            group.ease({
                opacity: 0,
                duration: EXTRACT_ANIM_MS,
                mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
                onComplete: () => group.destroy(),
            });
        }

        tile.ease({
            x: dest.x,
            y: dest.y,
            width: dest.width,
            height: dest.height,
            duration: EXTRACT_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
        });
    }

    _actorPose(actor) {
        return {
            x: actor.x,
            y: actor.y,
            width: actor.width,
            height: actor.height,
        };
    }

    _flyTileFromPose(id, groupPose, memberRect) {
        const actor = this._grid.getActor(id);
        if (!actor || !groupPose)
            return;

        const dest = this._actorPose(actor);
        const start = memberRect
            ? {
                x: groupPose.x + memberRect.x,
                y: groupPose.y + memberRect.y,
                width: Math.max(28, memberRect.width),
                height: Math.max(28, memberRect.height),
            }
            : {
                x: groupPose.x,
                y: groupPose.y,
                width: groupPose.width,
                height: groupPose.height,
            };

        actor.remove_all_transitions();
        actor.set_pivot_point(0.5, 0.5);
        actor.set_position(Math.round(start.x), Math.round(start.y));
        actor.set_size(Math.round(start.width), Math.round(start.height));
        actor.opacity = memberRect ? 70 : 160;
        actor.scale_x = 1;
        actor.scale_y = 1;
        this._grid.set_child_above_sibling(actor, null);
        actor.ease({
            x: dest.x,
            y: dest.y,
            width: dest.width,
            height: dest.height,
            opacity: 255,
            duration: EXTRACT_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _beginExtractFollow(memberId, groupPose, memberRect) {
        const tile = this._grid.getActor(memberId);
        if (!tile)
            return;

        const destW = tile.width;
        const destH = tile.height;
        const startW = Math.max(28, memberRect?.width ?? Math.min(destW, 44));
        const startH = Math.max(28, memberRect?.height ?? Math.min(destH, 44));
        const startX = groupPose
            ? groupPose.x + (memberRect?.x ?? (groupPose.width - startW) / 2)
            : tile.x;
        const startY = groupPose
            ? groupPose.y + (memberRect?.y ?? (groupPose.height - startH) / 2)
            : tile.y;

        tile.remove_all_transitions();
        tile.set_pivot_point(0.5, 0.5);
        tile.set_position(Math.round(startX), Math.round(startY));
        tile.set_size(Math.round(startW), Math.round(startH));
        tile.opacity = 120;
        tile.scale_x = 1;
        tile.scale_y = 1;
        this._grid.set_child_above_sibling(tile, null);

        this._extractHold = true;
        this._extractHandoffAt = GLib.get_monotonic_time();
        this._extractSourceRect = groupPose;
        this._extractGrow = {
            id: memberId,
            startX,
            startY,
            startW,
            startH,
            destW,
            destH,
            startedAt: GLib.get_monotonic_time(),
        };
        this._beginDrag(memberId, {quiet: true});
        this._dragPointerOffset = {
            x: tile.width / 2,
            y: tile.height / 2,
        };
        this._extractSawButton = this._primaryButtonDown();
        tile.beginHeldDrag?.();
        this._grabExtractStage();
        this._tickExtractGrow();
        this._tickExtractHold();
    }

    _placeTileUnderPointer(tile) {
        if (!tile)
            return;
        const [px, py] = global.get_pointer();
        const local = this._grid.transform_stage_point(px, py);
        if (!local[0])
            return;
        tile.set_position(
            Math.round(local[1] - tile.width / 2),
            Math.round(local[2] - tile.height / 2));
        this._grid.clampActorPosition(tile);
    }

    _tickExtractGrow() {
        if (this._extractGrowId) {
            GLib.source_remove(this._extractGrowId);
            this._extractGrowId = 0;
        }
        if (!this._extractGrow)
            return;

        this._extractGrowId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const grow = this._extractGrow;
            const tile = grow ? this._grid.getActor(grow.id) : null;
            if (!grow || !tile || this._dragId !== grow.id) {
                this._extractGrowId = 0;
                this._extractGrow = null;
                return GLib.SOURCE_REMOVE;
            }

            const elapsed = (GLib.get_monotonic_time() - grow.startedAt) / 1000;
            const t = Math.max(0, Math.min(1, elapsed / EXTRACT_GROW_MS));
            const e = 1 - Math.pow(1 - t, 3);
            const w = grow.startW + (grow.destW - grow.startW) * e;
            const h = grow.startH + (grow.destH - grow.startH) * e;
            tile.set_size(Math.round(w), Math.round(h));
            tile.opacity = Math.round(120 + (230 - 120) * e);
            this._dragPointerOffset = {x: tile.width / 2, y: tile.height / 2};

            const [px, py] = global.get_pointer();
            const local = this._grid.transform_stage_point(px, py);
            const followX = local[0] ? local[1] - tile.width / 2 : tile.x;
            const followY = local[0] ? local[2] - tile.height / 2 : tile.y;
            tile.set_position(
                Math.round(grow.startX + (followX - grow.startX) * e),
                Math.round(grow.startY + (followY - grow.startY) * e));
            this._grid.clampActorPosition(tile);

            if (t >= 1) {
                this._extractGrowId = 0;
                this._extractGrow = null;
                this._dragPointerOffset = {
                    x: tile.width / 2,
                    y: tile.height / 2,
                };
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _tickExtractHold() {
        if (this._extractHoldId) {
            GLib.source_remove(this._extractHoldId);
            this._extractHoldId = 0;
        }
        if (!this._extractHold)
            return;

        this._extractHoldId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            if (!this._extractHold || !this._dragId) {
                this._extractHoldId = 0;
                return GLib.SOURCE_REMOVE;
            }

            if (this._primaryButtonDown())
                this._extractSawButton = true;

            const handoffAge = (GLib.get_monotonic_time() - this._extractHandoffAt) / 1000;
            if (this._extractSawButton && !this._primaryButtonDown() && handoffAge > 180) {
                const [x, y] = global.get_pointer();
                this._extractHoldId = 0;
                this._extractHold = false;
                this._onDragEnd(x, y);
                return GLib.SOURCE_REMOVE;
            }

            if (!this._extractGrow) {
                const [x, y] = global.get_pointer();
                this._onDragUpdate(x, y);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _grabExtractStage() {
        this._ungrabExtractStage();
        try {
            this._extractGrab = global.stage.grab(this);
        } catch (_e) {
            this._extractGrab = null;
        }
        if (!this._extractCaptureId) {
            this._extractCaptureId = global.stage.connect(
                'captured-event',
                (_stage, event) => this._onExtractCaptured(event));
        }
    }

    _ungrabExtractStage() {
        try {
            this._extractGrab?.dismiss();
        } catch (_e) {
            // already gone
        }
        this._extractGrab = null;
        this._extractCaptureId = disconnectSignal(global.stage, this._extractCaptureId);
    }

    _primaryButtonDown() {
        try {
            const [, , mask] = global.get_pointer();
            return (mask & Clutter.ModifierType.BUTTON1_MASK) !== 0;
        } catch (_e) {
            return this._extractHold;
        }
    }

    _onExtractCaptured(event) {
        if (!this._extractHold || !this._dragId || !this._extractCaptureId)
            return Clutter.EVENT_PROPAGATE;

        const type = event.type();
        const released = (type === Clutter.EventType.BUTTON_RELEASE &&
            event.get_button() === Clutter.BUTTON_PRIMARY) ||
            type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL;

        if (released) {
            const handoffAge = (GLib.get_monotonic_time() - this._extractHandoffAt) / 1000;
            // Grab handoff can emit a fake release while the finger is still down.
            if (handoffAge < 180)
                return Clutter.EVENT_STOP;
            if (type === Clutter.EventType.BUTTON_RELEASE && this._primaryButtonDown())
                return Clutter.EVENT_STOP;
            const [x, y] = global.get_pointer();
            this._extractHold = false;
            this._onDragEnd(x, y);
            return Clutter.EVENT_STOP;
        }

        if (type === Clutter.EventType.MOTION ||
            type === Clutter.EventType.TOUCH_UPDATE) {
            const [x, y] = event.get_coords();
            this._onDragUpdate(x, y);
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_STOP;
    }

    _endExtractFollow() {
        if (this._extractGrowId) {
            GLib.source_remove(this._extractGrowId);
            this._extractGrowId = 0;
        }
        if (this._extractHoldId) {
            GLib.source_remove(this._extractHoldId);
            this._extractHoldId = 0;
        }
        const grow = this._extractGrow;
        this._extractGrow = null;
        this._extractHold = false;
        this._extractSawButton = false;
        this._extractSourceRect = null;
        if (grow) {
            const tile = this._grid.getActor(grow.id);
            if (tile) {
                tile.set_size(Math.round(grow.destW), Math.round(grow.destH));
                tile.opacity = 255;
                tile.scale_x = 1;
                tile.scale_y = 1;
            }
        }
        this._ungrabExtractStage();
    }

    _clearGroupAnim() {
        if (this._groupAnimTimeout) {
            GLib.source_remove(this._groupAnimTimeout);
            this._groupAnimTimeout = 0;
        }
        this._groupAnimBusy = false;
    }

    _beginMergeAnimation(dragId, mergeTarget) {
        const preview = this._store.previewMerge(dragId, mergeTarget);
        const source = this._grid.getActor(dragId);
        const target = this._grid.getActor(mergeTarget);
        if (!preview || !source || !target) {
            const groupId = this._store.mergeEntries(dragId, mergeTarget);
            if (!groupId)
                this.reload({animate: true});
            return;
        }

        const packed = packLayout(this._prepareGridEntries(
            preview.layout.filter(entry =>
                !entry.hidden && this._entryIsAvailable(entry))));
        const groupPlaced = packed.placed.find(entry => entry.id === preview.group.id);
        const dest = groupPlaced
            ? {
                x: groupPlaced.col * getStep(),
                y: groupPlaced.row * getStep(),
                ...gridSize(groupPlaced.colSpan, groupPlaced.rowSpan),
            }
            : this._actorPose(target);

        this._groupAnimBusy = true;
        this._grid.applyPreviewLayout(packed.placed, {
            skipIds: [dragId, mergeTarget],
            animate: true,
            duration: MERGE_ANIM_MS,
        });

        source.remove_all_transitions();
        source.set_pivot_point(0.5, 0.5);
        this._grid.set_child_above_sibling(source, null);
        source.ease({
            x: Math.round(dest.x + (dest.width - source.width) / 2),
            y: Math.round(dest.y + (dest.height - source.height) / 2),
            opacity: 0,
            scale_x: 0.82,
            scale_y: 0.82,
            duration: MERGE_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
        });

        target.remove_all_transitions();
        target.set_pivot_point(0.5, 0.5);
        target.setMergeHover?.(false);
        target.ease({
            x: dest.x,
            y: dest.y,
            width: dest.width,
            height: dest.height,
            scale_x: 1,
            scale_y: 1,
            opacity: 255,
            duration: MERGE_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
        });

        const reusedGroup = preview.group.id === mergeTarget;
        this._groupAnimTimeout = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, MERGE_ANIM_MS, () => {
                this._groupAnimTimeout = 0;
                if (this._destroyed) {
                    this._groupAnimBusy = false;
                    return GLib.SOURCE_REMOVE;
                }
                this._finishMergeAnimation(preview, packed, dest, dragId, mergeTarget, reusedGroup);
                return GLib.SOURCE_REMOVE;
            });
    }

    _finishMergeAnimation(preview, packed, dest, dragId, mergeTarget, reusedGroup) {
        this._suppressStoreReload = true;
        this._store.setLayout(preview.layout);
        this._suppressStoreReload = false;

        if (reusedGroup) {
            this._groupAnimBusy = false;
            this.reload({animate: true});
            return;
        }

        const source = this._grid.detachActor(dragId);
        const target = this._grid.detachActor(mergeTarget);
        const storeEntry = this._store.getLayout().find(entry => entry.id === preview.group.id);
        const groupPlaced = packed.placed.find(entry => entry.id === preview.group.id);
        const group = storeEntry ? this._createTile(storeEntry) : null;

        if (!group || !groupPlaced) {
            source?.destroy();
            target?.destroy();
            this._groupAnimBusy = false;
            this.reload({animate: true});
            return;
        }

        this._grid.attachActor(preview.group.id, group);
        this._grid.syncPacked(packed);
        group.setEditMode(this._editMode);
        group.setColorPickMode?.(this._colorPickActive(), this._colorPickPreviewState());
        group.setSpan(groupPlaced.colSpan, groupPlaced.rowSpan);
        this._applyEntryState(storeEntry, group);
        group.set_position(dest.x, dest.y);
        group.set_size(dest.width, dest.height);
        group.opacity = 0;
        group.playAppear?.();
        this._grid.set_child_above_sibling(group, null);

        for (const entry of packed.placed) {
            if (entry.id === preview.group.id)
                continue;
            const actor = this._grid.getActor(entry.id);
            if (!actor)
                continue;
            actor.setEditMode?.(this._editMode);
            actor.setColorPickMode?.(this._colorPickActive(), this._colorPickPreviewState());
            actor.setSpan?.(entry.colSpan, entry.rowSpan);
            this._grid.previewActorGeometry(
                entry.id, entry.col, entry.row, entry.colSpan, entry.rowSpan, {
                    animate: true,
                    duration: MERGE_CROSSFADE_MS,
                });
        }

        target?.remove_all_transitions();
        target?.ease({
            opacity: 0,
            duration: MERGE_CROSSFADE_MS,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
        });
        group.ease({
            opacity: 255,
            duration: MERGE_CROSSFADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });

        this._rebuildTray();
        this._groupAnimTimeout = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, MERGE_CROSSFADE_MS, () => {
                this._groupAnimTimeout = 0;
                source?.destroy();
                target?.destroy();
                this._groupAnimBusy = false;
                return GLib.SOURCE_REMOVE;
            });
    }

    _onDragUpdate(stageX, stageY) {
        const actor = this._grid.getActor(this._dragId);
        if (!actor || !this._dragPointerOffset || !this._dragBaseline)
            return;
        const local = this._grid.transform_stage_point(stageX, stageY);
        if (!local[0])
            return;

        if (!this._extractGrow)
            actor.remove_all_transitions();
        if (!this._extractGrow) {
            actor.set_position(
                Math.round(local[1] - this._dragPointerOffset.x),
                Math.round(local[2] - this._dragPointerOffset.y));
            this._grid.clampActorPosition(actor);
        }

        const mergeTarget = this._mergeTargetForDrag(actor);
        this._setMergeHover(mergeTarget);

        if (mergeTarget) {
            this._previewMergeHover(actor);
            return;
        }

        if (!this._extractHold) {
            actor.opacity = 230;
            actor.scale_x = 1.03;
            actor.scale_y = 1.03;
        }

        const snap = snapToCellHysteresis(actor.x, actor.y, this._dragSnap);
        const dragged = this._dragBaseline?.find(entry => entry.id === this._dragId);
        const rowSpan = dragged?.rowSpan || 1;
        snap.row = Math.min(snap.row, Math.max(0, this._maxBoardRows() - rowSpan));
        this._dragSnap = snap;
        const packed = placeWithDisplacement(
            this._dragBaseline, this._dragId, snap.col, snap.row);
        if (!this._packedFitsBoard(packed))
            return;
        this._dragPreview = packed;
        this._grid.applyPreviewLayout(packed.placed, {
            skipIds: [this._dragId],
            animate: true,
            duration: PREVIEW_ANIM_MS,
        });
    }

    _onDragEnd(_stageX, _stageY) {
        if (this._extractHold && this._primaryButtonDown())
            return;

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
        this._endExtractFollow();
        if (!dragId)
            return;

        const actor = this._grid.getActor(dragId);
        if (!actor) {
            this.reload({animate: true});
            return;
        }

        if (mergeTarget) {
            this._beginMergeAnimation(dragId, mergeTarget);
            return;
        }

        actor.scale_x = 1;
        actor.scale_y = 1;
        actor.opacity = 255;

        const cell = snap ?? snapToCell(actor.x, actor.y);
        const packed = preview ?? placeWithDisplacement(
            baseline ?? this._grid.getPlaced(), dragId, cell.col, cell.row);
        if (this._packedFitsBoard(packed))
            this._commitPackedLayout(packed);
        else
            this.reload({animate: true});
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

    _mergeTargetForDrag(actor) {
        let mergeTarget = this._findMergeTarget(this._dragId, actor);
        if (!mergeTarget || !this._extractSourceRect)
            return mergeTarget;
        const source = this._extractSourceRect;
        const cx = actor.x + actor.width / 2;
        const cy = actor.y + actor.height / 2;
        const stillInside = cx >= source.x && cx <= source.x + source.width &&
            cy >= source.y && cy <= source.y + source.height;
        if (stillInside)
            return null;
        this._extractSourceRect = null;
        return mergeTarget;
    }

    _previewMergeHover(actor) {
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
        // Media: only 2×2 or 4×2. Sliders: 2×1, 3×1, or 4×1.
        const {
            minColSpan,
            maxColSpan,
            minRowSpan,
            maxRowSpan,
            lockHeight,
            lockWidth,
        } = resizeSpanLimits(entry, def);

        const step = getStep();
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
        const west = edge === 'w' || edge === 'nw' || edge === 'sw';
        const east = edge === 'e' || edge === 'ne' || edge === 'se';
        const north = edge === 'n' || edge === 'nw' || edge === 'ne';
        const south = edge === 's' || edge === 'sw' || edge === 'se';

        if (east)
            pw = start.width + dx;
        else if (west) {
            px = start.x + dx;
            pw = start.width - dx;
        }
        if (south)
            ph = start.height + dy;
        else if (north) {
            py = start.y + dy;
            ph = start.height - dy;
        }

        const minSize = gridSize(minColSpan, minRowSpan);
        const maxSize = gridSize(maxColSpan, maxRowSpan);
        pw = clamp(pw, minSize.width, maxSize.width);
        ph = clamp(ph, minSize.height, maxSize.height);
        if (west)
            px = start.x + start.width - pw;
        if (north)
            py = start.y + start.height - ph;

        if (lockHeight) {
            pw = clamp(pw, minSize.width, maxSize.width);
            ph = minSize.height;
            if (west)
                px = start.x + start.width - pw;
            py = start.y;
            px = clamp(px, 0, Math.max(0, COLUMNS * step - getGap() - pw));
        }
        if (lockWidth) {
            pw = minSize.width;
            ph = clamp(ph, minSize.height, maxSize.height);
            px = start.x;
            if (north)
                py = start.y + start.height - ph;
        }

        this._grid.previewActorPixels(this._resizeId, px, py, pw, ph);

        // Discrete grid snap for displacement (with hysteresis via hold).
        let colSpan = this._resizeStart.colSpan;
        let rowSpan = this._resizeStart.rowSpan;
        if (east)
            colSpan = this._resizeStart.colSpan + Math.round(dx / step);
        else if (west)
            colSpan = this._resizeStart.colSpan + Math.round(-dx / step);
        if (south)
            rowSpan = this._resizeStart.rowSpan + Math.round(dy / step);
        else if (north)
            rowSpan = this._resizeStart.rowSpan + Math.round(-dy / step);

        colSpan = clamp(colSpan, minColSpan, maxColSpan);
        rowSpan = clamp(rowSpan, minRowSpan, maxRowSpan);
        ({colSpan, rowSpan} = snapResizeSpans(def, entry, colSpan, rowSpan, pw));

        let col = this._resizeOrigin.col;
        let row = this._resizeOrigin.row;
        if (west)
            col = this._resizeOrigin.col + this._resizeStart.colSpan - colSpan;
        if (north)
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
        if (!this._packedFitsBoard(packed))
            return;
        this._resizePacked = packed;
        this._grid.applyPreviewLayout(packed.placed, {
            skipIds: [this._resizeId],
            animate: true,
            duration: PREVIEW_ANIM_MS,
        });
    }

    _makeOrientSidebarButton(id, title) {
        const button = new St.Button({
            style_class: 'pulse-theme-button',
            can_focus: true,
            reactive: true,
            x_expand: true,
        });
        button.connect('clicked', () => this._toggleSliderOrientation(id));
        button._pulseSliderId = id;
        button._pulseSliderTitle = title;
        return button;
    }

    _syncOrientSidebarButtons() {
        for (const button of [this._volumeOrientButton, this._brightnessOrientButton]) {
            if (!button)
                continue;
            const entry = this._store.getLayout().find(e => e.id === button._pulseSliderId);
            const vertical = entry?.orientation === 'vertical';
            button.label = `${button._pulseSliderTitle}: ${vertical ? 'Vertical' : 'Horizontal'}`;
            button.visible = !!entry && !entry.hidden;
        }
    }

    _toggleSliderOrientation(id) {
        if (!this._editMode || this._registry.get(id)?.kind !== 'slider')
            return;
        const layout = this._store.getLayout();
        const entry = layout.find(e => e.id === id);
        if (!entry || entry.hidden)
            return;

        let nextSize = toggleSliderOrientationSize(entry);
        const fits = size => {
            const next = layout.map(item =>
                item.id === id ? {...item, ...size} : item);
            const visible = this._prepareGridEntries(
                next.filter(item => !item.hidden && this._entryIsAvailable(item)));
            return this._layoutFitsHeight(visible);
        };
        if (!fits(nextSize) && nextSize.orientation === 'vertical') {
            for (const rowSpan of [3, 2]) {
                const smaller = sliderSizeForSpan(1, rowSpan, 'vertical');
                if (fits(smaller)) {
                    nextSize = smaller;
                    break;
                }
            }
        }
        if (!fits(nextSize))
            return;

        this._store.updateEntry(id, nextSize);
    }

    _toggleMediaSize(id) {
        const live = this._grid.getPlaced().find(entry => entry.id === id);
        if (!live)
            return;
        const next = mediaSizeForSpan(live.colSpan >= 4 ? 2 : 4);
        let col = live.col;
        if (next.colSpan === 4)
            col = Math.min(col, COLUMNS - next.colSpan);
        const baseline = this._prepareGridEntries(this._grid.getPlaced()).map(entry => {
            if (entry.id !== id)
                return {...entry};
            return {
                ...entry,
                colSpan: next.colSpan,
                rowSpan: next.rowSpan,
                col,
                row: live.row,
            };
        });
        const packed = placeWithDisplacement(baseline, id, col, live.row);
        if (this._packedFitsBoard(packed))
            this._commitPackedLayout(packed);
        else
            this.reload({animate: true});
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
            if (this._packedFitsBoard(packed))
                this._commitPackedLayout(packed);
            else
                this.reload({animate: true});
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
        const nextPacked = placeWithDisplacement(entries, id, col, row);
        if (this._packedFitsBoard(nextPacked))
            this._commitPackedLayout(nextPacked);
        else
            this.reload({animate: true});
    }

    _commitPackedLayout(packed) {
        if (!this._packedFitsBoard(packed)) {
            this.reload({animate: true});
            return;
        }
        const byId = new Map(this._store.getLayout().map(e => [e.id, e]));
        const serialize = e => {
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
            const next = {
                id: e.id,
                colSpan: e.colSpan,
                rowSpan: e.rowSpan,
                hidden: false,
            };
            if (this._registry.get(e.id)?.kind === 'slider') {
                const size = sliderSizeForSpan(
                    e.colSpan, e.rowSpan, e.orientation ?? prev?.orientation);
                next.colSpan = size.colSpan;
                next.rowSpan = size.rowSpan;
                next.orientation = size.orientation;
            }
            return next;
        };
        const pages = (this._pages?.length ? this._pages : [[]]).map((page, index) =>
            index === this._pageIndex ? packed.placed : page);
        const nextLayout = [
            ...pages.flat().map(serialize),
            ...this._store.getHiddenLayout(),
        ];

        this._suppressStoreReload = true;
        this._store.setLayout(nextLayout);
        this._suppressStoreReload = false;

        this._pages = pages;
        this._grid.setTiles(
            this._prepareGridEntries(packed.placed),
            entry => this._createTile(entry),
            {animate: true, placed: packed});
        this._syncPageDots();

        for (const entry of packed.placed) {
            const tile = this._grid.getActor(entry.id);
            tile?.setEditMode?.(this._editMode);
            tile?.setColorPickMode?.(this._colorPickActive(), this._colorPickPreviewState());
            tile?.setSpan?.(entry.colSpan, entry.rowSpan);
            tile?.setOrientation?.(
                nextLayout.find(e => e.id === entry.id)?.orientation ?? entry.orientation);
            this._applyEntryState(
                nextLayout.find(e => e.id === entry.id) ?? entry,
                tile);
            if (tile)
                tile.opacity = 255;
        }
        this._rebuildTray();
        this._syncOrientSidebarButtons();
    }

    _rebuildTray() {
        this._rebuildSidebar();
    }

    _syncPageDots() {
        if (!this._pageDots)
            return;
        this._pageDots.destroy_all_children();
        const count = this._pages?.length ?? 1;
        this._pageDots.visible = count > 1;
        for (let i = 0; i < count; i++) {
            const dot = new St.Widget({
                style_class: i === this._pageIndex
                    ? 'pulse-page-dot pulse-page-dot-active'
                    : 'pulse-page-dot',
            });
            this._pageDots.add_child(dot);
        }
    }

    _eventPoint(event) {
        try {
            const [x, y] = event.get_coords();
            return {x, y};
        } catch (_e) {
            return null;
        }
    }

    _pressOnTile(event) {
        let actor = event.get_source?.() ?? null;
        while (actor && actor !== this._pager) {
            if (actor === this._grid)
                return false;
            if (this._grid.contains?.(actor))
                return true;
            actor = actor.get_parent?.() ?? null;
        }
        return false;
    }

    _onPagerCaptured(event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_PRESS ||
            type === Clutter.EventType.TOUCH_BEGIN) {
            if (this._pageAnimating || (this._pages?.length ?? 1) < 2)
                return Clutter.EVENT_PROPAGATE;
            if (this._editMode && this._pressOnTile(event))
                return Clutter.EVENT_PROPAGATE;
            const point = this._eventPoint(event);
            if (!point)
                return Clutter.EVENT_PROPAGATE;
            this._pageSwipe = {
                x: point.x,
                y: point.y,
                dx: 0,
                active: false,
                fromTile: this._pressOnTile(event),
            };
            return Clutter.EVENT_PROPAGATE;
        }

        if (!this._pageSwipe)
            return Clutter.EVENT_PROPAGATE;

        if (type === Clutter.EventType.MOTION ||
            type === Clutter.EventType.TOUCH_UPDATE) {
            const point = this._eventPoint(event);
            if (!point)
                return Clutter.EVENT_PROPAGATE;
            const dx = point.x - this._pageSwipe.x;
            const dy = point.y - this._pageSwipe.y;
            this._pageSwipe.dx = dx;
            if (!this._pageSwipe.active) {
                if (Math.abs(dx) < PAGE_SWIPE_PX || Math.abs(dx) <= Math.abs(dy))
                    return Clutter.EVENT_PROPAGATE;
                if (this._editMode && this._pageSwipe.fromTile)
                    return Clutter.EVENT_PROPAGATE;
                this._pageSwipe.active = true;
                this._syncPagerClip();
                this._grid.remove_all_transitions();
            }
            const width = this._grid.width || boardSize(1).width;
            const atStart = this._pageIndex <= 0 && dx > 0;
            const atEnd = this._pageIndex >= this._pages.length - 1 && dx < 0;
            const resisted = atStart || atEnd ? dx * 0.28 : dx;
            this._grid.translation_x = Math.max(-width, Math.min(width, resisted));
            return Clutter.EVENT_STOP;
        }

        if (type === Clutter.EventType.BUTTON_RELEASE ||
            type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL) {
            const swipe = this._pageSwipe;
            this._pageSwipe = null;
            if (!swipe?.active)
                return Clutter.EVENT_PROPAGATE;
            const width = this._grid.width || boardSize(1).width;
            const threshold = Math.max(56, width * 0.22);
            let next = this._pageIndex;
            if (swipe.dx <= -threshold && this._pageIndex < this._pages.length - 1)
                next += 1;
            else if (swipe.dx >= threshold && this._pageIndex > 0)
                next -= 1;
            this._animatePageChange(next, swipe.dx);
            this._syncPagerClip();
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _endPageSwipe() {
        this._pageSwipe = null;
        if (this._grid)
            this._grid.translation_x = 0;
        this._syncPagerClip();
    }

    _animatePageChange(next, dx) {
        const width = this._grid.width || boardSize(1).width;
        const goingNext = next > this._pageIndex;
        const goingPrev = next < this._pageIndex;
        if (!goingNext && !goingPrev) {
            this._pageAnimating = true;
            this._syncPagerClip();
            this._grid.ease({
                translation_x: 0,
                duration: 220,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                onComplete: () => {
                    this._pageAnimating = false;
                    this._syncPagerClip();
                },
            });
            return;
        }

        this._pageAnimating = true;
        this._syncPagerClip();
        const exitX = goingNext ? -width : width;
        this._grid.ease({
            translation_x: exitX,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => {
                if (this._destroyed)
                    return;
                this._pageIndex = next;
                this.reload({animate: false});
                this._grid.translation_x = goingNext ? width : -width;
                this._grid.ease({
                    translation_x: 0,
                    duration: 240,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                    onComplete: () => {
                        if (this._destroyed)
                            return;
                        this._pageAnimating = false;
                        this._syncPagerClip();
                    },
                });
            },
        });
    }
});

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
