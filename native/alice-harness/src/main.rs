//! alice-harness CLI — the bridge every surface calls.
//!
//!   alice-harness prompt  --model lfm3-omni:latest --mode voice [--hosted]
//!   alice-harness gate    [--mode voice|chat] [--tool-ok true|false|unknown] [--public]
//!                         < draft.txt        (JSON out; exit 2 when blocked)
//!   alice-harness world   < obs.json         (labeled world block out)
//!   alice-harness turn    < turn.json        (prompt + world + gate, JSON)
//!   alice-harness scientist [--builtin] [trace.jsonl]
//!   alice-harness models
//!   alice-harness context < req.json   (window + compaction verdict, JSON)
//!
//! JSON in/out on stdin/stdout except `prompt`/`world` which print text.
//! No network, no model calls: this binary is milliseconds, always.

use std::io::Read as _;
use std::process::ExitCode;

use serde::{Deserialize, Serialize};

use alice_harness::gate::{gate, GateInput, Mode};
use alice_harness::prompt::{build_prompt, PromptOutput, TurnRequest};
use alice_harness::scientist::{builtin_cases, parse_trace_jsonl, run_scientist};
use alice_harness::world::{build_world, WorldObs, WorldOutput};

const HELP: &str = "alice-harness — deterministic prompt/gate/world/scientist bridge\n\
\n\
USAGE:\n\
  alice-harness prompt --model MODEL --mode voice|chat|worker [--hosted] [--name Alice] [--user NAME]\n\
  alice-harness gate [--mode voice|chat] [--tool-ok true|false|unknown] [--public] [--name Alice] < draft.txt\n\
  alice-harness world < obs.json\n\
  alice-harness turn < turn.json\n\
  alice-harness scientist [--builtin] [trace.jsonl]\n\
  alice-harness models\n\
\n\
gate prints JSON and exits 2 when the draft is blocked, 0 otherwise.\n";

fn read_stdin() -> Result<String, String> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| format!("read stdin: {e}"))?;
    Ok(buf)
}

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|w| w[0] == name)
        .map(|w| w[1].as_str())
}

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

#[derive(Debug, Deserialize)]
struct TurnEnvelope {
    #[serde(flatten)]
    request: TurnRequest,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    mutating_tool_ok: Option<bool>,
    #[serde(default)]
    public_lane: bool,
    #[serde(default)]
    world: Option<WorldObs>,
}

#[derive(Debug, Serialize)]
struct TurnOutput {
    prompt: PromptOutput,
    #[serde(skip_serializing_if = "Option::is_none")]
    world_block: Option<WorldOutput>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gate: Option<alice_harness::gate::GateOutput>,
}

fn cmd_prompt(args: &[String]) -> Result<ExitCode, String> {
    let model = flag(args, "--model").unwrap_or("AliceG4U").to_string();
    let mode = Mode::parse(flag(args, "--mode").unwrap_or("chat"));
    let req = TurnRequest {
        model,
        mode,
        hosted: has_flag(args, "--hosted"),
        assistant_name: flag(args, "--name").map(str::to_string),
        user_name: flag(args, "--user").map(str::to_string),
        clock_local: flag(args, "--clock").map(str::to_string),
        custom_instructions: flag(args, "--custom").map(str::to_string),
        tool_guidelines: flag(args, "--tools").map(str::to_string),
        ..Default::default()
    };
    let out = build_prompt(&req);
    if has_flag(args, "--json") {
        println!(
            "{}",
            serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?
        );
    } else {
        println!("{}", out.system_prompt);
        eprintln!(
            "[alice-harness] profile={} tokens_est={}",
            out.profile_name, out.prompt_tokens_est
        );
    }
    Ok(ExitCode::SUCCESS)
}

fn cmd_gate(args: &[String]) -> Result<ExitCode, String> {
    let text = read_stdin()?;
    let tool_ok = match flag(args, "--tool-ok").unwrap_or("unknown") {
        "true" => Some(true),
        "false" => Some(false),
        _ => None,
    };
    let input = GateInput {
        text,
        mode: Mode::parse(flag(args, "--mode").unwrap_or("chat")),
        mutating_tool_ok: tool_ok,
        public_lane: has_flag(args, "--public"),
        assistant_name: flag(args, "--name").map(str::to_string).or_else(|| Some("Alice".into())),
    };
    let out = gate(&input);
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?
    );
    Ok(if out.blocked {
        ExitCode::from(2)
    } else {
        ExitCode::SUCCESS
    })
}

