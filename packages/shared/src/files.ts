// Where a stored file sits, for the file browser. Pure string work with both
// separators, so the web app and the agent agree on a Mac and on Windows.

/** The folder a stored file sits in, relative to its owner's folder, with "/"
 *  between parts. Empty at the root, and empty for anything that would point
 *  outside (a damaged row with ".." in it is never shown as a way up). */
export function folderOf(ownerDir: string, filePath: string): string {
  const norm = (p: string): string => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const root = norm(ownerDir);
  const file = norm(filePath);
  if (!root || !file.startsWith(`${root}/`)) return "";
  const parts = file.slice(root.length + 1).split("/");
  parts.pop(); // the file itself
  if (parts.some((p) => !p || p === "." || p === "..")) return "";
  return parts.join("/");
}
