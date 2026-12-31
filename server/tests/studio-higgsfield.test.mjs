// Higgsfield as a source for the Studio. It works through Higgsfield's own command-line program on this Mac,
// on your Higgsfield sign-in: no key. The program lists its models itself, so the menu is always its own.
// - Not on this Mac: the source says so, with its maker's own line that installs it.
// - Not signed in: the source says so. One click starts the program's own sign-in in a Terminal window (it opens
//   your browser), and the source is ready by itself once you said yes.
// - Signed in: your plan and credits show, its models are listed, and a job is made by the program.
// These checks use a stand-in for the program (server/tests/fake-higgsfield.mjs). Nothing is spent, nothing is
// installed, and no Terminal window opens. How the real program words its answers is written down there too:
// what was seen from the real one, and what is a best reading until it is seen.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeHiggsfield, png } from "./helpers.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let higgs;
let s; // the program is on this Mac
let programs; // its folder of programs
let without; // it is not

before(async () => {
  higgs = await fakeHiggsfield({ signedIn: false });
  s = await startServer({ config: { studio: { pollMs: 15, signInPollMs: 60 } }, prepare: ({ bin }) => higgs.install((programs = bin)) });
  without = await startServer({ config: { studio: { pollMs: 15, signInPollMs: 60 } } });
});

after(async () => {
  await s?.stop();
  await without?.stop();
  higgs?.stop();
});

const source = async (server = s) => (await server.get("/api/studio")).body.sources.find((one) => one.id === "higgsfield");
/** Look again, as the "Check again" button does: what the program says is kept for a moment otherwise. */
const check = async (server = s) => (await server.post("/api/studio-sources/higgsfield/check", {})).body;
async function until(isSo, ms = 8000) {
  for (const from = Date.now(); Date.now() - from < ms; ) {
    const now = await source();
    if (isSo(now)) return now;
    await sleep(50);
  }
  return source();
}
async function over(id) {
  for (let tries = 0; tries < 500; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(15);
  }
  throw new Error("the job did not end in time");
}
const order = (fields) => s.post("/api/studio-jobs", { source: "higgsfield", ...fields });
const lastCreate = () => higgs.asked().filter((words) => words[0] === "generate" && words[1] === "create").at(-1);
const count = (action) => higgs.asked().filter((words) => words[0] === "generate" && words[1] === action).length;
/** Until the program was asked about a job that often: the order is placed then, and the job has its number. */
async function looked(times = 1) {
  const from = count("get");
  for (let tries = 0; tries < 1500 && count("get") < from + times; tries++) await sleep(20);
  assert.ok(count("get") >= from + times, "the job was looked at");
}
const signedIn = async () => {
  higgs.set({ signedIn: true, broken: "" });
  return check();
};

test("Higgsfield is one of the Studio's sources: without its program on this Mac it says so, with its maker's line to get it", async () => {
  const none = await source(without);
  assert.deepEqual({ id: none.id, kind: none.kind, name: none.name, state: none.state, own: none.own, models: none.models }, { id: "higgsfield", kind: "higgsfield", name: "Higgsfield", state: "missing", own: false, models: [] });
  assert.deepEqual(none.get, { line: "npm install -g @higgsfield/cli", by: "Higgsfield" });
  const refused = await without.post("/api/studio-jobs", { source: "higgsfield", project: (await without.post("/api/projects", { name: "None" })).body.id, kind: "picture", model: "nano_banana_2", prompt: "A kite" });
  assert.equal(refused.status, 400);
});

test("when its program is here but not signed in, the source says that this is its one step", async () => {
  higgs.set({ signedIn: false });
  const now = await check();
  assert.deepEqual({ state: now.state, models: now.models, signIn: now.signIn }, { state: "sign-in", models: [], signIn: "higgsfield auth login" });
  const project = (await s.post("/api/projects", { name: "Not signed in" })).body;
  const refused = await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite" });
  assert.deepEqual([refused.status, refused.body.error], [400, "Pick a model from the list."], "it lists no models yet");
  assert.equal((await s.get("/api/studio-credits?source=higgsfield")).status, 401);
});

test("one click starts the program's own sign-in in a Terminal window, and the source is ready by itself once you said yes", async () => {
  higgs.set({ signedIn: false });
  await check();
  // What the page sends plays no part: the line is the app's own.
  const started = await s.post("/api/studio-sources/higgsfield/sign-in", { line: "echo something else" });
  assert.equal(started.status, 200);
  assert.equal((await source()).signingIn, true);
  const script = fs.readFileSync(path.join(s.home, "sign-in-studio-higgsfield.command"), "utf8");
  assert.ok(script.split("\n").some((line) => /(^|\/)higgsfield auth login$/.test(line)), "the window runs the program's own sign-in");
  assert.ok(!script.includes("something else"), "and nothing that came from the page");
  assert.equal(fs.statSync(path.join(s.home, "sign-in-studio-higgsfield.command")).mode & 0o111, 0o111, "a file the Mac can run in a Terminal window");

  // You say yes in the browser (here: the check does).
  higgs.set({ signedIn: true });
  const ready = await until((now) => now.state === "ready" && !now.signingIn);
  assert.deepEqual({ state: ready.state, signingIn: ready.signingIn, plan: ready.plan }, { state: "ready", signingIn: false, plan: "plus" });
  assert.deepEqual((await s.get("/api/studio-credits?source=higgsfield")).body, { credits: 1234.5 });
  // A source that works with a key has no such step, and this one has no key.
  assert.equal((await s.post("/api/studio-sources/kie/sign-in", {})).status, 400);
  assert.equal((await s.post("/api/studio-sources/higgsfield/key", { key: "some-key-12345" })).status, 400);
});

