// Inline reasoning filter: some local model templates emit their thinking
// inside ordinary content as ` thinking…</think>`, so it would otherwise be
// spoken aloud. This keeps that text out of the speech stream, across
// arbitrary chunk boundaries, while passing everything else through.
//
// Strategy: buffer, drop every COMPLETE block, and hold only from an
// unclosed open tag (or a trailing fragment that could become one).
// Pure and stateful: `push(chunk)` returns speakable text, `flush()` the tail.

const OPEN_RE = /<think>/gi;
const CLOSE_RE = /<\/think>/gi;
/** A trailing fragment that could still grow into " think>" or "</think>". */
const PARTIAL_TAIL_RE = /<(?:\/?(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?)?$/i;

export class InlineThinkFilter {
  private buf = "";
  private lastOut = "";

  push(chunk: string): string {
    if (!chunk) return "";
    this.buf += chunk;
    // Complete blocks (possibly several, possibly nested by accident).
    this.buf = this.buf.replace(/<think>[\s\S]*?<\/think>/gi, " ");

    // Unclosed open tag: everything after it is reasoning so far. Speak the
    // part before it and hold the rest until the close arrives.
    const lower = this.buf.toLowerCase();
    const open = lower.lastIndexOf("<think>");
    if (open >= 0) {
      const speakable = this.buf.slice(0, open);
      this.buf = this.buf.slice(open);
      return this.emit(speakable);
    }

    // No open tag: hold back only a trailing partial tag.
    const partial = this.buf.match(PARTIAL_TAIL_RE);
    if (partial && partial.index !== undefined) {
      const speakable = this.buf.slice(0, partial.index);
      this.buf = this.buf.slice(partial.index);
      return this.emit(speakable);
    }
    const speakable = this.buf;
    this.buf = "";
    return this.emit(speakable);
  }

  /** End of stream: speak the tail unless it was cut off inside reasoning. */
  flush(): string {
    const tail = this.buf;
    this.buf = "";
    if (/<think/i.test(tail)) return "";
    return this.emit(tail.replace(/<\/think>/gi, "").replace(PARTIAL_TAIL_RE, "")).replace(/\s+$/, "");
  }

  /** Collapse gaps left by dropped blocks, across chunk boundaries too. */
  private emit(s: string): string {
    let out = s.replace(/[ \t]{2,}/g, " ");
    if (/[ \t]$/.test(this.lastOut)) out = out.replace(/^[ \t]+/, "");
    if (out) this.lastOut = out;
    return out;
  }
}
