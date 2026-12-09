//! Pure face-state logic for the GPUI orb prototype.
//!
//! This mirrors the behaviour shipped in the web orb
//! (`apps/web/src/lib/orbFace.ts`): blinking, an eye-contact cycle
//! (avert while "speaking", glance back periodically), a mouth that
//! moves more while speaking than at rest, and mouth movement on hums.
//! Everything here is deterministic functions of time `t` (seconds), so
//! it is unit-testable without a window.

/// Seconds in one simulated speech cycle: 2.6 s speaking, 4.4 s idle.
const CYCLE: f64 = 7.0;
const SPEAKING_FOR: f64 = 2.6;
/// Eye-contact glance-back interval while speaking (matches the web orb).
const GLANCE_EVERY: f64 = 3.2;
/// Blink period / duration.
const BLINK_EVERY: f64 = 3.4;
const BLINK_FOR: f64 = 0.18;
/// How long a click-triggered hum lasts.
const HUM_FOR: f64 = 1.6;

#[derive(Debug, Clone)]
pub struct FaceState {
    t: f64,
    hum_until: f64,
    /// Mouse gaze override in -1..=1 per axis; None = autonomous cycle.
    gaze_target: Option<(f32, f32)>,
}

impl Default for FaceState {
    fn default() -> Self {
        Self {
            t: 0.0,
            hum_until: -1.0,
            gaze_target: None,
        }
    }
}

impl FaceState {
    pub fn advance(&mut self, dt: f64) {
        self.t += dt;
    }

    /// Mouse position in a 340x340 window -> gaze in -1..=1.
    pub fn look_at(&mut self, x: f32, y: f32) {
        let gx = ((x - 170.0) / 170.0).clamp(-1.0, 1.0);
        let gy = ((y - 170.0) / 170.0).clamp(-1.0, 1.0);
        self.gaze_target = Some((gx, gy));
    }

    /// A click makes her hum ("mm-hmm") for HUM_FOR seconds.
    pub fn toggle_hum(&mut self) {
        self.hum_until = self.t + HUM_FOR;
    }

    pub fn is_speaking(&self) -> bool {
        self.t % CYCLE < SPEAKING_FOR
    }

    /// Mouth / voice level in 0..=1. Speaking >> idle; a hum sits in
    /// between with a steady wobble, like the web orb's backchannel.
    pub fn level(&self) -> f32 {
        let t = self.t;
        let mut level: f32 = 0.06; // idle breath
        if self.is_speaking() {
            let a = 0.5 + 0.5 * (t * 11.0).sin();
            let b = 0.5 + 0.5 * (t * 3.7 + 1.3).sin();
            level = level.max((0.35 + 0.6 * a * b) as f32);
        }
        if t < self.hum_until {
            let wobble = 0.5 + 0.5 * (t * 34.0).sin(); // ~5.4 Hz hum tremor
            level = level.max((0.30 + 0.22 * wobble) as f32);
        }
        level.clamp(0.0, 1.0)
    }

    /// Eyelid openness 0..=1: dips to 0 at each blink.
    pub fn eyelid(&self) -> f32 {
        let p = self.t % BLINK_EVERY;
        if p < BLINK_FOR {
            let u = p / BLINK_FOR;
            (1.0 - (u * std::f64::consts::PI).sin()) as f32
        } else {
            1.0
        }
    }

    /// Iris offset in pixels. Mouse wins; otherwise the autonomous
    /// eye-contact cycle: avert while speaking, glance back to centre
    /// every GLANCE_EVERY seconds, slow wander while idle.
    pub fn gaze(&self) -> (f32, f32) {
        if let Some((gx, gy)) = self.gaze_target {
            return (gx * 7.0, gy * 5.0);
        }
        if self.is_speaking() {
            if self.t % GLANCE_EVERY < 0.4 {
                (0.0, 0.0)
            } else {
                (6.0, -2.0)
            }
        } else {
            (
                ((self.t * 0.4).sin() * 4.0) as f32,
                ((self.t * 0.3 + 1.0).cos() * 2.0) as f32,
            )
        }
    }

    /// Orb hue in degrees, slowly cycling like the web rainbow palette.
    pub fn hue(&self) -> f32 {
        ((self.t * 12.0) % 360.0) as f32
    }
}

/// HSL (s=0.65, l=0.55) -> packed 0xRRGGBB, the orb's solid-fill colour.
pub fn hue_rgb(deg: f32) -> u32 {
    let (s, l) = (0.65f32, 0.55f32);
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let h = (deg.rem_euclid(360.0)) / 60.0;
    let x = c * (1.0 - ((h % 2.0) - 1.0).abs());
    let (r1, g1, b1) = if h < 1.0 {
        (c, x, 0.0)
    } else if h < 2.0 {
        (x, c, 0.0)
    } else if h < 3.0 {
        (0.0, c, x)
    } else if h < 4.0 {
        (0.0, x, c)
    } else if h < 5.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };
    let m = l - c / 2.0;
    let to = |v: f32| ((v + m).clamp(0.0, 1.0) * 255.0).round() as u32;
    (to(r1) << 16) | (to(g1) << 8) | to(b1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stepped(seconds: f64) -> FaceState {
        let mut s = FaceState::default();
        let mut elapsed = 0.0;
        while elapsed < seconds {
            s.advance(1.0 / 60.0);
            elapsed += 1.0 / 60.0;
        }
        s
    }

    #[test]
    fn level_stays_in_range() {
        let mut s = FaceState::default();
        for _ in 0..(60 * 30) {
            s.advance(1.0 / 60.0);
            let l = s.level();
            assert!((0.0..=1.0).contains(&l), "level {l} out of range");
        }
    }

    #[test]
    fn speaking_is_louder_than_idle() {
        let speaking = stepped(1.0); // inside first burst
        assert!(speaking.is_speaking());
        let mut max_speaking = 0.0f32;
        let mut s = FaceState::default();
        for _ in 0..150 {
            s.advance(1.0 / 60.0);
            max_speaking = max_speaking.max(s.level());
        }
        let idle = stepped(4.0); // past the 2.6 s burst
        assert!(!idle.is_speaking());
        assert!(max_speaking > idle.level() + 0.2, "speaking must exceed idle clearly");
    }

    #[test]
    fn hum_moves_the_mouth() {
        let idle = stepped(4.0);
        let mut humming = stepped(4.0);
        humming.toggle_hum();
        assert!(humming.level() > idle.level() + 0.15);
    }

    #[test]
    fn blinks_close_fully_each_cycle() {
        let mut s = FaceState::default();
        let mut min_open = 1.0f32;
        for _ in 0..(60 * 4) {
            s.advance(1.0 / 60.0);
            min_open = min_open.min(s.eyelid());
        }
        assert!(min_open < 0.25, "eyelid should nearly close, got {min_open}");
    }

    #[test]
    fn mouse_gaze_overrides_cycle() {
        let mut s = FaceState::default();
        s.look_at(340.0, 170.0);
        assert_eq!(s.gaze(), (7.0, 0.0));
        s.look_at(0.0, 340.0);
        assert_eq!(s.gaze(), (-7.0, 5.0));
    }

    #[test]
    fn hue_sectors_are_distinct() {
        let red = hue_rgb(0.0);
        let green = hue_rgb(120.0);
        let blue = hue_rgb(240.0);
        assert!(red >> 16 > red & 0xff, "0deg should be red-dominant");
        assert!((green >> 8) & 0xff > green >> 16, "120deg green-dominant");
        assert!(blue & 0xff > (blue >> 8) & 0xff, "240deg blue-dominant");
    }
}
