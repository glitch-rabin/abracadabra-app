// What you add to the Studio's box: several pictures, a first and a last frame, a video, a sound file.
// - A file from your disk is brought into the project first. Pictures, videos and sound files are taken.
// - An order names what was added. Each thing goes into the model's own place for it: Kie gets each file handed
//   over under a plain name and its address in the right field, Higgsfield's program gets each file under the
//   program's own flag.
// - What a model cannot take, or still needs, is said before anything is sent.
// Where a thing goes among a model's places is decided in web/studio-fit.js (studio-fit.test.mjs), and which
// places a Kie model has in server/studio-kie-menu.mjs (studio-kie-menu.test.mjs).
// These checks talk to stand-ins for Kie and for Higgsfield's program. Nothing is spent, nothing goes online.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeKie, fakeHiggsfield, png } from "./helpers.mjs";
import { Studio } from "../studio.mjs";

const KEY = "stand-in-key";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let higgs;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, maxMaterialMB: 8 } }, env: { KIE_API_KEY: KEY }, prepare: ({ bin }) => higgs.install(bin) });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

const newProject = async (name) => (await s.post("/api/projects", { name })).body;
const make = (fields) => s.post("/api/studio-jobs", { source: "kie", ...fields });
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");
async function over(id) {
  for (let tries = 0; tries < 500; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(15);
  }
  throw new Error("the job did not end in time");
}
/** A file of your own inside the project's folder. Its bytes say which one it is. */
function fileIn(project, name, bytes = Buffer.from(`the bytes of ${name}`)) {
  const file = path.join(project.folder, name);
  fs.mkdirSync(project.folder, { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}
const pictureIn = (project, name, colour = [10, 200, 90]) => fileIn(project, name, png(8, 8, colour));
const bring = (project, name, data, type = "application/octet-stream") => fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": type, "X-File-Name": encodeURIComponent(name), Cookie: s.pass }, body: data });

test("a picture, a video or a sound file from your disk is brought into the project, and says what it is", async () => {
  const project = await newProject("Bring more");
  const taken = [];
  for (const [name, kind] of [["Me.png", "picture"], ["walk.mp4", "video"], ["Dance.MOV", "video"], ["voice.mp3", "sound"], ["line.wav", "sound"]]) {
    const res = await bring(project, name, Buffer.from(`bytes of ${name}`));
    const body = await res.json();
    assert.deepEqual([res.status, body.kind, body.name], [200, kind, name], name);
    assert.ok(body.file.startsWith(path.join(project.folder, "studio", "refs") + "/"));
    taken.push(body.file);
  }
  // Anything else is not taken, and the answer says what is.
  const other = await bring(project, "notes.txt", "plain words");
  assert.deepEqual([other.status, (await other.json()).error], [415, "The box takes pictures (PNG, JPEG, WebP), videos (MP4, MOV) and sound files (MP3, WAV, M4A)."]);
  assert.equal((await bring(project, "page.html", "<p>hi</p>")).status, 415);
  // A video may be bigger than a file in a chat. Past the Studio's own limit it is refused, with the limit.
  const big = await bring(project, "long.mp4", Buffer.alloc(9_000_000, 1));
  assert.deepEqual([big.status, (await big.json()).error], [413, "That file is too big. The limit is 8 MB."]);
  // What was brought in is something to start from, not something that was made.
  assert.deepEqual((await s.get(`/api/projects/${project.id}/made`)).body.items, []);
});

test("several pictures go to Kie as the model's own list: each one is handed over first, under a plain name", async () => {
  const project = await newProject("Several");
  const mine = [pictureIn(project, "me.png", [200, 10, 10]), pictureIn(project, "jacket.png", [10, 10, 200]), pictureIn(project, "street.jpg", [10, 200, 10])];
  const [from, uploads] = [kie.calls.length, kie.uploads.length];
  const made = await make({ project: project.id, kind: "picture", model: "nano-banana-2-1", prompt: "Me in that jacket on that street", shape: "4:5", given: mine.map((file) => ({ file })) });
  assert.equal(made.status, 200, made.body?.error);
  const job = await over(made.body.id);
  assert.equal(job.state, "done");

  const handed = kie.uploads.slice(uploads);
  assert.deepEqual(handed.map((one) => one.name), ["picture.png", "picture.png", "picture.jpg"], "plain names: what your files are called stays on your Mac");
  assert.deepEqual(handed.map((one) => one.bytes.equals(fs.readFileSync(mine[handed.indexOf(one)]))), [true, true, true], "the very files, in the order they were added");
  const [asked] = orders(from);
  assert.equal(asked.body.model, "nano-banana-2-1");
  assert.equal(asked.body.input.image_input.length, 3);
  assert.deepEqual(asked.body.input.image_input.map((address) => /\/uploads\/(\d+)-picture\.(png|jpg)$/.exec(address)?.[1]), [1, 2, 3].map((n) => String(uploads + n)), "their addresses, in the same order");
  // The job remembers what was added, and where each thing went.
  assert.deepEqual(job.given.map((one) => [path.basename(one.file), one.kind, one.place]), [["me.png", "picture", "image_input"], ["jacket.png", "picture", "image_input"], ["street.jpg", "picture", "image_input"]]);
  assert.equal(job.from, mine[0], "the first picture is still told the old way");
});

test("a talking person: the picture and the sound file each go into the model's own field", async () => {
  const project = await newProject("Talking");
  const face = pictureIn(project, "face.png");
  const voice = fileIn(project, "voice.mp3");
  const [from, uploads] = [kie.calls.length, kie.uploads.length];
  const job = await over((await make({ project: project.id, kind: "video", model: "kling/ai-avatar-standard", prompt: "She looks into the camera and speaks", given: [{ file: voice }, { file: face }] })).body.id);
  assert.equal(job.state, "done", job.error);
  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name), ["sound.mp3", "picture.png"]);
  const [asked] = orders(from);
  assert.equal(asked.body.model, "kling/ai-avatar-standard");
  assert.match(asked.body.input.image_url, /-picture\.png$/);
  assert.match(asked.body.input.audio_url, /-sound\.mp3$/);
  assert.equal(asked.body.input.prompt, "She looks into the camera and speaks");
  assert.deepEqual(job.given.map((one) => [one.kind, one.place]), [["sound", "audio_url"], ["picture", "image_url"]]);

  // Without the voice nothing is sent, and the answer says what is missing.
  const before = kie.calls.length;
  const half = await make({ project: project.id, kind: "video", model: "kling/ai-avatar-standard", prompt: "She speaks", given: [{ file: face }] });
  assert.deepEqual([half.status, half.body.error], [400, "Kling AI Avatar Standard also needs a sound file. Add one with the paperclip."]);
  const none = await make({ project: project.id, kind: "video", model: "kling/ai-avatar-standard", prompt: "She speaks" });
  assert.deepEqual([none.status, none.body.error], [400, "Kling AI Avatar Standard starts from a picture and a sound file. Add them with the paperclip, or pick another model."]);
  assert.equal(kie.calls.length, before, "nothing went to Kie");
});

