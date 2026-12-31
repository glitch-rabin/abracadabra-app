// The server says which version of the page's files it has, so an open page can tell when the app was
// updated under it (server/page-version.mjs): when a page connects, when it asks, and the moment a file of
// the page changes.
// Checked on folders of their own and on a private server whose page is a folder of its own: nothing here
// touches the app's real files.
// Run with: npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, listen, root } from "./helpers.mjs";
import { pageVersion, watchPage } from "../page-version.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const made = [];
const folder = (files = { "index.html": "<p>one</p>", "app.js": "// one", "more/rules.js": "// rules" }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-page-"));
  made.push(dir);
  for (const [name, words] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), words);
  }
  return dir;
};
/** Write a file again so that it counts as written at another moment, whatever the clock's grain. */
const rewrite = (file, words) => {
  fs.writeFileSync(file, words);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
};
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

test("the version of the page's files is a short mark that stays the same while the files do, and changes when one is written again, added or taken away, in any folder", () => {
  const dir = folder();
  const first = pageVersion(dir);
  assert.match(first, /^[0-9a-f]{12}$/);
  assert.equal(pageVersion(dir), first, "looked at again, it is the same");
  rewrite(path.join(dir, "app.js"), "// two");
  const second = pageVersion(dir);
  assert.notEqual(second, first, "a file written again");
  rewrite(path.join(dir, "more/rules.js"), "// rules, again");
  const third = pageVersion(dir);
  assert.notEqual(third, second, "a file in a folder inside");
  fs.writeFileSync(path.join(dir, "new.css"), "p {}");
  const fourth = pageVersion(dir);
  assert.notEqual(fourth, third, "a file added");
  fs.rmSync(path.join(dir, "new.css"));
  assert.equal(pageVersion(dir), third, "taken away again: as it was");
  // Other words under the old time, as a tool that copies files with their times leaves them: its size tells.
  const { atime, mtime } = fs.statSync(path.join(dir, "index.html"));
  fs.writeFileSync(path.join(dir, "index.html"), "<p>one, and more</p>");
  fs.utimesSync(path.join(dir, "index.html"), atime, mtime);
  assert.notEqual(pageVersion(dir), third, "another size at the same time");
  fs.writeFileSync(path.join(dir, "index.html"), "<p>one</p>");
  fs.utimesSync(path.join(dir, "index.html"), atime, mtime);
  assert.equal(pageVersion(dir), third);
  // The same file under another name (its size and its time stay): the page asks for its files by name.
  fs.renameSync(path.join(dir, "app.js"), path.join(dir, "main.js"));
  assert.notEqual(pageVersion(dir), third, "a file under another name");
  fs.renameSync(path.join(dir, "main.js"), path.join(dir, "app.js"));
  assert.equal(pageVersion(dir), third);
  // The same words written at the same moment are the same version on another Mac's folder too: only what is in it counts.
  const twin = folder();
  for (const name of ["index.html", "app.js", "more/rules.js"]) {
    fs.copyFileSync(path.join(dir, name), path.join(twin, name));
    const { atime, mtime } = fs.statSync(path.join(dir, name));
    fs.utimesSync(path.join(twin, name), atime, mtime);
  }
  assert.equal(pageVersion(twin), third);
});

test("files the Mac keeps for itself in a folder, the ones whose name starts with a dot, are not the page's: they change nothing", () => {
  const dir = folder();
  const first = pageVersion(dir);
  fs.writeFileSync(path.join(dir, ".DS_Store"), "the Finder was here");
  fs.mkdirSync(path.join(dir, ".git"));
  fs.writeFileSync(path.join(dir, ".git/index"), "x");
  assert.equal(pageVersion(dir), first);
});

