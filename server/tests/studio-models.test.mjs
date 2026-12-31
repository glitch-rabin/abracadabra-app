// The Studio's models: Kie's whole menu, and each model's own settings.
// - The list is a short line per model. What a model takes (its shapes, its lengths, its settings, and whether
//   it is made from words, from a picture, or both) is told when it is picked.
// - A model's settings go with the order and stay with the job.
// - A model that starts from a picture says so. One that takes no words is ordered without any.
// How the menu is built from Kie's own description has checks of its own: studio-kie-menu.test.mjs.
// These checks talk to a stand-in for Kie. Nothing is spent, and no real key is read or used.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeKie, png } from "./helpers.mjs";

const KEY = "stand-in-key";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15 } }, env: { KIE_API_KEY: KEY } });
});

after(async () => {
  await s?.stop();
  kie?.stop();
});

const newProject = async (name) => (await s.post("/api/projects", { name })).body;
const make = (fields) => s.post("/api/studio-jobs", { source: "kie", ...fields });
const lines = async () => (await s.get("/api/studio")).body.sources.find((one) => one.id === "kie").models;
const about = (id) => s.get(`/api/studio-sources/kie/models/${encodeURIComponent(id)}`);
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");
/** Wait until a job is over, then give it back. */
async function over(id) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(15);
  }
  throw new Error("the job did not end in time");
}
/** A picture of your own inside the project's folder, to start from. */
function pictureIn(project) {
  const file = path.join(project.folder, "product.png");
  fs.mkdirSync(project.folder, { recursive: true });
  fs.writeFileSync(file, png(8, 8, [10, 200, 90]));
  return file;
}

test("Kie's whole menu is on offer: one short line per model", async () => {
  const models = await lines();
  const pictures = models.filter((one) => one.kind === "picture");
  const videos = models.filter((one) => one.kind === "video");
  assert.ok(pictures.length >= 40 && videos.length >= 40, `a wide menu: ${pictures.length} picture and ${videos.length} video models`);
  // The box starts where it started before.
  assert.deepEqual([pictures[0].id, pictures[0].name], ["nano-banana-2-1", "Nano Banana 2.1"]);
  assert.deepEqual([videos[0].id, videos[0].name], ["bytedance/seedance-2-5-flash", "Seedance 2.5 Flash"]);
  for (const one of models) {
    assert.deepEqual(Object.keys(one).sort(), ["family", "from", "id", "kind", "known", "name", "needs", "takes"], `${one.id}: a short line`);
    assert.ok(one.name && one.family && ["words", "picture", "both"].includes(one.from) && one.known === false, `${one.id}: says what it is`);
    // How many pictures, videos and sound files it can take, and how many it cannot do without.
    for (const kind of ["picture", "video", "sound"]) assert.ok(Number.isInteger(one.takes[kind]) && one.needs[kind] <= one.takes[kind], `${one.id}: ${kind}`);
    assert.equal(one.from === "picture", one.needs.picture + one.needs.video + one.needs.sound > 0, `${one.id}: what it needs fits how it starts`);
  }
  const by = Object.fromEntries(models.map((one) => [one.id, one]));
  assert.deepEqual([by["nano-banana-2-1"].takes, by["nano-banana-2-1"].needs], [{ picture: 10, video: 0, sound: 0 }, { picture: 0, video: 0, sound: 0 }]);
  assert.deepEqual(by["kling/ai-avatar-standard"].needs, { picture: 1, video: 0, sound: 1 }, "a talking person needs a picture and a voice");
  assert.deepEqual(by["topaz/video-upscale"].needs, { picture: 0, video: 1, sound: 0 });
  const ids = models.map((one) => one.id);
  assert.equal(new Set(ids).size, ids.length, "no model twice");
});

test("what a model takes is told when it is picked, for each way it is made", async () => {
  const pair = (await about("seedream/4.5-text-to-image")).body;
  assert.deepEqual([pair.name, pair.from, pair.known], ["Seedream 4.5", "both", true]);
  assert.deepEqual(pair.modes.words.shapes, ["1:1", "4:3", "3:4", "16:9", "9:16", "2:3", "3:2", "21:9"]);
  assert.deepEqual(pair.modes.words.settings.map((one) => [one.id, one.name, one.start, one.choices.map((choice) => choice.name)]), [["quality", "Quality", "basic", ["Basic", "High"]]]);
  assert.equal(pair.modes.picture.words, "required");

  const video = (await about("bytedance/seedance-2-5-flash")).body;
  assert.deepEqual([video.modes.words.seconds, video.modes.words.second, video.modes.words.shape], [[4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30], 5, "9:16"]);
  assert.deepEqual([video.modes.picture.decides, video.modes.picture.words], [true, "optional"], "a picture it starts from decides the shape, and words are up to you");
  // Its places for what you add: a first and a last frame, and references of every kind.
  assert.deepEqual(video.modes.picture.places.map((one) => [one.id, one.kind, one.name, one.most, one.need]), [
    ["first_frame_url", "picture", "First frame", 1, false],
    ["last_frame_url", "picture", "Last frame", 1, false],
    ["reference_image_urls", "picture", "Reference pictures", 10, false],
    ["reference_video_urls", "video", "Reference videos", 5, false],
    ["reference_audio_urls", "sound", "Reference sound", 5, false],
  ]);
  assert.match(video.modes.picture.places[0].about, /Cannot be used simultaneously with reference_image_urls/, "Kie's own sentence about a place comes with it");

  assert.equal((await about("google/imagen4")).body.modes.picture, null, "made from words only");
  const tool = (await about("topaz/image-upscale")).body;
  assert.deepEqual([tool.from, tool.modes.words, tool.modes.picture.words], ["picture", null, ""], "made from a picture only, and it takes no words");
  assert.deepEqual(tool.modes.picture.places.map((one) => [one.name, one.need, one.maxMB]), [["Picture", true, 10]]);

  const none = await about("no/such-model");
  assert.deepEqual([none.status, none.body.error], [404, "That model is not on the list."]);
});

