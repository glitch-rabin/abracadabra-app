// The Studio: make a picture or a video with words.
// - The server asks a generation service (Kie.ai) with your own key, waits for the result and saves it into the
//   project's folder, under studio/. The key comes from the Mac's Keychain; it is never written to a file and
//   never sent to the page.
// - A picture you start from (to change it, or to bring it to life) is handed to the service first.
// - Everything made in a project is listed in one place: what the Studio made and what agents made in chats.
// - A video is served the way a player asks for it: in pieces.
// Where things are made (the sources: Kie accounts, Higgsfield) and how a key gets here has checks of its own:
// studio-sources.test.mjs and studio-higgsfield.test.mjs. These here make things through Kie.
// These checks talk to a stand-in for the service. Nothing is spent, and no real key is read or used.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, fakeKeychain, listen, png } from "./helpers.mjs";
import { TINY_VIDEO } from "./media.mjs";

const KEY = "stand-in-key";
const BLOCK = ["Here is the page.", "", "```html", "<!doctype html>", "<html><head><title>From a block</title></head><body><h1>Hello</h1></body></html>", "```"].join("\n");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let s; // has the key
let bare; // has no key
let wrong; // has a key the service does not accept
let keychain; // a stand-in for the Mac's Keychain
let keyed; // reads its key from that Keychain, as the installed app does

before(async () => {
  kie = await fakeKie({ key: KEY });
  const studio = { base: kie.base, uploads: kie.base, pollMs: 15 };
  s = await startServer({
    config: { studio },
    env: { KIE_API_KEY: KEY },
    agents: (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl")), fakeAgent("writer", path.join(dir, "writer.jsonl"), { says: BLOCK })],
  });
  bare = await startServer({ config: { studio } });
  wrong = await startServer({ config: { studio }, env: { KIE_API_KEY: "not-the-key" } });
  keychain = fakeKeychain();
  keyed = await startServer({ config: { studio }, env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
});

after(async () => {
  await s?.stop();
  await bare?.stop();
  await wrong?.stop();
  await keyed?.stop();
  kie?.stop();
});

const newProject = async (name, server = s) => (await server.post("/api/projects", { name })).body;
const make = (fields, server = s) => server.post("/api/studio-jobs", fields);
/** Wait until a job is over, then give it back. */
async function over(id, server = s) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await server.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(15);
  }
  throw new Error("the job did not end in time");
}
const say = async (room, agent, text) => {
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent);
};
const tasksSince = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");

/** How the first Kie account is, as the page is told: "ready", "key" (none here) or "refused". */
const kieState = async (server) => (await server.get("/api/studio")).body.sources.find((one) => one.id === "kie").state;

test("the Studio says whether your key is there, never the key itself", async () => {
  assert.equal(await kieState(s), "ready");
  assert.ok(!JSON.stringify((await s.get("/api/studio")).body).includes(KEY), "the key is not in what the page gets");
  assert.equal(await kieState(bare), "key");
});

test("a picture is made from words: the service is asked with your key, and the result lands in the project's folder", async () => {
  const project = await newProject("Kites");
  const from = kie.calls.length;
  const started = await make({ project: project.id, kind: "picture", prompt: "A red kite over a harbour", shape: "9:16", model: "nano-banana" });
  assert.equal(started.status, 200);
  assert.ok(["waiting", "making"].includes(started.body.state));
  const job = await over(started.body.id);

  assert.equal(job.state, "done");
  assert.equal(job.files.length, 1);
  assert.match(job.files[0], /\/studio\/a-red-kite-over-a-harbour-[a-z0-9]+\.png$/);
  assert.ok(job.files[0].startsWith(project.folder + "/"), "inside the project's own folder");
  assert.equal(fs.readFileSync(job.files[0]).subarray(1, 4).toString(), "PNG");
  assert.equal(job.credits, 4, "what it cost, as the service reported it");

  const [asked] = tasksSince(from);
  assert.equal(asked.auth, `Bearer ${KEY}`);
  assert.equal(asked.body.model, "google/nano-banana");
  assert.deepEqual(asked.body.input, { prompt: "A red kite over a harbour", output_format: "png", aspect_ratio: "9:16" });
  // The finished file is fetched from a host of its own. Your key does not go there.
  assert.deepEqual([kie.fetched.at(-1).path.endsWith("/result.png"), kie.fetched.at(-1).auth], [true, ""]);
});

