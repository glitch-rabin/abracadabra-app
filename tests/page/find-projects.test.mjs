// Find my projects, in the page: the folders on this Mac that look like projects, added in one go.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server that looks in a stand-in home folder (never your own).
// Run with: npm run test:page
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const DAY = 24 * 60 * 60 * 1000;
let s;
let room;
let docs;

/** Make a folder with these files in it ("name/" makes a folder), last changed `daysAgo` days ago. */
function folder(where, files, daysAgo) {
  fs.mkdirSync(where, { recursive: true });
  const when = new Date(Date.now() - daysAgo * DAY);
  for (const name of files) {
    if (name.endsWith("/")) {
      fs.mkdirSync(path.join(where, name), { recursive: true });
      fs.utimesSync(path.join(where, name), when, when);
    } else fs.writeFileSync(path.join(where, name), "x");
  }
  fs.utimesSync(where, when, when);
}

before(() => needsTheTool());

// Every check gets its own server and its own stand-in home, so adding projects in one check changes nothing in the next.
beforeEach(async () => {
  await s?.stop();
  s = await startServer();
  room = s.room;
  docs = path.join(s.userHome, "Documents");
  folder(path.join(docs, "shop"), [".git/", "package.json"], 2);
  folder(path.join(docs, "blog"), ["CLAUDE.md"], 10);
  folder(path.join(docs, "old-site"), [".git/"], 40);
  folder(path.join(docs, "Work Space "), ["AGENTS.md"], 5);
  folder(path.join(docs, "shop-try"), ["package.json"], 1);
  fs.writeFileSync(path.join(docs, "shop-try/.git"), "gitdir: ../shop/.git/worktrees/shop-try");
  folder(path.join(docs, "shop-try"), [], 1);
  folder(path.join(s.userHome, "Desktop/game"), ["Cargo.toml"], 3);
});

after(async () => {
  await s?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(450);`).join(" ")} })(); "started"`;
const OPEN = 'document.querySelector("#find-open").click()';
const tick = (name) => `[...document.querySelectorAll(".find-row")].find((row) => row.querySelector("b").textContent === ${JSON.stringify(name)}).querySelector("input").click()`;
const PANEL = `{
  door: document.querySelector("#find-open")?.textContent.trim(),
  title: document.querySelector("#panel h2")?.textContent,
  rows: [...document.querySelectorAll(".find-row")].map((row) => ({
    name: row.querySelector("b").textContent,
    where: row.querySelector(".find-where").textContent,
    why: row.querySelector(".find-why").textContent,
    ticked: row.querySelector("input") ? row.querySelector("input").checked : null,
  })),
  places: [...document.querySelectorAll(".find-place")].map((chip) => chip.textContent.trim() + ":" + chip.getAttribute("aria-pressed")),
  add: document.querySelector("#find-add")?.textContent.trim(),
  addOff: document.querySelector("#find-add")?.disabled,
  copies: document.querySelector("#find-copies")?.textContent.trim() || "",
  note: document.querySelector(".find-note")?.textContent.trim() || "",
  tree: [...document.querySelectorAll("#tree .proj-name span")].map((name) => name.textContent),
}`;
const look = (flow, { size, wait = 2600 } = {}) => watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read: PANEL, dir: s.dir, size });

test("the list has a way to find your projects; the panel lists the folders that look like projects, newest first, with the recent ones ticked", async () => {
  const page = await look(steps(OPEN));
  assert.equal(page.door, "Find my projects");
  assert.equal(page.title, "Find my projects");
  assert.deepEqual(page.rows, [
    { name: "shop", where: "~/Documents/shop", why: "Git · Node · changed 2 days ago", ticked: true },
    { name: "Work Space ", where: "~/Documents/Work Space · the name ends with a space", why: "Notes for agents · changed 5 days ago", ticked: true },
    { name: "blog", where: "~/Documents/blog", why: "Notes for agents · changed 10 days ago", ticked: true },
    { name: "old-site", where: "~/Documents/old-site", why: "Git · changed 6 weeks ago", ticked: false },
  ]);
  assert.deepEqual(page.places, ["Code folders:true", "Documents:true", "Desktop:false", "Downloads:false"]);
  assert.equal(page.add, "Add 3 projects");
  assert.equal(page.copies, "Show 1 second copy", "a second working copy stays out of the way");
});

test("ticking and unticking changes how many the button adds; with none ticked it cannot be pressed", async () => {
  const one = await look(steps(OPEN, tick("blog"), tick("Work Space ")));
  assert.equal(one.add, "Add 1 project");
  assert.equal(one.addOff, false);
  const none = await look(steps(OPEN, tick("blog"), tick("Work Space "), tick("shop")));
  assert.equal(none.add, "Add projects");
  assert.equal(none.addOff, true);
  const four = await look(steps(OPEN, tick("old-site")));
  assert.equal(four.add, "Add 4 projects");
});

