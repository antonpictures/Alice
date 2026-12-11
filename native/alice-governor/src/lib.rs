//! alice-governor — fail-closed mutation governor.
//!
//! SIFTA's `MutationGovernor` gates self-improvement with friction,
//! reversibility, rate limits and a dual-sig allowlist; its wiring hook
//! (`gate_self_improvement_proposal`) currently fails OPEN when the
//! governor import breaks. This crate is the companion Rust form, and it
//! is FAIL-CLOSED end to end: any doubt — no allowlisted reviewer, bad
//! or missing signature, revoked key, friction over ceiling, protected
//! target, malformed proposal — means NOT APPLIED.
//!
//! Friction ceiling: 0.8 for repairs to existing files, 1.0 for
//! brand-new organs (SIFTA's "scoped birth-exemption", receipted there;
//! passed explicitly here).
//!
//! Signature: Ed25519 over `SHA-256(payload)` where payload is
//! `{target_file}\n{sha256_hex(content)}\n{reason}`. Reviewer public
//! keys are hex; allowlist/revocation file shapes match SIFTA
//! (`reviewer_allowlist.json` {"reviewers":[...]}, `revoked_keys.json`
//! {"revoked":[...]}).

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Proposal {
    pub target_file: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub reason: String,
    /// Reviewer public key, hex.
    #[serde(default)]
    pub signed_by: String,
    /// Ed25519 signature over sha256(payload), hex.
    #[serde(default)]
    pub signature: String,
    /// Mutation friction 0.0..=1.0 (higher = more disruptive).
    #[serde(default)]
    pub friction: f64,
    /// Reversibility 0.0..=1.0; anything that cannot be undone requires
    /// it to be >= 1.0? SIFTA gates low-undo behind human; we deny.
    #[serde(default = "default_reversibility")]
    pub reversibility: f64,
}

fn default_reversibility() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize)]
pub struct Decision {
    pub allowed: bool,
    pub reasons: Vec<String>,
    pub friction_ceiling: f64,
    pub target_file: String,
}

/// Paths that can never be mutated regardless of who signs.
const PROTECTED_PREFIXES: [&str; 8] = [
    ".git/", ".alice-receipts", ".alice-memory", ".sifta_state/ledger", ".agents/",
    "docs/SIFTA_LAW", "LICENSE", "AGENTS.md",
];

fn normalize_rel(p: &str) -> String {
    p.replace('\\', "/").trim_start_matches("./").to_string()
}

fn is_protected_target(target: &str) -> bool {
    let n = normalize_rel(target);
    PROTECTED_PREFIXES.iter().any(|pre| n.starts_with(pre))
        || n.contains("..")
        || n.starts_with('/')
        || n.contains("/.git/")
}

fn sha256_hex(data: &[u8]) -> String {
    // FNV-1a is NOT cryptographic; we need sha256 for the signed payload.
    // Implemented compactly (no extra crate) — correctness over elegance.
    // (A reviewer's `alice-governor keygen/sign` produces matching bytes.)
    sha256::sha256_hex(data)
}

mod sha256 {
    // Minimal SHA-256 (FIPS 180-4).
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    pub fn sha256_hex(data: &[u8]) -> String {
        let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
        let mut msg = data.to_vec();
        let bitlen = (data.len() as u64) * 8;
        msg.push(0x80);
        while msg.len() % 64 != 56 { msg.push(0); }
        msg.extend_from_slice(&bitlen.to_be_bytes());
        for chunk in msg.chunks(64) {
            let mut w = [0u32; 64];
            for i in 0..16 { w[i] = u32::from_be_bytes([chunk[4*i], chunk[4*i+1], chunk[4*i+2], chunk[4*i+3]]); }
            for i in 16..64 {
                let s0 = w[i-15].rotate_right(7) ^ w[i-15].rotate_right(18) ^ (w[i-15] >> 3);
                let s1 = w[i-2].rotate_right(17) ^ w[i-2].rotate_right(19) ^ (w[i-2] >> 10);
                w[i] = w[i-16].wrapping_add(s0).wrapping_add(w[i-7]).wrapping_add(s1);
            }
            let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) = (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
            for i in 0..64 {
                let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
                let ch = (e & f) ^ ((!e) & g);
                let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
                let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
                let maj = (a & b) ^ (a & c) ^ (b & c);
                let t2 = s0.wrapping_add(maj);
                hh = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
            }
            h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b); h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
            h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f); h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
        }
        h.iter().map(|x| format!("{x:08x}")).collect()
    }
}

