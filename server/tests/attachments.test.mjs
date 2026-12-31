// Pictures and files you attach to a message: saved in the chat, shown again, and handed
// to every agent in the way that agent can take them. Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer, png, sha1 } from "./helpers.mjs";

let s;
let model;
let seerLog;
let blindLog;

before(async () => {
  model = await fakeModelServer();
  s = await startServer({
    config: { maxFileMB: 1, picturesPerPrompt: 2 },
    agents: (dir) => {
      seerLog = path.join(dir, "seer.jsonl");
      blindLog = path.join(dir, "blind.jsonl");
      return [
        fakeAgent("seer", seerLog, { sees: true }),
        fakeAgent("blind", blindLog, { sees: false }),
        { id: "model", name: "Model", kind: "openai", baseUrl: model.baseUrl, model: "sees", pictures: true },
        { id: "plain", name: "Plain", kind: "openai", baseUrl: model.baseUrl, model: "plain" },
      ];
    },
  });
});

after(async () => {
  await s?.stop();
  model?.stop();
});

const savedPath = (room, id) => path.join(s.home, "rooms", room, "files", s.filesOf(room).find((name) => name.startsWith(id)));
const say = (room, fields) => s.post(`/api/rooms/${room}/messages`, { text: "", to: [], ...fields });
const ref = ({ id, name }) => ({ id, name });

// ------------------------------------------------------------------ saving

test("a picture is saved in the chat's own folder and described", async () => {
  const room = await s.newRoom();
  const shot = png();
  const { status, body } = await s.upload(room, "Screenshot 1.png", shot);
  assert.equal(status, 200);
  assert.match(body.id, /^f[0-9a-f]{16}$/);
  assert.deepEqual(body, { id: body.id, name: "Screenshot 1.png", type: "image/png", kind: "picture", size: shot.length, w: 4, h: 3 });
  assert.deepEqual(fs.readFileSync(savedPath(room, body.id)), shot);
});

test("what a file is comes from its bytes, not from its name", async () => {
  const room = await s.newRoom();
  assert.equal((await s.upload(room, "notes.txt", png())).body.kind, "picture");
  assert.equal((await s.upload(room, "fake.png", Buffer.from("just words\n"))).body.kind, "text");
  assert.equal((await s.upload(room, "data.bin", Buffer.from([1, 2, 0, 3, 255]))).body.kind, "file");
});

test("an odd file name cannot leave the chat's folder", async () => {
  const room = await s.newRoom();
  const { status, body } = await s.upload(room, "../../../evil.sh", Buffer.from("echo hi\n"));
  assert.equal(status, 200);
  assert.equal(body.name, "evil.sh");
  const found = fs.readdirSync(s.home, { recursive: true }).filter((entry) => String(entry).includes("evil"));
  assert.deepEqual(found.map((entry) => path.dirname(String(entry))), [path.join("rooms", room, "files")]);
});

test("an empty file, a file that is too big and a chat that is not there are refused", async () => {
  const room = await s.newRoom();
  assert.equal((await s.upload(room, "empty.txt", Buffer.alloc(0))).status, 400);
  const big = await s.upload(room, "big.bin", Buffer.alloc(1_000_001, 7));
  assert.equal(big.status, 413);
  assert.match(big.body.error, /1 MB/);
  assert.equal((await s.upload("nope", "a.png", png())).status, 404);
  assert.deepEqual(s.filesOf(room), []);
});

test("another website cannot add a file", async () => {
  const room = await s.newRoom();
  assert.equal((await s.upload(room, "mine.png", png())).status, 200); // the page itself can
  assert.equal((await s.upload(room, "a.png", png(), { Origin: "https://evil.example" })).status, 403);
  assert.equal((await s.upload(room, "b.png", png(), { "Sec-Fetch-Site": "cross-site" })).status, 403);
  // A form on another site can only send a few plain content types. None of them is taken.
  const form = await fetch(`${s.base}/api/rooms/${room}/files`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "x" });
  assert.equal(form.status, 403);
  assert.equal(s.filesOf(room).length, 1);
});

// ------------------------------------------------------------------ reading back

