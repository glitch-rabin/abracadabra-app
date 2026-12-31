// The slide maker on the server: a TikTok carousel made of slides in the person's template (web/slide-rules.js says
// what a slide is; the page draws each one, web/slides.js).
// - A made draft keeps its slides, with their pictures found in their projects.
// - The page hands in each slide's drawing (a JPEG). It is kept in the project's folder, under socials/<draft>/, and
//   only while it is the slide as it is now. The post's pictures are those drawings, in the order of the slides.
// - A changed slide keeps its old drawing until it is drawn again; a slide that moved keeps its own.
// - Nothing goes out while a slide is not drawn as it is now.
// - The outro picture you pick is kept for the next carousels.
// - An agent files made slides through its door; the answer waits for the drawings and names them.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent, png } from "./helpers.mjs";
import { fakeZernio } from "./fake-zernio.mjs";
import { slideKey } from "../../web/slide-rules.js";

const KEY = "stand-in-key-0003";
const TIKTOK = "1003";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** A JPEG as the page makes one: what the server looks for is its first bytes. */
const jpeg = (fill = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, fill)]);
const untilde = (file) => (file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file);
let zernio;
let s;

before(async () => {
  zernio = await fakeZernio({ key: KEY });
  s = await startServer({
    config: { socials: { base: zernio.base, pollMs: 40, leadMs: 300, creatorMs: 0, drawWaitMs: 4000 } },
    env: { ZERNIO_API_KEY: KEY },
    agents: (dir) => [fakeAgent("claude", path.join(dir, "claude.jsonl"))],
  });
  await s.get("/api/socials"); // the accounts are read once
});
after(async () => {
  await s?.stop();
  zernio?.stop();
});

/** A project with pictures in it: each picture by its place, as the page names it. */
async function projectWith(name, pictures) {
  const project = (await s.post("/api/projects", { name })).body;
  const files = {};
  for (const picture of pictures) {
    const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(picture), Cookie: s.pass }, body: png(8, 10) }).then((res) => res.json());
    files[picture] = up.file;
  }
  return { project, files };
}
const look = async () => (await s.get("/api/socials")).body.look;
const postOf = async (id) => (await s.get("/api/socials")).body.posts.find((post) => post.id === id);
/** Hand in a slide's drawing the way the page does. */
const draw = (id, at, key, { over = false, bytes = jpeg(at + 1) } = {}) =>
  fetch(`${s.base}/api/socials-posts/${id}/drawn`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Slide": String(at), "X-Key": key, ...(over ? { "X-Over": "1" } : {}), Cookie: s.pass }, body: bytes }).then(async (res) => ({ status: res.status, body: await res.json() }));
/** Draw every slide of a draft that is not drawn as it is now. */
async function drawAll(id, over = []) {
  const shown = await look();
  const post = await postOf(id);
  for (const [at, slide] of post.plan.slides.entries()) if (!slide.drawn?.fresh) assert.equal((await draw(id, at, slideKey(slide, shown), { over: over.includes(at) })).status, 200);
  return postOf(id);
}

test("a made draft keeps its slides with their pictures, and has no pictures of its own until its slides are drawn", async () => {
  const { project, files } = await projectWith("Carousel", ["cover.png", "nano.png"]);
  const made = await s.post("/api/socials-posts", {
    text: "the 3 i actually open #learnai",
    to: [TIKTOK],
    for: "tiktok",
    project: project.id,
    media: [{ project: project.id, file: files["nano.png"] }], // ignored: a made draft's pictures are its drawings
    plan: { kind: "slides", slides: [{ kind: "cover", top: "best AI image", title: "GENERATORS", words: "in 2026", pictures: [{ project: project.id, file: files["cover.png"] }] }, { kind: "point", title: "nano banana pro", words: "**WHY:** real lenses.", pictures: [{ project: project.id, file: files["nano.png"], label: "made with nano banana pro" }] }, { kind: "outro" }] },
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.project, project.id);
  assert.deepEqual(made.body.media, []);
  assert.deepEqual(made.body.plan.slides[1], { kind: "point", title: "nano banana pro", words: "**WHY:** real lenses.", pictures: [{ project: project.id, file: files["nano.png"], label: "made with nano banana pro" }] });
  // Its tag is the TikTok handle.
  const handle = (await s.get("/api/socials")).body.accounts.find((account) => account.network === "tiktok").handle;
  assert.equal((await look()).tag, `@${handle}`);
  // A picture that is not in its project is not taken, and says which slide.
  const wrong = await s.post("/api/socials-posts", { for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "cover" }, { kind: "point", pictures: ["/etc/hosts"] }] } });
  assert.deepEqual([wrong.status, wrong.body.error], [400, "Slide 2: hosts is gone, or it is outside its project's folder."]);
});

