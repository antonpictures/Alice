//! The side talk head: logistic regression on unit sentence embeddings, and
//! the numbers it is judged by. Label 1 is side talk.
//! Ported from `tools/addressee/src/head.ts`.

pub struct Head {
    pub w: Vec<f64>,
    pub b: f64,
}

fn dot(h: &Head, x: &[f64]) -> f64 {
    let mut z = h.b;
    for i in 0..h.w.len() {
        z += h.w[i] * x[i];
    }
    z
}

/// Full-batch gradient descent with an L2 penalty on the weights; row n counts
/// `wt[n]` times (1 each by default). O(epochs x n x d).
pub fn fit(x: &[Vec<f64>], y: &[f64], wt: Option<&[f64]>, lambda: f64, epochs: usize, rate: f64) -> Head {
    let d = x.first().map(|r| r.len()).unwrap_or(0);
    let mut h = Head { w: vec![0.0; d], b: 0.0 };
    let total: f64 = wt.map(|w| w.iter().sum()).unwrap_or(x.len() as f64);
    for _ in 0..epochs {
        let mut g = vec![0.0f64; d];
        let mut gb = 0.0f64;
        for (n, xi) in x.iter().enumerate() {
            let w = wt.map(|w| w[n]).unwrap_or(1.0);
            let err = (1.0 / (1.0 + (-dot(&h, xi)).exp()) - y[n]) * w;
            for i in 0..d {
                g[i] += err * xi[i];
            }
            gb += err;
        }
        for i in 0..d {
            h.w[i] -= rate * (g[i] / total + lambda * h.w[i]);
        }
        h.b -= rate * gb / total;
    }
    h
}

/// Each row scored (log-odds) by a head fitted without its fold: `fold[i]`, by
/// default rows dealt to `k` folds in turn. A row in fold -1 is only ever
/// trained on, and scored NaN. O(k x fit).
pub fn out_of_fold(x: &[Vec<f64>], y: &[f64], wt: Option<&[f64]>, k: usize, fold: Option<&[i32]>) -> Vec<f64> {
    let fold_of = |i: usize| -> i32 { fold.map(|f| f[i]).unwrap_or((i % k) as i32) };
    let mut out = vec![f64::NAN; x.len()];
    for f in 0..k as i32 {
        let keep: Vec<usize> = (0..x.len()).filter(|&i| fold_of(i) != f).collect();
        if keep.is_empty() {
            continue;
        }
        let xf: Vec<Vec<f64>> = keep.iter().map(|&i| x[i].clone()).collect();
        let yf: Vec<f64> = keep.iter().map(|&i| y[i]).collect();
        let wf: Option<Vec<f64>> = wt.map(|w| keep.iter().map(|&i| w[i]).collect());
        let h = fit(&xf, &yf, wf.as_deref(), 1e-3, 1500, 1.0);
        for (i, xi) in x.iter().enumerate() {
            if fold_of(i) == f {
                out[i] = dot(&h, xi);
            }
        }
    }
    out
}

/// The threshold that ignores (scores strictly above it) at most `rate` of the
/// addressed sentences' `scores`. O(n log n).
pub fn threshold_at(scores: &[f64], rate: f64) -> f64 {
    let mut s: Vec<f64> = scores.to_vec();
    s.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
    let idx = (rate * s.len() as f64).floor() as usize;
    s.get(idx).copied().unwrap_or(0.0)
}

pub struct Rates {
    pub false_ignore: f64,
    pub caught: f64,
    pub precision: f64,
    pub fi: usize,
    pub n_to: usize,
    pub hits: usize,
    pub n_side: usize,
}

/// Side talk judged by `ignored` against the truth: the share of addressed
/// sentences ignored, of side talk caught, and the precision of an ignore.
pub fn rates(side: &[bool], ignored: &[bool]) -> Rates {
    let (mut fi, mut caught, mut n_side) = (0usize, 0usize, 0usize);
    for (i, &s) in side.iter().enumerate() {
        if s {
            n_side += 1;
            if ignored[i] {
                caught += 1;
            }
        } else if ignored[i] {
            fi += 1;
        }
    }
    let n_to = side.len() - n_side;
    let or1 = |n: usize| if n == 0 { 1.0 } else { n as f64 };
    Rates {
        false_ignore: fi as f64 / or1(n_to),
        caught: caught as f64 / or1(n_side),
        precision: caught as f64 / or1(caught + fi),
        fi,
        n_to,
        hits: caught,
        n_side,
    }
}

