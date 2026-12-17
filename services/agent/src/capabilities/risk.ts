// What cannot be taken back, in the terms a person would use. Flow asks once
// for permission to act on the machine; this is the narrower question about a
// particular act, so it names the act and not the tool.
//
// It is a floor, not a classifier: a command it misses is still the model's
// job to think about, and it never blocks anything by itself. The patterns are
// deliberately the ones that destroy data or stop the machine, not everything
// that changes a file (Flow's writes and edits are kept and can be undone).

const IRREVERSIBLE: { re: RegExp; what: string }[] = [
  { re: /\brm\s+(?:-\S*\s+)*-\S*[rRf]|\brm\s+--(recursive|force)\b/, what: "delete files for good" },
  { re: /\b(mkfs|wipefs)\b|\bdiskutil\s+erase|\bdd\s+if=|\bformat\s+[a-z]:/i, what: "wipe a disk" },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/, what: "stop the machine" },
  { re: /\bgit\s+(push\b[^\n]*--(force|delete)|reset\s+--hard|clean\s+-\S*[fd])/, what: "rewrite or discard git history" },
  { re: /\b(drop|truncate)\s+(table|database|schema|index)\b/i, what: "drop a database object" },
  { re: /\b(del|rmdir)\s+\/[sq]\b/i, what: "delete files for good" },
  { re: />\s*\/dev\/(sd|disk|nvme|hd)/, what: "overwrite a disk" },
  { re: /\bkillall\b|\bpkill\s+-9\b/, what: "kill running programs" },
];

/** The named risk in a shell command, or null. */
export function irreversibleShell(command: string): string | null {
  const line = String(command ?? "");
  for (const { re, what } of IRREVERSIBLE) if (re.test(line)) return `${what} by running: ${line.trim().slice(0, 120)}`;
  return null;
}
