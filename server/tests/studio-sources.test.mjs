// The Studio's sources: where a picture or a video is made. Each source says whether it is ready, and what its
// one step is when it is not.
// - Kie works with your key. You paste it in the app: the app checks it with Kie and then keeps it in the Mac's
//   Keychain itself. No Terminal. The key goes into the Mac's Keychain tool on that tool's input, never as part
//   of a command, and it is in no file here and in no answer to the page.
// - More than one Kie account fits: each has its own name and its own item in the Keychain.
// These checks talk to stand-ins for Kie and for the Keychain. Nothing is spent, and no real Keychain is touched.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeKie, fakeKeychain } from "./helpers.mjs";

const KEY = "stand-in-key-0001";
const SECOND = "second-account-key-0002";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let keychain;
let s; // reads and keeps its keys in the stand-in Keychain, as the installed app does with the real one
let withKey; // has a key from the start

before(async () => {
  kie = await fakeKie({ key: [KEY, SECOND] });
  const studio = { base: kie.base, uploads: kie.base, pollMs: 15 };
  keychain = fakeKeychain();
  s = await startServer({ config: { studio }, env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
  withKey = await startServer({ config: { studio }, env: { KIE_API_KEY: KEY } });
});

after(async () => {
  await s?.stop();
  await withKey?.stop();
  kie?.stop();
});

const sources = async (server = s) => (await server.get("/api/studio")).body.sources;
const source = async (id, server = s) => (await sources(server)).find((one) => one.id === id);
const paste = (key, id = "kie", server = s) => server.post(`/api/studio-sources/${id}/key`, { key });
/** Start a check without a key: taken away the way you would do it, through the app. */
const noKey = (id = "kie") => s.post(`/api/studio-sources/${id}/forget`, {});
/** Wait until a job is over, then give it back. */
async function over(id, server = s) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await server.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(15);
  }
  throw new Error("the job did not end in time");
}
/** Every file the app keeps (its data folder and its config file), as one text: a key must be in none of them. */
function everywhere(server) {
  const texts = [JSON.stringify(server.config())];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (fs.statSync(full).size < 2_000_000) texts.push(fs.readFileSync(full, "latin1"));
    }
  };
  if (fs.existsSync(server.home)) walk(server.home);
  return texts.join("\n");
}

test("the Studio lists where things can be made, each with its state and its models, and never a key", async () => {
  const kieNow = await source("kie", withKey);
  assert.deepEqual({ id: kieNow.id, kind: kieNow.kind, name: kieNow.name, state: kieNow.state, own: kieNow.own }, { id: "kie", kind: "kie", name: "Kie", state: "ready", own: false });
  assert.deepEqual([...new Set(kieNow.models.map((model) => model.kind))].sort(), ["picture", "sound", "video"]);
  // One short line per model. What a model takes is told when it is picked (studio-models.test.mjs).
  for (const model of kieNow.models) assert.ok(model.id && model.name && model.family, "every model has a name, under its maker");
  assert.ok(!JSON.stringify((await withKey.get("/api/studio")).body).includes(KEY), "the key is not in what the page gets");

  await noKey();
  assert.equal((await source("kie")).state, "key", "without a key, the source says that this is its one step");
});

