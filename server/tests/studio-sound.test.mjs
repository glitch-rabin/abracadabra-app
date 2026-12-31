// Sound in the Studio: a voice that says what you typed, music, sound effects.
// - Sound models are a third kind next to pictures and videos. An order goes out the same way, with the words
//   in the model's own field for them and the voice you picked.
// - What comes back is a sound file in the project's folder. Suno's music comes back as two tracks, reported
//   in Suno's own way: both are kept.
// - A sound that was made is a thing like any other: it is listed, served in pieces the way a player asks for
//   it, and can be added to the box (as the voice of a talking person).
// - A sound an agent made in a chat is a made thing too: it is on the wall, and the chat serves it to its player.
// Which sound models there are and what each takes is checked in studio-kie-menu.test.mjs.
// These checks talk to a stand-in for Kie and a stand-in agent. Nothing is spent, nothing goes online.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeKie, fakeAgent, png } from "./helpers.mjs";
import { TINY_SOUND } from "./media.mjs";

const KEY = "stand-in-key";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15 } }, env: { KIE_API_KEY: KEY }, agents: (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl"))] });
});

after(async () => {
  await s?.stop();
  kie?.stop();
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
const made = async (project) => (await s.get(`/api/projects/${project.id}/made`)).body.items;

test("the Studio offers sound models next to pictures and videos, and the box starts on a voice", async () => {
  const models = (await s.get("/api/studio")).body.sources.find((one) => one.id === "kie").models;
  const sound = models.filter((one) => one.kind === "sound");
  assert.deepEqual(sound.map((one) => one.name), ["ElevenLabs Multilingual v2", "ElevenLabs Voice Isolation", "ElevenLabs Turbo 2.5", "Suno Music", "Suno Cover", "Suno Extend a Sound File", "Suno Sound Effects", "Suno Speech"]);
  assert.deepEqual([models.filter((one) => one.kind === "picture")[0].name, models.filter((one) => one.kind === "video")[0].name], ["Nano Banana 2.1", "Seedance 2.5 Flash"], "pictures and videos start where they started");
  // What a voice takes is told when it is picked: its words are spoken, and its voices are a long list to look through.
  const voice = (await s.get(`/api/studio-sources/kie/models/${encodeURIComponent("elevenlabs/text-to-speech-multilingual-v2")}`)).body;
  assert.deepEqual([voice.kind, voice.from, voice.modes.words.says, voice.modes.words.shapes, voice.modes.words.seconds], ["sound", "words", true, [], []]);
  const [setting] = voice.modes.words.settings;
  assert.deepEqual([setting.id, setting.name, setting.long, setting.choices.length, setting.listen], ["voice", "Voice", true, 83, "https://static.aiquickdraw.com/elevenlabs/voice/{id}.mp3"]);
});

test("a voice says what you typed: the words go in the model's own field, and the sound lands in the project", async () => {
  const project = await newProject("Voiceover");
  const from = kie.calls.length;
  const ordered = await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "Good morning, Seoul.", settings: { voice: "pNInz6obpgDQGcFmaJgB" } });
  assert.equal(ordered.status, 200, ordered.body?.error);
  assert.deepEqual([ordered.body.kind, ordered.body.modelName, ordered.body.shape, ordered.body.seconds, ordered.body.settings], ["sound", "ElevenLabs Multilingual v2", "", 0, { voice: "pNInz6obpgDQGcFmaJgB" }]);
  const job = await over(ordered.body.id);
  assert.equal(job.state, "done", job.error);

  const [asked] = orders(from);
  assert.deepEqual(asked.body, { model: "elevenlabs/text-to-speech-multilingual-v2", input: { text: "Good morning, Seoul.", voice: "pNInz6obpgDQGcFmaJgB" } });
  // The file: named after the words, a sound file, inside the project's own folder.
  assert.equal(job.files.length, 1);
  assert.match(job.files[0], /\/studio\/good-morning-seoul-[a-z0-9]{6}\.wav$/);
  assert.ok(job.files[0].startsWith(project.folder + "/"));
  assert.ok(fs.readFileSync(job.files[0]).equals(TINY_SOUND), "the very sound the service handed back");
  assert.equal(job.credits, 2);
  // It is one of the things made in the project, as a sound.
  assert.deepEqual((await made(project)).map((item) => [item.kind, item.name === path.basename(job.files[0]), item.prompt, item.model]), [["sound", true, "Good morning, Seoul.", "ElevenLabs Multilingual v2"]]);

  // A voice that is not on the model's list is refused before anything is sent. Without words there is nothing to say.
  const before = kie.calls.length;
  const wrong = await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "Hello", settings: { voice: "no-such-voice" } });
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'ElevenLabs Multilingual v2 has no "no-such-voice" for Voice. Pick it again.']);
  const silent = await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "  " });
  assert.deepEqual([silent.status, silent.body.error], [400, "Say what to make first."]);
  // A sound model is not a picture model.
  const kind = await make({ project: project.id, kind: "picture", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "Hello" });
  assert.deepEqual([kind.status, kind.body.error], [400, "Pick a model from the list."]);
  assert.equal(kie.calls.length, before, "nothing went to Kie");
});

