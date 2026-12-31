// What the app hands to the Mac's own `open`.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** A line of this app's own, for Terminal by name: `open` alone gives such a file to whatever program you chose for its kind, often an editor. */
export const inTerminalArgs = (file) => ["-a", "Terminal", file];

// The kinds that open in a program that shows or edits them. Only these are opened. A list of the kinds that run,
// install or lead elsewhere would never be whole, so any other kind is shown in the Finder: scripts, installers, disk
// images, saved Terminal windows, web shortcuts, Office files with macros, and whatever nobody thought of.
const READS = new Set([
  "txt", "text", "md", "markdown", "mdx", "rtf", "pdf", "html", "htm", "csv", "tsv", "json", "jsonl", "xml", "yml", "yaml", "toml", "ini", "conf", "env", "lock", "log", "diff", "patch", "tex", "bib",
  "css", "scss", "sass", "less", "js", "mjs", "cjs", "jsx", "ts", "tsx", "vue", "svelte", "astro", "swift", "go", "rs", "c", "h", "cc", "cpp", "hpp", "m", "cs", "java", "kt", "dart", "lua", "r", "sql", "graphql", "prisma", "ipynb",
  "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "heic", "tif", "tiff", "bmp", "ico", "psd", "ai", "eps", "fig", "sketch", "indd", "blend", "glb", "gltf", "obj", "stl", "usdz",
  "mp4", "mov", "m4v", "webm", "mkv", "avi", "mp3", "wav", "m4a", "aac", "flac", "ogg", "aif", "aiff", "mid", "prproj", "aep", "drp",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "odt", "ods", "odp", "epub", "ics", "vcf", "zip", "srt", "vtt", "ttf", "otf", "woff", "woff2",
]);

/** Does the file itself name the program it opens with? Then its kind says nothing: words that open in Terminal are run. */
function namesItsProgram(file) {
  try {
    return execFileSync("/usr/bin/xattr", [file], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).includes("com.apple.LaunchServices.OpenWith");
  } catch {
    return false; // no such notes here
  }
}

/** Could opening this file run it? One that cannot be looked at counts as one that could. */
export function runs(file) {
  const kind = path.extname(file).slice(1).toLowerCase();
  try {
    // Without an ending (LICENSE, Makefile) it is words, unless it is marked as a program. A known kind may carry that
    // mark too: on many outside disks every file does.
    if (kind ? !READS.has(kind) : (fs.statSync(file).mode & 0o111) !== 0) return true;
  } catch {
    return true;
  }
  return namesItsProgram(file);
}
