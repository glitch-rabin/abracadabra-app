// Which version of the page's files the server has.
//
// A page that is open keeps the files it was loaded with. When the app is updated under it, the page has to be
// loaded again to be the new one: until now that was yours to remember (⌘R). So the server says which version
// of the page's files it has, and an open page that hears of another one than its own offers to load it.
//
// The version is a short mark made of every file's name, size and the moment it was written last: it changes
// when a file of the page is written again, added or taken away, and stays the same otherwise. Files whose
// name starts with a dot are not the page's (the Finder keeps one in every folder it showed): they are passed
// over, as are folders with such a name.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

/** The version of the files in `dir`, as twelve letters. */
export function pageVersion(dir) {
  const lines = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) {
        const { size, mtimeMs } = fs.statSync(file);
        lines.push(`${path.relative(dir, file)}:${size}:${Math.round(mtimeMs)}`);
      }
    }
  };
  walk(dir);
  return createHash("sha1").update(lines.sort().join("\n")).digest("hex").slice(0, 12);
}

/**
 * Watch the files in `dir`: `changed(version)` is told once when they have changed, with the new version. An
 * update writes several files in one go: the watch waits `waitMs` for the writing to settle.
 * Gives { version(), current(), stop() }: `version()` is the last version the watch knows; `current()` looks at
 * the files itself, and tells of a change the watch was not told of.
 */
export function watchPage(dir, changed, { waitMs = 300 } = {}) {
  let last = pageVersion(dir);
  let timer = null;
  const current = () => {
    let now = last;
    try {
      now = pageVersion(dir);
    } catch {
      // a file went away while the folder was read: the next look tells
    }
    if (now !== last) {
      last = now;
      changed(now);
    }
    return last;
  };
  let watcher = null;
  try {
    watcher = fs.watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(current, waitMs);
    });
    watcher.on("error", () => {});
  } catch {
    // no watch on this Mac's folder: a page that asks still learns of a change, through current()
  }
  return {
    version: () => last,
    current,
    stop: () => {
      clearTimeout(timer);
      watcher?.close();
      watcher = null;
    },
  };
}