test("Add makes each ticked folder a project: it shows in the list of chats, and the panel marks it as already a project", async () => {
  const page = await look(steps(OPEN, tick("blog"), 'document.querySelector("#find-add").click()'), { wait: 3200 });
  assert.deepEqual(page.tree, ["General", "shop", "Work Space"], "the two ticked folders are projects now, the unticked one is not");
  assert.deepEqual(
    page.rows.map(({ name, why, ticked }) => ({ name, why, ticked })),
    [
      { name: "shop", why: "Already a project", ticked: null },
      { name: "Work Space ", why: "Already a project", ticked: null },
      { name: "blog", why: "Notes for agents · changed 10 days ago", ticked: false },
      { name: "old-site", why: "Git · changed 6 weeks ago", ticked: false },
    ],
  );
  assert.equal(page.note, "Added 2 projects. They are in the list on the left.");
  const projects = (await s.get("/api/state")).body.projects;
  assert.deepEqual(projects.filter((project) => project.ownFolder).map((project) => [project.name, project.folder, project.hands]), [
    ["shop", path.join(docs, "shop"), "ask"],
    ["Work Space", path.join(docs, "Work Space "), "ask"],
  ]);
});

test("typing in the box narrows the folders", async () => {
  const page = await look(steps(OPEN, 'const box = document.querySelector("#find-filter"); box.value = "sho"; box.dispatchEvent(new Event("input", { bubbles: true }))'));
  assert.deepEqual(page.rows.map((row) => row.name), ["shop"]);
  assert.equal(page.add, "Add 3 projects", "what is ticked stays ticked, also when it is out of view");
});

test("Desktop is only looked in after a click on it", async () => {
  const page = await look(steps(OPEN, 'document.querySelector(\'.find-place[data-place="desktop"]\').click()'), { wait: 3000 });
  assert.deepEqual(page.places, ["Code folders:true", "Documents:true", "Desktop:true", "Downloads:false"]);
  assert.deepEqual(page.rows.map((row) => row.name), ["shop", "game", "Work Space ", "blog", "old-site"]);
  assert.equal(page.rows[1].where, "~/Desktop/game");
  assert.equal(page.add, "Add 4 projects", "a recent folder found there is ticked as well");
});

test("second working copies show when asked for, marked as copies and not ticked", async () => {
  const page = await look(steps(OPEN, 'document.querySelector("#find-copies").click()'));
  assert.deepEqual(page.rows[0], { name: "shop-try", where: "~/Documents/shop-try", why: "A second copy of a Git project · Node · changed yesterday", ticked: false });
  assert.equal(page.copies, "Hide second copies");
  assert.equal(page.add, "Add 3 projects");
});

test("a place macOS does not let abracadabra read says so, with where to allow it", async () => {
  fs.chmodSync(path.join(s.userHome, "Desktop"), 0o000);
  try {
    const page = await look(steps(OPEN, 'document.querySelector(\'.find-place[data-place="desktop"]\').click()'), { wait: 3000 });
    // The check server calls itself "check"; the real one says abracadabra here.
    assert.equal(page.note, "macOS did not let check look in Desktop. Allow it under System Settings, Privacy & Security, Files and Folders, then click Desktop again.");
    assert.equal(page.rows.length, 4, "Documents is still listed");
  } finally {
    fs.chmodSync(path.join(s.userHome, "Desktop"), 0o755);
  }
});

test("in a small window the panel still fits: nothing sticks out to the side", async () => {
  const fits = await watchPage(`${s.base}/#${room}`, {
    first: steps(OPEN),
    open: 2000,
    size: "700x700",
    dir: s.dir,
    read: `(() => {
      const panel = document.querySelector("#panel").getBoundingClientRect();
      const sticking = [...document.querySelectorAll("#panel *")].filter((node) => { const box = node.getBoundingClientRect(); return box.width && (box.right > panel.right + 1 || box.left < panel.left - 1); }).map((node) => node.className || node.tagName);
      return { shown: !document.querySelector("#panel").hidden, width: Math.round(panel.width), sticking, rows: document.querySelectorAll(".find-row").length };
    })()`,
  });
  assert.equal(fits.shown, true);
  assert.equal(fits.rows, 4);
  assert.deepEqual(fits.sticking, []);
  assert.ok(fits.width >= 300, `the panel is wide enough to read (${fits.width} wide)`);
});
