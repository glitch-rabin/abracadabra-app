// The Memory settings sheet: search across projects and choose shared folders.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server with stand-in notes (never your own).
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
let room;
const SHOP = "claude:-Users-test-Documents-Shop";

function note(folder, name, description, type, text) {
  const dir = path.join(s.userHome, ".claude/projects", folder, "memory");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\nmetadata:\n  type: ${type}\n---\n\n${text}\n`);
}

before(async () => {
  needsTheTool();
  s = await startServer();
  room = await s.newRoom();
  note("-Users-test-Documents-Shop", "user-short-answers", "Wants short answers with headers", "user", "Keep every reply short and structured.");
  note("-Users-test-Documents-Shop", "shop-launch", "The shop opens on 3 March", "project", "The launch date moved twice. It is now 3 March.");
  note("-Users-test-Documents-Shop", "payment-provider", "Where the payment settings are", "reference", "The payment dashboard is at pay.example.com.");
  note("-Users-test-Documents-Blog", "blog-voice", "How the blog should sound", "feedback", "Plain words. No fluff.");
});

after(async () => {
  await s?.stop();
});

/** Start from a known state: these folders shared, and only these notes saved here. */
async function given({ on = [], here = [] } = {}) {
  const now = (await s.get("/api/memory")).body;
  for (const source of now.sources) if (source.on !== on.includes(source.id)) await s.post("/api/memory/source", { id: source.id, on: on.includes(source.id) });
  for (const item of (await s.get("/api/memory/notes")).body.notes.filter((item) => item.own)) await s.post("/api/memory/remove", { id: item.id });
  for (const item of here) await s.post("/api/memory/save", item);
}

/** Things done in the page one after the other, each a moment after the one before. The last line is what the page hands back. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(450);`).join(" ")} })(); "started"`;
const PANEL = `{
  door: document.querySelector("#memory-open").getAttribute("aria-label"),
  title: document.querySelector("#settings-content h2")?.textContent,
  sources: [...document.querySelectorAll(".mem-source")].map((row) => ({ name: row.querySelector("b").textContent, count: row.querySelector(".mem-count").textContent, button: row.querySelector(".act")?.textContent || "", on: row.querySelector(".act")?.getAttribute("aria-pressed") || "" })),
  tips: [...document.querySelectorAll(".mem-source")].map((row) => row.title),
  rowText: document.querySelector(".mem-source:nth-child(2)")?.innerText.replace(/\\s+/g, " ").trim() || "",
  more: document.querySelector(".mem-all")?.textContent || "",
  cut: document.querySelector(".mem-more")?.textContent || "",
  order: [...document.querySelectorAll("#settings-content h3, #settings-content .mem-privacy, #memory-sources")].map((node) => node.id || node.className || node.textContent),
  notes: [...document.querySelectorAll(".mem-note")].map((row) => row.querySelector("b").textContent),
  scopes: [...document.querySelectorAll(".mem-note small")].map((node) => node.textContent),
  empty: document.querySelector(".mem-empty")?.textContent || "",
  shown: document.querySelector(".mem-text")?.textContent || "",
  remove: Boolean(document.querySelector(".mem-remove")),
}`;
const open = (flow, { size, wait = 2600 } = {}) => watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read: PANEL, dir: s.dir, size });

test("the list has a way into the shared memory; the panel shows your tools' folders, with nothing shared at first", async () => {
  await given();
  const page = await open(steps('document.querySelector("#memory-open").click()'));
  assert.equal(page.door, "Shared memory 0 notes");
  assert.equal(page.title, "Shared memory");
  assert.deepEqual(page.sources, [
    { name: "Saved here", count: "0 notes", button: "", on: "" },
    { name: "Claude Code: Shop", count: "3 notes", button: "Share", on: "false" },
    { name: "Claude Code: Blog", count: "1 note", button: "Share", on: "false" },
  ]);
  assert.deepEqual(page.notes, []);
  assert.equal(page.empty, "Nothing is shared yet. Switch a folder on above, or ask an agent to remember something.");
  // A row stays short: the name, the count and the switch. Where the folder is on the Mac is in the row's tooltip.
  assert.equal(page.rowText, "Claude Code: Shop 3 notes Share");
  assert.match(page.tips[1], /\.claude\/projects\/-Users-test-Documents-Shop\/memory$/);
  assert.deepEqual(page.order, ["Where it comes from", "help mem-privacy", "memory-sources", "Notes"], "what leaves the Mac is said before the switches, not after them");
});

test("switching a folder on shares its notes: the count goes up and the notes are listed", async () => {
  await given();
  const page = await open(steps('document.querySelector("#memory-open").click()', `document.querySelector('.mem-source[data-id="${SHOP}"] .act').click()`));
  assert.equal(page.door, "Shared memory 3 notes");
  assert.deepEqual(page.sources[1], { name: "Claude Code: Shop", count: "3 notes", button: "Sharing", on: "true" });
  assert.deepEqual(page.notes, ["Payment provider", "Shop launch", "User short answers"], "a note is listed by its name in plain words, not with dashes");
  assert.equal(page.empty, "");
  assert.equal((await s.get("/api/memory")).body.sources.find((source) => source.id === SHOP).on, true, "the server knows");
});

test("switching it off again takes its notes out", async () => {
  await given({ on: [SHOP] });
  const page = await open(steps('document.querySelector("#memory-open").click()', `document.querySelector('.mem-source[data-id="${SHOP}"] .act').click()`));
  assert.equal(page.door, "Shared memory 0 notes");
  assert.equal(page.sources[1].button, "Share");
  assert.deepEqual(page.notes, []);
});

test("typing in the find box narrows the list, and a click on a note shows its text", async () => {
  await given({ on: [SHOP] });
  const page = await open(
    steps(
      'document.querySelector("#memory-open").click()',
      'const find = document.querySelector("#memory-find"); find.value = "launch date"; find.dispatchEvent(new Event("input", { bubbles: true }))',
      'document.querySelector(".mem-note").click()',
    ),
  );
  assert.deepEqual(page.notes, ["Shop launch"]);
  assert.equal(page.shown, "The launch date moved twice. It is now 3 March.");
  assert.equal(page.remove, false, "a note that belongs to one of your tools cannot be removed here");
});

test("a note that was saved here can be removed in the panel", async () => {
  await given({ here: [{ title: "Invoices go out on Fridays", text: "Every Friday morning.", kind: "user" }] });
  const before = await open(steps('document.querySelector("#memory-open").click()', 'document.querySelector(".mem-note").click()'));
  assert.deepEqual(before.notes, ["Invoices go out on Fridays"], "a note saved here is listed by the title it was given");
  assert.equal(before.shown, "Every Friday morning.");
  assert.equal(before.remove, true);
  const after = await open(steps('document.querySelector("#memory-open").click()', 'document.querySelector(".mem-note").click()', 'document.querySelector(".mem-remove").click()'));
  assert.deepEqual(after.notes, []);
  assert.equal(after.door, "Shared memory 0 notes");
  assert.ok(!fs.existsSync(path.join(s.home, "memory/invoices-go-out-on-fridays.md")), "the file is gone");
});

test("a note that is saved while the panel is open shows up by itself", async () => {
  await given();
  const page = open(steps('document.querySelector("#memory-open").click()'), { wait: 4500 });
  await new Promise((done) => setTimeout(done, 3500));
  await s.post("/api/memory/save", { title: "Standups are at ten", text: "Every weekday at 10:00.", kind: "project" });
  const seen = await page;
  assert.deepEqual(seen.notes, ["Standups are at ten"]);
  assert.equal(seen.door, "Shared memory 1 note");
});

test("with many folders the five biggest show first, a shared one always shows, and one click shows the rest", async () => {
  const many = await startServer();
  try {
    const sizes = { Alpha: 9, Bravo: 8, Charlie: 7, Delta: 6, Echo: 5, Foxtrot: 4, Golf: 3, Hotel: 2 };
    for (const [name, count] of Object.entries(sizes)) {
      const dir = path.join(many.userHome, ".claude/projects", `-Users-test-Documents-${name}`, "memory");
      fs.mkdirSync(dir, { recursive: true });
      for (let n = 0; n < count; n++) fs.writeFileSync(path.join(dir, `note-${n}.md`), `---\nname: note-${n}\ndescription: "Note ${n} of ${name}"\nmetadata:\n  type: project\n---\n\nText.\n`);
    }
    await many.post("/api/memory/source", { id: "claude:-Users-test-Documents-Golf", on: true });
    const names = (page) => page.sources.map((source) => source.name.replace("Claude Code: ", ""));
    const first = await watchPage(`${many.base}/#${many.room}`, { first: steps('document.querySelector("#memory-open").click()'), open: 1500, read: PANEL, dir: many.dir });
    assert.deepEqual(names(first), ["Saved here", "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Golf"]);
    assert.equal(first.more, "Show all 8 folders");
    const all = await watchPage(`${many.base}/#${many.room}`, { first: steps('document.querySelector("#memory-open").click()', 'document.querySelector(".mem-all").click()'), open: 2000, read: PANEL, dir: many.dir });
    assert.deepEqual(names(all), ["Saved here", "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"]);
    assert.equal(all.more, "", "the button is gone once everything shows");
    // Switching a row does not move it or hide it: the next click must not land on another folder.
    const toggled = await watchPage(`${many.base}/#${many.room}`, {
      first: steps('document.querySelector("#memory-open").click()', `document.querySelector('.mem-source[data-id="claude:-Users-test-Documents-Golf"] .act').click()`, `document.querySelector('.mem-source[data-id="claude:-Users-test-Documents-Bravo"] .act').click()`),
      open: 2400,
      read: PANEL,
      dir: many.dir,
    });
    assert.deepEqual(names(toggled), ["Saved here", "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Golf"], "the rows stay where they were");
    assert.deepEqual(toggled.sources.filter((source) => source.on === "true").map((source) => source.name), ["Claude Code: Bravo"]);
  } finally {
    await many.stop();
  }
});