test("a watch on the page's files tells once when they changed, with the new version; a file with a dot in front tells nothing", async () => {
  const dir = folder();
  const told = [];
  const watch = watchPage(dir, (version) => told.push(version), { waitMs: 60 });
  try {
    const first = watch.version();
    assert.equal(first, pageVersion(dir));
    await sleep(150); // the watch is set up
    // Several files written a moment apart, as an update writes them: told once, when the writing has settled.
    rewrite(path.join(dir, "app.js"), "// two");
    await sleep(25);
    rewrite(path.join(dir, "index.html"), "<p>two</p>");
    await sleep(25);
    rewrite(path.join(dir, "more/rules.js"), "// rules, two");
    for (let tries = 0; tries < 60 && !told.length; tries++) await sleep(50);
    await sleep(300);
    assert.deepEqual(told, [pageVersion(dir)]);
    assert.notEqual(told[0], first);
    assert.equal(watch.version(), told[0]);
    fs.writeFileSync(path.join(dir, ".DS_Store"), "the Finder was here");
    await sleep(400);
    assert.equal(told.length, 1, "the Finder's own file tells nothing");
    // Asked directly, the watch looks at the files itself: a change it was not told of is found, and told once.
    watch.stop();
    rewrite(path.join(dir, "app.js"), "// three");
    assert.equal(watch.current(), pageVersion(dir));
    assert.equal(told.length, 2);
    assert.equal(watch.current(), told[1]);
    assert.equal(told.length, 2, "asked again, nothing new is told");
  } finally {
    watch.stop();
  }
});

test("the server says the version to a page that connects and to one that asks, and tells every open page the moment the page's files change", async () => {
  // The private server's page is a folder of its own, so a file in it can be written again.
  const dir = folder({ "index.html": fs.readFileSync(path.join(root, "web/index.html"), "utf8"), "app.js": "// a page" });
  const s = await startServer({ env: { ABRACADABRA_WEB_DIR: dir } });
  const live = listen(s);
  try {
    const first = pageVersion(dir);
    assert.deepEqual((await s.get("/api/version")).body, { page: first });
    for (let tries = 0; tries < 80 && !live.heard().some((event) => event.type === "hello"); tries++) await sleep(25);
    // ("again" is the owner's page's key to sign itself back in: local-access.test.mjs.)
    const { page: said, told, again, ...more } = live.heard().find((event) => event.type === "hello").data;
    assert.deepEqual([said, Number.isInteger(told), typeof again?.key, more], [first, true, "string", {}], "a page that connects is told at once, with how much was told before it (so it knows whether it missed something)");
    assert.equal((await fetch(`${s.base}/app.js`).then((res) => res.text())), "// a page", "the page's files are the ones of that folder");

    rewrite(path.join(dir, "app.js"), "// a page, updated");
    for (let tries = 0; tries < 120 && !live.heard().some((event) => event.type === "page"); tries++) await sleep(25);
    const second = pageVersion(dir);
    assert.notEqual(second, first);
    assert.deepEqual(live.heard().filter((event) => event.type === "page").map((event) => event.data), [{ version: second }]);
    assert.deepEqual((await s.get("/api/version")).body, { page: second });
    // A page that asks right after a change is answered from the files as they are now, before the watch has
    // settled; the open pages are told of it once, not once more when the watch catches up.
    rewrite(path.join(dir, "app.js"), "// a page, updated again");
    const third = pageVersion(dir);
    assert.deepEqual((await s.get("/api/version")).body, { page: third });
    await sleep(900);
    assert.deepEqual(live.heard().filter((event) => event.type === "page").map((event) => event.data), [{ version: second }, { version: third }]);
    // A page that connects now is told the new one, and nothing more is told to the others.
    const late = listen(s);
    try {
      for (let tries = 0; tries < 80 && !late.heard().some((event) => event.type === "hello"); tries++) await sleep(25);
      assert.equal(late.heard().find((event) => event.type === "hello").data.page, third);
    } finally {
      late.stop();
    }
    assert.equal(live.heard().filter((event) => event.type === "page").length, 2);
  } finally {
    live.stop();
    await s.stop();
  }
});