test("a picture you start from is handed to the service first, and the model that changes pictures is asked", async () => {
  const project = await newProject("Edits");
  const mine = path.join(project.folder, "product.png");
  fs.mkdirSync(project.folder, { recursive: true });
  fs.writeFileSync(mine, png(8, 8, [10, 200, 90]));
  const from = kie.calls.length;
  const uploadsBefore = kie.uploads.length;
  const job = await over((await make({ project: project.id, kind: "picture", prompt: "Put it on a marble table", shape: "1:1", model: "nano-banana", from: mine })).body.id);
  assert.equal(job.state, "done");

  const upload = kie.uploads.at(-1);
  assert.equal(kie.uploads.length, uploadsBefore + 1);
  assert.equal(upload.name, "picture.png", "it goes out under a plain name: the name of your file stays on your Mac");
  assert.ok(upload.bytes.equals(fs.readFileSync(mine)), "the very file was handed over");
  const [asked] = tasksSince(from);
  assert.equal(asked.body.model, "google/nano-banana-edit");
  assert.equal(asked.body.input.image_urls.length, 1);
  assert.match(asked.body.input.image_urls[0], /\/uploads\/\d+-picture\.png$/);

  // The other picture model takes a picture in the same request.
  const more = kie.calls.length;
  await over((await make({ project: project.id, kind: "picture", prompt: "Make it night", shape: "4:5", model: "nano-banana-2-1", from: mine })).body.id);
  const [second] = tasksSince(more);
  assert.equal(second.body.model, "nano-banana-2-1");
  assert.equal(second.body.input.aspect_ratio, "4:5");
  assert.equal(second.body.input.image_input.length, 1);
});

test("a video is made from words, or from a picture as its first frame", async () => {
  const project = await newProject("Clips");
  const from = kie.calls.length;
  const job = await over((await make({ project: project.id, kind: "video", prompt: "She holds the bottle up and smiles", shape: "9:16", model: "seedance-2-5-flash", seconds: 5 })).body.id);
  assert.equal(job.state, "done");
  assert.match(job.files[0], /\/studio\/she-holds-the-bottle-up-and-smiles-[a-z0-9]+\.mp4$/);
  assert.ok(fs.readFileSync(job.files[0]).equals(TINY_VIDEO));
  const [asked] = tasksSince(from);
  assert.equal(asked.body.model, "bytedance/seedance-2-5-flash");
  assert.deepEqual([asked.body.input.aspect_ratio, asked.body.input.duration, asked.body.input.first_frame_url], ["9:16", 5, undefined]);

  // From a picture: it becomes the first frame, and the shape follows the picture.
  const frame = path.join(project.folder, "frame.png");
  fs.writeFileSync(frame, png());
  const more = kie.calls.length;
  await over((await make({ project: project.id, kind: "video", prompt: "Slow push in", shape: "16:9", model: "seedance-2-5-flash", seconds: 10, from: frame })).body.id);
  const [second] = tasksSince(more);
  assert.match(second.body.input.first_frame_url, /\/uploads\/\d+-picture\.png$/);
  assert.deepEqual([second.body.input.aspect_ratio, second.body.input.duration], ["adaptive", 10]);

  // The other video model has two names: one for words, one for a picture.
  const last = kie.calls.length;
  await over((await make({ project: project.id, kind: "video", prompt: "A wave rolls in", shape: "16:9", model: "grok-imagine", seconds: 6 })).body.id);
  await over((await make({ project: project.id, kind: "video", prompt: "The wave freezes", shape: "16:9", model: "grok-imagine", seconds: 6, from: frame })).body.id);
  assert.deepEqual(tasksSince(last).map((call) => call.body.model), ["grok-imagine/text-to-video", "grok-imagine/image-to-video"]);
});