test("a long list shows its first 60 notes and says how to get at the rest", async () => {
  const long = await startServer();
  try {
    const dir = path.join(long.userHome, ".claude/projects/-Users-test-Documents-Big/memory");
    fs.mkdirSync(dir, { recursive: true });
    for (let n = 0; n < 70; n++) fs.writeFileSync(path.join(dir, `note-${String(n).padStart(2, "0")}.md`), `---\nname: note-${String(n).padStart(2, "0")}\ndescription: "Note ${n}"\nmetadata:\n  type: project\n---\n\nText ${n}.\n`);
    await long.post("/api/memory/source", { id: "claude:-Users-test-Documents-Big", on: true });
    const page = await watchPage(`${long.base}/#${long.room}`, { first: steps('document.querySelector("#memory-open").click()'), open: 1800, read: PANEL, dir: long.dir });
    assert.equal(page.notes.length, 60);
    assert.equal(page.cut, "These are the first 60 of 70 notes. Type in the box above to find one.");
    const found = await watchPage(`${long.base}/#${long.room}`, {
      first: steps('document.querySelector("#memory-open").click()', 'const find = document.querySelector("#memory-find"); find.value = "note 65"; find.dispatchEvent(new Event("input", { bubbles: true }))'),
      open: 2200,
      read: PANEL,
      dir: long.dir,
    });
    assert.equal(found.notes[0], "Note 65", "a note past the first 60 is found by typing");
    assert.equal(found.cut, "");
  } finally {
    await long.stop();
  }
});