test("a drawn slide is kept in the project's socials folder, only while it is the slide as it is now, and the post's pictures follow the slides", async () => {
  const { project, files } = await projectWith("Drawn", ["cover.png"]);
  const id = (await s.post("/api/socials-posts", { to: [TIKTOK], for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "cover", title: "6 AI AGENTS", pictures: [{ project: project.id, file: files["cover.png"] }] }, { kind: "point", title: "one desk" }] } })).body.id;
  const shown = await look();
  let post = await postOf(id);
  // A drawing of another slide, or of the slide as it was, is not taken. Nor what is not a JPEG, nor a slide that is not there.
  assert.deepEqual([(await draw(id, 0, "000000000000")).status, (await draw(id, 0, "000000000000")).body.error], [409, "That slide changed meanwhile: it is drawn again."]);
  assert.equal((await draw(id, 0, slideKey(post.plan.slides[0], shown), { bytes: png(2, 2) })).status, 415);
  assert.equal((await draw(id, 5, "000000000000")).status, 404);
  const first = await draw(id, 0, slideKey(post.plan.slides[0], shown));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const file = untilde(first.body.plan.slides[0].drawn.file);
  assert.ok(file.startsWith(path.join(project.folder, "socials", id) + path.sep), file);
  assert.deepEqual(fs.readFileSync(file), jpeg(1));
  assert.deepEqual([first.body.plan.slides[0].drawn.fresh, first.body.media.map((item) => item.name)], [true, [path.basename(file)]]);
  assert.deepEqual(first.body.plan.slides[1].drawn, undefined);
  post = await drawAll(id, [1]);
  assert.deepEqual(post.media.map((item) => item.name), post.plan.slides.map((slide) => path.basename(untilde(slide.drawn.file))));
  assert.deepEqual(post.plan.slides.map((slide) => [slide.drawn.fresh, slide.drawn.over]), [[true, false], [true, true]]);
});

test("a changed slide keeps its old drawing until it is drawn again, then the old drawing goes; a slide that moved keeps its own", async () => {
  const { project } = await projectWith("Changes", []);
  const slides = [{ kind: "cover", title: "SEEDANCE 2.5" }, { kind: "point", title: "1. scene & mood" }, { kind: "point", title: "2. action" }];
  const id = (await s.post("/api/socials-posts", { to: [TIKTOK], for: "tiktok", project: project.id, plan: { kind: "slides", slides } })).body.id;
  let post = await drawAll(id);
  const before = post.plan.slides.map((slide) => untilde(slide.drawn.file));
  // The second slide's words change: its old drawing stays in sight, and it is not drawn as it is now.
  post = (await s.post(`/api/socials-posts/${id}`, { plan: { kind: "slides", slides: [slides[0], { ...slides[1], words: "one line." }, slides[2]] } })).body;
  assert.deepEqual(post.plan.slides.map((slide) => slide.drawn.fresh), [true, false, true]);
  assert.equal(post.media.length, 3);
  post = await drawAll(id);
  assert.ok(!fs.existsSync(before[1]), "the drawing it replaced is gone");
  assert.ok(fs.existsSync(before[0]) && fs.existsSync(before[2]));
  // Two slides change places: each keeps its own drawing, and the pictures follow them.
  const drawnNow = post.plan.slides.map((slide) => slide.drawn.file);
  post = (await s.post(`/api/socials-posts/${id}`, { plan: { kind: "slides", slides: [slides[0], slides[2], { ...slides[1], words: "one line." }] } })).body;
  assert.deepEqual(post.plan.slides.map((slide) => [slide.drawn.file, slide.drawn.fresh]), [[drawnNow[0], true], [drawnNow[2], true], [drawnNow[1], true]]);
  assert.deepEqual(post.media.map((item) => item.name), [drawnNow[0], drawnNow[2], drawnNow[1]].map((file) => path.basename(file)));
});

test("nothing goes out while a slide is not drawn as it is now", async () => {
  const { project } = await projectWith("Not drawn", []);
  const id = (await s.post("/api/socials-posts", { text: "Words.", to: [TIKTOK], for: "tiktok", project: project.id, options: { tiktok: { inbox: true, routed: true } }, plan: { kind: "slides", slides: [{ kind: "cover", title: "ONE" }, { kind: "point", title: "two" }] } })).body.id;
  const sent = await s.post(`/api/socials-posts/${id}/send`, { agreed: true });
  assert.deepEqual([sent.status, sent.body.error], [409, "Not posted. The slides are still being drawn: try again in a moment."]);
  assert.equal(zernio.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").length, 0);
  await drawAll(id);
  const out = await s.post(`/api/socials-posts/${id}/send`, { agreed: true });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.targets[0].state, "handing");
});