test("what is asked for is checked before anything is sent", async () => {
  const project = await newProject("Checks");
  const from = kie.calls.length;
  const ask = async (fields) => {
    const { status, body } = await make({ project: project.id, kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana", ...fields });
    return [status, body.error];
  };
  assert.deepEqual(await ask({ prompt: "  " }), [400, "Say what to make first."]);
  assert.deepEqual(await ask({ model: "no-such-model" }), [400, "Pick a model from the list."]);
  assert.deepEqual(await ask({ kind: "video" }), [400, "Pick a model from the list."], "a picture model cannot make a video");
  assert.deepEqual(await ask({ project: "nope" }), [404, "No such project."]);
  // What is added must be a file inside the project's own folder: a picture, a video or a sound file.
  const outside = path.join(s.dir, "outside.png");
  fs.writeFileSync(outside, png());
  const notes = path.join(project.folder, "notes.txt");
  fs.mkdirSync(project.folder, { recursive: true });
  fs.writeFileSync(notes, "plain words");
  const gone = "That file is gone, or it is outside this project's folder.";
  assert.deepEqual(await ask({ from: outside }), [400, gone]);
  assert.deepEqual(await ask({ from: path.join(project.folder, "missing.png") }), [400, gone]);
  assert.deepEqual(await ask({ from: notes }), [400, "The box takes pictures (PNG, JPEG, WebP), videos (MP4, MOV) and sound files (MP3, WAV, M4A)."]);
  assert.equal(kie.calls.length, from, "the service heard nothing of all that");

  // A shape or a length the model does not know becomes the model's first one.
  const job = await over((await make({ project: project.id, kind: "video", prompt: "Odd sizes", shape: "7:3", model: "seedance-2-5-flash", seconds: 99 })).body.id);
  assert.deepEqual([job.shape, job.seconds], ["9:16", 5]);
});

test("without your key nothing is sent, and the answer says how to add it", async () => {
  const project = await newProject("Empty", bare);
  const from = kie.calls.length;
  const { status, body } = await make({ project: project.id, kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" }, bare);
  assert.equal(status, 400);
  assert.match(body.error, /Add your Kie key first/);
  assert.equal(kie.calls.length, from);
  assert.deepEqual((await bare.get("/api/studio")).body.jobs, []);
});

test("when the service says no, the job says why in plain words and nothing is saved", async () => {
  const project = await newProject("Refused");
  const failed = await over((await make({ project: project.id, kind: "picture", prompt: "fail: The picture was flagged", shape: "1:1", model: "nano-banana" })).body.id);
  assert.deepEqual([failed.state, failed.files], ["failed", []]);
  assert.match(failed.error, /The picture was flagged/);

  const broke = await over((await make({ project: project.id, kind: "picture", prompt: "no credits left", shape: "1:1", model: "nano-banana" })).body.id);
  assert.equal(broke.state, "failed");
  assert.equal(broke.error, "Not enough Kie credits for this. Top up at kie.ai, then try again.");
  assert.ok(!fs.existsSync(path.join(project.folder, "studio")) || fs.readdirSync(path.join(project.folder, "studio")).length === 0);

  // A key the service does not accept.
  const other = await newProject("Wrong key", wrong);
  const refused = await over((await make({ project: other.id, kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" }, wrong)).body.id, wrong);
  assert.equal(refused.state, "failed");
  assert.equal(refused.error, "Kie did not accept your key. Check it at kie.ai/api-key, then add it again.");
  assert.ok(!JSON.stringify(refused).includes("not-the-key"));
});

test("the page is told once that a job is over: the page says so in a note and an alert, and must not say it twice", async () => {
  const project = await newProject("Told once");
  const ears = listen(s);
  try {
    await sleep(60);
    const made = await over((await make({ project: project.id, kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" })).body.id);
    const failed = await over((await make({ project: project.id, kind: "picture", prompt: "fail: The picture was flagged", shape: "1:1", model: "nano-banana" })).body.id);
    await sleep(150);
    const told = (id) => ears.heard().filter((one) => one.type === "studio" && one.data.id === id).map((one) => one.data.state);
    assert.deepEqual(told(made.id).filter((state) => state === "done"), ["done"]);
    assert.equal(told(made.id).at(-1), "done", "and nothing comes after it");
    assert.deepEqual(told(failed.id).filter((state) => state === "failed"), ["failed"]);
    assert.equal(told(failed.id).at(-1), "failed");
  } finally {
    ears.stop();
  }
});

test("a job you stop is not saved, and a job that is over can be removed from the list", async () => {
  const project = await newProject("Stops");
  kie.control.hold = true;
  try {
    const { body: started } = await make({ project: project.id, kind: "picture", prompt: "Never finished", shape: "1:1", model: "nano-banana" });
    await sleep(80);
    assert.equal((await s.post(`/api/studio-jobs/${started.id}/remove`)).status, 409, "a job that is being made is stopped first");
    const stopped = (await s.post(`/api/studio-jobs/${started.id}/stop`)).body;
    assert.equal(stopped.state, "stopped");
    kie.control.hold = false;
    await sleep(120);
    assert.equal((await over(started.id)).state, "stopped", "it stays stopped when the service finishes it later");
    assert.ok(!fs.existsSync(path.join(project.folder, "studio")) || fs.readdirSync(path.join(project.folder, "studio")).length === 0);
    assert.equal((await s.post(`/api/studio-jobs/${started.id}/remove`)).status, 200);
    assert.ok(!(await s.get("/api/studio")).body.jobs.some((job) => job.id === started.id));
    assert.equal((await s.post("/api/studio-jobs/nope/stop")).status, 404);
  } finally {
    kie.control.hold = false;
  }
});

test("a job that was being made when the app restarted is picked up again", async () => {
  const project = await newProject("Restart");
  kie.control.hold = true;
  try {
    const { body: started } = await make({ project: project.id, kind: "picture", prompt: "Survives a restart", shape: "1:1", model: "nano-banana" });
    for (let tries = 0; tries < 100 && !kie.calls.some((call) => call.path === "/api/v1/jobs/recordInfo" && kie.tasks.get(call.query.taskId)?.input.prompt === "Survives a restart"); tries++) await sleep(15);
    const asked = tasksSince(0).length;
    await s.restart();
    assert.equal((await s.get("/api/studio")).body.jobs.find((job) => job.id === started.id).state, "making");
    kie.control.hold = false;
    const job = await over(started.id);
    assert.equal(job.state, "done");
    assert.ok(fs.existsSync(job.files[0]));
    assert.equal(tasksSince(0).length, asked, "it was not ordered a second time: the same job was looked up");
  } finally {
    kie.control.hold = false;
  }
});

test("your credit balance is read from the service", async () => {
  assert.deepEqual((await s.get("/api/studio-credits")).body, { credits: 100.5 });
  const none = await bare.get("/api/studio-credits");
  assert.equal(none.status, 400);
  assert.match(none.body.error, /Add your Kie key first/);
});

test("everything made in a project is listed newest first: by the Studio, and by agents in chats", async () => {
  const project = await newProject("Wall");
  const chat = async () => (await s.post("/api/rooms", { project: project.id })).body.id;
  // A chat for each errand: the stand-in agent acts on "make" wherever it reads it, also in the chat so far.
  const first = await chat();
  const page = await say(first, "maker", "make page: Launch plan");
  const second = await chat();
  await say(second, "maker", "make picture: Logo");
  const third = await chat();
  const clip = await say(third, "maker", "make video: Teaser");
  const fourth = await chat();
  const block = await say(fourth, "writer", "A page please.");
  const job = await over((await make({ project: project.id, kind: "picture", prompt: "A red kite", shape: "1:1", model: "nano-banana" })).body.id);
  // Things that are not shown: a text file an agent made, and your own words.
  fs.writeFileSync(path.join(project.folder, "artifacts", "notes.txt"), "plain words");

  const { status, body } = await s.get(`/api/projects/${project.id}/made`);
  assert.equal(status, 200);
  assert.deepEqual(
    body.items.map((item) => [item.kind, item.name.replace(/-[a-z0-9]+\.png$/, ".png"), item.by]),
    [
      ["picture", "a-red-kite.png", "you"],
      ["page", "Page", "writer"],
      ["video", "Teaser.mp4", "maker"],
      ["picture", "Logo.png", "maker"],
      ["page", "Launch plan.html", "maker"],
    ],
  );
  const [mine, fromBlock, video, , made] = body.items;
  // What the Studio made says how: the words and the model. It belongs to no chat.
  assert.deepEqual([mine.prompt, mine.model, mine.room, mine.file], ["A red kite", "Nano Banana", null, job.files[0]]);
  // What an agent made says where: the chat and the answer, so the page can go there.
  assert.deepEqual([made.room, made.message, made.file], [first, page.id, page.files[0]]);
  assert.equal(made.roomName, (await s.get("/api/state")).body.rooms.find((room) => room.id === first).name);
  assert.deepEqual([video.room, video.message], [third, clip.id]);
  // A page from a code block has no file: it is read from the answer itself.
  assert.deepEqual([fromBlock.file, fromBlock.room, fromBlock.message, fromBlock.block], ["", fourth, block.id, true]);
  assert.ok(body.items.every((item, i) => i === 0 || body.items[i - 1].ts >= item.ts), "newest first");

  // Made again: it is listed once, with the newest answer. Deleted: it is not listed any more.
  const fifth = await chat();
  const again = await say(fifth, "maker", "make page: Launch plan");
  fs.rmSync(path.join(project.folder, "artifacts", "Logo.png"));
  const after = (await s.get(`/api/projects/${project.id}/made`)).body.items;
  assert.deepEqual(after.map((item) => item.name.replace(/-[a-z0-9]+\.png$/, ".png")), ["Launch plan.html", "a-red-kite.png", "Page", "Teaser.mp4"]);
  assert.equal(after[0].message, again.id);

  // Another project sees none of it.
  assert.deepEqual((await s.get(`/api/projects/${(await newProject("Elsewhere")).id}/made`)).body.items, []);
  assert.equal((await s.get("/api/projects/nope/made")).status, 404);
  // The Studio's list of projects says how many things each one holds.
  assert.equal((await s.get("/api/studio")).body.counts[project.id], 4);
});

test("what the Studio made is not listed with an agent's answer, although both work in one folder", async () => {
  const project = await newProject("Shared desk");
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  // The Studio saves a picture, then an agent runs a command in the same folder: the server looks at what changed there.
  await over((await make({ project: project.id, kind: "picture", prompt: "Made by you", shape: "1:1", model: "nano-banana" })).body.id);
  const answer = await say(room, "maker", "run: ls");
  assert.ok(!(answer.files || []).some((file) => /\/studio\//.test(file)), "the Studio's file is yours, not the agent's");
});

test("a file made in a project is served to look at: a picture as it is, a video in pieces", async () => {
  const project = await newProject("Player");
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  const clip = (await say(room, "maker", "make video: Teaser")).files[0];
  const artifact = (file, headers = {}) => fetch(`${s.base}/api/projects/${project.id}/artifact?path=${encodeURIComponent(file)}`, { headers });

  const whole = await artifact(clip);
  assert.deepEqual([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges")], [200, "video/mp4", "bytes"]);
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(TINY_VIDEO));

  // A player asks for a piece first, then for more.
  const piece = await artifact(clip, { Range: "bytes=4-11" });
  assert.deepEqual([piece.status, piece.headers.get("content-range"), piece.headers.get("content-length")], [206, `bytes 4-11/${TINY_VIDEO.length}`, "8"]);
  assert.equal(Buffer.from(await piece.arrayBuffer()).toString(), "ftypisom");
  const rest = await artifact(clip, { Range: "bytes=2500-" });
  assert.deepEqual([rest.status, rest.headers.get("content-range")], [206, `bytes 2500-${TINY_VIDEO.length - 1}/${TINY_VIDEO.length}`]);
  assert.equal((await rest.arrayBuffer()).byteLength, TINY_VIDEO.length - 2500);
  const tail = await artifact(clip, { Range: "bytes=-10" });
  assert.deepEqual([tail.status, tail.headers.get("content-range")], [206, `bytes ${TINY_VIDEO.length - 10}-${TINY_VIDEO.length - 1}/${TINY_VIDEO.length}`]);
  assert.equal((await artifact(clip, { Range: "bytes=999999-" })).status, 416, "a piece that is not there");

  // The same in the chat, under the answer that made it.
  const inChat = await fetch(`${s.base}/api/rooms/${room}/artifact?path=${encodeURIComponent(clip)}`, { headers: { Range: "bytes=0-0" } });
  assert.deepEqual([inChat.status, inChat.headers.get("content-type")], [206, "video/mp4"]);

  // Only the project's own folder, and only what can be looked at.
  const outside = path.join(s.dir, "elsewhere.mp4");
  fs.writeFileSync(outside, TINY_VIDEO);
  fs.writeFileSync(path.join(project.folder, "code.js"), "alert(1)");
  assert.equal((await artifact(outside)).status, 404);
  assert.equal((await artifact(path.join(project.folder, "code.js"))).status, 415);
  assert.equal((await fetch(`${s.base}/api/projects/${project.id}/artifact`)).status, 404, "no path at all");
});

test("a picture from your disk can be brought into the project to start from", async () => {
  const project = await newProject("Bring");
  const bytes = png(12, 12, [200, 30, 30]);
  const bring = (name, data, type = "application/octet-stream") =>
    fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": type, "X-File-Name": encodeURIComponent(name), Cookie: s.pass }, body: data });

  const res = await bring("My product.png", bytes);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.match(body.file, /\/studio\/refs\/My product\.png$/);
  assert.ok(body.file.startsWith(project.folder + "/"));
  assert.ok(fs.readFileSync(body.file).equals(bytes));
  // The same name again does not overwrite the first one.
  const twice = await (await bring("My product.png", png(2, 2))).json();
  assert.notEqual(twice.file, body.file);
  assert.ok(fs.readFileSync(body.file).equals(bytes));
  // It can be used right away.
  const job = await over((await make({ project: project.id, kind: "picture", prompt: "On a beach", shape: "1:1", model: "nano-banana", from: body.file })).body.id);
  assert.equal(job.state, "done");
  assert.equal(job.from, body.file);

  // Only a picture, only as bytes, and the name cannot climb out of the folder.
  assert.equal((await bring("notes.txt", "plain words")).status, 415);
  assert.equal((await bring("empty.png", Buffer.alloc(0))).status, 400);
  assert.equal((await bring("x.png", JSON.stringify({ a: 1 }), "application/json")).status, 403, "it only takes raw bytes");
  const sneaky = await (await bring("../../outside.png", bytes)).json();
  assert.ok(sneaky.file.startsWith(path.join(project.folder, "studio", "refs") + "/"));
  // A brought-in picture is a thing to start from, not a thing that was made.
  assert.deepEqual((await s.get(`/api/projects/${project.id}/made`)).body.items.map((item) => item.kind), ["picture"]);
});

test("a key the service does not accept: the answer about credits says so, with a number of its own", async () => {
  const refused = await wrong.get("/api/studio-credits");
  assert.equal(refused.status, 401, "by this number the page tells a refused key from every other trouble");
  assert.equal(refused.body.error, "Kie did not accept your key. Check it at kie.ai/api-key, then add it again.");
  assert.ok(!JSON.stringify(refused.body).includes("not-the-key"));
});

test("the key is read from the Mac's Keychain, and a corrected key is used at once", async () => {
  // None there yet.
  keychain.set("");
  assert.equal(await kieState(keyed), "key");
  assert.match((await keyed.get("/api/studio-credits")).body.error, /Add your Kie key first/);

  // One with a typo: it is there, and the service refuses it. From then on the Studio says so.
  keychain.set("stand-in-kee");
  assert.equal(await kieState(keyed), "ready");
  assert.equal((await keyed.get("/api/studio-credits")).status, 401);
  assert.equal(await kieState(keyed), "refused");

  // The right one, added a moment later: no waiting, no restart.
  keychain.set(KEY);
  assert.deepEqual((await keyed.get("/api/studio-credits")).body, { credits: 100.5 });
  assert.equal(await kieState(keyed), "ready");

  // The Keychain was asked the way the Mac's own tool is asked, and the key is in no answer to the page.
  assert.deepEqual([...new Set(keychain.asked())], ["find-generic-password -s abracadabra.kie -w"]);
  assert.ok(!JSON.stringify((await keyed.get("/api/studio")).body).includes(KEY));
});

test("a job the service refuses for its key says what to do, and the next one uses the corrected key at once", async () => {
  keychain.set(KEY);
  const project = await newProject("Changed key", keyed);
  const order = () => make({ project: project.id, kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" }, keyed);
  assert.equal((await over((await order()).body.id, keyed)).state, "done");
  try {
    // The key was replaced at the service: the one on this Mac is the old one now.
    kie.control.key = "the-new-key";
    const refused = await over((await order()).body.id, keyed);
    assert.deepEqual([refused.state, refused.error], ["failed", "Kie did not accept your key. Check it at kie.ai/api-key, then add it again."]);
    // You add the new one, and make it again straight away.
    keychain.set("the-new-key");
    assert.equal((await over((await order()).body.id, keyed)).state, "done");
  } finally {
    kie.control.key = KEY;
    keychain.set(KEY);
  }
});
