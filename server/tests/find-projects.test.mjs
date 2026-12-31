// Find my projects: the folders on this Mac that look like projects, added in one go.
// Each folder you add becomes a project here, and its agents work in that folder.
// The check server looks in a stand-in home folder, never in your own.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "./helpers.mjs";

let s;
let docs;
const DAY = 24 * 60 * 60 * 1000;

/** Make a folder with these files in it ("name/" makes a folder), last changed `daysAgo` days ago. */
function folder(where, files = [], daysAgo = 0) {
  fs.mkdirSync(where, { recursive: true });
  const when = new Date(Date.now() - daysAgo * DAY);
  for (const name of files) {
    if (name.endsWith("/")) {
      fs.mkdirSync(path.join(where, name), { recursive: true });
      fs.utimesSync(path.join(where, name), when, when);
    } else fs.writeFileSync(path.join(where, name), "x");
  }
  fs.utimesSync(where, when, when);
  return where;
}

before(async () => {
  s = await startServer();
  docs = path.join(s.userHome, "Documents");
  folder(path.join(docs, "shop"), [".git/", "package.json", "node_modules/"], 2);
  folder(path.join(docs, "shop/node_modules/left-pad"), ["package.json"], 2); // part of shop, not a project
  folder(path.join(docs, "shop/admin"), ["package.json"], 2); // inside a Git project: it belongs to shop
  folder(path.join(docs, "shop/tools/cli"), [".git/", "go.mod"], 8); // a Git project of its own, kept inside shop
  folder(path.join(docs, "shop/tools"), [], 8);
  folder(path.join(docs, "shop"), [], 2);
  folder(path.join(docs, "blog"), ["CLAUDE.md"], 10);
  folder(path.join(docs, "photos"), ["one.jpg"], 1); // no sign of a project
  folder(path.join(docs, "Work Space /projects/site"), [".git/", "pyproject.toml"], 5); // three folders deep, and one name ends with a space
  folder(path.join(docs, "Work Space /projects/site-try"), ["requirements.txt"], 30);
  fs.writeFileSync(path.join(docs, "Work Space /projects/site-try/.git"), "gitdir: ../site/.git/worktrees/site-try"); // a second working copy
  folder(path.join(docs, "Work Space /projects/site-try"), [], 30);
  folder(path.join(docs, "Work Space /projects"), [], 5);
  folder(path.join(docs, "Work Space "), [".git/"], 6); // a Git project that holds other projects, as a workspace folder often is
  folder(path.join(docs, ".hidden-tool"), ["package.json"], 1);
  folder(path.join(s.userHome, "Desktop/game"), ["Cargo.toml"], 3);
  folder(path.join(s.userHome, "Downloads/unzipped-thing"), ["package.json"], 4);
});

after(async () => {
  await s?.stop();
});

const find = async (places) => (await s.get(`/api/find-projects${places ? `?places=${places}` : ""}`)).body;

test("the folders in Documents that look like projects are found, newest first, also three folders deep", async () => {
  const { found } = await find();
  assert.deepEqual(
    found.map(({ name, where }) => ({ name, where })),
    [
      { name: "shop", where: "~/Documents/shop" },
      { name: "site", where: "~/Documents/Work Space /projects/site" },
      { name: "Work Space ", where: "~/Documents/Work Space " },
      { name: "cli", where: "~/Documents/shop/tools/cli" },
      { name: "blog", where: "~/Documents/blog" },
      { name: "site-try", where: "~/Documents/Work Space /projects/site-try" },
    ],
  );
  assert.equal(found[0].folder, path.join(docs, "shop"), "each one carries its full path");
});

test("what belongs to a project is not listed as one: its packages, a plain folder inside a Git project, hidden folders, folders with no sign of a project", async () => {
  const names = (await find()).found.map((item) => item.name);
  for (const not of ["left-pad", "admin", "tools", ".hidden-tool", "photos", "node_modules", "projects"]) assert.ok(!names.includes(not), `${not} is not listed`);
});

test("a Git project kept inside another Git project is found too", async () => {
  const by = Object.fromEntries((await find()).found.map((item) => [item.name, item]));
  assert.deepEqual(by.cli.why, ["Git", "Go"], "a Git project of its own inside shop");
  assert.deepEqual(by.site.why, ["Git", "Python"], "a project inside a workspace folder that is itself a Git project");
  assert.deepEqual(by["Work Space "].why, ["Git"]);
});

test("each one says in plain words why it looks like a project, and when it was last changed", async () => {
  const { found } = await find();
  const by = Object.fromEntries(found.map((item) => [item.name, item]));
  assert.deepEqual(by.shop.why, ["Git", "Node"]);
  assert.deepEqual(by.blog.why, ["Notes for agents"]);
  assert.deepEqual(by.site.why, ["Git", "Python"]);
  assert.ok(Math.abs(Date.now() - 2 * DAY - Date.parse(by.shop.lastUsed)) < 60_000, "shop was last changed two days ago");
});

test("a second working copy of a Git project is told apart from the project itself", async () => {
  const { found } = await find();
  const by = Object.fromEntries(found.map((item) => [item.name, item]));
  assert.equal(by["site-try"].copy, true);
  assert.deepEqual(by["site-try"].why, ["A second copy of a Git project", "Python"]);
  assert.equal(by.site.copy, false);
});