test("a saved picture comes back as a picture", async () => {
  const room = await s.newRoom();
  const shot = png(5, 5, [1, 2, 3]);
  const { body } = await s.upload(room, "a.png", shot);
  const res = await fetch(`${s.base}/api/rooms/${room}/files/${body.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), shot);
});

test("a saved web page is never shown as a page", async () => {
  // It is served as a download, so a script inside it cannot act as this page.
  const room = await s.newRoom();
  const { body } = await s.upload(room, "page.html", Buffer.from("<script>alert(1)</script>"));
  const res = await fetch(`${s.base}/api/rooms/${room}/files/${body.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/octet-stream");
  assert.match(res.headers.get("content-disposition") || "", /^attachment/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("a text file can be read as text; a file that is not there cannot", async () => {
  const room = await s.newRoom();
  const { body } = await s.upload(room, "notes.md", Buffer.from("# Plan\nship it\n"));
  const text = await s.get(`/api/rooms/${room}/files/${body.id}/text`);
  assert.equal(text.status, 200);
  assert.deepEqual({ text: text.body.text, binary: text.body.binary, cut: text.body.cut }, { text: "# Plan\nship it\n", binary: false, cut: false });
  assert.equal((await s.get(`/api/rooms/${room}/files/f0000000000000000/text`)).status, 404);
  assert.equal((await s.get(`/api/rooms/${room}/files/..%2F..%2F..%2Fabout.md/text`)).status, 404);
});

test("opening a saved file with its usual app works for a real file only", async () => {
  const room = await s.newRoom();
  const { body } = await s.upload(room, "a.png", png());
  assert.equal((await s.post(`/api/rooms/${room}/files/${body.id}/open`, {})).status, 200);
  assert.equal((await s.post(`/api/rooms/${room}/files/f0000000000000000/open`, {})).status, 404);
});

// ------------------------------------------------------------------ sending

test("a message can carry a picture, with or without words", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "shot.png", png())).body;
  const sent = await say(room, { attached: [ref(up)] });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body.attached, [up]);
  assert.deepEqual((await s.get(`/api/rooms/${room}/messages`)).body.at(-1).attached, [up]);
  // Without words and without a file there is still nothing to send.
  assert.equal((await say(room, { text: " " })).status, 400);
});

test("a chat that starts with only a picture is named after it", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "budget chart.png", png())).body;
  await say(room, { attached: [ref(up)] });
  const { body } = await s.get("/api/state");
  assert.equal(body.rooms.find((item) => item.id === room).name, "Budget chart");
});

test("a file from another chat, or one that is gone, cannot be sent", async () => {
  const room = await s.newRoom();
  const other = await s.newRoom();
  const up = (await s.upload(other, "a.png", png())).body;
  const sent = await say(room, { text: "look", attached: [ref(up)] });
  assert.equal(sent.status, 400);
  assert.match(sent.body.error, /Add it again/);
  assert.deepEqual((await s.get(`/api/rooms/${room}/messages`)).body, []);
});

test("a file you take back before sending is deleted; one you sent stays", async () => {
  const room = await s.newRoom();
  const draft = (await s.upload(room, "a.png", png())).body;
  assert.equal((await s.post(`/api/rooms/${room}/files/${draft.id}/remove`, {})).status, 200);
  assert.deepEqual(s.filesOf(room), []);
  const kept = (await s.upload(room, "b.png", png())).body;
  await say(room, { text: "keep", attached: [ref(kept)] });
  assert.equal((await s.post(`/api/rooms/${room}/files/${kept.id}/remove`, {})).status, 409);
  assert.equal(s.filesOf(room).length, 1);
});

test("a file you added but never sent is cleared away after a day, when the server starts", async () => {
  const room = await s.newRoom();
  const sent = (await s.upload(room, "sent.png", png())).body;
  const forgotten = (await s.upload(room, "forgotten.png", png())).body;
  const justAdded = (await s.upload(room, "just-added.png", png())).body;
  await say(room, { text: "keep", attached: [ref(sent)] });
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  for (const old of [sent, forgotten]) fs.utimesSync(savedPath(room, old.id), twoDaysAgo, twoDaysAgo);
  await s.restart();
  const left = s.filesOf(room).map((name) => name.slice(0, 17)).sort();
  assert.deepEqual(left, [sent.id, justAdded.id].sort());
});

// ------------------------------------------------------------------ what each agent gets

test("an agent that sees pictures gets the picture itself", async () => {
  const room = await s.newRoom();
  const shot = png(6, 6, [9, 9, 9]);
  const up = (await s.upload(room, "shot.png", shot)).body;
  await say(room, { text: "What is in this?", to: ["seer"], attached: [ref(up)] });
  await s.answerFrom(room, "seer");
  const [words, ...rest] = s.prompts(seerLog).at(-1);
  assert.equal(words.type, "text");
  assert.ok(words.text.includes('What is in this? [attached: picture 1 "shot.png"]'), words.text);
  assert.deepEqual(rest, [{ type: "image", mimeType: "image/png", bytes: shot.length, sha1: sha1(shot) }]);
});

test("an agent that cannot see pictures is told where the picture is saved", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "shot.png", png())).body;
  await say(room, { text: "What is in this?", to: ["blind"], attached: [ref(up)] });
  await s.answerFrom(room, "blind");
  const prompt = s.prompts(blindLog).at(-1);
  assert.equal(prompt.length, 1);
  assert.ok(prompt[0].text.includes(`[attached: picture "shot.png" (you cannot see pictures; it is saved at ${savedPath(room, up.id)})]`), prompt[0].text);
});

