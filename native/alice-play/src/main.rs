//! alice-play — Alice's play reflex.
//!
//!   alice-play --dump-frame                        save one frame (alice-play-frame.png), post no keys
//!   alice-play --probe [--frames N] [--window-id N]   measure capture/detect, touch nothing
//!   alice-play --dry-run [--secs N]                   perceive + decide, post no keys
//!   alice-play [--secs N] [--hz N] [--window-id N]    play, visibly, at frame rate
//!   alice-play --auto                                 find the window that looks like the game
//!
//! The loop owns its own clock: capture (raw RGBA) → palette detection →
//! policy → held keys, every tick, never waiting on a model. The cortex
//! reads the NDJSON state lines on stdout and steers knobs; it is never in
//! the keypress path. Keys are held with a hard max-hold and released on
//! SIGINT/SIGTERM, on focus loss, and on exit — a held key is a liability,
//! and the game's own blur handler clears keys if the window loses focus.

mod detect;
mod policy;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use ol_input::capture::Bitmap;
use ol_input::platform::desktop::current as platform;
use ol_input::window::WindowInfo;
use ol_input::{control, window};

use detect::GameState;
use policy::Knobs;

static STOP: AtomicBool = AtomicBool::new(false);

extern "C" fn on_signal(_sig: i32) {
    STOP.store(true, Ordering::SeqCst);
}

struct Cfg {
    window_id: Option<u32>,
    auto: bool,
    probe: bool,
    frames: usize,
    dry_run: bool,
    secs: u64,
    hz: u32,
    aggression: f32,
    dump_frame: bool,
}

fn parse_args() -> Result<Cfg, String> {
    let mut cfg = Cfg {
        window_id: None,
        auto: false,
        probe: false,
        frames: 300,
        dry_run: false,
        secs: 90,
        hz: 30,
        aggression: 1.0,
        dump_frame: false,
    };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--probe" => cfg.probe = true,
            "--dry-run" => cfg.dry_run = true,
            "--auto" => cfg.auto = true,
            "--window-id" => {
                i += 1;
                cfg.window_id = Some(args.get(i).and_then(|v| v.parse().ok()).ok_or("--window-id needs a number")?);
            }
            "--frames" => {
                i += 1;
                cfg.frames = args.get(i).and_then(|v| v.parse().ok()).ok_or("--frames needs a number")?;
            }
            "--secs" => {
                i += 1;
                cfg.secs = args.get(i).and_then(|v| v.parse().ok()).ok_or("--secs needs a number")?;
            }
            "--hz" => {
                i += 1;
                cfg.hz = args.get(i).and_then(|v| v.parse().ok()).ok_or("--hz needs a number")?;
            }
            "--aggression" => {
                i += 1;
                cfg.aggression = args.get(i).and_then(|v| v.parse().ok()).ok_or("--aggression needs 0..1")?;
            }
            "--dump-frame" => cfg.dump_frame = true,
            other => return Err(format!("unknown arg {other}")),
        }
        i += 1;
    }
    Ok(cfg)
}

fn capture(id: u32) -> Result<Bitmap, String> {
    platform::capture_window(id)
}

/// Find the game window: score every plausible window by what detection
/// finds in it. The ship is worth 1000 — only the real game has one.
fn find_window(want_id: Option<u32>) -> Result<WindowInfo, String> {
    let debug = std::env::var("ALICE_PLAY_DEBUG").is_ok();
    if debug {
        eprintln!("capture_ok: {}", platform::capture_ok());
    }
    let mut wins = window::list()?;
    wins.retain(|w| !w.minimized && w.width > 300.0 && w.height > 200.0);
    if debug {
        eprintln!("candidate windows: {}", wins.len());
    }
    if let Some(id) = want_id {
        return wins.into_iter().find(|w| w.id == id).ok_or_else(|| format!("no window {id}"));
    }
    wins.sort_by(|a, b| (b.width * b.height).partial_cmp(&(a.width * a.height)).unwrap_or(std::cmp::Ordering::Equal));
    let mut best: Option<(i32, WindowInfo)> = None;
    for w in wins.into_iter().take(12) {
        let bmp = match capture(w.id) {
            Ok(b) => b,
            Err(e) => {
                if debug {
                    eprintln!("window {} ({} {:?}): capture failed: {e}", w.id, w.app_name, w.title);
                }
                continue;
            }
        };
        let st = detect::detect(&bmp);
        let score = (if st.ship.is_some() { 1000 } else { 0 }) + st.aliens.len() as i32 * 10 + st.barriers.len() as i32;
        if best.as_ref().is_none_or(|(s, _)| score > *s) {
            best = Some((score, w));
        }
    }
    best.map(|(_, w)| w).ok_or_else(|| "no capturable window found".to_string())
}