test("signed in, it lists the program's own models: pictures and videos, each under its own name", async () => {
  const now = await signedIn();
  assert.equal(now.state, "ready");
  assert.deepEqual(now.models.map((model) => `${model.kind}: ${model.id} = ${model.name}`), ["picture: nano_banana_2 = Nano Banana Pro", "picture: tripo_text = Words Only", "picture: image_background_remover = Background Remover", "video: kling3_0 = Kling v3.0", "video: veo3_1 = Google Veo 3.1", "video: seedance_2 = Seedance 2.0"]);
  assert.equal(now.models[0].about, "", "the program says a model's name and nothing more about it");
  // It was asked the way the program is asked: once for pictures, once for videos, for an answer a program can read.
  const lists = higgs.asked().filter((words) => words[0] === "model" && words[1] === "list").map((words) => words.join(" "));
  assert.ok(lists.includes("model list --image --json") && lists.includes("model list --video --json"));
  // Also when the program wraps its list in a page of items.
  higgs.set({ wrapped: true });
  try {
    assert.equal((await check()).models.length, 6);
  } finally {
    higgs.set({ wrapped: false });
  }
});

test("what a model takes is read from the program when you pick it: its own shapes, lengths and settings, and whether it starts from a picture", async () => {
  await signedIn();
  const about = async (id) => (await s.get(`/api/studio-sources/higgsfield/models/${id}`)).body;
  const banana = await about("nano_banana_2");
  assert.deepEqual([banana.id, banana.kind, banana.name, banana.about, banana.known, banana.from], ["nano_banana_2", "picture", "Nano Banana Pro", "", true, "both"]);
  assert.deepEqual(banana.modes.words, {
    words: "required",
    shapes: ["1:1", "3:2", "2:3", "4:3", "3:4", "4:5", "5:4", "9:16", "16:9", "21:9"],
    shape: "1:1",
    decides: false,
    seconds: [],
    second: 0,
    // A choice the program lists for the model is one of the model's own settings, at the program's start for it.
    settings: [{ id: "resolution", name: "Resolution", about: "", switch: false, start: "2k", choices: [{ id: "1k", name: "1K" }, { id: "2k", name: "2K" }, { id: "4k", name: "4K" }] }],
    // Where the program takes pictures for this model: its references. How many, where the program gives no number.
    places: [{ id: "image_references", kind: "picture", role: "reference", name: "Reference pictures", most: 8, need: false, about: "", maxMB: 0 }],
  });
  assert.deepEqual(banana.modes.picture, banana.modes.words, "with a picture added it takes the same");
  // A video with a first and a last frame of its own.
  assert.deepEqual((await about("kling3_0")).modes.picture.places.map((one) => [one.id, one.name, one.most]), [["start_image", "First frame", 1], ["end_image", "Last frame", 1]]);
  const wordsOnly = await about("tripo_text");
  assert.deepEqual([wordsOnly.from, wordsOnly.modes.picture, wordsOnly.modes.words.shapes, wordsOnly.modes.words.settings], ["words", null, ["1:1", "16:9"], []]);
  // A length the program gives as a list is that list. One it gives as a plain number is the model's own length.
  const [veo, kling] = [await about("veo3_1"), await about("kling3_0")];
  assert.deepEqual([veo.modes.words.seconds, veo.modes.words.second, kling.modes.words.seconds, kling.from], [[4, 6, 8], 8, [5], "both"]);
  assert.equal((await s.get("/api/studio-sources/higgsfield/models/no_such_model")).status, 404);
  // Asked once: what a model takes is kept.
  const before = higgs.asked().length;
  await about("nano_banana_2");
  assert.equal(higgs.asked().length, before);
  // After "Check again" it is read anew: the program may have changed what the model takes.
  await check();
  const gets = () => higgs.asked().filter((words) => words[0] === "model" && words[1] === "get").length;
  const asked = gets();
  await about("nano_banana_2");
  assert.equal(gets(), asked + 1);
});

test("a model's own setting goes to the program as the program's own flag", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Sharp" })).body;
  const job = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A red kite", shape: "1:1", settings: { resolution: "4k", nope: "x" } })).body.id);
  assert.deepEqual([job.state, job.error, job.settings], ["done", "", { resolution: "4k" }]);
  assert.deepEqual(lastCreate().slice(2), ["nano_banana_2", "--prompt", "A red kite", "--aspect_ratio", "1:1", "--resolution", "4k", "--json"]);
  // Nothing picked: the program keeps its own start, and no flag is sent for it.
  await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A red kite", shape: "1:1" })).body.id);
  assert.deepEqual(lastCreate().slice(2), ["nano_banana_2", "--prompt", "A red kite", "--aspect_ratio", "1:1", "--json"]);
  // A choice the model does not have is refused here: the program is not started for it.
  const orders = higgs.asked().filter((words) => words[1] === "create").length;
  const { status, body } = await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A red kite", shape: "1:1", settings: { resolution: "9k" } });
  assert.deepEqual([status, body.error], [400, 'Nano Banana Pro has no "9k" for Resolution. Pick it again.']);
  assert.equal(higgs.asked().filter((words) => words[1] === "create").length, orders);
});

