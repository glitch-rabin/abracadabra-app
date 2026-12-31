// "A new version is out": the app asks once a day which release is the newest, and tells you when yours is older.
// A stand-in for GitHub on this Mac answers. No check asks the real one.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startServer, root } from "./helpers.mjs";
import { NewVersion, UNFILLED, newer, placeOf } from "../new-version.mjs";

const HAVE = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const DAY = 86_400_000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-version-"));
let hub, base, asked, answer;
before(async () => {
  hub = http.createServer((req, res) => {
    asked.push({ method: req.method, url: req.url, headers: req.headers });
    const to = answer(req.url);
    if (to === "hang") return;
    res.writeHead(to ? 302 : 404, to ? { Location: to } : {}).end();
  });
  await new Promise((done) => hub.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${hub.address().port}/me/desk`;
});
after(() => {
  hub.closeAllConnections();
  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  asked = [];
  answer = () => `${base}/releases/tag/v9.1.0`;
});
let count = 0;
const make = (more = {}) => new NewVersion({ file: path.join(dir, `v${++count}.json`), have: "0.1.0", place: base, packed: true, chip: "arm64", ...more });

test("which of two versions is newer goes by number, and anything else is never newer", () => {
  for (const [a, b] of [["0.1.1", "0.1.0"], ["0.10.0", "0.9.9"], ["1.0.0", "0.99.99"]]) {
    assert.equal(newer(a, b), true, `${a} after ${b}`);
    assert.equal(newer(b, a), false);
  }
  for (const odd of ["0.1.0", "1.0.0-beta.1", "", "latest", undefined]) assert.equal(newer(odd, "0.1.0"), false, String(odd));
});

test("nobody is asked before the code has a public address, when a fork switches it off, or by a check", () => {
  const own = `https://github.com/${UNFILLED}/abracadabra`;
  assert.equal(placeOf(undefined, own), "");
  assert.equal(placeOf(undefined, "https://github.com/me/desk"), "", "this is a check");
  delete process.env.ABRACADABRA_IN_CHECK;
  try {
    assert.equal(placeOf(undefined, "https://github.com/me/desk"), "https://github.com/me/desk");
    assert.equal(placeOf(undefined, own), "");
  } finally {
    process.env.ABRACADABRA_IN_CHECK = "1";
  }
  assert.equal(placeOf(false, "https://github.com/me/desk"), "");
  assert.equal(placeOf("https://github.com/you/fork/", own), "https://github.com/you/fork");
  for (const bad of ["http://example.com/a/b", "javascript:alert(1)", "file:///etc/hosts", "nonsense", 7]) assert.equal(placeOf(bad, own), "", String(bad));
});

test("a newer release is told, with the file for this Mac; one small question, and nothing about you in it", async () => {
  let told = 0;
  const it = make({ changed: () => told++ });
  await it.look();
  assert.deepEqual(it.view(), { can: true, on: true, have: "0.1.0", next: { version: "9.1.0", later: false, app: true, get: `${base}/releases/latest/download/abracadabra.dmg`, page: `${base}/releases/tag/v9.1.0` } });
  assert.equal(told, 1);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].method, "HEAD");
  assert.equal(asked[0].url, "/me/desk/releases/latest");
  assert.doesNotMatch(JSON.stringify(asked[0].headers), /0\.1\.0|cookie|referer|authorization/i);
});

test("run from the code, or on an Intel Mac, the button goes to the release's page and not to a file that does not fit", async () => {
  for (const more of [{ packed: false }, { chip: "x64" }]) {
    const it = make(more);
    await it.look();
    assert.equal(it.view().next.get, `${base}/releases/tag/v9.1.0`);
  }
});

test("the same version, an older one, no release and an odd answer say nothing", async () => {
  for (const to of [`${base}/releases/tag/v0.1.0`, `${base}/releases/tag/v0.0.9`, `${base}/releases`, "", "https://evil.example/releases/tag/v9.9.9", `${base}/releases/tag/v9.9.9-beta`, "::"]) {
    answer = () => to;
    const it = make();
    await it.look();
    assert.equal(it.view().next, null, to);
  }
});

test("a repository that got another name is followed, a loop is not", async () => {
  answer = (url) => (url.startsWith("/me/") ? "/new/name/releases/latest" : `${base}/releases/tag/v9.1.0`);
  const it = make();
  await it.look();
  assert.equal(it.view().next.version, "9.1.0");
  asked = [];
  answer = () => "/me/desk/releases/latest";
  await make().look();
  assert.ok(asked.length <= 4);
});

test("once a day, also over a restart; what it heard is kept, and is gone once you have it", async () => {
  let now = 1_000 * DAY;
  const file = path.join(dir, "kept.json");
  const it = make({ file, now: () => now });
  await it.due();
  await it.due();
  assert.equal(asked.length, 1);
  const again = make({ file, now: () => now });
  assert.equal(again.view().next.version, "9.1.0", "known at once");
  now += DAY - 60_000;
  await again.due();
  assert.equal(asked.length, 1);
  now += 120_000;
  await again.due();
  assert.equal(asked.length, 2);
  assert.equal(make({ file, have: "9.1.0" }).view().next, null, "after the update");
});

test("without a network nothing is said and nothing breaks; an answer that never comes is let go", async () => {
  answer = () => "hang";
  const it = make({ waitMs: 60 });
  await it.due();
  assert.equal(it.view().next, null);
  const gone = make({ place: "http://127.0.0.1:1/me/desk" });
  await gone.due();
  assert.equal(gone.view().next, null);
});

test("Later holds for that version only, and the switch stops the asking", async () => {
  const it = make();
  await it.look();
  it.later("9.1.0");
  assert.equal(it.view().next.later, true, "Settings still names it");
  answer = () => `${base}/releases/tag/v9.2.0`;
  await it.look();
  assert.equal(it.view().next.version, "9.2.0");
  assert.equal(it.view().next.later, false);
  it.set(false);
  asked = [];
  await it.due();
  await it.look();
  assert.equal(asked.length, 0);
  assert.deepEqual(it.view(), { can: true, on: false, have: "0.1.0", next: null });
  assert.equal(make({ file: it.file }).view().on, false, "kept");
});

test("a file that cannot be read is a fresh start", () => {
  const file = path.join(dir, "broken.json");
  fs.writeFileSync(file, "[nope");
  assert.equal(make({ file }).view().on, true);
});

test("the server: the page is told, Later and the switch work, and a check's own server asks nobody by itself", async () => {
  const quiet = await startServer();
  const told = await startServer({ config: { releases: base, releasesAfterSeconds: 0 } });
  try {
    assert.deepEqual((await quiet.get("/api/new-version")).body, { can: false, on: true, have: HAVE, next: null });
    let view;
    for (let tries = 0; tries < 80; tries++) {
      view = (await told.get("/api/new-version")).body;
      if (view.next) break;
      await new Promise((done) => setTimeout(done, 25));
    }
    assert.equal(view.next?.version, "9.1.0");
    assert.equal(view.next.app, false, "this one runs from the code");
    assert.equal((await told.post("/api/new-version", { later: "9.1.0" })).body.next.later, true);
    assert.equal((await told.post("/api/new-version", { on: false })).body.on, false);
    assert.equal((await fetch(`${told.base}/api/new-version`, { method: "POST", headers: { cookie: "x=1", "Content-Type": "application/json" }, body: `{"on":true}` })).status, 403, "only the app's own page");
  } finally {
    await quiet.stop();
    await told.stop();
  }
});
