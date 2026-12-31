// The app's old code name (crosstalk) lives on only where a Mac from before needs it: its data folder, its
// config file, its setting names, and what a window saved on that Mac. Everywhere else the code says
// abracadabra. This check holds the code to that.
// Why it matters beyond tidiness: a line that reads a setting under the old name would, in a check, miss the
// stand-in it was given (a private data folder, a stand-in Keychain) and reach for the real thing.
// It looks at the app's own folders only, never at a file someone keeps beside the code, and it names a place
// by file and line without repeating what stands there.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OLD = /crosstalk/i;

// Where the old name may stand. `true`: anywhere in that file. A list: only in lines that match one of these.
const MAY = {
  "server/setup.mjs": true, // the one place that takes the old names over
  "server/tests/setup.test.mjs": true, // and its check
  "server/tests/old-name.test.mjs": true, // this file
  "server/tests/launcher.test.mjs": [/doesNotMatch\(HELP, \/crosstalk/], // the help text never says it
  "scripts/move-picks.mjs": true, // a tool for a Mac from before: it moves picks out of the old config file
  "scripts/uninstall-mac.sh": [/^# .*~\/\.crosstalk/],
  // What a window saved before the rename is read, never written, under the old name.
  "web/app.js": [/^const PREFS_BEFORE = "crosstalk\.prefs";/, /^const boardLayoutKeyBefore = .*`crosstalk\.board\.v2\./],
  "web/index.html": [/^\s*\/\/ \("crosstalk\.prefs": what a window saved/, /localStorage\.getItem\("crosstalk\.prefs"\) \|\| "\{\}"\);$/],
  "tests/page/calm-sky.test.mjs": [/old code name \(crosstalk\)/, /localStorage\.setItem\("crosstalk\.prefs", /], // the check of that: it plays an older window
  "tests/page/board-layout.test.mjs": [/^const OLD = \(at\) => `crosstalk\.board\.v2\./], // the same for where the pictures lie on a board
  "docs/config.md": [/~\/\.crosstalk|crosstalk\.config\.json|`CROSSTALK_/],
  "docs/install.md": [/~\/\.crosstalk/],
  "docs/faq.md": [/~\/\.crosstalk/],
  "SECURITY.md": [/~\/\.crosstalk|crosstalk\.config\.json/],
  "ARCHITECTURE.md": [/^\| crosstalk \|/],
};
// The files that may name a setting the old way (CROSSTALK_…) in code: the takeover, its check, this check,
// and the tool for a Mac from before.
const MAY_NAME_SETTINGS = new Set(["server/setup.mjs", "server/tests/setup.test.mjs", "server/tests/old-name.test.mjs", "scripts/move-picks.mjs"]);

// A copy that still carries parts on their way out (an old page, tools of its owner) may list them in a file
// of its own: a path or a folder ("web/old/") a line, or "path ~ pattern" for single lines.
const alsoFile = path.join(root, "scripts/private/old-name-also.txt");
const also = fs.existsSync(alsoFile)
  ? fs
      .readFileSync(alsoFile, "utf8")
      .split("\n")
      .map((line) => line.replace(/\s+#.*$/, "").trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const [where, pattern] = line.split(/\s+~\s+/);
        return { where, pattern: pattern ? new RegExp(pattern) : null };
      })
  : [];

// The app's own folders, and the files that lie at the top of the code folder under these names. Nothing else
// is opened: a notes file, a tool's settings or a data folder someone keeps beside the code is not the app's.
const FOLDERS = ["server", "web", "bin", "mac", "scripts", "tests", "docs", ".github"];
const AT_THE_TOP = /^(README|SECURITY|CONTRIBUTING|ARCHITECTURE|AGENTS|TRADEMARK)\.md$|^package\.json$|\.command$/;
const TEXT = /\.(mjs|cjs|js|py|md|sh|html|swift|command|yml|yaml|json|css|txt|plist)$/;
const CODE = /\.(mjs|cjs|js|py|html|sh|command|swift)$/;
function under(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((one) => {
    if (one.name.startsWith(".")) return []; // hidden: not code of the app
    const file = `${dir}/${one.name}`;
    if (one.isDirectory()) return one.name === "node_modules" ? [] : under(file);
    return one.isFile() ? [file] : [];
  });
}
function files() {
  const top = fs.readdirSync(root, { withFileTypes: true }).filter((one) => one.isFile() && AT_THE_TOP.test(one.name)).map((one) => one.name);
  return [...top, ...FOLDERS.filter((dir) => fs.existsSync(path.join(root, dir))).flatMap(under)];
}

/** May this line of this file say the old name? */
function allowed(file, line) {
  const rule = MAY[file];
  if (rule === true || (Array.isArray(rule) && rule.some((shape) => shape.test(line)))) return true;
  return also.some(({ where, pattern }) => (where.endsWith("/") ? file.startsWith(where) : file === where) && (!pattern || pattern.test(line)));
}
const lines = (file) => fs.readFileSync(path.join(root, file), "utf8").split("\n");

test("the old code name stands only where a Mac from before needs it", () => {
  const found = [];
  for (const file of files()) {
    if (file.split("/").some((part) => OLD.test(part)) && !allowed(file, path.basename(file))) found.push(`${file}: in the name of the file or of a folder`);
    if (!TEXT.test(file)) continue;
    lines(file).forEach((line, at) => {
      if (OLD.test(line) && !allowed(file, line)) found.push(`${file}:${at + 1}`);
    });
  }
  assert.deepEqual(found, [], "say abracadabra at these places, or (for a Mac from before) take the old name over in server/setup.mjs");
});

test("no code names a setting the old way, outside the one place that takes old names over", () => {
  // Naming it is the dangerous part, however it is written (read, set, handed on): a check that sets a
  // stand-in under one name while the code reads the other falls through to the real thing.
  const found = [];
  for (const file of files()) {
    if (!CODE.test(file) || MAY_NAME_SETTINGS.has(file)) continue;
    lines(file).forEach((line, at) => {
      if (/CROSSTALK_/.test(line)) found.push(`${file}:${at + 1}`);
    });
  }
  assert.deepEqual(found, []);
});