test("a picture is made by the program: it is ordered with the model's own words for things, looked at until it is done, and saved into the project", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Kites" })).body;
  const started = await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A red kite over a harbour", shape: "9:16" });
  assert.equal(started.status, 200);
  const job = await over(started.body.id);

  assert.deepEqual([job.state, job.source, job.modelName, job.files.length], ["done", "higgsfield", "Nano Banana Pro", 1]);
  assert.match(job.files[0], /\/studio\/a-red-kite-over-a-harbour-[a-z0-9]+\.png$/);
  assert.ok(job.files[0].startsWith(project.folder + "/"), "inside the project's own folder");
  assert.equal(fs.readFileSync(job.files[0]).subarray(1, 4).toString(), "PNG");
  assert.deepEqual(lastCreate(), ["generate", "create", "nano_banana_2", "--prompt", "A red kite over a harbour", "--aspect_ratio", "9:16", "--json"]);
  assert.equal(higgs.fetched.at(-1).auth, "", "the finished file is fetched without anything of yours");
  // It is on the project's wall, with the model that made it.
  const [made] = (await s.get(`/api/projects/${project.id}/made`)).body.items;
  assert.deepEqual([made.kind, made.model, made.prompt], ["picture", "Nano Banana Pro", "A red kite over a harbour"]);

  // A shape the model does not make is not sent: the model's own first one is.
  const other = await over((await order({ project: project.id, kind: "picture", model: "tripo_text", prompt: "A kite", shape: "9:16" })).body.id);
  assert.deepEqual([other.state, other.shape, lastCreate().slice(3)], ["done", "1:1", ["--prompt", "A kite", "--aspect_ratio", "1:1", "--json"]]);
});

test("a video is ordered with its length, and a picture to start from is handed to the program as a file", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Moving" })).body;
  const video = await over((await order({ project: project.id, kind: "video", model: "veo3_1", prompt: "The kite climbs", shape: "9:16", seconds: 6 })).body.id);
  assert.deepEqual([video.state, video.error, video.seconds], ["done", "", 6]);
  assert.match(video.files[0], /\.mp4$/);
  assert.deepEqual(lastCreate().slice(2), ["veo3_1", "--prompt", "The kite climbs", "--aspect_ratio", "9:16", "--duration", "6", "--json"]);

  // A picture from the project is the first frame of a video, and something to change for a picture model.
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "kite.png", Cookie: s.pass }, body: png(8, 8) }).then((res) => res.json());
  const real = path.join(project.folder, "studio", "refs", "kite.png");
  const moving = await over((await order({ project: project.id, kind: "video", model: "kling3_0", prompt: "It starts to fly", from: up.file })).body.id);
  assert.deepEqual([moving.state, moving.error], ["done", ""]);
  assert.deepEqual(lastCreate().slice(2), ["kling3_0", "--prompt", "It starts to fly", "--aspect_ratio", "16:9", "--duration", "5", "--start-image", real, "--json"]);
  const changed = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "Make it blue", shape: "1:1", from: up.file })).body.id);
  assert.deepEqual([changed.state, changed.error], ["done", ""]);
  assert.deepEqual(lastCreate().slice(2), ["nano_banana_2", "--prompt", "Make it blue", "--aspect_ratio", "1:1", "--image", real, "--json"]);
  // A model that takes no picture is not handed one, and says so before anything is ordered.
  const refused = await order({ project: project.id, kind: "picture", model: "tripo_text", prompt: "A kite", from: up.file });
  assert.deepEqual([refused.status, refused.body.error], [400, "Words Only does not start from a picture. Pick another model, or take the picture away."]);
});

test("when the program says no, the job says why in plain words and nothing is saved", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "No" })).body;
  const failed = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "fail: the picture broke a rule" })).body.id);
  assert.deepEqual([failed.state, failed.error, failed.files], ["failed", "Higgsfield could not make it: the picture broke a rule", []]);
  const poor = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "no credits left" })).body.id);
  assert.deepEqual([poor.state, poor.error], ["failed", "Higgsfield said: Not enough credits. Top up at higgsfield.ai"]);
  assert.deepEqual((await s.get(`/api/projects/${project.id}/made`)).body.items, []);
});

test("a sign-in that ran out while a job was made: the job says so, and the source shows its one step again", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Ran out" })).body;
  higgs.set({ hold: true });
  try {
    const started = await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite" });
    await looked();
    higgs.set({ signedIn: false });
    const job = await over(started.body.id);
    assert.deepEqual([job.state, job.error], ["failed", "Higgsfield needs your sign-in again. The Studio shows the one step for it."]);
    assert.equal((await source()).state, "sign-in", "without asking again: the failed job told the source");
  } finally {
    higgs.set({ hold: false });
  }
});

test("a job that was being made when the app restarted is picked up again, not ordered twice", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Restart" })).body;
  higgs.set({ hold: true });
  const started = await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A slow kite" });
  await looked();
  const orders = higgs.asked().filter((words) => words[1] === "create").length;
  await s.restart();
  higgs.set({ hold: false });
  const job = await over(started.body.id);
  assert.equal(job.state, "done");
  assert.equal(higgs.asked().filter((words) => words[1] === "create").length, orders, "it was not ordered a second time");
});

