import { useEffect, useRef, useState } from "react";
import { TalkingAvatar, type AvatarStatus } from "@interviewflowai/talking-avatar";
// Self-hosted copies shipped inside the package (female/male are Rocketbox, MIT).
import femaleUrl from "@interviewflowai/talking-avatar/avatars/female.glb?url";
import maleUrl from "@interviewflowai/talking-avatar/avatars/male.glb?url";
import modelUrl from "@interviewflowai/talking-avatar/viseme-model.bin?url";

const SAMPLE = "/sample.wav";

export default function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const avatarRef = useRef<TalkingAvatar | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState("loading avatar + model…");
  const [fps, setFps] = useState(0);
  const [mode, setMode] = useState<AvatarStatus>("listening");
  const [micOn, setMicOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!stageRef.current) return;
    const avatar = new TalkingAvatar({
      container: stageRef.current,
      avatarUrl: femaleUrl,
      modelUrl,
      onError: (e) => setStatus(`error: ${e.message}`),
    });
    avatarRef.current = avatar;
    avatar.ready.then(() => setStatus("ready — she is on screen")).catch((e) => setStatus(`load failed: ${e?.message ?? e}`));
    return () => { avatar.dispose(); avatarRef.current = null; };
  }, []);

  // Display fps meter (rAF cadence while the page is visible).
  useEffect(() => {
    let frames = 0, last = performance.now(), raf = 0;
    const tick = (t: number) => {
      frames++;
      if (t - last >= 1000) { setFps(Math.round((frames * 1000) / (t - last))); frames = 0; last = t; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const swap = async (url: string, label: string) => {
    setStatus(`loading ${label}…`);
    try { await avatarRef.current?.setAvatar(url); setStatus(`${label} on screen`); }
    catch (e) { setStatus(`swap failed: ${(e as Error)?.message ?? e}`); }
  };

  const speakSample = async () => {
    if (!avatarRef.current || speaking) return;
    setSpeaking(true); setStatus("speaking sample…");
    try { await avatarRef.current.speak(SAMPLE); setStatus("done — idle again"); }
    catch (e) { setStatus(`speak failed: ${(e as Error)?.message ?? e}`); }
    finally { setSpeaking(false); }
  };

  const speakFile = async (f: File | undefined) => {
    if (!f || !avatarRef.current || speaking) return;
    setSpeaking(true); setStatus(`speaking ${f.name}…`);
    try { await avatarRef.current.speak(f); setStatus("done — idle again"); }
    catch (e) { setStatus(`speak failed: ${(e as Error)?.message ?? e}`); }
    finally { setSpeaking(false); }
  };

  const toggleMic = async () => {
    const avatar = avatarRef.current;
    if (!avatar) return;
    if (micOn) {
      avatar.detachStream();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setMicOn(false); setStatus("mic detached");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      await avatar.attachStream(stream);
      setMicOn(true); setStatus("mic attached — talk, her mouth follows (mind feedback: lower your volume)");
    } catch (e) { setStatus(`mic failed: ${(e as Error)?.message ?? e}`); }
  };

  const setModeUI = (m: AvatarStatus) => { avatarRef.current?.setStatus(m); setMode(m); };

  return (
    <div style={{ minHeight: "100vh", background: "#060812", color: "#e8eefc", fontFamily: "system-ui, sans-serif", display: "flex", flexDirection: "column", alignItems: "center", padding: 24, gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Talking Avatar prototype <span style={{ opacity: 0.5, fontSize: 13 }}>(scratch — not in OpenLive yet)</span></h1>
      <div ref={stageRef} style={{ width: 720, height: 480, maxWidth: "92vw", borderRadius: 16, overflow: "hidden", background: "radial-gradient(ellipse at 50% 35%, #16203c 0%, #060812 75%)" }} />
      <div style={{ fontSize: 14, opacity: 0.85 }}>{status} · <b>{fps} fps</b></div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
        <button onClick={() => void speakSample()} disabled={speaking}>▶ Speak sample line</button>
        <button onClick={() => avatarRef.current?.stopSpeaking()} disabled={!speaking}>Stop</button>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <input type="file" accept="audio/*" style={{ display: "none" }} onChange={(e) => void speakFile(e.target.files?.[0])} />
          <span style={{ padding: "2px 10px", border: "1px solid #445", borderRadius: 6, cursor: "pointer" }}>Speak my audio file…</span>
        </label>
        <button onClick={() => void toggleMic()}>{micOn ? "Detach mic" : "Mic → her mouth"}</button>
        <button onClick={() => void swap(femaleUrl, "female")}>Female avatar</button>
        <button onClick={() => void swap(maleUrl, "male")}>Male avatar</button>
        <button onClick={() => setModeUI("listening")} style={{ fontWeight: mode === "listening" ? 700 : 400 }}>Listening pose</button>
        <button onClick={() => setModeUI("thinking")} style={{ fontWeight: mode === "thinking" ? 700 : 400 }}>Thinking pose</button>
      </div>
      <p style={{ fontSize: 12, opacity: 0.55, maxWidth: 720, textAlign: "center", margin: 0 }}>
        Package: @interviewflowai/talking-avatar 0.3.1 (MIT) · avatars + viseme model self-hosted from the npm package · sample voice rendered locally with macOS <code>say</code>.
      </p>
    </div>
  );
}