pub fn payload_hash(target_file: &str, content: &str, reason: &str) -> [u8; 32] {
    // We re-use sha256 above to produce bytes.
    let text = format!("{target_file}\n{}\n{reason}", sha256_hex(content.as_bytes()));
    let hex = sha256_hex(text.as_bytes());
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap_or(0);
    }
    out
}

fn hex_decode(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if s.len() % 2 != 0 || s.is_empty() {
        return None;
    }
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok())
        .collect()
}

#[derive(Debug, Clone, Default)]
pub struct Governor {
    pub reviewers: Vec<String>, // allowlisted public keys, hex
    pub revoked: Vec<String>,
    pub friction_ceiling: f64,
}

impl Governor {
    pub fn new(friction_ceiling: f64) -> Self {
        Governor { reviewers: Vec::new(), revoked: Vec::new(), friction_ceiling: friction_ceiling.clamp(0.0, 1.0) }
    }

    pub fn check(&self, p: &Proposal) -> Decision {
        let mut reasons: Vec<String> = Vec::new();
        let target = normalize_rel(&p.target_file);

        if p.target_file.trim().is_empty() {
            reasons.push("no target_file".into());
        }
        if is_protected_target(&p.target_file) {
            reasons.push(format!("protected target: {target}"));
        }
        if !p.friction.is_finite() || p.friction < 0.0 || p.friction > 1.0 {
            reasons.push(format!("friction out of range: {}", p.friction));
        } else if p.friction > self.friction_ceiling {
            reasons.push(format!("friction {:.3} exceeds ceiling {:.3}", p.friction, self.friction_ceiling));
        }
        if !p.reversibility.is_finite() || p.reversibility < 1.0 {
            reasons.push("not fully reversible; human gate required".into());
        }

        // Reviewer verification. Every check fails CLOSED.
        if p.signed_by.trim().is_empty() {
            reasons.push("no reviewer key (signed_by)".into());
        } else if !self.reviewers.iter().any(|k| k.eq_ignore_ascii_case(p.signed_by.trim())) {
            reasons.push("reviewer not in allowlist".into());
        } else if self.revoked.iter().any(|k| k.eq_ignore_ascii_case(p.signed_by.trim())) {
            reasons.push("reviewer key revoked".into());
        } else if p.signature.trim().is_empty() {
            reasons.push("no signature".into());
        } else {
            let pk_bytes = hex_decode(&p.signed_by);
            let sig_bytes = hex_decode(&p.signature);
            match (pk_bytes, sig_bytes) {
                (Some(pk), Some(sig)) if pk.len() == 32 && sig.len() == 64 => {
                    let pk_arr: [u8; 32] = pk.try_into().unwrap_or([0u8; 32]);
                    let sig_arr: [u8; 64] = sig.try_into().unwrap_or([0u8; 64]);
                    match VerifyingKey::from_bytes(&pk_arr) {
                        Ok(key) => {
                            let msg = payload_hash(&p.target_file, &p.content, &p.reason);
                            if key.verify(msg.as_slice(), &Signature::from_bytes(&sig_arr)).is_err() {
                                reasons.push("signature invalid".into());
                            }
                        }
                        Err(_) => reasons.push("reviewer key malformed".into()),
                    }
                }
                _ => reasons.push("key or signature malformed hex".into()),
            }
        }

        Decision { allowed: reasons.is_empty(), reasons, friction_ceiling: self.friction_ceiling, target_file: target }
    }
}

