// Phase-0 concurrency probe: measures per-turn TTFT + total on the live
// website agent (port 47912), solo vs concurrent. Usage:
//   OPENLIVE_AGENT_SECRET=... pnpm exec tsx tools/probe-concurrency.mts [clients] [turns]
// Uses throwaway anon owner ids (pruned by retention); short replies only.
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

const AGENT = process.env.AGENT_PORT ? `ws://127.0.0.1:${process.env.AGENT_PORT}` : "ws://127.0.0.1:47912";
const SECRET = process.env.OPENLIVE_AGENT_SECRET ?? "";
const N_CLIENTS = Number(process.argv[2] ?? "1");
const N_TURNS = Number(process.argv[3] ?? "3");
const PROMPT = "Reply with exactly the word READY and nothing else.";

interface TurnStat { ttftMs: number; totalMs: number; }

function runClient(owner: string, turns: number): Promise<TurnStat[]> {
  return new Promise((resolve, reject) => {
    const chatId = randomUUID();
    const ws = new WebSocket(`${AGENT}/live?chat=${chatId}`, {
      headers: {
        ...(SECRET ? { "x-openlive-secret": SECRET } : {}),
        "x-openlive-owner": owner,
        "x-openlive-kind": "anon",
      },
    });
    const stats: TurnStat[] = [];
    let turn = 0;
    let tSend = 0;
    let tFirst = 0;
    let settled = false;
    const fail = (e: unknown) => { if (!settled) { settled = true; reject(e); } try { ws.close(); } catch { /* */ } };
    const timer = setTimeout(() => fail(new Error("probe turn timeout")), 120_000);
    const sendTurn = () => {
      tSend = Date.now();
      tFirst = 0;
      ws.send(JSON.stringify({ t: "user_text", text: PROMPT, turn: turn + 1 }));
    };
    ws.on("open", () => {
      ws.send(JSON.stringify({ t: "bind", agentId: null, cwd: "" }));
      setTimeout(sendTurn, 500);
    });
    ws.on("message", (raw: Buffer) => {
      let m: any;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t !== "sse" || !m.event) return;
      const e = m.event;
      if (e.type === "text_delta" && !tFirst) tFirst = Date.now();
      if (e.type === "done" || (e.type === "error")) {
        const now = Date.now();
        stats.push({ ttftMs: tFirst ? tFirst - tSend : -1, totalMs: now - tSend });
        turn++;
        if (turn >= turns) {
          clearTimeout(timer);
          if (!settled) { settled = true; resolve(stats); }
          ws.close();
        } else {
          setTimeout(sendTurn, 1000);
        }
      }
      // tool calls / asks: answer deny so nothing blocks; not expected here
      if (e.type === "tool_call" || e.type === "permission") { try { ws.send(JSON.stringify({ t: "permission_response", reqId: e.id ?? e.reqId ?? "", optionId: "deny" })); } catch { /* */ } }
    });
    ws.on("error", fail);
    ws.on("close", () => { if (!settled && stats.length < turns) fail(new Error(`socket closed after ${stats.length}/${turns} turns`)); });
  });
}

const pct = (a: number[], p: number) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

async function phase(n: number, label: string) {
  console.log(`--- ${label}: ${n} client(s) x ${N_TURNS} turns ---`);
  const all = await Promise.all(Array.from({ length: n }, (_, i) => runClient(`anon-probe-${Date.now()}-${i}`, N_TURNS)));
  const flat = all.flat();
  // Drop each client's first turn (model load / cold prompt cache).
  const warmed = all.flatMap((stats) => stats.slice(1));
  const ttft = warmed.map((s) => s.ttftMs).filter((v) => v >= 0);
  const total = warmed.map((s) => s.totalMs);
  console.log(`warmed turns: ${warmed.length}, ttft p50=${pct(ttft, 50)}ms p95=${pct(ttft, 95)}ms, total p50=${pct(total, 50)}ms p95=${pct(total, 95)}ms`);
  console.log(`raw totals: [${total.join(", ")}]`);
  return { ttft, total };
}

const solo = await phase(1, "solo");
await new Promise((r) => setTimeout(r, 3000));
const loaded = await phase(N_CLIENTS, "concurrent");
const med = (a: number[]) => pct(a, 50);
console.log(`RESULT medians — solo total ${med(solo.total)}ms vs concurrent(${N_CLIENTS}) total ${med(loaded.total)}ms; solo ttft ${med(solo.ttft)}ms vs concurrent ttft ${med(loaded.ttft)}ms`);
process.exit(0);
