//! Verification error rates over cosine scores: target trials (the enrolled
//! user) against impostor trials (anyone else, the agent's voices included).
//! Ported from `tools/voiceprint/src/metrics.ts`, sweep quirks included.

/// Share of the user's trials blocked at threshold `t`. O(n).
pub fn frr(tar: &[f64], t: f64) -> f64 {
    tar.iter().filter(|&&s| s < t).count() as f64 / len_or_1(tar.len())
}

/// Share of other voices let through at threshold `t` (score >= t). O(n).
pub fn far(imp: &[f64], t: f64) -> f64 {
    imp.iter().filter(|&&s| s >= t).count() as f64 / len_or_1(imp.len())
}

fn len_or_1(n: usize) -> f64 {
    if n == 0 { 1.0 } else { n as f64 }
}

pub struct Eer {
    pub eer: f64,
    pub threshold: f64,
}

/// The equal error rate and the threshold it falls at: a sweep over the sorted
/// scores. O((n + m) log(n + m)).
pub fn eer(tar: &[f64], imp: &[f64]) -> Eer {
    // (score, is_target) sorted ascending; stable, targets first as built.
    let mut all: Vec<(f64, bool)> = tar
        .iter()
        .map(|&s| (s, true))
        .chain(imp.iter().map(|&s| (s, false)))
        .collect();
    all.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut below = 0usize;
    let mut imp_below = 0usize;
    let mut best = Eer { eer: 1.0, threshold: 0.0 };
    let mut best_gap = f64::INFINITY;
    for i in 0..=all.len() {
        let fr = below as f64 / len_or_1(tar.len());
        let fa = 1.0 - imp_below as f64 / len_or_1(imp.len());
        if (fr - fa).abs() < best_gap {
            best_gap = (fr - fa).abs();
            best = Eer {
                eer: (fr + fa) / 2.0,
                threshold: if i < all.len() { all[i].0 } else { 1.0 },
            };
        }
        if i < all.len() {
            if all[i].1 {
                below += 1;
            } else {
                imp_below += 1;
            }
        }
    }
    best
}

/// The highest threshold that blocks at most `rate` of the user's trials. O(n log n).
pub fn threshold_at_frr(tar: &[f64], rate: f64) -> f64 {
    let mut s: Vec<f64> = tar.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let idx = (rate * s.len() as f64).floor() as usize;
    s.get(idx).copied().unwrap_or(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_blocked_users_and_admitted_others() {
        assert!((frr(&[0.1, 0.5, 0.9], 0.5) - 1.0 / 3.0).abs() < 1e-12);
        assert!((far(&[0.1, 0.5, 0.9], 0.5) - 2.0 / 3.0).abs() < 1e-12);
    }

    #[test]
    fn eer_separable_and_overlapping() {
        assert_eq!(eer(&[0.8, 0.9], &[0.1, 0.2]).eer, 0.0);
        let t = eer(&[0.8, 0.9], &[0.1, 0.2]).threshold;
        assert!(t > 0.2 && t <= 0.8, "threshold {t}");
        // One of four on each side crosses: 25%.
        assert!((eer(&[0.3, 0.6, 0.7, 0.8], &[0.1, 0.2, 0.4, 0.65]).eer - 0.25).abs() < 1e-12);
    }

    #[test]
    fn threshold_blocks_at_most_the_given_share() {
        let tar: Vec<f64> = (0..100).map(|i| i as f64 / 100.0).collect();
        let t = threshold_at_frr(&tar, 0.02);
        assert!(frr(&tar, t) <= 0.02);
        assert!(frr(&tar, t + 0.01) > 0.02);
        assert!((crate::quantile(&tar, 0.5) - 0.5).abs() < 1e-12);
    }
}