test("music comes back as two tracks, reported in Suno's own way: both are kept", async () => {
  const project = await newProject("Songs");
  const from = kie.calls.length;
  const job = await over((await make({ project: project.id, kind: "sound", model: "ai-music-api/generate", prompt: "An upbeat song about a road trip", settings: { instrumental: "true" } })).body.id);
  assert.equal(job.state, "done", job.error);
  assert.deepEqual(orders(from)[0].body, { model: "ai-music-api/generate", input: { prompt: "An upbeat song about a road trip", custom_mode: false, instrumental: true, model: "V6" } });
  assert.equal(job.files.length, 2, "Suno makes two songs for one order");
  const mark = job.id.slice(0, 6);
  assert.deepEqual(job.files.map((file) => path.basename(file)), [`an-upbeat-song-about-a-road-trip-${mark}.wav`, `an-upbeat-song-about-a-road-trip-${mark}-2.wav`]);
  assert.deepEqual((await made(project)).map((item) => item.kind), ["sound", "sound"]);
  assert.equal(job.credits, 12);
  // Only the songs were fetched: not the address to listen while it is made, and not the cover picture.
  assert.deepEqual(kie.fetched.slice(-2).map((one) => path.basename(one.path)), ["track-1.wav", "track-2.wav"]);

  // A sound effect, with its own switches. A job the service fails says why.
  const more = kie.calls.length;
  const effect = await over((await make({ project: project.id, kind: "sound", model: "ai-music-api/sounds", prompt: "Rain on a tin roof", settings: { sound_loop: "true", sound_key: "Am" } })).body.id);
  assert.equal(effect.state, "done", effect.error);
  assert.deepEqual(orders(more)[0].body.input, { prompt: "Rain on a tin roof", model: "V6", sound_loop: true, sound_key: "Am" });
  const failed = await over((await make({ project: project.id, kind: "sound", model: "ai-music-api/generate", prompt: "fail: The words were flagged" })).body.id);
  assert.deepEqual([failed.state, failed.error, failed.files], ["failed", "Kie could not make it: The words were flagged", []]);
});

test("a sound file whose address has no ending is named by what the host says it is", async () => {
  const project = await newProject("No ending");
  const job = await over((await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-turbo-2-5", prompt: "A line with no ending" })).body.id);
  assert.equal(job.state, "done", job.error);
  assert.match(job.files[0], /a-line-with-no-ending-[a-z0-9]{6}\.wav$/, "the host said it is audio/x-wav");
  // With nothing to go by (no ending, and a type that says nothing), a sound is still kept as a sound file.
  const bare = await over((await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-turbo-2-5", prompt: "A line with no ending and no type" })).body.id);
  assert.equal(bare.state, "done", bare.error);
  assert.match(bare.files[0], /a-line-with-no-ending-and-no-type-[a-z0-9]{6}\.mp3$/);
  assert.deepEqual((await made(project)).map((item) => item.kind), ["sound", "sound"], "both are sounds on the wall");
});

test("a sound that was made is the voice of a talking person: it is added to the box like any file", async () => {
  const project = await newProject("Talking clip");
  const voice = await over((await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "Welcome to the show" })).body.id);
  const face = path.join(project.folder, "face.png");
  fs.writeFileSync(face, png(8, 8, [200, 60, 10]));
  const [from, uploads] = [kie.calls.length, kie.uploads.length];
  const clip = await over((await make({ project: project.id, kind: "video", model: "kling/ai-avatar-standard", prompt: "She looks into the camera and speaks", given: [{ file: face }, { file: voice.files[0] }] })).body.id);
  assert.equal(clip.state, "done", clip.error);
  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name), ["picture.png", "sound.wav"]);
  assert.ok(kie.uploads.at(-1).bytes.equals(TINY_SOUND), "the very sound that was made before");
  assert.match(orders(from)[0].body.input.audio_url, /-sound\.wav$/);

  // And a sound file is worked on by a sound model: its voice alone.
  const more = kie.calls.length;
  const clean = await over((await make({ project: project.id, kind: "sound", model: "elevenlabs/audio-isolation", given: [{ file: voice.files[0] }] })).body.id);
  assert.equal(clean.state, "done", clean.error);
  assert.deepEqual(Object.keys(orders(more)[0].body.input), ["audio_url"]);
  const none = await make({ project: project.id, kind: "sound", model: "elevenlabs/audio-isolation" });
  assert.deepEqual([none.status, none.body.error], [400, "ElevenLabs Voice Isolation starts from a sound file. Add one with the paperclip, or pick another model."]);
});

