// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

/**
 * Paints the desktop copy. The host blurs this actor only.
 * Rounding lives on the parent plate so the blur cannot paint a
 * sharp rectangle past the rounded clip.
 */
const PulseBlurPaint = GObject.registerClass(
class PulseBlurPaint extends St.Widget {
    _init(params = {}) {
        super._init({
            style_class: 'pulse-blur-plate',
            reactive: false,
            clip_to_allocation: false,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
            ...params,
        });
        this._blurRadius = 0;
        this._paintFailed = false;
        this._texture = null;
        this._offscreen = null;
        this._texW = 0;
        this._texH = 0;
        this._captured = false;
    }

    setBlur(radius) {
        const nextRadius = Math.max(0, Math.round(radius));
        if (this._blurRadius === nextRadius)
            return;
        this._blurRadius = nextRadius;
        this.queue_redraw();
    }

    get blurRadius() {
        return this._blurRadius;
    }

    vfunc_paint_node(root, paintContext) {
        if (this._blurRadius > 0 && !this._paintFailed) {
            try {
                this._paintBackdrop(root);
            } catch (e) {
                this._paintFailed = true;
                console.warn(`Pulse: backdrop paint failed: ${e.message}`);
            }
        }
        super.vfunc_paint_node(root, paintContext);
    }

    _paintBackdrop(root) {
        const view = this._stageView();
        const framebuffer = view?.get_framebuffer?.() ?? view?.framebuffer ?? null;
        let texture = null;

        if (framebuffer) {
            const scale = view.get_scale?.() || this._themeScale();
            const layout = this._viewLayout(view);
            const [x, y] = this.get_transformed_position();
            const [tw, th] = this.get_transformed_size();
            if ([x, y, tw, th, scale].every(Number.isFinite) && tw >= 1 && th >= 1) {
                // Same source rect Shell.BlurEffect uses for BACKGROUND mode:
                // stage position minus the view origin, scaled to framebuffer pixels.
                let srcX = Math.round((x - layout.x) * scale);
                let srcY = Math.round((y - layout.y) * scale);
                let srcW = Math.max(1, Math.round(tw * scale));
                let srcH = Math.max(1, Math.round(th * scale));
                const fbW = framebuffer.get_width?.() ?? 0;
                const fbH = framebuffer.get_height?.() ?? 0;
                if (fbW > 0 && fbH > 0) {
                    const x1 = Math.min(fbW, srcX + srcW);
                    const y1 = Math.min(fbH, srcY + srcH);
                    srcX = Math.max(0, srcX);
                    srcY = Math.max(0, srcY);
                    srcW = x1 - srcX;
                    srcH = y1 - srcY;
                }
                if (srcW >= 1 && srcH >= 1)
                    texture = this._capture(framebuffer, srcX, srcY, srcW, srcH);
            }
        }

        // First map often has no stage view yet. Keep the last copy on
        // screen and ask the plate to capture again on the next frame.
        if (!texture)
            texture = this._captured ? this._texture : null;
        if (!texture) {
            this.get_parent()?._noteCaptureMiss?.();
            return;
        }

        const node = Clutter.TextureNode.new(
            texture,
            null,
            Clutter.ScalingFilter.LINEAR,
            Clutter.ScalingFilter.LINEAR);
        const box = new Clutter.ActorBox();
        box.set_origin(0, 0);
        box.set_size(this.width, this.height);
        node.add_rectangle(box);
        root.add_child(node);
    }

    _capture(framebuffer, srcX, srcY, srcW, srcH) {
        if (!this._offscreen || this._texW !== srcW || this._texH !== srcH) {
            const context = this._coglContext();
            if (!context)
                return this._captured ? this._texture : null;
            this._texture = Cogl.Texture2D.new_with_size(context, srcW, srcH);
            this._texture.allocate();
            this._offscreen = Cogl.Offscreen.new_with_texture(this._texture);
            this._offscreen.allocate();
            this._texW = srcW;
            this._texH = srcH;
            this._captured = false;
        }
        try {
            framebuffer.blit(this._offscreen, srcX, srcY, 0, 0, srcW, srcH);
        } catch (_e) {
            return this._captured ? this._texture : null;
        }
        this._captured = true;
        return this._texture;
    }

    _coglContext() {
        try {
            return this.get_context().get_backend().get_cogl_context();
        } catch (_e) {
            return null;
        }
    }

    _stageView() {
        const views = this.peek_stage_views?.();
        if (!views)
            return null;
        if (typeof views.length === 'number')
            return views[0] ?? null;
        return views.data ?? null;
    }

    _viewLayout(view) {
        try {
            const layout = view.layout;
            if (layout && Number.isFinite(layout.x) && Number.isFinite(layout.y))
                return layout;
        } catch (_e) {
            // Fall through and ask for the layout rectangle directly.
        }
        try {
            const rect = new Mtk.Rectangle();
            const result = view.get_layout(rect);
            const layout = result && Number.isFinite(result.x) ? result : rect;
            if (layout && Number.isFinite(layout.x) && Number.isFinite(layout.y))
                return layout;
        } catch (_e) {
            // Fall through to the stage origin.
        }
        return {x: 0, y: 0};
    }

    _themeScale() {
        try {
            return St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        } catch (_e) {
            return 1;
        }
    }

    vfunc_destroy() {
        this._offscreen = null;
        this._texture = null;
        this._captured = false;
        super.vfunc_destroy();
    }
});

