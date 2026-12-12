//! Palette perception for Invaders 1977.
//!
//! The game draws on near-black (`#080d18`) with a handful of flat colours:
//! three alien rows (`#8df5ac` / `#f7d66c` / `#ff8774`), the ship
//! (`#9fffaa`), barriers (`#92dd91`), the player's shot (`#fff2a1`) and enemy
//! shots (`#ff746f`, tip `#ffd978`). That is enough to read the board with
//! nearest-colour classification and connected components — no model, no
//! OCR, no network. Everything comes back in capture pixels plus a `scale`
//! (capture px per game-canvas px, derived from the ship's known width), so
//! policy thresholds can be written in game units.

use ol_input::capture::Bitmap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    Alien,
    Ship,
    Barrier,
    PlayerShot,
    EnemyShot,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Blob {
    pub cls: Class,
    pub cx: f32,
    pub cy: f32,
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
    pub area: u32,
}

impl Blob {
    pub fn width(&self) -> f32 {
        self.x1 - self.x0
    }
    pub fn height(&self) -> f32 {
        self.y1 - self.y0
    }
}

/// The game canvas inside the captured window, in capture pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x0: usize,
    pub y0: usize,
    pub x1: usize,
    pub y1: usize,
}

impl Rect {
    pub fn width(&self) -> usize {
        self.x1 - self.x0
    }
    pub fn height(&self) -> usize {
        self.y1 - self.y0
    }
}

#[derive(Debug, Clone, Default)]
pub struct GameState {
    pub w: u32,
    pub h: u32,
    /// The canvas the game actually draws into. Everything outside it —
    /// mast, HUD, overlay — is not board state and must never be detected.
    pub canvas: Option<Rect>,
    /// Capture pixels per game-canvas pixel (canvas is 960x640).
    pub scale: f32,
    pub ship: Option<Blob>,
    pub aliens: Vec<Blob>,
    pub barriers: Vec<Blob>,
    pub enemy_shots: Vec<Blob>,
    pub player_shots: Vec<Blob>,
}

/// (class, r, g, b) — the game's own palette, straight from its draw code.
const PALETTE: [(Class, i32, i32, i32); 8] = [
    (Class::Alien, 141, 245, 172),      // #8df5ac row 0/3
    (Class::Alien, 247, 214, 108),      // #f7d66c row 1/4
    (Class::Alien, 255, 135, 116),      // #ff8774 row 2
    (Class::Ship, 159, 255, 170),       // #9fffaa
    (Class::Barrier, 146, 221, 145),    // #92dd91
    (Class::PlayerShot, 255, 242, 161), // #fff2a1
    (Class::EnemyShot, 255, 116, 111),  // #ff746f
    (Class::Alien, 255, 217, 120),      // #ffd978 enemy-shot tip (size-filtered)
];

/// Max squared distance to a palette colour. Interiors are exact; edges are
/// anti-aliased blends, which only cost a pixel row or two.
const MAX_DIST2: i32 = 70 * 70;

fn code(cls: Class) -> u8 {
    match cls {
        Class::Alien => 1,
        Class::Ship => 2,
        Class::Barrier => 3,
        Class::PlayerShot => 4,
        Class::EnemyShot => 5,
    }
}

fn class_of(code: u8) -> Option<Class> {
    Some(match code {
        1 => Class::Alien,
        2 => Class::Ship,
        3 => Class::Barrier,
        4 => Class::PlayerShot,
        5 => Class::EnemyShot,
        _ => return None,
    })
}

fn classify(r: u8, g: u8, b: u8) -> u8 {
    let (r, g, b) = (i32::from(r), i32::from(g), i32::from(b));
    let mut best = 0u8;
    let mut best_d = MAX_DIST2;
    for (cls, pr, pg, pb) in PALETTE {
        let d = (r - pr) * (r - pr) + (g - pg) * (g - pg) + (b - pb) * (b - pb);
        if d < best_d {
            best_d = d;
            best = code(cls);
        }
    }
    best
}