test("a model's own settings go with the order, and stay with the job", async () => {
  const project = await newProject("Settings");
  let from = kie.calls.length;
  const job = await over((await make({ project: project.id, kind: "picture", model: "seedream/4.5-text-to-image", prompt: "A red kite", shape: "16:9", settings: { quality: "high" } })).body.id);
  assert.deepEqual([job.state, job.modelName, job.settings], ["done", "Seedream 4.5", { quality: "high" }]);
  assert.deepEqual(orders(from)[0].body, { model: "seedream/4.5-text-to-image", input: { prompt: "A red kite", aspect_ratio: "16:9", quality: "high" } });

  // Nothing picked: what Kie requires goes at its start.
  from = kie.calls.length;
  const plain = await over((await make({ project: project.id, kind: "picture", model: "seedream/4.5-text-to-image", prompt: "A red kite", shape: "16:9" })).body.id);
  assert.deepEqual(plain.settings, {});
  assert.equal(orders(from)[0].body.input.quality, "basic");

  // "Auto" leaves a setting to the model: it is not sent and not kept. A setting the model does not have is let go.
  from = kie.calls.length;
  const auto = await over((await make({ project: project.id, kind: "picture", model: "gpt-image-2-text-to-image", prompt: "A red kite", shape: "1:1", settings: { resolution: "", background: "transparent", nope: "x" } })).body.id);
  assert.deepEqual(auto.settings, { background: "transparent" });
  assert.deepEqual(orders(from)[0].body.input, { prompt: "A red kite", aspect_ratio: "1:1", background: "transparent" });
});

test("a choice the model does not have is refused before anything is sent", async () => {
  const project = await newProject("Refused");
  const from = kie.calls.length;
  const { status, body } = await make({ project: project.id, kind: "picture", model: "seedream/4.5-text-to-image", prompt: "A red kite", shape: "1:1", settings: { quality: "ultra" } });
  assert.deepEqual([status, body.error], [400, 'Seedream 4.5 has no "ultra" for Quality. Pick it again.']);
  assert.equal(kie.calls.length, from, "Kie heard nothing");
  assert.deepEqual((await s.get("/api/studio")).body.jobs.filter((one) => one.project === project.id), []);
});

test("a model that starts from a picture says so, and one that takes no words is ordered without any", async () => {
  const project = await newProject("Tools");
  const mine = pictureIn(project);
  const tool = { project: project.id, kind: "picture", model: "topaz/image-upscale" };
  let from = kie.calls.length;
  const none = await make({ ...tool, prompt: "Bigger" });
  assert.deepEqual([none.status, none.body.error], [400, "Topaz Image Upscale starts from a picture. Add one with the paperclip, or pick another model."]);
  assert.equal(kie.calls.length, from, "Kie heard nothing");

  // No words at all: the picture and the model's own setting are the whole order.
  const job = await over((await make({ ...tool, prompt: "", from: mine, settings: { upscale_factor: "4" } })).body.id);
  assert.deepEqual([job.state, job.prompt, job.settings], ["done", "", { upscale_factor: "4" }]);
  const [asked] = orders(from);
  assert.equal(asked.body.model, "topaz/image-upscale");
  assert.deepEqual(Object.keys(asked.body.input).sort(), ["image_url", "upscale_factor"]);
  assert.match(asked.body.input.image_url, /\/uploads\/\d+-picture\.png$/);
  assert.equal(asked.body.input.upscale_factor, "4");
  assert.equal(job.files.length, 1, "what it made was kept");
  // Words typed for a model that takes none are let go: they are not sent, and not kept with the job.
  from = kie.calls.length;
  const typed = await over((await make({ ...tool, prompt: "Bigger, please", from: mine })).body.id);
  assert.equal(typed.prompt, "");
  assert.equal("prompt" in orders(from)[0].body.input, false);

  // A video whose words are up to you starts from the picture alone.
  from = kie.calls.length;
  const silent = await over((await make({ project: project.id, kind: "video", model: "grok-imagine/text-to-video", prompt: "", from: mine, seconds: 6 })).body.id);
  assert.equal(silent.state, "done");
  assert.equal(orders(from)[0].body.model, "grok-imagine/image-to-video");
  assert.equal("prompt" in orders(from)[0].body.input, false);

  // From words alone, there have to be words.
  const wordless = await make({ project: project.id, kind: "video", model: "grok-imagine/text-to-video", prompt: "  " });
  assert.deepEqual([wordless.status, wordless.body.error], [400, "Say what to make first."]);
  // Words that Kie requires also with a picture.
  const needed = await make({ project: project.id, kind: "picture", model: "seedream/4.5-text-to-image", prompt: "", from: mine });
  assert.deepEqual([needed.status, needed.body.error], [400, "Say what to make first."]);
});

test("a model made from words only says so when a picture comes with it", async () => {
  const project = await newProject("Words only");
  const from = kie.calls.length;
  const { status, body } = await make({ project: project.id, kind: "picture", model: "google/imagen4", prompt: "A red kite", from: pictureIn(project) });
  assert.deepEqual([status, body.error], [400, "Imagen 4 does not start from a picture. Pick another model, or take the picture away."]);
  assert.equal(kie.calls.length, from, "Kie heard nothing, and the picture stayed here");
});