test("a Kie key pasted in the app is checked with Kie and then kept in the Mac's Keychain: no Terminal", async () => {
  await noKey();
  const saved = await paste(`  ${KEY}\n`); // a pasted key often brings a space or a line break with it
  assert.equal(saved.status, 200);
  assert.deepEqual({ id: saved.body.id, state: saved.body.state, credits: saved.body.credits, checked: saved.body.checked }, { id: "kie", state: "ready", credits: 100.5, checked: true });

  assert.equal(keychain.get("abracadabra.kie"), KEY, "it is in the Keychain, without the space and the line break");
  // The key went in on the tool's input. It was never part of the words a program on this Mac is started with.
  assert.ok(!keychain.asked().some((line) => line.includes(KEY)), "the key is in no command");
  assert.ok(keychain.typed().includes(`add-generic-password -U -a ${os.userInfo().username} -s abracadabra.kie -w (the key)`), "it was typed into the tool");
  // It is in no answer to the page and in no file of the app.
  assert.ok(!JSON.stringify(saved.body).includes(KEY));
  assert.ok(!JSON.stringify((await s.get("/api/studio")).body).includes(KEY));
  assert.ok(!everywhere(s).includes(KEY));

  // Ready at once: the source says so, and a picture can be made straight away.
  assert.equal((await source("kie")).state, "ready");
  const project = (await s.post("/api/projects", { name: "Pasted key" })).body;
  const job = await over((await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" })).body.id);
  assert.equal(job.state, "done");
  assert.equal(kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").at(-1).auth, `Bearer ${KEY}`);
});

test("a key Kie does not accept is not kept, and the answer says so", async () => {
  await noKey();
  const refused = await paste("not-the-right-key");
  assert.equal(refused.status, 401);
  assert.equal(refused.body.error, "Kie did not accept this key. Check it at kie.ai/api-key.");
  assert.equal(keychain.get("abracadabra.kie"), "", "nothing was kept");
  assert.equal((await source("kie")).state, "key");
  // A key that is there stays there when the next one pasted is wrong.
  assert.equal((await paste(KEY)).status, 200);
  assert.equal((await paste("not-the-right-key")).status, 401);
  assert.equal(keychain.get("abracadabra.kie"), KEY);
  assert.equal((await source("kie")).state, "ready");
});

test("a key can be taken away again in the app: it leaves the Keychain, and the source asks for its key again", async () => {
  assert.equal((await paste(KEY)).status, 200);
  const gone = await s.post("/api/studio-sources/kie/forget", {});
  assert.equal(gone.status, 200);
  assert.deepEqual({ id: gone.body.id, state: gone.body.state }, { id: "kie", state: "key" });
  assert.equal(keychain.get("abracadabra.kie"), "");
  assert.ok(keychain.asked().includes("delete-generic-password -s abracadabra.kie"));
  const project = (await s.post("/api/projects", { name: "No key" })).body;
  const refused = await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" });
  assert.deepEqual([refused.status, refused.body.error], [400, "Add your Kie key first. The Studio shows the one step for it."]);
});

test("when Kie cannot be reached to check a key, the key is kept and the answer says that it was not checked", async () => {
  await noKey();
  kie.control.down = true;
  try {
    const saved = await paste(KEY);
    assert.equal(saved.status, 200);
    assert.deepEqual({ state: saved.body.state, checked: saved.body.checked, credits: saved.body.credits }, { state: "ready", checked: false, credits: null });
    assert.equal(keychain.get("abracadabra.kie"), KEY);
  } finally {
    kie.control.down = false;
  }
});

test("what is pasted has to look like a key: nothing else reaches the Keychain", async () => {
  await noKey();
  const before = keychain.typed().length;
  for (const bad of ["", "   ", "two words", 'a"quote"inside', "back\\slash-key", "x".repeat(300), "short", "line\nbreak-inside-the-key"]) {
    const answer = await paste(bad);
    assert.equal(answer.status, 400, `refused: ${JSON.stringify(bad).slice(0, 30)}`);
    assert.equal(answer.body.error, bad.trim() ? "That does not look like a key. Copy it again from kie.ai/api-key." : "Paste your key first.");
  }
  assert.equal(keychain.typed().length, before, "the Keychain tool was not started for any of them");
  assert.equal((await paste(KEY, "nobody")).status, 404, "a source that is not there");
});

test("when the Mac's Keychain does not keep the key, the answer says so and the source is not called ready", async () => {
  await noKey();
  keychain.broken(true);
  try {
    const answer = await paste(KEY);
    assert.equal(answer.status, 500);
    assert.equal(answer.body.error, "The Mac's Keychain did not keep the key. Try again.");
    assert.equal((await source("kie")).state, "key");
  } finally {
    keychain.broken(false);
  }
});

test("another Kie account is added under its own name, makes things with its own key, and can be taken away again", async () => {
  assert.equal((await paste(KEY)).status, 200);
  const added = await s.post("/api/studio-sources", { kind: "kie", name: "  Design team ", key: SECOND });
  assert.equal(added.status, 200);
  assert.deepEqual({ id: added.body.id, kind: added.body.kind, name: added.body.name, state: added.body.state, own: added.body.own, credits: added.body.credits }, { id: "kie-2", kind: "kie", name: "Design team", state: "ready", own: true, credits: 100.5 });
  assert.equal(keychain.get("abracadabra.kie.kie-2"), SECOND, "its key has an item of its own in the Keychain");
  assert.equal(keychain.get("abracadabra.kie"), KEY, "the first account's key is untouched");
  assert.deepEqual((await sources()).filter((one) => one.kind === "kie").map((one) => `${one.id}:${one.name}:${one.state}`), ["kie:Kie:ready", "kie-2:Design team:ready"]);

  // Each account makes things with its own key.
  const project = (await s.post("/api/projects", { name: "Two accounts" })).body;
  const order = (from) => s.post("/api/studio-jobs", { project: project.id, source: from, kind: "picture", prompt: "A kite", shape: "1:1", model: "nano-banana" });
  const asked = () => kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").at(-1).auth;
  const second = await over((await order("kie-2")).body.id);
  assert.deepEqual([second.state, second.source, asked()], ["done", "kie-2", `Bearer ${SECOND}`]);
  const first = await over((await order("kie")).body.id);
  assert.deepEqual([first.state, first.source, asked()], ["done", "kie", `Bearer ${KEY}`]);
  assert.deepEqual((await s.get("/api/studio-credits?source=kie-2")).body, { credits: 100.5 });

  // The list of accounts is kept across a restart, with names only: no key is in a file.
  await s.restart();
  assert.deepEqual((await sources()).filter((one) => one.kind === "kie").map((one) => `${one.id}:${one.name}:${one.state}`), ["kie:Kie:ready", "kie-2:Design team:ready"]);
  assert.ok(!everywhere(s).includes(SECOND) && !everywhere(s).includes(KEY));

  // A wrong key adds no account.
  assert.equal((await s.post("/api/studio-sources", { kind: "kie", name: "Typo", key: "not-the-right-key" })).status, 401);
  assert.equal((await sources()).filter((one) => one.kind === "kie").length, 2);
  assert.equal((await s.post("/api/studio-sources", { kind: "something", name: "X", key: KEY })).status, 400);

  // Taking the added one away removes its key from the Keychain too. The first one always stays.
  const gone = await s.post("/api/studio-sources/kie-2/remove", {});
  assert.equal(gone.status, 200);
  assert.equal(keychain.get("abracadabra.kie.kie-2"), "");
  assert.deepEqual((await sources()).filter((one) => one.kind === "kie").map((one) => one.id), ["kie"]);
  assert.equal((await s.post("/api/studio-sources/kie/remove", {})).status, 400);
  assert.match((await order("kie-2")).body.error, /Pick where to make it/);
});
