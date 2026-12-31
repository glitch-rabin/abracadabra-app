import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Studio } from "../studio.mjs";
import { Socials } from "../socials.mjs";
import { Zernio } from "../socials-zernio.mjs";
import { StudioReviews } from "../studio-review.mjs";
import { fakeZernio } from "./fake-zernio.mjs";
import { startServer, png } from "./helpers.mjs";
import { TINY_VIDEO } from "./media.mjs";

const full = file => file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const request = (items, network = "linkedin") => ({
  requestId: randomUUID(), network, text: "Review before publishing",
  ids: items.map(item => item.id), revisions: items.map(item => item.revision),
});

test("Studio makes one ordered, local, editable draft even on concurrent retries and after a restart", async t => {
  const key = "stand-in-key-0001";
  const zernio = await fakeZernio({ key });
  t.after(() => zernio.stop());
  const s = await startServer({ config: { socials: { base: zernio.base } }, env: { ZERNIO_API_KEY: key } });
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", { name: "Studio review" })).body;
  const other = (await s.post("/api/projects", { name: "Other" })).body;
  const api = "/api/projects/" + project.id;
  const route = api + "/studio-reviews";
  const bytes = [png(12, 20), png(22, 14)];
  for (const [index, data] of bytes.entries()) {
    const result = await fetch(s.base + api + "/made", {
      method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": index + ".png", Cookie: s.pass }, body: data,
    });
    assert.equal(result.status, 200, await result.text());
  }
  const wall = (await s.get(api + "/made")).body.items.sort((a, b) => a.name.localeCompare(b.name));
  assert.ok(wall.every(item => item.revision));
  const body = request(wall);
  for (const headers of [{}, { Cookie: s.pass, "X-Abracadabra-Client": "phone" }]) {
    const res = await fetch(s.base + route, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    assert.equal(res.status, 403);
  }
  assert.equal((await s.post("/api/projects/" + other.id + "/studio-reviews", body)).status, 404);
  assert.equal((await s.post(route, { ...body, ids: [wall[0].file], revisions: [wall[0].revision] })).status, 404);
  const [first, retry] = await Promise.all([s.post(route, body), s.post(route, body)]);
  assert.equal(first.status, 200, first.body.error);
  assert.deepEqual(first.body, retry.body);
  const { post } = first.body;
  assert.deepEqual([post.where, post.project, post.for, post.text, post.to, post.targets], ["draft", project.id, body.network, body.text, [], []]);
  assert.deepEqual(post.studioReview.ids, body.ids);
  assert.equal(post.studioReview.requestId, body.requestId);
  assert.deepEqual(post.studioReview.assets.map(asset => asset.sha256), bytes.map(sha));
  assert.equal(fs.readdirSync(path.join(full(project.folder), "socials")).length, 1);
  for (const [index, file] of post.media.entries()) {
    assert.equal(file.project, project.id);
    assert.notEqual(file.file, wall[index].file);
    assert.deepEqual(fs.readFileSync(full(file.file)), bytes[index]);
  }
  assert.equal((await s.post(route, { ...body, text: "Another caption" })).status, 409);
  assert.equal((await s.post("/api/projects/" + other.id + "/studio-reviews", body)).status, 409);
  const edit = await s.post("/api/socials-posts/" + post.id, { text: "Edits stay", studioReview: { ids: [] } });
  assert.equal(edit.status, 200);
  assert.deepEqual(edit.body.studioReview, post.studioReview);
  fs.writeFileSync(full(wall[0].file), png(25, 16, [1, 22, 19]));
  assert.equal((await s.post(route, { ...body, requestId: randomUUID() })).status, 409);
  fs.unlinkSync(full(wall[1].file));
  await s.restart();
  const resumed = (await s.post(route, body)).body.post;
  assert.equal(resumed.id, post.id);
  assert.equal(resumed.text, "Edits stay");
  assert.deepEqual(resumed.media.map(file => fs.readFileSync(full(file.file))), bytes);
  assert.deepEqual(zernio.calls, []);
  assert.deepEqual(zernio.uploads, []);
  assert.equal((await s.get("/api/socials")).body.posts.length, 1);
  const endpoint="/api/socials-posts/"+post.id;
  const selected=await s.post(endpoint,{to:["1002"],media:[...post.media].reverse()});
  assert.equal(selected.status,200);
  const copy=full(post.media[0].file);
  fs.writeFileSync(copy, png(11,15));
  const sent=await s.post(endpoint+"/send",{});
  assert.equal(sent.status,409);
  assert.match(sent.body.error,/Studio file changed/);
  const service=new Zernio({base:zernio.base,key});
  await assert.rejects(service.upload(copy,sha(bytes[0])),{status:409});
  assert.equal(zernio.uploads.length,0);
  assert.equal(zernio.posts.size,0);
});

// A local chat can produce a wider range of file types than the picture editor.
function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "studio-review-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = { id: "this", folder: path.join(home, "work") };
  fs.mkdirSync(project.folder);
  const files = [];
  const room = { id: "room", project: project.id, messages: [{ kind: "msg", from: "writer", id: "answer", files }] };
  const store = { projects: new Map([[project.id, project]]), rooms: new Map([[room.id, room]]), folderOf: p => p.folder };
  const studio = new Studio({ home, store, pageIn: () => false, programs: { dirs: () => [], path: () => "" } });
  const socials = new Socials({ home, store });
  socials.key = () => assert.fail("A local draft has no need for a publishing key");
  t.after(() => socials.stop());
  const reviews = new StudioReviews({ store, studio, socials, limit: 2_000_000 });
  function add(name, bytes) {
    const file = path.join(project.folder, name);
    fs.writeFileSync(file, bytes);
    files.push(file);
    return studio.made(project).find(item => item.file === file);
  }
  return { add, home, project, socials, submit: body => reviews.create(project, body) };
}

