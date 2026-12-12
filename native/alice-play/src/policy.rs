//! The reflex policy: pure, deterministic, in game units (canvas px).
//!
//! Dodge first — an enemy shot falling on the ship's column outranks
//! everything. Otherwise hunt the nearest alien whose firing lane is not
//! blocked by a barrier (shots die on barriers in this game), centre on it,
//! and fire only when aligned with the lane clear and no friendly shot
//! already in flight.

use crate::detect::{Blob, GameState};

#[derive(Debug, Clone, Copy)]
pub struct Knobs {
    /// Enemy shot within this many canvas px horizontally counts as a threat.
    pub dodge_radius: f32,
    /// Ship centre within this of the target counts as aligned.
    pub aim_tol: f32,
    /// Beyond this, the ship starts moving toward the target.
    pub deadband: f32,
}

impl Default for Knobs {
    fn default() -> Self {
        Self { dodge_radius: 52.0, aim_tol: 10.0, deadband: 8.0 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Action {
    /// -1 left, 0 hold, 1 right.
    pub dir: i32,
    pub fire: bool,
    pub dodge: bool,
}

impl Action {
    pub const IDLE: Action = Action { dir: 0, fire: false, dodge: false };
}

fn lane_blocked(state: &GameState, x: f32) -> bool {
    let s = state.scale;
    state
        .barriers
        .iter()
        .any(|b| x >= b.x0 - 4.0 * s && x <= b.x1 + 4.0 * s)
}

pub fn decide(state: &GameState, knobs: &Knobs) -> Action {
    let Some(ship) = state.ship else { return Action::IDLE };
    let s = state.scale;

    // 1. Dodge: the closest threat to the ship's row wins.
    let threat = state
        .enemy_shots
        .iter()
        .filter(|b| {
            (b.cx - ship.cx).abs() < knobs.dodge_radius * s
                && b.cy < ship.cy
                && b.cy > ship.cy - 430.0 * s
        })
        .max_by(|a, b| a.cy.partial_cmp(&b.cy).unwrap_or(std::cmp::Ordering::Equal));
    if let Some(t) = threat {
        let dir = if t.cx <= ship.cx { 1 } else { -1 };
        return Action { dir, fire: false, dodge: true };
    }

    // 2. Target: nearest alien by lateral distance, lane-blocked ones taxed.
    let target: Option<&Blob> = state
        .aliens
        .iter()
        .min_by(|a, b| score(state, &ship, a).partial_cmp(&score(state, &ship, b)).unwrap_or(std::cmp::Ordering::Equal));
    let Some(target) = target else { return Action::IDLE };

    let dx = target.cx - ship.cx;
    let dir = if dx < -knobs.deadband * s {
        -1
    } else if dx > knobs.deadband * s {
        1
    } else {
        0
    };

    // 3. Fire only from alignment, through a clear lane, one shot at a time.
    let shot_in_flight = state.player_shots.iter().any(|p| {
        (p.cx - ship.cx).abs() < 26.0 * s && p.cy < ship.cy
    });
    let fire = dx.abs() <= knobs.aim_tol * s && !lane_blocked(state, ship.cx) && !shot_in_flight;
    Action { dir, fire, dodge: false }
}

fn score(state: &GameState, ship: &Blob, alien: &Blob) -> f32 {
    let blocked = lane_blocked(state, alien.cx);
    (alien.cx - ship.cx).abs() + if blocked { 500.0 * state.scale } else { 0.0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detect::{Blob, Class};

    fn blob(cls: Class, cx: f32, cy: f32, w: f32, h: f32) -> Blob {
        Blob { cls, cx, cy, x0: cx - w / 2.0, y0: cy - h / 2.0, x1: cx + w / 2.0, y1: cy + h / 2.0, area: (w * h) as u32 }
    }

    fn board() -> GameState {
        GameState {
            w: 960,
            h: 640,
            canvas: None,
            scale: 1.0,
            ship: Some(blob(Class::Ship, 480.0, 575.0, 44.0, 28.0)),
            aliens: vec![blob(Class::Alien, 300.0, 200.0, 32.0, 28.0)],
            barriers: vec![],
            enemy_shots: vec![],
            player_shots: vec![],
        }
    }

    #[test]
    fn moves_toward_and_fires_when_aligned() {
        let knobs = Knobs::default();
        let mut st = board();
        assert_eq!(decide(&st, &knobs).dir, -1);
        st.aliens[0].cx = 486.0;
        let a = decide(&st, &knobs);
        assert_eq!(a.dir, 0);
        assert!(a.fire);
    }

    #[test]
    fn dodge_beats_alignment() {
        let knobs = Knobs::default();
        let mut st = board();
        st.aliens[0].cx = 480.0; // aligned...
        st.enemy_shots.push(blob(Class::EnemyShot, 488.0, 520.0, 6.0, 14.0)); // ...but a shot is falling
        let a = decide(&st, &knobs);
        assert!(a.dodge);
        assert_eq!(a.dir, -1); // away from the shot
        assert!(!a.fire);
    }

    #[test]
    fn barrier_blocks_the_lane() {
        let knobs = Knobs::default();
        let mut st = board();
        st.aliens[0].cx = 480.0;
        st.barriers.push(blob(Class::Barrier, 480.0, 505.0, 60.0, 40.0));
        assert!(!decide(&st, &knobs).fire);
        // With a clear-lane alien available, it is preferred.
        st.aliens.push(blob(Class::Alien, 200.0, 200.0, 32.0, 28.0));
        let a = decide(&st, &knobs);
        assert_eq!(a.dir, -1);
    }

    #[test]
    fn no_ship_no_action() {
        let mut st = board();
        st.ship = None;
        assert_eq!(decide(&st, &Knobs::default()), Action::IDLE);
    }
}