test("trouble that is not about the sign-in is told as it is, and the sign-in is not blamed", async () => {
  await signedIn();
  higgs.set({ broken: "could not reach the Higgsfield service" });
  try {
    const now = await check();
    assert.deepEqual({ state: now.state, words: now.words }, { state: "trouble", words: "Higgsfield's program said: could not reach the Higgsfield service" });
    // The newer program's words for a request that got no answer (seen from 1.2.2): the connection, said plainly.
    higgs.set({ broken: "higgsfield: request failed (no response received)" });
    const dropped = await check();
    assert.deepEqual({ state: dropped.state, words: dropped.words }, { state: "trouble", words: "Could not reach Higgsfield. Check the connection, then try again." });
  } finally {
    higgs.set({ broken: "" });
  }
  assert.equal((await check()).state, "ready");
});

test("the connection drops for a moment while a job is made: the newer program's words for it do not end the job", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Dropped" })).body;
  higgs.set({ hold: true });
  try {
    const started = await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite in the wind" });
    await looked();
    higgs.set({ broken: "higgsfield: request failed (no response received)" });
    await sleep(160);
    assert.equal((await s.get("/api/studio")).body.jobs.find((one) => one.id === started.body.id).state, "making", "it is still being made");
    higgs.set({ broken: "", hold: false });
    assert.equal((await over(started.body.id)).state, "done");
  } finally {
    higgs.set({ broken: "", hold: false });
  }
});

// ---------------------------------------------------------------- the program as it is since 1.2 (seen 24 Nov 2026)
test("the newer program says \"No workspace selected\" when nobody is signed in: that is the sign-in step, not trouble", async () => {
  higgs.set({ signedIn: false, version: "1.2.2", speaks: "" });
  const now = await check();
  assert.deepEqual({ state: now.state, words: now.words, signIn: now.signIn }, { state: "sign-in", words: "", signIn: "higgsfield auth login" });
  // It was asked who is signed in, and then for its workspaces: only that second answer says "sign in".
  const asked = higgs.asked().slice(-3).map((words) => words.filter((word) => word !== "--json").join(" "));
  assert.deepEqual(asked.slice(-2), ["account status", "workspace list"]);
  // The words an older program used still mean the same, and so do its maker's words for a sign-in that ran out.
  for (const speaks of ["old", "expired"]) {
    higgs.set({ speaks });
    assert.equal((await check()).state, "sign-in", speaks);
  }
  higgs.set({ speaks: "" });
});

// ---------------------------------------------------------------- signed in, and the workspace (seen 24 Nov 2026)
// Right after its sign-in the real program had no workspace selected, and answered every question about the
// account with "No workspace selected". The account had one workspace: your own.
const asks = (starts) => starts.map((one) => [one.words.filter((word) => word !== "--json").join(" "), one.workspace]);
/** Signed out and looked at: the app forgets which workspace it handed on. */
const signedOut = async () => {
  higgs.set({ signedIn: false, version: "1.2.2", speaks: "" });
  await check();
};

test("your only workspace is used without asking: it is handed to the program with every question, and the program's own choice is left alone", async () => {
  await signedOut();
  higgs.set({ signedIn: true, workspaces: [{ id: "ws-own", name: null }], selected: "" });
  try {
    const from = higgs.handed().length;
    const now = await check();
    assert.deepEqual({ state: now.state, words: now.words, plan: now.plan, models: now.models.length }, { state: "ready", words: "", plan: "plus", models: 6 });
    assert.deepEqual((await s.get("/api/studio-credits?source=higgsfield")).body, { credits: 1234.5 });
    // It asked who is signed in, was told that no workspace is picked, read the list, and asked again with the one there is.
    const since = higgs.handed().slice(from);
    assert.deepEqual(asks(since.slice(0, 4)), [["version", ""], ["account status", ""], ["workspace list", ""], ["account status", "ws-own"]]);
    assert.ok(since.length > 4 && since.slice(4).every((one) => one.workspace === "ws-own"), "and every question after that goes with it");
    // A job is ordered and looked at with it too.
    const project = (await s.post("/api/projects", { name: "Workspace" })).body;
    const ordered = higgs.handed().length;
    const job = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite" })).body.id);
    assert.deepEqual([job.state, job.error], ["done", ""]);
    const made = higgs.handed().slice(ordered).filter((one) => one.words[0] === "generate");
    assert.deepEqual([...new Set(made.map((one) => `${one.words[1]} with ${one.workspace}`))], ["create with ws-own", "get with ws-own"]);
    // The program's own choice is its user's: it is never set from here.
    assert.ok(!higgs.asked().some((words) => words[0] === "workspace" && words[1] !== "list"), "only its list is read");
    assert.equal(higgs.state().selected, "");
    // Later you get a second workspace and pick it in the program yourself. "Check again" looks at the
    // workspaces afresh: your own choice counts from then on, and nothing is handed on any more.
    higgs.set({ workspaces: [{ id: "ws-own", name: null }, { id: "ws-team", name: "Studio team", credits: 77 }], selected: "ws-team" });
    const again = higgs.handed().length;
    assert.equal((await check()).state, "ready");
    assert.ok(higgs.handed().slice(again).every((one) => one.workspace === ""), "after Check again the program works in the one you picked");
    assert.deepEqual((await s.get("/api/studio-credits?source=higgsfield")).body, { credits: 77 }, "and its credits are the ones shown");
  } finally {
    higgs.set({ workspaces: undefined, selected: "" });
  }
});