fn cmd_world() -> Result<ExitCode, String> {
    let raw = read_stdin()?;
    let obs: WorldObs = serde_json::from_str(&raw).map_err(|e| format!("world obs JSON: {e}"))?;
    let out = build_world(&obs);
    println!("{}", out.block);
    Ok(ExitCode::SUCCESS)
}

fn cmd_turn() -> Result<ExitCode, String> {
    let raw = read_stdin()?;
    let env: TurnEnvelope =
        serde_json::from_str(&raw).map_err(|e| format!("turn JSON: {e}"))?;
    let prompt = build_prompt(&env.request);
    let world_block = env.world.as_ref().map(build_world);
    let gate_out = env.text.as_ref().map(|text| {
        gate(&GateInput {
            text: text.clone(),
            mode: env.request.mode,
            mutating_tool_ok: env.mutating_tool_ok,
            public_lane: env.public_lane,
            assistant_name: env
                .request
                .assistant_name
                .clone()
                .or_else(|| Some("Alice".into())),
        })
    });
    let blocked = gate_out.as_ref().map(|g| g.blocked).unwrap_or(false);
    let out = TurnOutput {
        prompt,
        world_block,
        gate: gate_out,
    };
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?
    );
    Ok(if blocked {
        ExitCode::from(2)
    } else {
        ExitCode::SUCCESS
    })
}

fn cmd_scientist(args: &[String]) -> Result<ExitCode, String> {
    let cases = if has_flag(args, "--builtin") {
        builtin_cases()
    } else if let Some(path) = args.iter().find(|a| !a.starts_with('-')) {
        let content =
            std::fs::read_to_string(path).map_err(|e| format!("read trace {path}: {e}"))?;
        parse_trace_jsonl(&content)?
    } else {
        builtin_cases()
    };
    let report = run_scientist(&cases);
    println!(
        "{}",
        serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
    );
    Ok(if report.grade.failed > 0 {
        ExitCode::from(2)
    } else {
        ExitCode::SUCCESS
    })
}

fn cmd_boundary(_args: &[String]) -> Result<ExitCode, String> {
    let text = read_stdin()?;
    let out = alice_harness::boundary::judge_request(text.trim());
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?
    );
    Ok(ExitCode::SUCCESS)
}

fn cmd_judge_reply(args: &[String]) -> Result<ExitCode, String> {
    let reply = read_stdin()?;
    let request = flag(args, "--request").unwrap_or("").to_string();
    let out = alice_harness::boundary::judge_reply(&reply, &request);
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?
    );
    Ok(if out.blocked { ExitCode::from(2) } else { ExitCode::SUCCESS })
}

fn cmd_context() -> Result<ExitCode, String> {
    let raw = read_stdin()?;
    let req: alice_harness::context::ContextRequest =
        serde_json::from_str(&raw).map_err(|e| format!("context JSON: {e}"))?;
    let out = alice_harness::context::verdict_for(&req);
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?
    );
    Ok(ExitCode::SUCCESS)
}

fn cmd_models() -> Result<ExitCode, String> {
    let report = run_scientist(&builtin_cases());
    for c in &report.model_costs {
        println!(
            "{:52} profile={:16} voice_tok~{:4} chat_tok~{:4}",
            c.model, c.profile, c.voice_prompt_tokens_est, c.chat_prompt_tokens_est
        );
    }
    Ok(ExitCode::SUCCESS)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().map(|s| s.as_str()).unwrap_or("help");
    let rest: &[String] = if args.len() > 1 { &args[1..] } else { &[] };
    let result = match cmd {
        "prompt" => cmd_prompt(rest),
        "gate" => cmd_gate(rest),
        "world" => cmd_world(),
        "turn" => cmd_turn(),
        "scientist" => cmd_scientist(rest),
        "models" => cmd_models(),
        "context" => cmd_context(),
        "boundary" => cmd_boundary(rest),
        "judge-reply" => cmd_judge_reply(rest),
        "-h" | "--help" | "help" => {
            print!("{HELP}");
            return ExitCode::SUCCESS;
        }
        other => {
            eprintln!("alice-harness: unknown command '{other}'\n\n{HELP}");
            return ExitCode::from(1);
        }
    };
    match result {
        Ok(code) => code,
        Err(e) => {
            eprintln!("alice-harness: {e}");
            ExitCode::from(1)
        }
    }
}