test("the outro picture you pick is kept for your next carousels; an agent's only while none is kept", async () => {
  const { project, files } = await projectWith("Outro", ["outro-lets-connect.jpg", "other.jpg"]);
  assert.equal((await look()).outro, null);
  const first = (await s.post("/api/socials-posts", { for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "outro", pictures: [{ project: project.id, file: files["outro-lets-connect.jpg"] }] }] } })).body;
  assert.deepEqual((await look()).outro, { project: project.id, file: files["outro-lets-connect.jpg"] });
  // A later carousel's outro without a picture of its own shows the kept one: its key says so.
  const later = (await s.post("/api/socials-posts", { for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "outro" }] } })).body;
  const kept = slideKey(later.plan.slides[0], await look());
  assert.notEqual(kept, slideKey(later.plan.slides[0], { ...(await look()), outro: null }));
  // An agent's outro picture does not take the place of the kept one. Yours does.
  await s.post("/api/socials-posts", { for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "outro", pictures: [{ project: project.id, file: files["other.jpg"] }] }] } });
  assert.deepEqual((await look()).outro, { project: project.id, file: files["other.jpg"] }, "picked by you: kept");
  assert.ok(first.id);
});

test("removing a draft drops its drawings, unless another post shows them", async () => {
  const { project } = await projectWith("Removed", []);
  const id = (await s.post("/api/socials-posts", { to: [TIKTOK], for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "cover", title: "GONE" }] } })).body.id;
  const post = await drawAll(id);
  const file = untilde(post.plan.slides[0].drawn.file);
  assert.ok(fs.existsSync(file));
  assert.equal((await s.post(`/api/socials-posts/${id}/remove`, {})).status, 200);
  assert.ok(!fs.existsSync(file), "its drawing went with it");
  assert.ok(!fs.existsSync(path.dirname(file)), "and its empty folder");
});

test("an agent files slides made in the template: pictures named inside its chat's project, and the answer waits for the drawings and names them", async () => {
  const project = (await s.post("/api/projects", { name: "Agent carousel" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["claude"] });
  await s.answerFrom(room, "claude");
  const door = s.lines(path.join(s.dir, "claude.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const ask = (body) => fetch(`${s.base}/api/door/workspace/socials-draft`, { method: "POST", headers: { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "claude", "X-Abracadabra-Room": room, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (res) => ({ status: res.status, body: await res.json() }));
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "me.png", Cookie: s.pass }, body: png(8, 10) }).then((res) => res.json());
  const place = up.file.slice(project.folder.length + 1);
  const slides = [{ kind: "cover", top: "(my actual setup)", title: "6 AI AGENTS", words: "in one window", pictures: [{ file: place }] }, { kind: "point", title: "the problem", words: "claude in one tab. chatgpt in another." }, { kind: "outro" }];
  // The person's window draws them while the answer waits: here the check draws as the page would.
  const asked = ask({ text: "my actual setup #aiagents", network: "tiktok", kind: "slides", title: "6 AI agents in one window", slides });
  let id = "";
  for (let tries = 0; tries < 80 && !id; tries++) {
    await sleep(50);
    id = (await s.get("/api/socials")).body.posts.find((post) => post.plan?.slides?.[0]?.title === "6 AI AGENTS")?.id || "";
  }
  assert.ok(id, "the draft is there while the answer waits");
  await drawAll(id, [1]);
  const said = await asked;
  assert.equal(said.status, 200, JSON.stringify(said.body));
  assert.equal(said.body.project, project.id);
  assert.deepEqual(said.body.plan.slides[0].pictures, [{ project: project.id, file: up.file }]);
  assert.deepEqual(said.body.drawn.map((one) => [one.slide, one.file.startsWith(`socials/${id}/`), one.full]), [[1, true, false], [2, true, true], [3, true, false]]);
  assert.deepEqual(said.body.needs, [{ what: "Slides", ok: true }, { what: "Pictures", ok: true }, { what: "Slide 2 is too full", ok: false }]);
  // A picture that is not in the chat's project says which slide. With no window to draw them, the answer says so after its wait.
  const outside = await ask({ network: "tiktok", kind: "slides", slides: [{ kind: "cover", pictures: [{ file: "nowhere/me.png" }] }] });
  assert.deepEqual([outside.status, outside.body.error], [400, "Slide 1: me.png is gone, or it is outside its project's folder."]);
  const undrawn = await ask({ network: "tiktok", kind: "slides", slides: [{ kind: "point", title: "nobody draws this" }] });
  assert.deepEqual(undrawn.body.drawn, [{ slide: 1, file: "", full: false }]);
  assert.equal(zernio.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").length, 1, "only the one sent above went out");
});