test("shared network rules, gallery membership and revision checks run before any draft is saved", async t => {
  const { add, submit, socials } = setup(t);
  const pictures = Array.from({ length: 5 }, (_, i) => add(i + ".png", png()));
  const video = add("clip.mp4", TINY_VIDEO);
  const more = add("more.mov", TINY_VIDEO);
  const webp = add("image.webp", Buffer.from("RIFF1234WEBP1234"));
  const page = add("page.html", "page");
  const webm = add("clip.webm", TINY_VIDEO);
  for (const body of [
    request([]), request([video, more]), request([video, pictures[0]]), request([video, video]),
    request(pictures, "x"), request([webp], "instagram"), request([webp], "linkedin"),
    request([video], "__proto__"), { ...request([video], "x"), text: "x".repeat(281) },
    { ...request([video]), requestId: "../../id" }, { ...request([video]), revisions: [] },
  ]) await assert.rejects(submit(body), { status: 400 });
  for (const item of [page, webm]) await assert.rejects(submit(request([item])), { status: 415 });
  assert.equal(socials.posts.size, 0);
  const { post } = await submit(request(pictures, "tiktok"));
  assert.ok(post.options.tiktok.ai && post.options.tiktok.inbox && post.options.tiktok.routed);
  assert.deepEqual(post.to, []);
  await assert.rejects(submit({ ...request([video], "x"), revisions: undefined }), { status:400 });
  const clip = await submit(request([video], "x"));
  assert.deepEqual(fs.readFileSync(full(clip.post.media[0].file)), TINY_VIDEO);
});

test("a failed second file, symlink or storage failure cannot leave partial drafts", async t => {
  const { add, submit, home, project, socials } = setup(t);
  const picture = add("ok.png", png());
  const bad = add("invalid.png", Buffer.from("This is text instead"));
  const folder = path.join(project.folder, "socials");
  await assert.rejects(submit(request([picture, bad])), { status: 415 });
  assert.deepEqual(fs.readdirSync(folder), []);
  const outside = path.join(home, "elsewhere");
  fs.mkdirSync(outside);
  fs.rmdirSync(folder);
  fs.symlinkSync(outside, folder);
  await assert.rejects(submit(request([picture])), { status: 400 });
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(folder);
  fs.unlinkSync(bad.file);
  fs.writeFileSync(path.join(outside, "secret.png"), png());
  fs.symlinkSync(path.join(outside, "secret.png"), bad.file);
  await assert.rejects(submit(request([bad])), { status: 404 });
  fs.mkdirSync(path.join(home, "socials.json"));
  const retry = request([picture]);
  await assert.rejects(submit(retry), { status: 500 });
  assert.equal(socials.posts.size, 0);
  assert.deepEqual(fs.readdirSync(folder), []);
  fs.rmdirSync(path.join(home, "socials.json"));
  assert.equal((await submit(retry)).post.where, "draft");
});
