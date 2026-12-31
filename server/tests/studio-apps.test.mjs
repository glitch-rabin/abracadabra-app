import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, png } from "./helpers.mjs";

function bundle(apps, location, bundleId) {
  const contents = path.join(apps, location, "Contents");
  fs.mkdirSync(contents, { recursive: true });
  fs.writeFileSync(path.join(contents, "Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>' + bundleId + '</string></dict></plist>');
}

test("connect a local app, open a separate working copy, and recover its edited proof on the wall", async (t) => {
  const s = await startServer({ prepare: ({ apps }) => {
    bundle(apps, "Preview.app", "com.apple.Preview");
    bundle(apps, "Adobe Photoshop 2026/Adobe Photoshop 2026.app", "com.adobe.Photoshop");
    bundle(apps, "Pixelmator Pro.app", "unrelated.app");
  } });
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", { name: "Launch" })).body;
  const other = (await s.post("/api/projects", { name: "Other" })).body;
  const api = "/api/projects/" + project.id;
  const settings = api + "/studio-apps";
  const open = api + "/studio-app-handoffs";
  const finish = api + "/studio-app-returns";
  const list = () => s.get(settings).then((result) => result.body);
  const catalog = await list();
  assert.ok(catalog.canManage);
  assert.deepEqual(catalog.apps.map(({ id, installed, enabled }) => [id, installed, enabled]), [["preview", true, false], ["photoshop", true, false], ["pixelmator-pro", false, false]]);
  assert.equal((await s.post(settings, { app: "pixelmator-pro", enabled: true })).status, 409);
  assert.equal((await s.post(settings, { app: "unknown", enabled: true })).status, 404);

  const original = png(10, 8);
  const res = await fetch(s.base + api + "/made", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "hero.png", Cookie: s.pass }, body: original });
  const source = (await res.json()).file;
  const request = { app: "preview", file: source, requestId: "open-once" };
  assert.equal((await s.post(open, request)).status, 409);
  const enabled = (await s.post(settings, { app: "preview", enabled: true })).body;
  assert.ok(enabled.apps.find((one) => one.id === "preview").enabled);
  const wrongPlace = path.join(other.folder, "picture.png");
  fs.writeFileSync(wrongPlace, original);
  assert.equal((await s.post(open, { ...request, file: wrongPlace })).status, 404);
  const notOnWall = path.join(project.folder, "raw.png");
  fs.writeFileSync(notOnWall, original);
  assert.equal((await s.post(open, { ...request, file: notOnWall })).status, 400);

  const started = await s.post(open, request);
  assert.equal(started.status, 200, started.body?.error);
  const working = started.body.handoff;
  assert.equal(working.state, "opened");
  assert.equal(working.app, "preview");
  assert.equal(working.source, source);
  assert.notEqual(working.workingFile, source);
  assert.deepEqual(fs.readFileSync(working.workingFile), original);
  assert.equal((await s.post(open, request)).body.handoff.id, working.id);
  assert.equal((await s.post(open, { ...request, app: "photoshop" })).status, 409);
  assert.equal((await s.post(finish, { id: working.id })).status, 409, "unchanged working copy is not a new result");
  await s.restart();
  assert.equal((await list()).handoffs[0].id, working.id);
  assert.equal((await s.get("/api/projects/" + other.id + "/studio-apps")).body.handoffs.length, 0);
  assert.equal((await s.post("/api/projects/" + other.id + "/studio-app-returns", { id: working.id })).status, 404);

  fs.unlinkSync(working.workingFile);
  fs.symlinkSync(wrongPlace, working.workingFile);
  assert.equal((await s.post(finish, { id: working.id })).status, 404, "return follows only the authorized working file");
  fs.unlinkSync(working.workingFile);
  fs.writeFileSync(working.workingFile, Buffer.from("incomplete"));
  assert.equal((await s.post(finish, { id: working.id })).status, 415);
  const edited = png(20, 12, [2, 19, 47]);
  fs.writeFileSync(working.workingFile, edited);
  await s.post(settings, { app: "preview", enabled: false });
  assert.equal((await s.post(finish, { id: working.id })).status, 409);
  await s.post(settings, { app: "preview", enabled: true });
  const returned = await s.post(finish, { id: working.id });
  assert.equal(returned.status, 200, returned.body?.error);
  assert.equal(returned.body.handoff.state, "imported");
  assert.deepEqual(fs.readFileSync(source), original);
  assert.deepEqual(fs.readFileSync(returned.body.handoff.importedFile), edited);
  assert.notEqual(returned.body.handoff.importedFile, working.workingFile);
  assert.deepEqual((await s.post(finish, { id: working.id })).body, returned.body);
  const wall = (await s.get(api + "/made")).body.items;
  assert.equal(wall.length, 2, "one original, one imported proof even after a retry");
  assert.equal(wall.find((one) => one.file === returned.body.handoff.importedFile).model, "Preview");
});

test("paired phones see read-only creative apps and cannot enable, open or import from a Mac app", async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", { name: "Paired" })).body;
  const api = "/api/projects/" + project.id;
  const active = (await s.post("/api/phone/start", { mode: "lan" })).body;
  const host = "http://127.0.0.1:" + active.bridgePort;
  const code = (await s.post("/api/phone/pair")).body.pair.url;
  const paired = await fetch(host + new URL(code).pathname, { redirect: "manual" });
  const headers = { Cookie: paired.headers.get("set-cookie").split(";")[0], "Content-Type": "application/json" };
  const catalog = await fetch(host + api + "/studio-apps", { headers }).then((res) => res.json());
  assert.equal(catalog.canManage, false);
  for (const route of ["studio-apps", "studio-app-handoffs", "studio-app-returns", "open-file"]) {
    assert.equal((await fetch(host + api + "/" + route, { method: "POST", headers, body: "{}" })).status, 403);
  }
  assert.equal((await s.get(api + "/studio-apps")).body.canManage, true);
});