test("a folder one of your agents already worked in says so, and counts as used when the agent last worked there", async () => {
  // Claude Code keeps a folder per place it worked in, named after the path with every other character turned into a dash.
  const worked = path.join(s.userHome, ".claude/projects", path.join(docs, "blog").replace(/[^A-Za-z0-9]/g, "-"));
  folder(worked, ["session.jsonl"], 0);
  const { found } = await find();
  assert.equal(found[0].name, "blog", "it moved to the top: an agent worked there today");
  assert.deepEqual(found[0].why, ["Notes for agents", "Claude Code worked here"]);
  fs.rmSync(worked, { recursive: true });
});

test("Desktop and Downloads are only looked in when you ask for them", async () => {
  const usual = await find();
  assert.deepEqual(usual.places, [
    { id: "code", name: "Code folders", looked: true, denied: false },
    { id: "documents", name: "Documents", looked: true, denied: false },
    { id: "desktop", name: "Desktop", looked: false, denied: false },
    { id: "downloads", name: "Downloads", looked: false, denied: false },
  ]);
  assert.ok(!usual.found.some((item) => item.name === "game"));
  const more = await find("documents,desktop,downloads");
  assert.deepEqual(more.places.map((place) => place.looked), [false, true, true, true]);
  assert.deepEqual(more.found.filter((item) => !item.where.startsWith("~/Documents")).map(({ name, where, why }) => ({ name, where, why })), [
    { name: "game", where: "~/Desktop/game", why: ["Rust"] },
    { name: "unzipped-thing", where: "~/Downloads/unzipped-thing", why: ["Node"] },
  ]);
  assert.deepEqual((await find("desktop")).found.map((item) => item.name), ["game"], "only the places you name");
});

test("a place macOS does not let abracadabra read is reported as such, not shown as empty", async () => {
  const desktop = path.join(s.userHome, "Desktop");
  fs.chmodSync(desktop, 0o000);
  try {
    const { places, found } = await find("documents,desktop");
    assert.deepEqual(places.find((place) => place.id === "desktop"), { id: "desktop", name: "Desktop", looked: true, denied: true });
    assert.equal(found.length, 6, "Documents is still looked through");
  } finally {
    fs.chmodSync(desktop, 0o755);
  }
});

test("adding folders in one go makes one project for each: named after the folder, working in it, asking before it changes files", async () => {
  const added = await s.post("/api/add-projects", { folders: [path.join(docs, "shop"), path.join(docs, "Work Space /projects/site")] });
  assert.equal(added.status, 200);
  assert.deepEqual(added.body.added.map(({ name, folder, ownFolder, hands }) => ({ name, folder, ownFolder, hands })), [
    { name: "shop", folder: path.join(docs, "shop"), ownFolder: true, hands: "ask" },
    { name: "site", folder: path.join(docs, "Work Space /projects/site"), ownFolder: true, hands: "ask" },
  ]);
  const projects = (await s.get("/api/state")).body.projects;
  assert.deepEqual(projects.filter((project) => project.ownFolder).map((project) => project.name), ["shop", "site"]);
});

test("a folder that is already a project is marked, and is not added a second time", async () => {
  const { found } = await find();
  assert.deepEqual(found.filter((item) => item.added).map((item) => item.name).sort(), ["shop", "site"]);
  const again = await s.post("/api/add-projects", { folders: [path.join(docs, "shop"), path.join(docs, "blog")] });
  assert.deepEqual(again.body.added.map((project) => project.name), ["blog"]);
  assert.deepEqual(again.body.skipped, [path.join(docs, "shop")]);
  assert.equal((await s.get("/api/state")).body.projects.filter((project) => project.name === "shop").length, 1);
});

test("something that is not a folder is refused, and then nothing at all is added", async () => {
  const before = (await s.get("/api/state")).body.projects.length;
  const refused = await s.post("/api/add-projects", { folders: [path.join(docs, "Work Space /projects/site-try"), path.join(docs, "no-such-folder")] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /no-such-folder/);
  assert.equal((await s.get("/api/state")).body.projects.length, before);
  assert.equal((await s.post("/api/add-projects", { folders: [] })).status, 400, "an empty list is refused too");
});

test("the folders in your home where code is often kept are looked through by themselves too, each project once", async () => {
  folder(path.join(s.userHome, "Developer/engine"), [".git/", "Cargo.toml"], 1);
  folder(path.join(s.userHome, "src/lib"), ["go.mod"], 3);
  fs.symlinkSync(path.join(s.userHome, "Developer"), path.join(s.userHome, "Projects"));
  try {
    const at = (await find()).found.map((item) => item.where);
    assert.deepEqual(at.filter((where) => !where.startsWith("~/Documents")), ["~/Developer/engine", "~/src/lib"]);
    assert.ok(at.includes("~/Documents/shop"));
    assert.ok(!(await find("documents")).found.some((item) => item.name === "engine"), "only the places you name");
  } finally {
    for (const name of ["Projects", "Developer", "src"]) fs.rmSync(path.join(s.userHome, name), { recursive: true, force: true });
  }
});

test("one code folder that cannot be looked in does not switch off the others", async () => {
  folder(path.join(s.userHome, "Developer/engine"), [".git/"], 1);
  const shut = path.join(s.userHome, "repos");
  fs.mkdirSync(shut, { mode: 0o000 });
  const code = async () => (({ places, found }) => [places.find((place) => place.id === "code").denied, found.some((item) => item.name === "engine")])(await find("code"));
  try {
    assert.deepEqual(await code(), [false, true]);
    fs.rmSync(path.join(s.userHome, "Developer"), { recursive: true });
    assert.deepEqual(await code(), [true, false], "with nothing else to look in, it is said");
  } finally {
    fs.chmodSync(shut, 0o755);
    for (const name of ["repos", "Developer"]) fs.rmSync(path.join(s.userHome, name), { recursive: true, force: true });
  }
});