test("a first and a last frame go where you put them, and a video to move like goes with its picture", async () => {
  const project = await newProject("Frames");
  const [first, last, clip] = [pictureIn(project, "first.png", [1, 2, 3]), pictureIn(project, "last.png", [3, 2, 1]), fileIn(project, "dance.mp4")];
  let from = kie.calls.length;
  const job = await over((await make({ project: project.id, kind: "video", model: "bytedance/seedance-2-5", prompt: "The camera pulls back", shape: "9:16", seconds: 5, given: [{ file: last, place: "last_frame_url" }, { file: first, place: "first_frame_url" }] })).body.id);
  assert.equal(job.state, "done", job.error);
  let [asked] = orders(from);
  assert.match(asked.body.input.first_frame_url, /-picture\.png$/);
  assert.match(asked.body.input.last_frame_url, /-picture\.png$/);
  assert.notEqual(asked.body.input.first_frame_url, asked.body.input.last_frame_url);
  assert.equal(asked.body.input.aspect_ratio, "adaptive", "the first frame decides the shape");
  assert.equal(job.shape, "", "so the job has none of its own");
  assert.deepEqual(job.given.map((one) => [path.basename(one.file), one.place]), [["last.png", "last_frame_url"], ["first.png", "first_frame_url"]]);

  // Two pictures without a place of their own are references: the shape stays the one you picked.
  from = kie.calls.length;
  await over((await make({ project: project.id, kind: "video", model: "bytedance/seedance-2-5", prompt: "They meet", shape: "16:9", seconds: 5, given: [{ file: first }, { file: last }] })).body.id);
  [asked] = orders(from);
  assert.deepEqual([asked.body.input.reference_image_urls.length, asked.body.input.first_frame_url, asked.body.input.aspect_ratio], [2, undefined, "16:9"]);

  // A person who moves like the one in a video.
  from = kie.calls.length;
  const uploads = kie.uploads.length;
  const moved = await over((await make({ project: project.id, kind: "video", model: "kling-3.0/motion-control", given: [{ file: first }, { file: clip }] })).body.id);
  assert.equal(moved.state, "done", moved.error);
  [asked] = orders(from);
  assert.deepEqual([asked.body.input.input_urls.length, asked.body.input.video_urls.length, "prompt" in asked.body.input], [1, 1, false]);
  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name), ["picture.png", "video.mp4"]);
  assert.ok(kie.uploads.at(-1).bytes.equals(fs.readFileSync(clip)), "the very video was handed over");
});