pub fn load_allowlist(state_dir: &std::path::Path) -> Vec<String> {
    let path = state_dir.join("reviewer_allowlist.json");
    let Ok(content) = std::fs::read_to_string(path) else { return Vec::new() };
    let Ok(obj) = serde_json::from_str::<serde_json::Value>(&content) else { return Vec::new() };
    let keys = match obj.get("reviewers").or(Some(&obj)) { Some(v) => v, None => return Vec::new() };
    keys.as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

pub fn load_revoked(state_dir: &std::path::Path) -> Vec<String> {
    let path = state_dir.join("revoked_keys.json");
    let Ok(content) = std::fs::read_to_string(path) else { return Vec::new() };
    let Ok(obj) = serde_json::from_str::<serde_json::Value>(&content) else { return Vec::new() };
    let keys = match obj.get("revoked").or(Some(&obj)) { Some(v) => v, None => return Vec::new() };
    keys.as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

/// Fail-closed wrapper around check(): any internal error is a deny.
pub fn check_fail_closed(governor: &Governor, proposal_json: &str) -> Decision {
    let proposal: Result<Proposal, _> = serde_json::from_str(proposal_json);
    match proposal {
        Ok(p) => governor.check(&p),
        Err(e) => Decision {
            allowed: false,
            reasons: vec![format!("malformed proposal: {e}")],
            friction_ceiling: governor.friction_ceiling,
            target_file: String::new(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn keypair() -> (SigningKey, String) {
        let mut seed = [0u8; 32];
        // Deterministic test key.
        for i in 0..32 { seed[i] = (i as u8).wrapping_mul(7).wrapping_add(3); }
        let sk = SigningKey::from_bytes(&seed);
        let pk_hex = hex_encode(sk.verifying_key().as_bytes());
        (sk, pk_hex)
    }

    fn hex_encode(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    fn sign(sk: &SigningKey, p: &Proposal) -> String {
        let msg = payload_hash(&p.target_file, &p.content, &p.reason);
        hex_encode(&sk.sign(msg.as_slice()).to_bytes())
    }

    fn proposal(sk: &SigningKey, target: &str, content: &str, pk: &str) -> Proposal {
        let mut p = Proposal {
            target_file: target.into(),
            content: content.into(),
            reason: "test".into(),
            signed_by: pk.into(),
            signature: String::new(),
            friction: 0.1,
            reversibility: 1.0,
        };
        p.signature = sign(sk, &p);
        p
    }

    #[test]
    fn sha256_matches_known_vector() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    }

    #[test]
    fn fails_closed_on_empty_allowlist() {
        let (sk, pk) = keypair();
        let p = proposal(&sk, "src/main.rs", "fn main() {}", &pk);
        let g = Governor::new(0.8);
        let d = g.check(&p);
        assert!(!d.allowed);
        assert!(d.reasons.iter().any(|r| r.contains("allowlist")), "{:?}", d.reasons);
    }

    #[test]
    fn valid_signed_proposal_from_allowlisted_reviewer_passes() {
        let (sk, pk) = keypair();
        let p = proposal(&sk, "src/main.rs", "fn main() {}", &pk);
        let g = Governor { reviewers: vec![pk], revoked: vec![], friction_ceiling: 0.8 };
        let d = g.check(&p);
        assert!(d.allowed, "{:?}", d.reasons);
    }

    #[test]
    fn tampered_content_or_revoked_key_denied() {
        let (sk, pk) = keypair();
        let mut p = proposal(&sk, "src/main.rs", "fn main() {}", &pk);
        let g = Governor { reviewers: vec![pk.clone()], revoked: vec![], friction_ceiling: 0.8 };
        assert!(g.check(&p).allowed);
        p.content.push(' '); // tamper after signing
        assert!(!g.check(&p).allowed);
        let p2 = proposal(&sk, "src/main.rs", "fn main() {}", &pk);
        let revoked = Governor { reviewers: vec![pk.clone()], revoked: vec![pk], friction_ceiling: 0.8 };
        let d = revoked.check(&p2);
        assert!(!d.allowed && d.reasons.iter().any(|r| r.contains("revoked")));
    }

    #[test]
    fn friction_ceiling_and_protected_targets() {
        let (sk, pk) = keypair();
        let mut p = proposal(&sk, "src/main.rs", "x", &pk);
        p.friction = 0.9;
        p.signature = sign(&sk, &p);
        let g = Governor { reviewers: vec![pk.clone()], revoked: vec![], friction_ceiling: 0.8 };
        assert!(!g.check(&p).allowed);
        let mut p2 = proposal(&sk, ".git/hooks/pre-commit", "x", &pk);
        p2.signature = sign(&sk, &p2);
        assert!(!g.check(&p2).allowed);
        let mut p3 = proposal(&sk, "../escape.rs", "x", &pk);
        p3.signature = sign(&sk, &p3);
        assert!(!g.check(&p3).allowed);
    }

    #[test]
    fn malformed_proposal_is_denied_not_allowed() {
        let g = Governor::new(0.8);
        let d = check_fail_closed(&g, "not json {{{");
        assert!(!d.allowed);
    }
}