test("several workspaces and none picked: the source says so in plain words and picks none for you, because it decides whose credits are spent", async () => {
  await signedOut();
  higgs.set({ signedIn: true, workspaces: [{ id: "ws-own", name: null }, { id: "ws-team", name: "Studio team" }], selected: "" });
  try {
    const from = higgs.handed().length;
    const now = await check();
    assert.deepEqual(
      { state: now.state, words: now.words, models: now.models },
      { state: "trouble", words: 'Your Higgsfield account has 2 workspaces and none is picked. In Terminal, run "higgsfield workspace list", then "higgsfield workspace set" with the id of the one to use. Then press Check again.', models: [] }
    );
    assert.ok(higgs.handed().slice(from).every((one) => one.workspace === ""), "none was handed on");
    // You pick one in the program itself: that is the one that counts, and nothing is handed on.
    higgs.set({ selected: "ws-team" });
    const picked = higgs.handed().length;
    assert.equal((await check()).state, "ready");
    const later = higgs.handed().slice(picked);
    assert.ok(later.length >= 4 && later.every((one) => one.workspace === ""), "the program's own choice needs nothing from here");
    assert.ok(!later.some((one) => one.words[0] === "workspace"), "and its list is not read when it has one");
  } finally {
    higgs.set({ workspaces: undefined, selected: "" });
  }
});

test("a workspace that is no longer yours: the list is read again, and the one that is there now is used", async () => {
  await signedOut();
  higgs.set({ signedIn: true, workspaces: [{ id: "ws-first", name: null }], selected: "" });
  try {
    assert.equal((await check()).state, "ready");
    assert.equal(higgs.handed().at(-1).workspace, "ws-first");
    higgs.set({ workspaces: [{ id: "ws-second", name: null }] });
    const now = await check();
    assert.deepEqual({ state: now.state, words: now.words }, { state: "ready", words: "" });
    assert.equal(higgs.handed().at(-1).workspace, "ws-second");
    // The one that was handed on is gone, and meanwhile you picked another in the program itself: an order is
    // not lost over that. It is made in the one you picked, with nothing handed on.
    higgs.set({ workspaces: [{ id: "ws-third", name: null }, { id: "ws-fourth", name: "Studio team" }], selected: "ws-fourth" });
    const project = (await s.post("/api/projects", { name: "Moved" })).body;
    const from = higgs.handed().length;
    const job = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite that moved" })).body.id);
    assert.deepEqual([job.state, job.error], ["done", ""]);
    const since = higgs.handed().slice(from);
    assert.equal(since[0].workspace, "ws-second", "the first question still went with the old one, and was refused");
    assert.ok(since.slice(1).every((one) => one.workspace === ""), "from then on nothing is handed on: the program works in the one you picked");
    assert.equal(since.filter((one) => one.words[1] === "create").length, 1, "ordered once");
    // And when none is yours any more, the program's own words are shown, not a guess. Its hint names the
    // program "hf", one of its short names: here it stands under its full name, which no other program has.
    higgs.set({ workspaces: [], selected: "" });
    const none = await check();
    assert.deepEqual({ state: none.state, words: none.words }, { state: "trouble", words: "Higgsfield's program said: No workspace selected. Run: higgsfield workspace set <workspace_id>" });
  } finally {
    higgs.set({ workspaces: undefined, selected: "" });
  }
  assert.equal((await check()).state, "ready");
});

test("the program lists its models by name: the two everyday ones come first, so the box starts with a model that is made from words", async () => {
  await signedIn();
  const models = higgs.state().models;
  const words = { name: "prompt", type: "string", default: null, required: true };
  // The real list starts with "3D Jutsu Angles" for pictures and "Ad Multiplier" for videos.
  higgs.set({
    models: [
      { job_type: "3d_jutsu_angles", display_name: "3D Jutsu Angles", type: "image", params: [{ name: "image_references", type: "array", default: null, required: true }], rules: [] },
      { job_type: "ad_multiplier", display_name: "Ad Multiplier", type: "video", params: [{ name: "video_references", type: "array", default: null, required: true }], rules: [] },
      ...models,
      { job_type: "nano_banana_pro", display_name: "Nano Banana Pro", type: "image", params: [words], rules: [] },
      { job_type: "seedance_2_5", display_name: "Seedance 2.5", type: "video", params: [words], rules: [] },
    ],
  });
  try {
    const now = await check();
    const ids = (kind) => now.models.filter((model) => model.kind === kind).map((model) => model.id);
    assert.deepEqual(ids("picture"), ["nano_banana_pro", "3d_jutsu_angles", "nano_banana_2", "tripo_text", "image_background_remover"], "then the program's own order");
    assert.deepEqual(ids("video"), ["seedance_2_5", "ad_multiplier", "kling3_0", "veo3_1", "seedance_2"]);
    assert.deepEqual(now.models.map((model) => model.kind), [...ids("picture").map(() => "picture"), ...ids("video").map(() => "video")], "pictures first, then videos, as before");
  } finally {
    higgs.set({ models });
    await check();
  }
});

test("while the source is looked at afresh, its models and what a model takes stay as they were", async () => {
  await signedIn();
  const lists = () => higgs.asked().filter((words) => words[0] === "model" && words[1] === "list").length;
  // The real program takes about two seconds for a fresh look, and your credits are read afresh after every job.
  higgs.set({ slow: 700 });
  try {
    const before = lists();
    const looking = check();
    for (let tries = 0; tries < 200 && lists() === before; tries++) await sleep(10); // its lists are being read now
    assert.ok(lists() > before, "the fresh look got as far as the lists of models");
    // A model is picked in that very moment, and the page asks what the source has.
    const [picked, shown] = await Promise.all([s.get("/api/studio-sources/higgsfield/models/veo3_1"), source()]);
    assert.equal(picked.status, 200, "what the model takes is answered, not \"nothing known\"");
    assert.deepEqual([picked.body.modes.words.seconds, picked.body.modes.words.shapes], [[4, 6, 8], ["16:9", "9:16"]]);
    assert.deepEqual([shown.state, shown.models.length], ["ready", 6], "and the list of models is not empty for a moment");
    assert.equal((await looking).state, "ready");
  } finally {
    higgs.set({ slow: 0 });
  }
});