test("a text file is put into the prompt as text", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "notes.md", Buffer.from("# Plan\nship the paste box\n"))).body;
  await say(room, { text: "Read this.", to: ["seer"], attached: [ref(up)] });
  await s.answerFrom(room, "seer");
  const prompt = s.prompts(seerLog).at(-1);
  assert.equal(prompt.length, 1);
  assert.ok(prompt[0].text.includes('Read this. [attached: file "notes.md" (its text is below)]'), prompt[0].text);
  assert.ok(prompt[0].text.includes("=== notes.md ===\n# Plan\nship the paste box\n=== end of notes.md ==="), prompt[0].text);
});

test("any other file is passed by its place on disk", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "report.bin", Buffer.from([1, 2, 0, 3]))).body;
  await say(room, { text: "Check this.", to: ["seer"], attached: [ref(up)] });
  await s.answerFrom(room, "seer");
  const prompt = s.prompts(seerLog).at(-1);
  assert.equal(prompt.length, 1);
  assert.ok(prompt[0].text.includes(`[attached: file "report.bin" (saved at ${savedPath(room, up.id)})]`), prompt[0].text);
});

test("an agent asked later still gets a picture from earlier in the chat", async () => {
  const room = await s.newRoom();
  const shot = png(7, 7, [50, 60, 70]);
  const up = (await s.upload(room, "shot.png", shot)).body;
  await say(room, { text: "For later.", attached: [ref(up)] }); // a note: nobody is asked yet
  await say(room, { text: "What was that picture?", to: ["seer"] });
  await s.answerFrom(room, "seer");
  const [words, ...rest] = s.prompts(seerLog).at(-1);
  assert.ok(words.text.includes('For later. [attached: picture 1 "shot.png"]'), words.text);
  assert.deepEqual(rest.map((block) => block.sha1), [sha1(shot)]);
});

test("an agent is not sent the same picture twice", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "shot.png", png())).body;
  await say(room, { text: "Look.", to: ["seer"], attached: [ref(up)] });
  await s.answerFrom(room, "seer");
  assert.equal(s.prompts(seerLog).at(-1).length, 2); // the first time, the picture went along
  await say(room, { text: "And now?", to: ["seer"] });
  await s.answerFrom(room, "seer", 1);
  const prompt = s.prompts(seerLog).at(-1);
  assert.ok(prompt[0].text.includes("And now?"), prompt[0].text);
  assert.equal(prompt.length, 1);
});

test("a prompt carries the newest pictures only, up to the limit", async () => {
  // This check's server allows two pictures per prompt.
  const room = await s.newRoom();
  const shots = [png(2, 2, [10, 0, 0]), png(2, 2, [0, 10, 0]), png(2, 2, [0, 0, 10])];
  const ups = [];
  for (const [index, shot] of shots.entries()) ups.push((await s.upload(room, `${"abc"[index]}.png`, shot)).body);
  await say(room, { text: "Three.", attached: ups.map(ref) });
  await say(room, { text: "Compare them.", to: ["seer"] });
  await s.answerFrom(room, "seer");
  const [words, ...rest] = s.prompts(seerLog).at(-1);
  assert.deepEqual(rest.map((block) => block.sha1), [sha1(shots[1]), sha1(shots[2])]);
  assert.ok(words.text.includes(`picture "a.png" (not shown here; it is saved at ${savedPath(room, ups[0].id)}); picture 1 "b.png"; picture 2 "c.png"`), words.text);
});

test("a chat model that sees pictures gets them as image parts", async () => {
  const room = await s.newRoom();
  const shot = png(3, 3, [200, 100, 0]);
  const up = (await s.upload(room, "shot.png", shot)).body;
  await say(room, { text: "What is in this?", to: ["model"], attached: [ref(up)] });
  await s.answerFrom(room, "model");
  const last = model.requests.findLast((request) => request.model === "sees").messages.at(-1);
  assert.equal(last.role, "user");
  assert.ok(Array.isArray(last.content), JSON.stringify(last.content));
  assert.equal(last.content[0].type, "text");
  assert.ok(last.content[0].text.includes('[attached: picture 1 "shot.png"]'), last.content[0].text);
  assert.deepEqual(last.content.slice(1), [{ type: "image_url", image_url: { url: `data:image/png;base64,${shot.toString("base64")}` } }]);
});

test("a chat model that does not see pictures gets words only", async () => {
  const room = await s.newRoom();
  const up = (await s.upload(room, "shot.png", png())).body;
  await say(room, { text: "What is in this?", to: ["plain"], attached: [ref(up)] });
  await s.answerFrom(room, "plain");
  const last = model.requests.findLast((request) => request.model === "plain").messages.at(-1);
  assert.equal(typeof last.content, "string");
  assert.ok(last.content.includes('picture "shot.png" (you cannot see pictures; it is saved at'), last.content);
});

test("the page is told which agents see pictures", async () => {
  // An agent program says so when it starts, so ask the one that cannot see first.
  const room = await s.newRoom();
  await say(room, { text: "Hello.", to: ["blind"] });
  await s.answerFrom(room, "blind");
  const { body } = await s.get("/api/state");
  assert.deepEqual(Object.fromEntries(body.agents.map((agent) => [agent.id, agent.pictures])), { seer: true, blind: false, model: true, plain: false });
});