/// Connected components (4-neighbour) over one class at a time.
fn components(codes: &[u8], w: usize, h: usize, want: Class) -> Vec<Blob> {
    let want = code(want);
    let mut seen = vec![false; w * h];
    let mut out = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    for start in 0..w * h {
        if seen[start] || codes[start] != want {
            continue;
        }
        stack.clear();
        stack.push(start);
        seen[start] = true;
        let (mut x0, mut y0) = (usize::MAX, usize::MAX);
        let (mut x1, mut y1) = (0usize, 0usize);
        let (mut sx, mut sy, mut area) = (0u64, 0u64, 0u32);
        while let Some(p) = stack.pop() {
            let (x, y) = (p % w, p / w);
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
            sx += x as u64;
            sy += y as u64;
            area += 1;
            for (nx, ny) in [
                (x.wrapping_sub(1), y),
                (x + 1, y),
                (x, y.wrapping_sub(1)),
                (x, y + 1),
            ] {
                if nx >= w || ny >= h {
                    continue;
                }
                let q = ny * w + nx;
                if !seen[q] && codes[q] == want {
                    seen[q] = true;
                    stack.push(q);
                }
            }
        }
        out.push(Blob {
            cls: want_class(want),
            cx: sx as f32 / area as f32,
            cy: sy as f32 / area as f32,
            x0: x0 as f32,
            y0: y0 as f32,
            x1: x1 as f32,
            y1: y1 as f32,
            area,
        });
    }
    out
}

fn want_class(c: u8) -> Class {
    class_of(c).unwrap_or(Class::Alien)
}

/// The canvas is the large field of the game's exact background colour,
/// `#080d18` = (8,13,24). The page around it is a different colour
/// (`#080a10` = (8,10,16)) and the HUD lives above it, so the bounding box of
/// those pixels is the canvas — with a tolerance tight enough that the page
/// gradient cannot join it. `scanlines` darkens every fourth row, but three
/// out of four rows keep the exact colour, so they do not break the box.
fn find_canvas(w: usize, h: usize, rgba: &[u8]) -> Option<Rect> {
    let mut x0 = w;
    let mut y0 = h;
    let mut x1 = 0;
    let mut y1 = 0;
    let mut n = 0usize;
    for y in 0..h {
        for x in 0..w {
            let i = (y * w + x) * 4;
            if (rgba[i] as i32 - 8).abs() <= 2
                && (rgba[i + 1] as i32 - 13).abs() <= 2
                && (rgba[i + 2] as i32 - 24).abs() <= 2
            {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x + 1);
                y1 = y1.max(y + 1);
                n += 1;
            }
        }
    }
    if n < 1000 || x1 <= x0 || y1 <= y0 {
        return None;
    }
    let rw = x1 - x0;
    let rh = y1 - y0;
    // The canvas is 3:2. A stray dark region is not.
    let aspect = rw as f32 / rh as f32;
    if rw < 120 || rh < 80 || !(1.1..=1.9).contains(&aspect) {
        return None;
    }
    Some(Rect { x0, y0, x1, y1 })
}

