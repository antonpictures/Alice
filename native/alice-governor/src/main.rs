//! alice-governor CLI:
//!   alice-governor check   [state_dir]      proposal JSON on stdin → Decision JSON; exit 0 allowed, 1 denied
//!   alice-governor keygen                   print a fresh reviewer keypair {public_key_hex, secret_key_hex}
//!   alice-governor sign    <key_hex>        proposal JSON on stdin → same + signed_by + signature
//!
//! FAIL-CLOSED: any error → denied, never accidentally allowed.

use std::io::Read as _;
use std::path::PathBuf;
use std::process::ExitCode;

use alice_governor::{check_fail_closed, load_allowlist, load_revoked, payload_hash, Governor, Proposal};
use ed25519_dalek::{Signer, SigningKey};

fn hex_encode(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hex_decode(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if s.len() % 2 != 0 || s.is_empty() { return None; }
    (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()).collect()
}

fn read_stdin() -> String {
    let mut buf = String::new();
    let _ = std::io::stdin().read_to_string(&mut buf);
    buf
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let op = args.first().map(|s| s.as_str()).unwrap_or("");
    match op {
        "check" => {
            let state_dir = args.get(1).map(PathBuf::from).unwrap_or_else(|| {
                let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
                PathBuf::from(home).join(".alice-governor")
            });
            let raw = read_stdin();
            // Which ceiling applies? birth (new organ) 1.0, repair 0.8;
            // caller can set env ALICE_GOVERNOR_CEILING. Fail-closed default 0.8.
            let ceiling: f64 = std::env::var("ALICE_GOVERNOR_CEILING")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(0.8);
            let governor = Governor {
                reviewers: load_allowlist(&state_dir),
                revoked: load_revoked(&state_dir),
                friction_ceiling: ceiling.clamp(0.0, 1.0),
            };
            let decision = check_fail_closed(&governor, &raw);
            let out = serde_json::to_string_pretty(&decision).unwrap_or_else(|_| r#"{"allowed":false}"#.into());
            println!("{out}");
            if decision.allowed { ExitCode::SUCCESS } else { ExitCode::from(1) }
        }
        "keygen" => {
            let mut seed = [0u8; 32];
            if getrandom::getrandom(&mut seed).is_err() {
                // Fall back to time+pid entropy; still test-grade.
                let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
                for i in 0..32 { seed[i] = (t >> (i % 16)) as u8 ^ (std::process::id() as u8); }
            }
            let sk = SigningKey::from_bytes(&seed);
            println!("{}", serde_json::json!({
                "public_key_hex": hex_encode(sk.verifying_key().as_bytes()),
                "secret_key_hex": hex_encode(&seed),
            }));
            ExitCode::SUCCESS
        }
        "sign" => {
            let Some(seed_hex) = args.get(1) else {
                eprintln!("alice-governor sign <secret_key_hex>");
                return ExitCode::from(2);
            };
            let Some(seed_bytes) = hex_decode(seed_hex) else {
                eprintln!("bad secret key hex");
                return ExitCode::from(2);
            };
            let Ok(seed_arr): Result<[u8; 32], _> = seed_bytes.try_into() else {
                eprintln!("secret key must be 32 bytes hex");
                return ExitCode::from(2);
            };
            let sk = SigningKey::from_bytes(&seed_arr);
            let raw = read_stdin();
            let mut proposal: Proposal = match serde_json::from_str(&raw) {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("bad proposal JSON: {e}");
                    return ExitCode::from(2);
                }
            };
            proposal.signed_by = hex_encode(sk.verifying_key().as_bytes());
            let msg = payload_hash(&proposal.target_file, &proposal.content, &proposal.reason);
            proposal.signature = hex_encode(&sk.sign(msg.as_slice()).to_bytes());
            println!("{}", serde_json::to_string_pretty(&proposal).unwrap());
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("alice-governor: op must be check|keygen|sign");
            ExitCode::from(2)
        }
    }
}