/// The chance a side talk sentence outscores an addressed one. O(n x m).
pub fn auc(side: &[f64], to: &[f64]) -> f64 {
    let mut wins = 0.0f64;
    for &s in side {
        for &t in to {
            wins += if s > t { 1.0 } else if s == t { 0.5 } else { 0.0 };
        }
    }
    wins / ((side.len() * to.len()) as f64).max(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data() -> (Vec<Vec<f64>>, Vec<f64>) {
        (
            vec![
                vec![1.0, 0.0],
                vec![0.9, 0.1],
                vec![0.8, 0.2],
                vec![0.0, 1.0],
                vec![0.1, 0.9],
                vec![0.2, 0.8],
            ],
            vec![1.0, 1.0, 1.0, 0.0, 0.0, 0.0],
        )
    }

    #[test]
    fn fits_a_head_that_scores_side_talk_higher() {
        let (x, y) = data();
        let h = fit(&x, &y, None, 1e-3, 1500, 1.0);
        let z: Vec<f64> = x.iter().map(|v| dot(&h, v)).collect();
        let min_side = z[..3].iter().cloned().fold(f64::INFINITY, f64::min);
        let max_to = z[3..].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        assert!(min_side > max_to, "{min_side} vs {max_to}");
    }

    #[test]
    fn scores_every_row_once_out_of_fold() {
        let (x, y) = data();
        let xx: Vec<Vec<f64>> = x.iter().chain(x.iter()).cloned().collect();
        let yy: Vec<f64> = y.iter().chain(y.iter()).cloned().collect();
        let s = out_of_fold(&xx, &yy, None, 2, None);
        assert_eq!(s.len(), 12);
        assert!(s.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn only_trains_on_a_row_outside_every_fold() {
        let (x, y) = data();
        let xx: Vec<Vec<f64>> = x.iter().chain(x.iter()).cloned().collect();
        let yy: Vec<f64> = y.iter().chain(y.iter()).cloned().collect();
        let fold: Vec<i32> = vec![-1, -1, -1, -1, -1, -1, 0, 0, 0, 1, 1, 1];
        let s = out_of_fold(&xx, &yy, None, 2, Some(&fold));
        assert!(s[..6].iter().all(|v| v.is_nan()));
        assert!(s[6..].iter().all(|v| v.is_finite()));
    }

    #[test]
    fn weighs_a_row_as_that_many_copies() {
        let (x, y) = data();
        let mut x1 = x.clone();
        x1.push(vec![1.0, 0.0]);
        let mut y1 = y.clone();
        y1.push(0.0);
        let once = fit(&x1, &y1, Some(&[1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 3.0]), 1e-3, 1500, 1.0);
        let mut x3 = x.clone();
        for _ in 0..3 {
            x3.push(vec![1.0, 0.0]);
        }
        let mut y3 = y.clone();
        for _ in 0..3 {
            y3.push(0.0);
        }
        let thrice = fit(&x3, &y3, None, 1e-3, 1500, 1.0);
        assert!((once.b - thrice.b).abs() < 1e-6, "{} vs {}", once.b, thrice.b);
        for i in 0..2 {
            assert!((once.w[i] - thrice.w[i]).abs() < 1e-6);
        }
    }

    #[test]
    fn threshold_ignores_at_most_the_given_share() {
        let s: Vec<f64> = (0..100).map(|i| i as f64).collect();
        assert_eq!(s.iter().filter(|&&v| v > threshold_at(&s, 0.01)).count(), 1);
        assert_eq!(s.iter().filter(|&&v| v > threshold_at(&s, 0.0)).count(), 0);
    }

    #[test]
    fn rates_auc_quantile() {
        let r = rates(&[true, true, false, false], &[true, false, true, false]);
        assert!((r.false_ignore - 0.5).abs() < 1e-12);
        assert!((r.caught - 0.5).abs() < 1e-12);
        assert!((r.precision - 0.5).abs() < 1e-12);
        assert_eq!(auc(&[2.0, 3.0], &[0.0, 1.0]), 1.0);
        assert_eq!(auc(&[1.0], &[1.0]), 0.5);
        assert_eq!(crate::quantile(&[1.0, 2.0, 3.0, 4.0], 0.5), 3.0);
    }
}