fn scan(bitmap: &Bitmap, canvas: Option<Rect>) -> GameState {
    let w = bitmap.shot.width as usize;
    let h = bitmap.shot.height as usize;
    let rgba = &bitmap.rgba;
    let mut codes = vec![0u8; w * h];
    for (i, px) in rgba.chunks_exact(4).take(w * h).enumerate() {
        codes[i] = classify(px[0], px[1], px[2]);
    }

    // Outside the canvas there is chrome, not game state. The HUD is mint
    // `#a9ffbd`, only 461 from the ship's `#9fffaa` (limit 4900), so without
    // this clip a line of text outranks the ship and steals the slot.
    if let Some(c) = canvas {
        for row in 0..h {
            if row < c.y0 || row >= c.y1 {
                codes[row * w..(row + 1) * w].fill(0);
            } else {
                codes[row * w..row * w + c.x0].fill(0);
                codes[row * w + c.x1..(row + 1) * w].fill(0);
            }
        }
    }

    // The ship first. With a canvas, its geometry is known exactly: it lives
    // near the floor (player.y = 575 of 640) and is 44 canvas px wide. Both
    // checks together make a chrome blob unable to pass as the ship.
    let ships = components(&codes, w, h, Class::Ship);
    let ship = match canvas {
        Some(c) => {
            let s = (c.width() as f32 / 960.0).max(0.05);
            let floor = c.y0 as f32 + c.height() as f32 * 0.70;
            ships
                .into_iter()
                .filter(|b| {
                    b.cy >= floor && b.width() >= 0.5 * 44.0 * s && b.width() <= 1.6 * 44.0 * s
                })
                .max_by_key(|b| b.area)
        }
        None => ships.iter().filter(|b| b.area >= 120).max_by_key(|b| b.area).copied(),
    };
    let scale = canvas
        .map(|c| (c.width() as f32 / 960.0).max(0.05))
        .or_else(|| ship.map(|b| (b.width() / 44.0).max(0.05)))
        .unwrap_or_else(|| (w as f32 / 960.0).max(0.05));
    let s2 = scale * scale;

    let mut aliens: Vec<Blob> = components(&codes, w, h, Class::Alien)
        .into_iter()
        .filter(|b| {
            b.width() >= 18.0 * scale
                && b.height() >= 9.0 * scale
                && b.area as f32 >= 55.0 * s2
                && ship.as_ref().is_none_or(|s| b.cy < s.cy - 80.0 * scale)
        })
        .collect();
    aliens.sort_by(|a, b| a.cy.partial_cmp(&b.cy).unwrap().then(a.cx.partial_cmp(&b.cx).unwrap()));

    let barriers: Vec<Blob> = components(&codes, w, h, Class::Barrier)
        .into_iter()
        .filter(|b| b.width() >= 25.0 * scale && b.area as f32 >= 150.0 * s2)
        .collect();

    let enemy_shots: Vec<Blob> = components(&codes, w, h, Class::EnemyShot)
        .into_iter()
        .filter(|b| b.height() >= 9.0 * scale && b.width() <= 13.0 * scale && b.area as f32 >= 14.0 * s2)
        .collect();

    let player_shots: Vec<Blob> = components(&codes, w, h, Class::PlayerShot)
        .into_iter()
        .filter(|b| b.height() >= 10.0 * scale && b.width() <= 13.0 * scale && b.area as f32 >= 14.0 * s2)
        .collect();

    GameState { w: w as u32, h: h as u32, canvas, scale, ship, aliens, barriers, enemy_shots, player_shots }
}

/// Whole-window detection, used only to score candidate windows in `--auto`:
/// it needs to see chrome too, to tell a game window from a blank one.
pub fn detect(bitmap: &Bitmap) -> GameState {
    scan(bitmap, None)
}

