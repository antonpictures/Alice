//! gpui-orb — a native Rust sibling of the OpenLive web orb.
//!
//! Scratch prototype (not part of the app): a small transparent floating
//! GPUI window that draws the orb + shaded-simple face with GPUI divs.
//! The face behaviour (blink, eye-contact cycle, speaking mouth, hum on
//! click) lives in `face.rs` and mirrors `apps/web/src/lib/orbFace.ts`.
//!
//! Honest scope vs the web orb: solid hue-cycling fill instead of the
//! WebGL rainbow-wave shader, no audio input yet (level is simulated;
//! the production bridge would feed `{level, speaking}` from the local
//! agent over a socket). Binary size and frame behaviour are the point.

mod face;

use std::time::Duration;

use face::{FaceState, hue_rgb};
use gpui::{
    App, Bounds, Context, Entity, MouseButton, MouseMoveEvent, Render, Window,
    WindowBackgroundAppearance, WindowBounds, WindowKind, WindowOptions, div, prelude::*, px,
    rgb, size,
};
use gpui_platform::application;

const WINDOW: f32 = 340.0;
const ORB: f32 = 280.0;

struct Orb {
    face: FaceState,
}

fn eye(left: f32, openness: f32, gx: f32, gy: f32) -> impl IntoElement {
    let eye_h = 4.0 + 34.0 * openness;
    div()
        .absolute()
        .top(px(96.0))
        .left(px(left))
        .w(px(52.0))
        .h(px(eye_h))
        .rounded_full()
        .bg(rgb(0xf5efe4))
        .flex()
        .items_center()
        .justify_center()
        .child(
            // hazel iris, offset by gaze
            div()
                .size(px(22.0))
                .rounded_full()
                .bg(rgb(0x8a5a2b))
                .ml(px(gx))
                .mt(px(gy))
                .flex()
                .items_center()
                .justify_center()
                .child(
                    // pupil
                    div().size(px(9.0)).rounded_full().bg(rgb(0x17100a)),
                ),
        )
}

impl Render for Orb {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let level = self.face.level();
        let openness = self.face.eyelid();
        let (gx, gy) = self.face.gaze();
        let orb_color = hue_rgb(self.face.hue());

        let mouth_h = 5.0 + level * 38.0;
        let teeth_h = if level > 0.3 { 9.0 } else { 0.0 };

        div()
            .id("orb-root")
            .relative()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .on_mouse_move(cx.listener(
                |this, ev: &MouseMoveEvent, _, cx| {
                    this.face.look_at(f32::from(ev.position.x), f32::from(ev.position.y));
                    cx.notify();
                },
            ))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    this.face.toggle_hum();
                    cx.notify();
                }),
            )
            .child(
                div()
                    .id("orb")
                    .relative()
                    .size(px(ORB))
                    .rounded_full()
                    .bg(rgb(orb_color))
                    .child(eye(64.0, openness, gx, gy))
                    .child(eye(164.0, openness, gx, gy))
                    .child(
                        // mouth: dark cavity, teeth sliver when open,
                        // tongue at the bottom when wide open
                        div()
                            .absolute()
                            .left(px(95.0))
                            .top(px(192.0))
                            .w(px(90.0))
                            .h(px(mouth_h))
                            .rounded_full()
                            .bg(rgb(0x401016))
                            .flex()
                            .flex_col()
                            .items_center()
                            .child(
                                div()
                                    .w(px(56.0))
                                    .h(px(teeth_h))
                                    .rounded_full()
                                    .bg(rgb(0xf8f4ea)),
                            )
                            .child(
                                div()
                                    .mt(px(6.0))
                                    .w(px(44.0))
                                    .h(px(if level > 0.55 { 10.0 } else { 0.0 }))
                                    .rounded_full()
                                    .bg(rgb(0xb05a68)),
                            ),
                    ),
            )
            .child(
                div()
                    .absolute()
                    .bottom(px(8.0))
                    .left(px(0.0))
                    .right(px(0.0))
                    .flex()
                    .justify_center()
                    .text_sm()
                    .text_color(rgb(0xd8d2c4))
                    .child("gpui-orb prototype — click to hum, move mouse for gaze"),
            )
    }
}

fn main() {
    application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(WINDOW), px(WINDOW)), cx);
        let orb: Entity<Orb> = cx.new(|_| Orb {
            face: FaceState::default(),
        });
        let orb_for_window = orb.clone();
        let orb_for_task = orb.clone();

        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                kind: WindowKind::Floating,
                window_background: WindowBackgroundAppearance::Transparent,
                is_resizable: false,
                ..Default::default()
            },
            |window, cx| {
                // ~60 fps heartbeat: advance the face clock and repaint.
                window
                    .spawn(cx, async move |cx| {
                        loop {
                            cx.background_executor()
                                .timer(Duration::from_millis(16))
                                .await;
                            let updated = cx.update(|_, cx| {
                                orb_for_task.update(cx, |view, cx| {
                                    view.face.advance(1.0 / 60.0);
                                    cx.notify();
                                })
                            });
                            if updated.is_err() {
                                break;
                            }
                        }
                    })
                    .detach();
                orb_for_window
            },
        )
        .detach_and_log_err(cx);
        cx.activate(true);
    });
}
