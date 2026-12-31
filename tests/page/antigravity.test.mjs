// Antigravity as an agent: Google's command-line program "agy" answers here like the other agent programs.
// - While agy is not on this Mac, the agent's card in the Agents panel shows one step: its maker's own
//   installer, started with one click in a Terminal window. The card says so while it runs, and the agent is
//   ready by itself once the program is there.
// - An agent whose program has no installer this app knows keeps the plain words and "Check again".
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for the program and the app. Nothing is installed, and no Terminal window opens.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, root } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const LINE = "curl -fsSL https://antigravity.google/cli/install.sh | bash";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let s;
let later; // where the program will be once it is "installed"

/** A stand-in for agy: the stand-in agent program under that name. */
function agy(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, "server/tests/fake-agent.mjs")}"\n`, { mode: 0o755 });
}
function app(folder, name) {
  const contents = path.join(folder, `${name}.app`, "Contents");
  fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`);
}

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => {
      later = path.join(dir, "mac-home", "later", "agy");
      return [
        fakeAgent("helper", path.join(dir, "helper.jsonl")), // one agent that answers, so the page has a chat to open
        { ...fakeAgent("antigravity", path.join(dir, "antigravity.jsonl"), { models: "option" }), about: "Antigravity, on your Google sign-in.", command: later, args: ["acp"], signInCheck: { command: "echo signed-in", ok: "signed-in" } }, // the real one has a check too
        { ...fakeAgent("grok", path.join(dir, "grok.jsonl")), command: path.join(dir, "nowhere", "grok"), args: [] },
      ];
    },
    prepare: ({ apps }) => app(apps, "Antigravity"),
  });
});

after(async () => {
  await s?.stop();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(350);`).join(" ")} })(); "started"`;
const until = (what, ms = 8000) => `for (let from = Date.now(); Date.now() - from < ${ms} && !(${what}); ) await wait(100)`;
const openAgents = 'document.querySelector(".buddies-head").click()';
// One agent's card in the Agents panel: how it is, what it says is wrong, and the buttons under that.
const CARD = (name) =>
  `(() => { const card = [...document.querySelectorAll("#settings-sheet[open] #settings-content .agent-card")].find((node) => node.getClientRects().length && node.querySelector(".agent-name")?.firstChild?.textContent.trim() === ${JSON.stringify(name)}); if (!card) return null; const fix = card.querySelector(".fix"); return { state: card.querySelector(".agent-state")?.textContent.trim() || "", says: fix ? [...fix.childNodes].filter((node) => node.nodeType === 3 || !(node.classList?.contains("row") || node.tagName === "CODE")).map((node) => node.textContent).join(" ").replace(/\\s+/g, " ").trim() : "", buttons: fix ? [...fix.querySelectorAll("button")].map((button) => button.textContent.trim()) : [], line: fix?.querySelector("code")?.textContent || "" }; })()`;
const press = (name, words) => `[...document.querySelectorAll("#settings-sheet[open] #settings-content .agent-card")].find((node) => node.getClientRects().length && node.querySelector(".agent-name")?.firstChild?.textContent.trim() === ${JSON.stringify(name)})?.querySelectorAll("button").forEach((button) => { if (button.textContent.trim() === ${JSON.stringify(words)}) button.click(); })`;

test("an agent whose program is not on this Mac shows one step: its maker's own installer, started with one click", async () => {
  const script = path.join(s.home, "install-antigravity.command");
  const watching = watchPage(`${s.base}/#${await s.newRoom()}`, {
    dir: s.dir,
    open: 16000,
    read: `({ before: window.__before, other: window.__other, during: window.__during, after: ${CARD("Antigravity")} })`,
    first: steps(
      openAgents,
      until(`${CARD("Antigravity")}`),
      `window.__before = ${CARD("Antigravity")}; window.__other = ${CARD("Grok")}`,
      press("Antigravity", "Install it"),
      until(`(${CARD("Antigravity")})?.says.startsWith("Installing")`),
      `window.__during = ${CARD("Antigravity")}`,
      // The installer runs in its window (here: the check puts the program there once the window was started).
      until(`(${CARD("Antigravity")})?.state === "ready"`, 12000),
    ),
  });
  for (let tries = 0; tries < 300 && !fs.existsSync(script); tries++) await sleep(50);
  const started = fs.existsSync(script) ? fs.readFileSync(script, "utf8") : "";
  await sleep(900); // long enough for the page to show that it is installing
  agy(later);
  const seen = await watching;

  assert.deepEqual(seen.before, {
    state: "not installed",
    says: "Antigravity's command-line program is not on this Mac yet. One click: a Terminal window runs Google's own installer, and you can watch what it does.",
    buttons: ["Install it", "Copy the command", "Check again"],
    line: LINE,
  });
  assert.ok(started.split("\n").includes(LINE), "the click started the maker's own line in a file for the Terminal");
  assert.deepEqual(seen.during, { state: "not installed", says: "Installing: watch the Terminal window. This updates by itself.", buttons: ["Open it again", "Check again"], line: "" });
  assert.deepEqual(seen.after, { state: "ready", says: "", buttons: [], line: "" });
  // A program this app knows no installer for: the plain words, and nothing to click but "Check again".
  assert.equal(seen.other.state, "not installed");
  assert.deepEqual(seen.other.buttons, ["Check again"]);
  assert.match(seen.other.says, /Could not find the program/);
});