test("what a model cannot take is said before anything is sent", async () => {
  const project = await newProject("Refused");
  const [picture, clip, voice] = [pictureIn(project, "a.png"), fileIn(project, "clip.mp4"), fileIn(project, "voice.wav")];
  const before = [kie.calls.length, kie.uploads.length];
  const ask = async (fields) => {
    const res = await make({ project: project.id, kind: "picture", model: "nano-banana-2-1", prompt: "A kite", ...fields });
    return [res.status, res.body.error];
  };
  assert.deepEqual(await ask({ given: [{ file: picture }, { file: clip }] }), [400, "Nano Banana 2.1 takes no video. Pick another model, or take the video away."]);
  assert.deepEqual(await ask({ given: [{ file: voice }] }), [400, "Nano Banana 2.1 takes no sound file. Pick another model, or take the sound file away."]);
  assert.deepEqual(await ask({ given: Array.from({ length: 11 }, () => ({ file: picture })) }), [400, "Nano Banana 2.1 takes at most 10 pictures. Take one away."]);
  assert.deepEqual(await ask({ model: "google/imagen4", given: [{ file: picture }] }), [400, "Imagen 4 does not start from a picture. Pick another model, or take the picture away."]);
  // A file that is not there, one outside the project, and one that is no picture, video or sound.
  assert.deepEqual(await ask({ given: [{ file: path.join(project.folder, "gone.png") }] }), [400, "That file is gone, or it is outside this project's folder."]);
  assert.deepEqual(await ask({ given: [{ file: "/etc/hosts" }] }), [400, "That file is gone, or it is outside this project's folder."]);
  assert.deepEqual(await ask({ given: [{ file: fileIn(project, "notes.txt") }] }), [400, "The box takes pictures (PNG, JPEG, WebP), videos (MP4, MOV) and sound files (MP3, WAV, M4A)."]);
  assert.deepEqual(await ask({ given: "not a list" }), [400, "The box takes pictures (PNG, JPEG, WebP), videos (MP4, MOV) and sound files (MP3, WAV, M4A)."]);
  // A file bigger than the model's place takes, as Kie's own words about that place say.
  const heavy = fileIn(project, "heavy.png", Buffer.alloc(5_400_000, 7));
  assert.deepEqual(await ask({ kind: "picture", model: "recraft/remove-background", given: [{ file: heavy }] }), [400, "heavy.png is 5.4 MB. Recraft Remove Background takes a picture of up to 5 MB."]);
  assert.deepEqual([kie.calls.length, kie.uploads.length], before, "nothing went to Kie, and no file was handed over");
});