/// Detection as the player uses it: find the canvas first, then read only
/// what is inside it. This is the path that decides keys.
pub fn detect_game(bitmap: &Bitmap) -> GameState {
    let w = bitmap.shot.width as usize;
    let h = bitmap.shot.height as usize;
    let canvas = find_canvas(w, h, &bitmap.rgba);
    scan(bitmap, canvas)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ol_input::coords::{ScreenPoint, Shot};

    fn canvas() -> Vec<u8> {
        let mut v = Vec::with_capacity(960 * 640 * 4);
        for _ in 0..960 * 640 {
            v.extend_from_slice(&[8, 13, 24, 255]);
        }
        v
    }

    fn rect(v: &mut Vec<u8>, x: i32, y: i32, w: i32, h: i32, rgb: [u8; 3]) {
        for yy in y..y + h {
            for xx in x..x + w {
                if xx >= 0 && yy >= 0 && (xx as usize) < 960 && (yy as usize) < 640 {
                    let i = ((yy as usize) * 960 + xx as usize) * 4;
                    v[i..i + 3].copy_from_slice(&rgb);
                }
            }
        }
    }

    fn bitmap(v: Vec<u8>) -> Bitmap {
        Bitmap { rgba: v, shot: Shot::new(ScreenPoint::new(0.0, 0.0), 1.0, 960, 640) }
    }

    #[test]
    fn reads_a_drawn_board() {
        let mut v = canvas();
        rect(&mut v, 200, 100, 32, 28, [141, 245, 172]); // alien row 0
        rect(&mut v, 300, 148, 32, 28, [247, 214, 108]); // alien row 1
        rect(&mut v, 400, 196, 32, 28, [255, 135, 116]); // alien row 2
        rect(&mut v, 170, 485, 60, 40, [146, 221, 145]); // barrier
        rect(&mut v, 456, 561, 44, 28, [159, 255, 170]); // ship
        rect(&mut v, 500, 400, 6, 14, [255, 116, 111]); // enemy shot
        rect(&mut v, 478, 520, 6, 16, [255, 242, 161]); // player shot
        let st = detect(&bitmap(v));
        let ship = st.ship.expect("ship");
        assert!((ship.cx - 478.0).abs() < 3.0 && (ship.cy - 575.0).abs() < 3.0);
        assert!((st.scale - 1.0).abs() < 0.1);
        assert_eq!(st.aliens.len(), 3);
        assert_eq!(st.barriers.len(), 1);
        assert_eq!(st.enemy_shots.len(), 1);
        assert_eq!(st.player_shots.len(), 1);
    }

    #[test]
    fn hud_icons_are_not_aliens() {
        let mut v = canvas();
        rect(&mut v, 27, 27, 16, 16, [141, 245, 172]); // lives icon, scale 2
        rect(&mut v, 456, 561, 44, 28, [159, 255, 170]);
        let st = detect(&bitmap(v));
        assert_eq!(st.aliens.len(), 0);
    }

    #[test]
    fn empty_board_has_no_ship() {
        let st = detect(&bitmap(canvas()));
        assert!(st.ship.is_none());
        assert!(st.aliens.is_empty());
    }

    #[test]
    fn canvas_first_beats_mint_chrome_text() {
        // A window where the canvas is inset, with mint HUD text above it.
        // The old detector picked the text as the ship (461 < 4900 from the
        // ship palette) and then steered on a phantom.
        let mut v = Vec::with_capacity(1200 * 800 * 4);
        for _ in 0..1200 * 800 {
            v.extend_from_slice(&[8, 10, 16, 255]); // page gradient, NOT canvas
        }
        for y in 100..700 {
            for x in 200..1160 {
                let i = (y * 1200 + x) * 4;
                v[i..i + 3].copy_from_slice(&[8, 13, 24]); // canvas
            }
        }
        fn put(v: &mut Vec<u8>, x: i32, y: i32, w: i32, h: i32, rgb: [u8; 3]) {
            for yy in y..y + h {
                for xx in x..x + w {
                    let i = ((yy * 1200 + xx) as usize) * 4;
                    v[i..i + 3].copy_from_slice(&rgb);
                }
            }
        }
        put(&mut v, 20, 20, 240, 24, [169, 255, 189]); // HUD in mint
        put(&mut v, 680, 675, 44, 28, [159, 255, 170]); // real ship

        let st = detect_game(&Bitmap {
            rgba: v,
            shot: Shot::new(ScreenPoint::new(0.0, 0.0), 1.0, 1200, 800),
        });
        let c = st.canvas.expect("canvas");
        assert_eq!(c, Rect { x0: 200, y0: 100, x1: 1160, y1: 700 });
        assert!((st.scale - 960.0 / 960.0).abs() < 0.01);
        let ship = st.ship.expect("ship");
        assert!((ship.cx - 702.0).abs() < 3.0, "ship cx {}", ship.cx);
        assert!((ship.cy - 689.0).abs() < 3.0, "ship cy {}", ship.cy);
        // The unclipped path is still what sees chrome, for window scoring.
        let raw = detect(&Bitmap {
            rgba: vec![0u8; 1200 * 800 * 4],
            shot: Shot::new(ScreenPoint::new(0.0, 0.0), 1.0, 1200, 800),
        });
        assert!(raw.canvas.is_none());
    }
}
