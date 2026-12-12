//! alice-actions CLI — JSON in on stdin, JSON out on stdout.
//!
//!   alice-actions --root DIR delete      {"path":"Pong"}
//!   alice-actions --root DIR move        {"from":"a.txt","to":"b.txt"}
//!   alice-actions --root DIR mkdir       {"path":"src"}
//!   alice-actions --root DIR run         {"argv":["cargo","test"],"cwd":"app"}
//!   alice-actions --root DIR skills_list {}
//!   alice-actions --root DIR skill_read  {"name":"pong-making"}
//!
//! Exit 0 = op ok (run reports its own exit code in JSON), 1 = op refused
//! or failed, 2 = usage/input error.

use std::io::Read as _;
use std::path::PathBuf;
use std::process::ExitCode;

use alice_actions::edit;
use alice_actions::fsops;
use alice_actions::run;
use alice_actions::skills;

fn read_stdin_json<T: serde::de::DeserializeOwned>() -> Result<T, String> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| format!("read stdin: {e}"))?;
    let trimmed = buf.trim();
    if trimmed.is_empty() {
        return Err("empty stdin; expected a JSON object".into());
    }
    serde_json::from_str(trimmed).map_err(|e| format!("bad JSON input: {e}"))
}

fn print<T: serde::Serialize>(v: &T) -> Result<(), String> {
    println!(
        "{}",
        serde_json::to_string(v).map_err(|e| format!("encode output: {e}"))?
    );
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut root = PathBuf::from(".");
    let mut op: Option<String> = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--root" => {
                i += 1;
                match args.get(i) {
                    Some(v) => root = PathBuf::from(v),
                    None => {
                        eprintln!("alice-actions: --root needs a folder");
                        return ExitCode::from(2);
                    }
                }
            }
            "-h" | "--help" | "help" => {
                println!("alice-actions --root DIR <delete|move|mkdir|run|skills_list|skill_read|skill_match|skill_resource|receipts>");
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("alice-actions: unknown flag '{other}'");
                return ExitCode::from(2);
            }
            other => {
                if op.is_some() {
                    eprintln!("alice-actions: unexpected argument '{other}'");
                    return ExitCode::from(2);
                }
                op = Some(other.to_string());
            }
        }
        i += 1;
    }
    let op = match op {
        Some(o) => o,
        None => {
            eprintln!("alice-actions: no operation given (delete|move|mkdir|run|skills_list|skill_read|skill_match|skill_resource)");
            return ExitCode::from(2);
        }
    };

    let result: Result<(bool, Box<dyn FnOnce() -> Result<(), String>>), String> = (|| {
        Ok(match op.as_str() {
            "delete" => {
                let a: fsops::DeleteArgs = read_stdin_json()?;
                let r = fsops::delete(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "move" => {
                let a: fsops::MoveArgs = read_stdin_json()?;
                let r = fsops::move_path(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "mkdir" => {
                let a: fsops::MkdirArgs = read_stdin_json()?;
                let r = fsops::mkdir(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "run" => {
                let a: run::RunArgs = read_stdin_json()?;
                let r = run::run(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "skills_list" => {
                let list = skills::list_skills(&root);
                (true, Box::new(move || print(&list)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "skill_read" => {
                let a: skills::SkillReadArgs = read_stdin_json()?;
                let r = skills::read_skill(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "skill_match" => {
                let a: skills::SkillMatchArgs = read_stdin_json()?;
                let r = skills::match_skills(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "skill_resource" => {
                let a: skills::SkillResourceArgs = read_stdin_json()?;
                let r = skills::read_resource(&root, &a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "edit" => {
                let a: edit::EditArgs = read_stdin_json()?;
                let r = edit::apply_edit(&a);
                let ok = r.ok;
                (ok, Box::new(move || print(&r)) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            "receipts" => {
                let r = alice_actions::receipts::verify_chain();
                (true, Box::new(move || {
                    println!(r#"{{"ok":true,"valid_links":{}}}"#, r);
                    Ok(())
                }) as Box<dyn FnOnce() -> Result<(), String>>)
            }
            other => return Err(format!("unknown operation '{other}'")),
        })
    })();

    match result {
        Ok((ok, emit)) => match emit() {
            Ok(()) => {
                if ok {
                    ExitCode::SUCCESS
                } else {
                    ExitCode::from(1)
                }
            }
            Err(e) => {
                eprintln!("alice-actions: {e}");
                ExitCode::from(2)
            }
        },
        Err(e) => {
            eprintln!("alice-actions: {e}");
            ExitCode::from(2)
        }
    }
}