/// Held-key bookkeeping: every hold has a deadline, so even a SIGKILL leaves
/// a key stuck for at most MAX_HOLD — and the game clears keys on blur.
const MAX_HOLD: Duration = Duration::from_millis(300);
const SPACE_HOLD: Duration = Duration::from_millis(70);

struct Keys {
    dir: Option<(&'static str, Instant)>,
    space_until: Option<Instant>,
    inputs: u64,
}

impl Keys {
    fn release_dir(&mut self) {
        if let Some((k, _)) = self.dir.take() {
            let _ = control::key_up(k);
        }
    }
    fn release_space(&mut self) {
        if self.space_until.take().is_some() {
            let _ = control::key_up("space");
        }
    }
    fn release_all(&mut self) {
        self.release_dir();
        self.release_space();
    }
}

fn state_line(st: &GameState, fps: f32, dir: i32, fire: bool, focused: bool, dry: bool, inputs: u64) -> String {
    let ship = st.ship.map(|b| format!("[{:.0},{:.0}]", b.cx, b.cy)).unwrap_or_else(|| "null".into());
    // First alien's position: if IT moves while the ship doesn't, the game is
    // playing and our keys are being dropped; if nothing moves, the game is
    // paused or throttled. Motion is the diagnostic, not the counts.
    let a0 = st.aliens.first().map(|b| format!("[{:.0},{:.0}]", b.cx, b.cy)).unwrap_or_else(|| "null".into());
    let canvas = st
        .canvas
        .map(|c| format!("[{},{},{},{}]", c.x0, c.y0, c.x1, c.y1))
        .unwrap_or_else(|| "null".into());
    format!(
        "{{\"fps\":{fps:.1},\"ship\":{ship},\"scale\":{:.2},\"canvas\":{canvas},\"a0\":{a0},\"aliens\":{},\"barriers\":{},\"eshots\":{},\"pshots\":{},\"dir\":{dir},\"fire\":{},\"focused\":{},\"dry\":{},\"inputs\":{inputs}}}",
        st.scale,
        st.aliens.len(),
        st.barriers.len(),
        st.enemy_shots.len(),
        st.player_shots.len(),
        fire,
        focused,
        dry,
    )
}

/// One captured frame, written for the owner to look at. Posts no keys.
fn dump_frame(win: &WindowInfo) -> Result<(), String> {
    let bmp = capture(win.id)?;
    let st = detect::detect_game(&bmp);
    println!("{}", state_line(&st, 0.0, 0, false, false, true, 0));
    let path = "alice-play-frame.png";
    let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    let mut encoder = png::Encoder::new(file, bmp.shot.width, bmp.shot.height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(&bmp.rgba).map_err(|e| e.to_string())?;
    println!("{{\"dumped\":\"{path}\",\"w\":{},\"h\":{}}}", bmp.shot.width, bmp.shot.height);
    Ok(())
}

fn probe(cfg: &Cfg, win: &WindowInfo) -> Result<(), String> {
    println!("{{\"probe\":true,\"window\":{},\"app\":{:?},\"title\":{:?}}}", win.id, win.app_name, win.title);
    let mut cap_ms = 0.0f64;
    let mut det_ms = 0.0f64;
    let start = Instant::now();
    let mut last: Option<GameState> = None;
    for frame in 0..cfg.frames {
        let t0 = Instant::now();
        let bmp = capture(win.id)?;
        let t1 = Instant::now();
        let st = detect::detect_game(&bmp);
        let t2 = Instant::now();
        cap_ms += t1.duration_since(t0).as_secs_f64() * 1000.0;
        det_ms += t2.duration_since(t1).as_secs_f64() * 1000.0;
        if frame % 30 == 0 || frame + 1 == cfg.frames {
            println!("{}", state_line(&st, 0.0, 0, false, false, true, 0));
        }
        last = Some(st);
        if STOP.load(Ordering::SeqCst) {
            break;
        }
    }
    let elapsed = start.elapsed().as_secs_f64().max(0.001);
    let n = cfg.frames as f64;
    let st = last.unwrap_or_default();
    println!(
        "{{\"probe_done\":true,\"frames\":{},\"fps\":{:.1},\"capture_ms\":{:.2},\"detect_ms\":{:.2},\"ship\":{},\"aliens\":{}}}",
        cfg.frames,
        n / elapsed,
        cap_ms / n,
        det_ms / n,
        st.ship.is_some(),
        st.aliens.len(),
    );
    Ok(())
}

fn play(cfg: &Cfg, win: &WindowInfo) -> Result<(), String> {
    if !cfg.dry_run {
        // Fail loud, before touching any window: without the Accessibility
        // grant macOS drops every posted key in silence, which otherwise
        // looks exactly like playing — deciding forever, ship frozen.
        platform::guard_injection().map_err(|e| {
            format!("{e} [alice-play posts keys as the app that launched it — grant Accessibility to THAT app (Terminal when run from a terminal window)]")
        })?;
        window::activate(win.id)?;
    }
    let knobs = Knobs {
        dodge_radius: 52.0 * (0.7 + 0.6 * cfg.aggression),
        aim_tol: 10.0,
        deadband: 8.0 * (1.6 - cfg.aggression),
    };
    let mut keys = Keys { dir: None, space_until: None, inputs: 0 };
    let budget = Duration::from_secs_f64(1.0 / cfg.hz.max(1) as f64);
    let start = Instant::now();
    let mut frames: u64 = 0;
    let mut fps_ema = cfg.hz as f32;
    let mut last_enter = Instant::now() - Duration::from_secs(2);
    let mut last_log = Instant::now() - Duration::from_secs(1);
    let mut last_err_log = Instant::now() - Duration::from_secs(1);
    let mut focused;

    while !STOP.load(Ordering::SeqCst) && start.elapsed() < Duration::from_secs(cfg.secs) {
        let tick = Instant::now();
        // Scheduled releases first: a hold never outlives its deadline.
        if let Some((_, exp)) = keys.dir {
            if tick >= exp {
                keys.release_dir();
            }
        }
        if let Some(exp) = keys.space_until {
            if tick >= exp {
                keys.release_space();
            }
        }

        let bmp = match capture(win.id) {
            Ok(b) => b,
            Err(e) => {
                if tick.duration_since(last_err_log) > Duration::from_secs(2) {
                    eprintln!("capture: {e}");
                    last_err_log = tick;
                }
                std::thread::sleep(budget);
                continue;
            }
        };
        let st = detect::detect_game(&bmp);

        focused = window::foreground().ok().flatten().is_some_and(|f| f.pid == win.pid);
        let action = policy::decide(&st, &knobs);
        let mut fire_now = false;

        if cfg.dry_run {
            // Perceive + decide only; the NDJSON line is the whole output.
        } else if !focused {
            keys.release_all(); // the owner has the keyboard; yield without being told
        } else if st.ship.is_none() {
            keys.release_all();
            if tick.duration_since(last_enter) > Duration::from_secs(2) {
                match control::keypress(&["enter".to_string()], 1) {
                    Ok(()) => keys.inputs += 1,
                    Err(e) => eprintln!("keypress enter: {e}"),
                }
                last_enter = tick;
            }
        } else {
            let want: Option<&'static str> = match action.dir {
                -1 => Some("left"),
                1 => Some("right"),
                _ => None,
            };
            match want {
                None => keys.release_dir(),
                Some(k) => {
                    if keys.dir.map(|(h, _)| h) != Some(k) {
                        keys.release_dir();
                        match control::key_down(k) {
                            Ok(()) => {
                                keys.inputs += 1;
                                keys.dir = Some((k, tick + MAX_HOLD));
                            }
                            Err(e) => {
                                // Not held: retry next tick, and say so (throttled).
                                if tick.duration_since(last_err_log) > Duration::from_secs(2) {
                                    eprintln!("key_down {k}: {e}");
                                    last_err_log = tick;
                                }
                            }
                        }
                    }
                    // Keep the ORIGINAL deadline when already held: refreshing
                    // it every tick meant the scheduled release never fired,
                    // so a key the OS dropped stayed dead for the whole game.
                }
            }
            if action.fire && keys.space_until.is_none() {
                if control::key_down("space").is_ok() {
                    keys.inputs += 1;
                    keys.space_until = Some(tick + SPACE_HOLD);
                    fire_now = true;
                }
            }
        }

        frames += 1;
        let dt = tick.elapsed().as_secs_f32().max(0.001);
        fps_ema += ((1.0 / dt) - fps_ema) * 0.08;
        if tick.duration_since(last_log) >= Duration::from_millis(250) {
            println!("{}", state_line(&st, fps_ema, action.dir, fire_now, focused, cfg.dry_run, keys.inputs));
            last_log = tick;
        }
        let spent = tick.elapsed();
        if spent < budget {
            std::thread::sleep(budget - spent);
        }
    }

    keys.release_all();
    let elapsed = start.elapsed().as_secs_f64().max(0.001);
    println!(
        "{{\"done\":true,\"dry\":{},\"frames\":{},\"avg_fps\":{:.1},\"inputs\":{},\"secs\":{:.1}}}",
        cfg.dry_run,
        frames,
        frames as f64 / elapsed,
        keys.inputs,
        elapsed,
    );
    Ok(())
}

/// Without the Screen Recording grant macOS hands back no pixels at all.
/// Ask the way macOS intends (the prompt lands on the responsible app) and
/// give the owner up to 30s to approve it; if already decided-denied this
/// just falls through and window search reports the honest error.
#[cfg(target_os = "macos")]
fn wait_for_capture_permission() {
    if platform::capture_ok() {
        return;
    }
    eprintln!("screen recording is not granted to this process; requesting it — approve the macOS prompt if one appears");
    ol_input::platform::macos::request_screen_recording();
    for _ in 0..30 {
        std::thread::sleep(Duration::from_secs(1));
        if platform::capture_ok() {
            eprintln!("screen recording granted");
            return;
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn wait_for_capture_permission() {}

fn main() {
    let cfg = match parse_args() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("alice-play: {e}");
            std::process::exit(2);
        }
    };
    unsafe {
        libc::signal(libc::SIGINT, on_signal as *const () as libc::sighandler_t);
        libc::signal(libc::SIGTERM, on_signal as *const () as libc::sighandler_t);
    }
    wait_for_capture_permission();
    let win = match find_window(cfg.window_id) {
        Ok(w) => w,
        Err(e) => {
            eprintln!("alice-play: {e}");
            std::process::exit(1);
        }
    };
    if cfg.dump_frame {
        if let Err(e) = dump_frame(&win) {
            eprintln!("alice-play: {e}");
            std::process::exit(1);
        }
        return;
    }
    let result = if cfg.probe { probe(&cfg, &win) } else { play(&cfg, &win) };
    if let Err(e) = result {
        eprintln!("alice-play: {e}");
        std::process::exit(1);
    }
}