test("the program is never left waiting for input: one that stays after a failure until its input is closed still ends at once", async () => {
  await signedIn();
  higgs.set({ lingers: true, broken: "could not reach the Higgsfield service" });
  try {
    const started = Date.now();
    const now = await check();
    const took = Date.now() - started;
    assert.deepEqual([now.state, now.words], ["trouble", "Higgsfield's program said: could not reach the Higgsfield service"]);
    assert.ok(took < 5000, `the look was over after ${took} ms, not when the program was given up on`);
  } finally {
    higgs.set({ lingers: false, broken: "" });
  }
  assert.equal((await check()).state, "ready");
});

// ---------------------------------------------------------------- what the real models ask for (surveyed 24 Nov 2026)
test("a model's rules say how many files a place takes and whether it needs them, and a model that needs something this app cannot give says so before anything is ordered", async () => {
  await signedIn();
  const models = higgs.state().models;
  const files = (name) => ({ name, type: "array", default: null, required: false });
  higgs.set({
    models: [
      ...models,
      // Copied from real ones: "at least so many", a needed setting without a list to pick from, and a file under a name of its own.
      { job_type: "soul_cast", display_name: "Soul Cast", type: "image", params: [files("image_references"), { name: "prompt", type: "string", default: null, required: true }], rules: [{ cel: "size(params.image_references) >= 2", message: "at least 2 image references are required" }, { cel: "size(params.image_references) <= 5", message: "at most 5 image references are allowed" }] },
      // Also copied: only "at least one" for a place, and a needed setting that has choices but no start of its own.
      { job_type: "motion_control", display_name: "Motion Control", type: "video", params: [files("image_references"), { name: "prompt", type: "string", default: null, required: true }], rules: [{ cel: "size(params.image_references) >= 1", message: "at least one image reference is required" }] },
      { job_type: "ideogram_vector", display_name: "Ideogram Vector", type: "image", params: [{ name: "operation", type: "string", default: null, required: true, enum: ["generate", "vectorize"] }, { name: "prompt", type: "string", default: null, required: true }], rules: [] },
      { job_type: "fps_boost", display_name: "FPS Boost", type: "video", params: [{ name: "fps", type: "integer", default: null, required: true }, { ...files("video_references"), required: true }], rules: [] },
      { job_type: "topaz_image", display_name: "Topaz", type: "image", params: [files("image_references"), { name: "output_height", type: "integer", default: null, required: true }, { name: "output_width", type: "integer", default: null, required: true }], rules: [] },
      { job_type: "video_upscale", display_name: "Video Upscale", type: "video", params: [{ name: "input_video", type: "object", default: null, required: true }], rules: [] },
    ],
  });
  try {
    await check();
    const about = async (id) => (await s.get(`/api/studio-sources/higgsfield/models/${id}`)).body;
    // "At least 2" and "at most 5": the place is needed, and takes five.
    assert.deepEqual((await about("soul_cast")).modes.picture.places.map((one) => [one.id, one.most, one.need]), [["image_references", 5, true]]);
    assert.equal((await about("soul_cast")).modes.words, null, "it cannot be made from words alone");
    // The ones the stand-in has from the start: exactly one, a sum that starts with a place, and a plain "at most".
    assert.deepEqual((await about("image_background_remover")).modes.picture.places.map((one) => [one.id, one.most, one.need]), [["image_references", 1, true]]);
    assert.deepEqual((await about("seedance_2")).modes.picture.places.map((one) => [one.id, one.most]), [["start_image", 1], ["end_image", 1], ["image_references", 9], ["video_references", 3], ["audio_references", 3]]);
    assert.equal((await about("nano_banana_2")).cannot, undefined);
    // "At least one" and no "at most": the place is needed and takes the usual number, not endlessly many.
    assert.deepEqual((await about("motion_control")).modes.picture.places.map((one) => [one.id, one.most, one.need]), [["image_references", 8, true]]);
    // A needed setting with choices and no start of its own is a setting like any other. It starts at its first
    // choice, there is no "Auto" to leave it to the program, and it goes with the order also when nothing was picked.
    const vector = await about("ideogram_vector");
    assert.deepEqual([vector.cannot, vector.modes.words.settings], [undefined, [{ id: "operation", name: "Operation", about: "", switch: false, start: "generate", choices: [{ id: "generate", name: "Generate" }, { id: "vectorize", name: "Vectorize" }] }]]);
    const drawings = (await s.post("/api/projects", { name: "Vectors" })).body;
    const plain = await over((await order({ project: drawings.id, kind: "picture", model: "ideogram_vector", prompt: "A kite as a drawing" })).body.id);
    assert.deepEqual([plain.state, plain.error, lastCreate().slice(2)], ["done", "", ["ideogram_vector", "--prompt", "A kite as a drawing", "--operation", "generate", "--json"]]);
    const other = await over((await order({ project: drawings.id, kind: "picture", model: "ideogram_vector", prompt: "A kite as a drawing", settings: { operation: "vectorize" } })).body.id);
    assert.deepEqual([other.state, lastCreate().slice(2)], ["done", ["ideogram_vector", "--prompt", "A kite as a drawing", "--operation", "vectorize", "--json"]]);

    // Something needed that this app has no way to set: said when the model is picked, and when it is ordered.
    const project = (await s.post("/api/projects", { name: "Cannot" })).body;
    const creates = () => higgs.asked().filter((words) => words[0] === "generate" && words[1] === "create").length;
    const before = creates();
    for (const [id, kind, words] of [
      ["fps_boost", "video", "FPS Boost needs something this app cannot set yet (fps). Use it at higgsfield.ai for now."],
      ["topaz_image", "picture", "Topaz needs something this app cannot set yet (output_height, output_width). Use it at higgsfield.ai for now."],
      ["video_upscale", "video", "Video Upscale needs something this app cannot set yet (input_video). Use it at higgsfield.ai for now."],
    ]) {
      assert.equal((await about(id)).cannot, words);
      const refused = await order({ project: project.id, kind, model: id, prompt: "Make it smooth" });
      assert.deepEqual([refused.status, refused.body.error], [400, words]);
    }
    assert.equal(creates(), before, "the program was not started for any of them");
  } finally {
    higgs.set({ models });
    await check();
  }
});

