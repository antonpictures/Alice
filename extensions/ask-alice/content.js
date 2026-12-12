// Injected on demand (scripting.executeScript) for "Select from screen":
// drag a rectangle, we hand back its CSS-pixel box; Esc cancels. No handlers
// are left behind after it resolves.
(() => {
  if (window.__askAliceSelecting) return Promise.resolve(null);
  window.__askAliceSelecting = true;
  return new Promise((resolve) => {
    const veil = document.createElement("div");
    veil.style.cssText =
      "position:fixed;inset:0;z-index:2147483646;background:rgba(10,14,24,.45);cursor:crosshair";
    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;border:2px solid #5b9dff;background:rgba(91,157,255,.18);z-index:2147483647;display:none;pointer-events:none;border-radius:4px";
    document.documentElement.appendChild(veil);
    document.documentElement.appendChild(box);
    let start = null;

    const cleanup = (rect) => {
      window.__askAliceSelecting = false;
      veil.remove();
      box.remove();
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("keydown", key, true);
      resolve(rect);
    };
    const down = (e) => {
      start = { x: e.clientX, y: e.clientY };
      box.style.display = "block";
      box.style.left = `${e.clientX}px`;
      box.style.top = `${e.clientY}px`;
      box.style.width = "0px";
      box.style.height = "0px";
    };
    const move = (e) => {
      if (!start) return;
      box.style.left = `${Math.min(start.x, e.clientX)}px`;
      box.style.top = `${Math.min(start.y, e.clientY)}px`;
      box.style.width = `${Math.abs(e.clientX - start.x)}px`;
      box.style.height = `${Math.abs(e.clientY - start.y)}px`;
    };
    const up = (e) => {
      if (!start) return;
      const rect = {
        x: Math.min(start.x, e.clientX),
        y: Math.min(start.y, e.clientY),
        w: Math.abs(e.clientX - start.x),
        h: Math.abs(e.clientY - start.y),
        dpr: window.devicePixelRatio || 1,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
      cleanup(rect.w >= 8 && rect.h >= 8 ? rect : null);
    };
    const key = (e) => {
      if (e.key === "Escape") cleanup(null);
    };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("keydown", key, true);
  });
})();