test("one picture named the old way still starts a job, and trying again keeps everything that was added", async () => {
  const project = await newProject("Old and again");
  const picture = pictureIn(project, "old.png");
  let from = kie.calls.length;
  const old = await over((await make({ project: project.id, kind: "picture", model: "nano-banana-2-1", prompt: "Night", shape: "1:1", from: picture })).body.id);
  assert.deepEqual([old.state, old.from, old.given.map((one) => [one.kind, one.place])], ["done", picture, [["picture", "image_input"]]]);
  assert.equal(orders(from)[0].body.input.image_input.length, 1);

  // A job that failed is ordered again with what it carries: the same things in the same places.
  const [face, voice] = [pictureIn(project, "face.png"), fileIn(project, "voice.mp3")];
  const failed = await over((await make({ project: project.id, kind: "video", model: "kling/ai-avatar-standard", prompt: "fail: the voice is too short", given: [{ file: face }, { file: voice }] })).body.id);
  assert.equal(failed.state, "failed");
  from = kie.calls.length;
  const again = await over((await make({ project: project.id, kind: failed.kind, model: failed.model, prompt: "She speaks", given: failed.given })).body.id);
  assert.equal(again.state, "done", again.error);
  assert.deepEqual(Object.keys(orders(from)[0].body.input).sort(), ["audio_url", "image_url", "prompt"]);
});

test("Higgsfield's program gets each thing as a file, under the program's own flag for its place", async () => {
  const project = await newProject("Higgsfield places");
  const [first, last, extra, clip, voice] = [pictureIn(project, "first.png"), pictureIn(project, "last.png"), pictureIn(project, "extra.png"), fileIn(project, "move.mp4"), fileIn(project, "voice.mp3")];
  const order = (fields) => s.post("/api/studio-jobs", { source: "higgsfield", project: project.id, ...fields });
  const lastCreate = () => higgs.asked().filter((words) => words[0] === "generate" && words[1] === "create").at(-1);
  const flagsOf = (words) => words.reduce((list, word, at) => (/^--(start-image|end-image|image|video|audio)$/.test(word) ? [...list, [word, path.basename(words[at + 1])]] : list), []);

  // What the program says a model takes becomes its places.
  const about = (await s.get("/api/studio-sources/higgsfield/models/seedance_2")).body;
  assert.deepEqual(about.modes.picture.places.map((one) => [one.id, one.kind, one.name, one.most, one.need]), [
    ["start_image", "picture", "First frame", 1, false],
    ["end_image", "picture", "Last frame", 1, false],
    ["image_references", "picture", "Reference pictures", 9, false],
    ["video_references", "video", "Reference videos", 3, false],
    ["audio_references", "sound", "Reference sound", 3, false],
  ]);
  assert.deepEqual(about.modes.words.places.length, 5, "the same places from words: none is needed");

  // A first and a last frame.
  let job = await over((await order({ kind: "video", model: "seedance_2", prompt: "Pull back", given: [{ file: first, place: "start_image" }, { file: last, place: "end_image" }] })).body.id);
  assert.equal(job.state, "done", job.error);
  assert.deepEqual(flagsOf(lastCreate()), [["--start-image", "first.png"], ["--end-image", "last.png"]]);

  // Several pictures, a video and a sound file: references, each under its flag, pictures one flag per file.
  job = await over((await order({ kind: "video", model: "seedance_2", prompt: "They dance", given: [{ file: first }, { file: extra }, { file: clip }, { file: voice }] })).body.id);
  assert.equal(job.state, "done", job.error);
  assert.deepEqual(flagsOf(lastCreate()), [["--image", "first.png"], ["--image", "extra.png"], ["--video", "move.mp4"], ["--audio", "voice.mp3"]]);
  assert.deepEqual(job.given.map((one) => one.place), ["image_references", "image_references", "video_references", "audio_references"]);

  // A model without a place for a video says so, and the program is not started.
  const asked = higgs.asked().length;
  const no = await order({ kind: "picture", model: "nano_banana_2", prompt: "A kite", given: [{ file: clip }] });
  assert.deepEqual([no.status, no.body.error], [400, "Nano Banana Pro takes no video. Pick another model, or take the video away."]);
  assert.equal(higgs.asked().filter((words) => words[1] === "create").length, higgs.asked().slice(0, asked).filter((words) => words[1] === "create").length);
});