// ---------------------------------------------------------------- a new order's answer (not seen: it costs credits)
test("however the program answers a new order, the job is found and followed, and it is ordered once", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Answers" })).body;
  const make = async (fields) => over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", ...fields })).body.id);
  const LOST = "This may have been ordered. Look at Higgsfield before you order it again. Higgsfield took the order but gave no number for it.";
  try {
    // Its number under "job_id" (a name found inside the program itself), or the numbers alone: read from the answer.
    for (const createSays of ["job_id", "ids"]) {
      higgs.set({ createSays });
      const [ordered, listed] = [count("create"), count("list")];
      const job = await make({ prompt: `A kite, said as ${createSays}` });
      assert.deepEqual([job.state, job.error, job.files.length], ["done", "", 1], createSays);
      assert.deepEqual([count("create") - ordered, count("list") - listed], [1, 0], `${createSays}: ordered once, and the list of jobs was not needed`);
    }

    // An answer with no number in it: the job is found in the program's list of recent jobs by the order's own
    // words, also when a newer job of someone else stands before it.
    higgs.set({ createSays: "none", listSays: "stranger first" });
    const ordered = count("create");
    const found = await make({ prompt: "A kite, said as none" });
    assert.deepEqual([found.state, found.error, found.files.length], ["done", "", 1]);
    assert.equal(count("create") - ordered, 1, "ordered once");
    assert.deepEqual(higgs.asked().filter((words) => words[0] === "generate" && words[1] === "list").at(-1), ["generate", "list", "--size", "10", "--json"]);
    // What that answer looked like is written into the app's log, by its names alone: nothing of yours is in it.
    assert.match(s.said(), /Higgsfield answered a new order without a job number this app can read\. What it looked like: \{"accepted":"boolean"\}/);
    assert.ok(!s.said().includes("A kite, said as none"));
    // A tool takes no words: its job is found by the model that makes it.
    const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "kite.png", Cookie: s.pass }, body: png(8, 8) }).then((res) => res.json());
    const cut = await make({ model: "image_background_remover", from: up.file });
    assert.deepEqual([cut.state, cut.error], ["done", ""]);
    // The same words ordered again: each order follows its own job.
    const twice = await make({ prompt: "A kite, said as none" });
    assert.equal(twice.state, "done");
    const [older, newer] = Object.values(higgs.state().jobs).filter((one) => one.params.prompt === "A kite, said as none");
    assert.ok(older.looks >= 1 && newer.looks >= 1 && older.id !== newer.id, "both were looked at, each by its own order");

    // The list does not show the new job yet, and holds an older one with the very same words: that one is never
    // taken for the new one (its picture would be saved as the new one's). The job says that it has no number.
    higgs.set({ jobs: Object.fromEntries(Object.entries(higgs.state().jobs).map(([id, job]) => [id, { ...job, created_at: "2026-01-01T00:00:00.000Z" }])), listSays: "without the newest" });
    const looksBefore = Object.values(higgs.state().jobs).reduce((sum, job) => sum + job.looks, 0);
    const lagging = await make({ prompt: "A kite, said as none" });
    assert.deepEqual([lagging.state, lagging.error, lagging.files], ["failed", LOST, []]);
    assert.equal(Object.values(higgs.state().jobs).reduce((sum, job) => sum + job.looks, 0), looksBefore, "no older job was looked at for it");

    // Nothing to find it by at all: the job says so plainly, and it is not ordered a second time.
    higgs.set({ listSays: "nothing" });
    const before = count("create");
    const lost = await make({ prompt: "A kite nobody finds" });
    assert.deepEqual([lost.state, lost.error], ["failed", LOST]);
    assert.equal(count("create") - before, 1);
  } finally {
    higgs.set({ createSays: "", listSays: "" });
  }
});

