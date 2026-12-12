//! alice-evals CLI: one JSON job on stdin, one JSON result on stdout.
//! Ops: vp-eer, vp-far, vp-frr, vp-threshold, quantile, head-fit, head-oof,
//! head-threshold, head-rates, head-auc, measure-overlap, measure-voiced,
//! analyze-compare, analyze-track, score-wer, score-tagprob.
//! Sample arrays travel as base64 little-endian f32. NaN encodes as JSON
//! null (the TS callers map null back to NaN).

use std::io::Read as _;

use alice_evals::analyze;
use alice_evals::head;
use alice_evals::measure;
use alice_evals::score;
use alice_evals::vp_metrics;
use serde_json::{json, Value};

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
fn nums(v: &Value) -> Vec<f64> {
    v.as_array().map(|a| a.iter().map(num).collect()).unwrap_or_default()
}
fn bools(v: &Value) -> Vec<bool> {
    v.as_array().map(|a| a.iter().map(|x| x.as_bool().unwrap_or(false)).collect()).unwrap_or_default()
}
fn opt_nums(v: &Value) -> Option<Vec<f64>> {
    v.as_array().map(|a| a.iter().map(num).collect())
}
fn strs(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// Standard base64 (with padding) → bytes. Eval payloads only.
fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    fn val(c: u8) -> Result<u32, String> {
        match c {
            b'A'..=b'Z' => Ok((c - b'A') as u32),
            b'a'..=b'z' => Ok((c - b'a' + 26) as u32),
            b'0'..=b'9' => Ok((c - b'0' + 52) as u32),
            b'+' => Ok(62),
            b'/' => Ok(63),
            b'=' => Ok(0),
            _ => Err(format!("bad base64 byte {c}")),
        }
    }
    let bytes: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    if bytes.len() % 4 != 0 {
        return Err("base64 length not multiple of 4".into());
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        let pad = chunk.iter().filter(|&&c| c == b'=').count();
        let n = (val(chunk[0])? << 18) | (val(chunk[1])? << 12) | (val(chunk[2])? << 6) | val(chunk[3])?;
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

fn f32s(v: &Value) -> Result<Vec<f32>, String> {
    let s = v.as_str().ok_or("samples_b64 must be a string")?;
    let bytes = b64_decode(s)?;
    Ok(bytes.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}

fn run(op: &str, job: &Value) -> Result<Value, String> {
    Ok(match op {
        "vp-eer" => {
            let r = vp_metrics::eer(&nums(&job["tar"]), &nums(&job["imp"]));
            json!({ "eer": r.eer, "threshold": r.threshold })
        }
        "vp-far" => json!({ "value": vp_metrics::far(&nums(&job["imp"]), num(&job["t"])) }),
        "vp-frr" => json!({ "value": vp_metrics::frr(&nums(&job["tar"]), num(&job["t"])) }),
        "vp-threshold" => json!({ "value": vp_metrics::threshold_at_frr(&nums(&job["tar"]), num(&job["rate"])) }),
        "quantile" => json!({ "value": alice_evals::quantile(&nums(&job["values"]), num(&job["p"])) }),
        "head-fit" => {
            let x: Vec<Vec<f64>> = job["x"].as_array().map(|a| a.iter().map(nums).collect()).unwrap_or_default();
            let h = head::fit(
                &x,
                &nums(&job["y"]),
                opt_nums(&job["wt"]).as_deref(),
                job.get("lambda").map(num).unwrap_or(1e-3),
                job.get("epochs").map(|v| v.as_u64().unwrap_or(1500) as usize).unwrap_or(1500),
                job.get("rate").map(num).unwrap_or(1.0),
            );
            json!({ "w": h.w, "b": h.b })
        }
        "head-oof" => {
            let x: Vec<Vec<f64>> = job["x"].as_array().map(|a| a.iter().map(nums).collect()).unwrap_or_default();
            let fold: Option<Vec<i32>> = job.get("fold").and_then(|v| v.as_array()).map(|a| a.iter().map(|x| x.as_i64().unwrap_or(0) as i32).collect());
            let k = job.get("k").and_then(|v| v.as_u64()).unwrap_or(5) as usize;
            let scores = head::out_of_fold(&x, &nums(&job["y"]), opt_nums(&job["wt"]).as_deref(), k, fold.as_deref());
            json!({ "scores": scores })
        }
        "head-threshold" => json!({ "value": head::threshold_at(&nums(&job["scores"]), num(&job["rate"])) }),
        "head-rates" => {
            let r = head::rates(&bools(&job["side"]), &bools(&job["ignored"]));
            json!({ "falseIgnore": r.false_ignore, "caught": r.caught, "precision": r.precision, "fi": r.fi, "nTo": r.n_to, "hits": r.hits, "nSide": r.n_side })
        }
        "head-auc" => json!({ "value": head::auc(&nums(&job["sideScores"]), &nums(&job["toScores"])) }),
        "measure-overlap" => {
            let spans = |v: &Value| -> Vec<measure::Span> {
                v.as_array().map(|a| a.iter().filter_map(|s| s.as_array().and_then(|p| if p.len() == 2 { Some((num(&p[0]), num(&p[1]))) } else { None })).collect()).unwrap_or_default()
            };
            json!({ "ms": measure::overlap_ms(&spans(&job["a"]), &spans(&job["b"])) })
        }
        "measure-voiced" => {
            let floor = job.get("floor").map(num).unwrap_or(0.01);
            let bridge = job.get("bridgeMs").map(num).unwrap_or(150.0);
            let spans = measure::voiced_spans(&f32s(&job["pcm_b64"])?, num(&job["t0"]), floor, bridge);
            json!({ "spans": spans })
        }
        "analyze-compare" => {
            let chunks: Vec<Vec<f32>> = job["chunks"].as_array().map(|a| a.iter().map(f32s).collect::<Result<_, _>>()).transpose()?.unwrap_or_default();
            let sr = job["sr"].as_u64().ok_or("sr required")? as u32;
            let m = analyze::compare_reply(&chunks, &f32s(&job["ref"])?, sr);
            json!({
                "joins": m.joins.iter().map(|j| json!({ "f0Step": j.f0_step, "refF0Step": j.ref_f0_step, "pause": j.pause, "refPause": j.ref_pause, "loudStep": j.loud_step, "refLoudStep": j.ref_loud_step })).collect::<Vec<_>>(),
                "headDev": m.head_dev,
                "lead": m.lead, "tail": m.tail, "durationRatio": m.duration_ratio,
                "nan": m.nan, "clipped": m.clipped, "emptyChunks": m.empty_chunks,
            })
        }
        "analyze-track" => {
            let sr = job["sr"].as_u64().ok_or("sr required")? as u32;
            match job.get("samples_b64") {
                Some(v) => {
                    let t = analyze::track(&f32s(v)?, sr);
                    json!({ "rms": t.rms, "f0": t.f0, "active": t.active })
                }
                None => return Err("samples_b64 required".into()),
            }
        }
        "score-wer" => json!({ "value": score::wer_words(&strs(&job["ref"]), &strs(&job["hyp"])) }),
        "score-tagprob" => {
            let events: Vec<(String, f64)> = job["events"]
                .as_array()
                .map(|a| a.iter().filter_map(|e| Some((e["name"].as_str()?.to_string(), num(&e["prob"])))).collect())
                .unwrap_or_default();
            json!({ "value": score::tag_prob(job["tag"].as_str().ok_or("tag required")?, &events) })
        }
        _ => return Err(format!("unknown op {op}")),
    })
}

fn main() {
    let op = std::env::args().nth(1).unwrap_or_default();
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        eprintln!("alice-evals: cannot read stdin");
        std::process::exit(1);
    }
    let job: Value = match serde_json::from_str(&input) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("alice-evals: bad job JSON: {e}");
            std::process::exit(1);
        }
    };
    match run(&op, &job) {
        Ok(out) => println!("{}", out),
        Err(e) => {
            eprintln!("alice-evals: {op}: {e}");
            std::process::exit(1);
        }
    }
}