test("a Higgsfield tool that takes a picture and no words is ordered with the picture alone", async () => {
  const project = await newProject("Higgsfield tool");
  const picture = pictureIn(project, "portrait.png");
  const about = (await s.get("/api/studio-sources/higgsfield/models/image_background_remover")).body;
  assert.deepEqual([about.from, about.modes.words, about.modes.picture.words, about.modes.picture.places.map((one) => [one.name, one.most, one.need])], ["picture", null, "", [["Reference picture", 1, true]]]);
  // Without the picture it says what it needs. With it, the program is asked with the file and no words.
  const order = (fields) => s.post("/api/studio-jobs", { source: "higgsfield", project: project.id, kind: "picture", model: "image_background_remover", ...fields });
  const none = await order({});
  assert.deepEqual([none.status, none.body.error], [400, "Background Remover starts from a picture. Add one with the paperclip, or pick another model."]);
  const job = await over((await order({ prompt: "these words are not for it", given: [{ file: picture }] })).body.id);
  assert.equal(job.state, "done", job.error);
  const words = higgs.asked().filter((asked) => asked[0] === "generate" && asked[1] === "create").at(-1);
  assert.deepEqual(words.map((word) => (word === picture ? "FILE" : word)), ["generate", "create", "image_background_remover", "--image", "FILE", "--json"]);
  assert.equal(job.prompt, "", "words that the model does not take are let go");
});

test("a job kept from before, with one picture said the old way, still shows what it started from", async () => {
  const project = await newProject("Kept from before");
  const picture = pictureIn(project, "then.png");
  // As the file looked before a job carried a list of what was added: one picture under "from".
  const file = path.join(s.home, "studio.json");
  const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { jobs: [], sources: [] };
  kept.jobs.push({ id: "oldjob000001", project: project.id, source: "kie", kind: "picture", model: "nano-banana-2-1", modelName: "Nano Banana 2.1", prompt: "Night", shape: "1:1", seconds: 0, settings: {}, from: picture, by: "you", state: "failed", error: "It did not work then.", task: "task_then", files: [], credits: null, at: "2026-11-21T10:00:00.000Z", doneAt: "2026-11-21T10:01:00.000Z" });
  fs.writeFileSync(file, JSON.stringify(kept));
  await s.restart();
  const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === "oldjob000001");
  assert.deepEqual([job.from, job.given], [picture, [{ file: picture, kind: "picture", place: "" }]]);
  // Tried again as the page does it, it is ordered with that picture.
  const from = kie.calls.length;
  const again = await over((await make({ project: project.id, kind: job.kind, model: job.model, prompt: job.prompt, shape: job.shape, given: job.given })).body.id);
  assert.equal(again.state, "done", again.error);
  assert.equal(orders(from)[0].body.input.image_input.length, 1);
});

test("a result pulled in from a source's library never writes over a file that is there", async () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "abra-pull-"));
  const project = { id: "p1", name: "Pull", folder: path.join(home, "work") };
  const studio = new Studio({ home, store: { projects: new Map([[project.id, project]]), folderOf: () => project.folder }, emit: () => {}, claim: () => {}, pageIn: () => "", programs: { dirs: () => [], path: () => "" } });
  const item = { id: "abcd1234", url: "https://example.com/boat.png", kind: "picture", prompt: "A boat" };
  studio.sources.set("made-up", { id: "made-up", name: "Made up", library: async () => [item], fetchAsset: async () => ({ bytes: Buffer.from("from the library"), type: "image/png" }) });
  try {
    const first = await studio.pullCloudItem(project, { source: "made-up", id: item.id });
    fs.writeFileSync(first.fullPath, "what you made of it");
    const second = await studio.pullCloudItem(project, { source: "made-up", id: item.id });
    assert.notEqual(second.fullPath, first.fullPath);
    assert.deepEqual([first, second].map((one) => fs.readFileSync(one.fullPath, "utf8")), ["what you made of it", "from the library"]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