/**
 * One backdrop for the whole command center.
 * The desktop behind the panel is copied into the inner paint actor and
 * blurred there. This outer actor only carries the rounded clip, the same
 * mask the shell uses, so the blur stays inside the control-center shape.
 */
export const PulseBlurPlate = GObject.registerClass(
class PulseBlurPlate extends St.Widget {
    _init(params = {}) {
        super._init({
            style_class: 'pulse-blur-plate',
            reactive: false,
            visible: false,
            clip_to_allocation: true,
            layout_manager: new Clutter.BinLayout(),
            ...params,
        });
        try {
            if (Clutter.OffscreenRedirect !== undefined)
                this.offscreen_redirect = Clutter.OffscreenRedirect.ALWAYS;
        } catch (_e) {
            // Shader clip still redirects when the effect is attached.
        }
        this._clockId = 0;
        this._retryPaintId = 0;
        this._paint = new PulseBlurPaint();
        this.add_child(this._paint);
    }

    get paintActor() {
        return this._paint;
    }

    setBlur(radius) {
        this._paint?.setBlur(radius);
        this._paint?.queue_redraw();
        if ((this._paint?.blurRadius ?? 0) > 0 && this.visible && this.mapped)
            this._ensureClock();
        else
            this._stopClock();
    }

    vfunc_map() {
        super.vfunc_map();
        this._ensureClock();
        this._armFrameRetry();
    }

    vfunc_show() {
        super.vfunc_show();
        this._ensureClock();
        this._armFrameRetry();
    }

    vfunc_unmap() {
        this._stopClock();
        this._stopFrameRetry();
        super.vfunc_unmap();
    }

    vfunc_hide() {
        this._stopClock();
        this._stopFrameRetry();
        super.vfunc_hide();
    }

    _noteCaptureMiss() {
        this._armFrameRetry();
    }

    _armFrameRetry() {
        if (this._retryPaintId)
            return;
        if (!this.mapped || !this.visible || (this._paint?.blurRadius ?? 0) <= 0)
            return;
        try {
            this._retryPaintId = global.stage.connect('after-paint', () => {
                this._stopFrameRetry();
                if (!this.mapped || !this.visible || (this._paint?.blurRadius ?? 0) <= 0)
                    return;
                this._paint?.queue_redraw();
            });
        } catch (_e) {
            this._retryPaintId = 0;
            this._paint?.queue_redraw();
        }
    }

    _stopFrameRetry() {
        if (!this._retryPaintId)
            return;
        try {
            global.stage.disconnect(this._retryPaintId);
        } catch (_e) {
            // Stage may already be gone.
        }
        this._retryPaintId = 0;
    }

    _ensureClock() {
        if (this._clockId)
            return;
        if (!this.mapped || !this.visible || (this._paint?.blurRadius ?? 0) <= 0)
            return;
        // 50ms keeps the desktop copy live without a full 30 Hz blit.
        this._clockId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            if (!this.mapped || !this.visible || (this._paint?.blurRadius ?? 0) <= 0) {
                this._clockId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._paint?.queue_redraw();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopClock() {
        if (!this._clockId)
            return;
        GLib.source_remove(this._clockId);
        this._clockId = 0;
    }

    vfunc_destroy() {
        this._stopClock();
        this._stopFrameRetry();
        this._paint = null;
        super.vfunc_destroy();
    }
});