test("an order that Higgsfield may have taken never reads as a plain failure, whatever the program says afterwards", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Taken" })).body;
  const program = path.join(programs, "higgsfield");
  const real = path.join(programs, "higgsfield-as-it-is");
  fs.renameSync(program, real);
  const MAYBE = "This may have been ordered. Look at Higgsfield before you order it again.";
  try {
    for (const [ends, words] of [
      ['echo "Your order is in."', `${MAYBE} Higgsfield's program answered in a way this app does not know.`],
      ['echo "Error: HTTP 502 Bad Gateway" >&2; exit 1', `${MAYBE} Higgsfield said: HTTP 502 Bad Gateway`],
      ['echo "Error: context canceled" >&2; exit 1', `${MAYBE} Higgsfield said: context canceled`],
      // It says no: that is told as it is.
      ['echo "Error: HTTP 422 Unprocessable Entity" >&2; exit 1', "Higgsfield said: HTTP 422 Unprocessable Entity"],
    ]) {
      // The order is placed as ever. Only what the program says about it is another thing.
      fs.writeFileSync(program, `#!/bin/sh\nif [ "$1 $2" = "generate create" ]; then "${real}" "$@" > /dev/null; ${ends}; exit; fi\nexec "${real}" "$@"\n`, { mode: 0o755 });
      const before = Object.keys(higgs.state().jobs).length;
      const job = await over((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite" })).body.id);
      assert.deepEqual([job.state, job.error], ["failed", words]);
      assert.equal(Object.keys(higgs.state().jobs).length, before + 1, "the stand-in has the job");
    }
  } finally {
    fs.renameSync(real, program);
  }
});

test("the connection is away for long, also while the app starts again: a job with its number is not given up and not ordered twice", async () => {
  await signedIn();
  const project = (await s.post("/api/projects", { name: "Away" })).body;
  const jobNow = async (id) => (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
  const AWAY = "Higgsfield cannot be reached right now. This was ordered: the app keeps looking for it.";
  higgs.set({ hold: true });
  try {
    const orders = count("create");
    const { id } = (await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite far away" })).body;
    await looked();
    for (const broken of ["HTTP 503 Service Unavailable", "higgsfield: request failed (no response received)"]) {
      higgs.set({ broken });
      await looked(9);
      const now = await jobNow(id);
      assert.deepEqual([now.state, now.error], ["making", AWAY], broken);
    }
    await s.restart();
    await sleep(400);
    const now = await jobNow(id);
    assert.deepEqual([now.state, now.error], ["making", AWAY], "after a restart");
    higgs.set({ broken: "", hold: false });
    await check(); // (the app itself looks at the program again after a minute)
    const job = await over(id);
    assert.deepEqual([job.state, job.error, job.files.length], ["done", "", 1]);
    assert.equal(count("create"), orders + 1);
  } finally {
    higgs.set({ broken: "", hold: false });
  }
});

test("a program that is too old to sign in: the source says so, with the one line that updates it", async () => {
  higgs.set({ signedIn: false, version: "0.1.28" });
  try {
    const now = await check();
    assert.deepEqual({ state: now.state, words: now.words, models: now.models }, { state: "old", words: "The one on this Mac is version 0.1.28. Higgsfield no longer lets it sign in.", models: [] });
    // The stand-in program is a plain file, not a package of npm or Homebrew: its maker's own installer updates it.
    assert.deepEqual(now.update, { line: "curl -fsSL https://raw.githubusercontent.com/higgsfield-ai/cli/main/install.sh | sh", by: "Higgsfield" });
    assert.equal(higgs.asked().at(-1)[0], "version", "an old program is asked nothing else: it would only say it is not signed in");
    const project = (await s.post("/api/projects", { name: "Old program" })).body;
    assert.equal((await order({ project: project.id, kind: "picture", model: "nano_banana_2", prompt: "A kite" })).status, 400);

    // One click runs that line in a Terminal window. What the page sends plays no part.
    const started = await s.post("/api/studio-sources/higgsfield/update", { line: "echo something else" });
    assert.equal(started.status, 200);
    assert.equal((await source()).updating, true);
    const script = fs.readFileSync(path.join(s.home, "update-studio-higgsfield.command"), "utf8");
    // The line stands there twice: once shown as words, and once on a line of its own, which is what runs.
    assert.ok(script.split("\n").includes("curl -fsSL https://raw.githubusercontent.com/higgsfield-ai/cli/main/install.sh | sh"), "the window runs the maker's own line");
    assert.ok(!script.includes("something else"), "and nothing that came from the page");
    // The program is updated (here: the check does it). The source sees it by itself and asks for the sign-in.
    higgs.set({ version: "1.2.2" });
    const next = await until((one) => one.state === "sign-in" && !one.updating);
    assert.deepEqual({ state: next.state, updating: next.updating, update: next.update }, { state: "sign-in", updating: false, update: undefined });
  } finally {
    higgs.set({ version: "1.2.2" });
  }
  // A source that is not old has nothing to update, and Kie has no program at all.
  assert.equal((await s.post("/api/studio-sources/higgsfield/update", {})).status, 400);
  assert.equal((await s.post("/api/studio-sources/kie/update", {})).status, 400);
});

test("the line that updates it is its maker's own for the way the program got onto this Mac", async () => {
  higgs.set({ signedIn: false, version: "0.1.28" });
  try {
    higgs.install(programs, "npm");
    assert.equal((await check()).update.line, "npm install -g @higgsfield/cli@latest");
    higgs.install(programs, "brew");
    assert.equal((await check()).update.line, "brew update && brew upgrade higgsfield");
  } finally {
    higgs.install(programs);
    higgs.set({ version: "1.2.2" });
  }
  assert.equal((await check()).update, undefined);
});

test("a program that does not say which version it is, is not taken for an old one", async () => {
  higgs.set({ signedIn: false, version: "unknown" });
  try {
    assert.equal((await check()).state, "sign-in");
  } finally {
    higgs.set({ version: "1.2.2" });
  }
});