test("a sound file is sent the way a player asks for it: whole, or in pieces", async () => {
  const project = await newProject("Player");
  const job = await over((await make({ project: project.id, kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "One two three" })).body.id);
  const address = `${s.base}/api/projects/${project.id}/artifact?path=${encodeURIComponent(job.files[0])}`;
  const whole = await fetch(address);
  assert.deepEqual([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges"), Number(whole.headers.get("content-length"))], [200, "audio/wav", "bytes", TINY_SOUND.length]);
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(TINY_SOUND));
  const piece = await fetch(address, { headers: { Range: "bytes=44-99" } });
  assert.deepEqual([piece.status, piece.headers.get("content-range")], [206, `bytes 44-99/${TINY_SOUND.length}`]);
  assert.ok(Buffer.from(await piece.arrayBuffer()).equals(TINY_SOUND.subarray(44, 100)));
  // The other endings a sound can have are known by what they are.
  for (const [name, type] of [["a.mp3", "audio/mpeg"], ["b.m4a", "audio/mp4"], ["c.ogg", "audio/ogg"], ["d.flac", "audio/flac"], ["e.aac", "audio/aac"]]) {
    fs.writeFileSync(path.join(project.folder, name), "sound bytes");
    const res = await fetch(`${s.base}/api/projects/${project.id}/artifact?path=${encodeURIComponent(path.join(project.folder, name))}`);
    assert.deepEqual([res.status, res.headers.get("content-type")], [200, type], name);
  }
});

test("a sound an agent made in a chat is a made thing too: it is on the wall, and the chat serves it to its player", async () => {
  const project = await newProject("Agent sound");
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "make sound: Jingle", to: ["maker"] });
  const answer = await s.answerFrom(room, "maker");
  assert.deepEqual(answer.files.map((file) => path.basename(file)), ["Jingle.wav"]);
  // On the wall: a sound, by the agent, leading back to the answer that made it.
  assert.deepEqual((await made(project)).map((item) => [item.kind, item.name, item.by, item.room, item.message]), [["sound", "Jingle.wav", "maker", room, answer.id]]);
  // In the chat: sent as a sound, whole or in pieces, the way a player asks for it.
  const address = `${s.base}/api/rooms/${room}/artifact?path=${encodeURIComponent(answer.files[0])}`;
  const whole = await fetch(address);
  assert.deepEqual([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges")], [200, "audio/wav", "bytes"]);
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(TINY_SOUND));
  const piece = await fetch(address, { headers: { Range: "bytes=0-43" } });
  assert.deepEqual([piece.status, piece.headers.get("content-range")], [206, `bytes 0-43/${TINY_SOUND.length}`]);
  // It can go on from there: as the voice of a talking person, like a sound the Studio made.
  const face = path.join(project.folder, "face.png");
  fs.writeFileSync(face, png(8, 8, [200, 60, 10]));
  const uploads = kie.uploads.length;
  const clip = await over((await make({ project: project.id, kind: "video", model: "kling/ai-avatar-standard", prompt: "He speaks", given: [{ file: face }, { file: answer.files[0] }] })).body.id);
  assert.equal(clip.state, "done", clip.error);
  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name), ["picture.png", "sound.wav"]);
});