test("in a small window the panel still fits: nothing sticks out to the side", async () => {
  await given({ on: [SHOP] });
  const fits = await watchPage(`${s.base}/#${room}`, {
    first: steps('document.querySelector("#memory-open").click()', 'document.querySelector(".mem-note").click()'),
    open: 2000,
    size: "700x700",
    dir: s.dir,
    read: `(() => {
      const panel = document.querySelector("#settings-content").getBoundingClientRect();
      const sticking = [...document.querySelectorAll("#settings-content *")].filter((node) => { const box = node.getBoundingClientRect(); return box.width && (box.right > panel.right + 1 || box.left < panel.left - 1); }).map((node) => node.className || node.tagName);
      return { shown: document.querySelector("#settings-sheet").open, width: Math.round(panel.width), sticking, notes: document.querySelectorAll(".mem-note").length };
    })()`,
  });
  assert.equal(fits.shown, true);
  assert.equal(fits.notes, 3);
  assert.deepEqual(fits.sticking, []);
  assert.ok(fits.width >= 300, `the panel is wide enough to read (${fits.width} wide)`);
});

test("saved memories identify the project, Chief of Staff or all projects", async () => {
  await given({ here: [{ title: "Shared preference", text: "Short replies", kind: "user" }] });
  const project = (await s.post("/api/projects", { name: "Fieldwork" })).body;
  for (const [name, owner] of [["client", project.id], ["digest", "@chief"]]) {
    fs.writeFileSync(path.join(s.home, "memory", `${name}.md`), `---\nby: Codex\nabra_project: "${owner}"\n---\n${name}`);
  }
  const page = await open(steps('document.querySelector("#memory-open").click()'));
  assert.deepEqual(page.scopes.sort(), ["About you · All projects", "Note · Chief of Staff only", "Note · Fieldwork"]);
});
