// Artifacts: something an agent makes for you to look at (a page, a picture) shows in the chat, live.
// - Every agent is told the app's name, and how to hand over something to look at: an agent program writes one
//   self-contained page into the folder it works in; a chat model puts the page in one code block.
// - A page made that way is served for showing inside a locked frame: it can run its own scripts and load things
//   over https, and it cannot reach the app, the Mac's other local servers, or the window around it.
// - Only a page or a picture from the chat's own folder is served.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "./helpers.mjs";

let s;
let chat;
const logs = {};
const BLOCK = ["Here is the page.", "", "```html", "<!doctype html>", "<html><head><title>From a block</title></head><body><h1>Hello</h1></body></html>", "```", "", "Tell me what to change."].join("\n");

before(async () => {
  chat = await fakeModelServer(["echo"]);
  s = await startServer({
    config: { name: "abracadabra" },
    agents: (dir) => {
      for (const id of ["maker", "writer", "plain", "runner"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("maker", logs.maker), // makes a page or a picture when told to
        fakeAgent("writer", logs.writer, { says: BLOCK }), // answers with a whole page in a code block
        fakeAgent("plain", logs.plain, { says: "Use `<b>` for bold:\n\n```html\n<b>bold</b>\n```" }), // a snippet, not a page
        { id: "chat", name: "Chat", kind: "openai", baseUrl: chat.baseUrl, model: "echo" },
        // Runs a command, and asks for an OK first: while it waits, another agent can be at work in the same folder.
        fakeAgent("runner", logs.runner, { permissions: "ask", asks: "named" }),
      ];
    },
  });
});

after(async () => {
  await s?.stop();
  chat?.stop();
});

const say = async (room, agent, text, nth = 0) => {
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent, nth);
};
const lastPrompt = (id) => s.lines(logs[id]).findLast((line) => line.prompt);
const textOf = (line) => line.prompt.filter((block) => block.type === "text").map((block) => block.text).join("\n");
const fetchRaw = (url) => fetch(s.base + url);
const artifact = (room, file) => fetchRaw(`/api/rooms/${room}/artifact?path=${encodeURIComponent(file)}`);

test("every agent is told the app's name and how to hand over something to look at", async () => {
  const room = await s.newRoom();
  await say(room, "maker", "Hello.");
  const told = textOf(lastPrompt("maker"));
  assert.match(told, /called "abracadabra"/);
  assert.match(told, /ONE self-contained HTML file/);
  // Agents asked side by side share one folder: each gets a place of its own, or one would overwrite the other's page.
  assert.match(told, /under artifacts\/maker\//);
  assert.match(told, /Do not open a browser/);
  // A picture or a video it makes (a cut, captions, another size) is shown the same way: it is told to save a file and name it.
  assert.match(told, /A picture or a video you make or change .* save it as a file in the folder you work in, and name the file in your reply/);

  // A chat model has no folder to write in: it is told to put the page in one code block.
  await say(room, "chat", "Hello.");
  const system = chat.requests.at(-1).messages[0].content;
  assert.match(system, /called "abracadabra"/);
  assert.match(system, /one ```html code block/);
  assert.doesNotMatch(system, /artifacts\//);
  assert.doesNotMatch(system, /A picture or a video you make/, "a chat model has no folder to save a file in");
});

test("a page an agent made is listed with its answer, and is served for showing in a locked frame", async () => {
  const room = await s.newRoom();
  const answer = await say(room, "maker", "make page: Launch plan");
  assert.equal(answer.files.length, 1);
  assert.match(answer.files[0], /artifacts\/Launch plan\.html$/);

  const got = await artifact(room, answer.files[0]);
  assert.equal(got.status, 200);
  assert.match(got.headers.get("content-type"), /^text\/html; charset=utf-8/);
  assert.match(await got.text(), /<title>Launch plan<\/title>/);
  const rules = got.headers.get("content-security-policy");
  // Locked: its own scripts run, nothing of the app is in reach, no door to this Mac's local servers, no forms, no frames.
  assert.match(rules, /(^|; )sandbox allow-scripts(;|$)/);
  assert.match(rules, /connect-src 'none'/);
  assert.match(rules, /default-src 'none'/);
  assert.match(rules, /form-action 'none'/);
  assert.match(rules, /frame-src 'none'/);
  assert.doesNotMatch(rules, /allow-same-origin|allow-top-navigation|allow-popups|http:/);
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.equal(got.headers.get("cache-control"), "no-store");
});

test("a picture an agent made is served as a picture", async () => {
  const room = await s.newRoom();
  const answer = await say(room, "maker", "make picture: Logo");
  const got = await artifact(room, answer.files[0]);
  assert.deepEqual([got.status, got.headers.get("content-type")], [200, "image/png"]);
  assert.equal(Buffer.from(await got.arrayBuffer()).subarray(1, 4).toString(), "PNG");
});

test("a drawing in a text format is served locked too, because it can carry a script", async () => {
  const room = await s.newRoom();
  const answer = await say(room, "maker", "make page: Holder"); // makes the artifacts folder of this chat's project
  const drawing = path.join(path.dirname(answer.files[0].replace(/^~/, process.env.HOME)), "mark.svg");
  fs.writeFileSync(drawing, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>');
  const got = await artifact(room, drawing);
  assert.deepEqual([got.status, got.headers.get("content-type")], [200, "image/svg+xml"]);
  assert.match(got.headers.get("content-security-policy"), /(^|; )sandbox(;|$)/);
  assert.match(got.headers.get("content-security-policy"), /script-src 'none'/);
});

test("only a page or a picture from the chat's own folder is served", async () => {
  const room = await s.newRoom();
  const answer = await say(room, "maker", "make page: Inside");
  const folder = path.dirname(answer.files[0].replace(/^~/, process.env.HOME));
  fs.writeFileSync(path.join(folder, "notes.txt"), "plain words");
  fs.writeFileSync(path.join(folder, "code.js"), "alert(1)");
  const outside = path.join(s.dir, "outside.html");
  fs.writeFileSync(outside, "<!doctype html><title>Outside</title>");

  assert.equal((await artifact(room, path.join(folder, "notes.txt"))).status, 415);
  assert.equal((await artifact(room, path.join(folder, "code.js"))).status, 415);
  assert.equal((await artifact(room, outside)).status, 404, "a file outside the project's folder");
  assert.equal((await artifact(room, path.join(folder, "..", "..", "..", "outside.html"))).status, 404, "a path that climbs out");
  assert.equal((await artifact(room, path.join(folder, "missing.html"))).status, 404);
  assert.equal((await fetchRaw(`/api/rooms/${room}/artifact`)).status, 404, "no path at all");
  // A link in the folder that points outside it is not followed.
  fs.symlinkSync(outside, path.join(folder, "sneaky.html"));
  assert.equal((await artifact(room, path.join(folder, "sneaky.html"))).status, 404);
});

test("a whole page in a code block of an answer is served the same locked way", async () => {
  const room = await s.newRoom();
  const answer = await say(room, "writer", "A page please.");
  const got = await fetchRaw(`/api/rooms/${room}/messages/${answer.id}/page`);
  assert.equal(got.status, 200);
  assert.match(got.headers.get("content-type"), /^text\/html; charset=utf-8/);
  assert.match(await got.text(), /^<!doctype html>\n<html><head><title>From a block<\/title>/);
  assert.match(got.headers.get("content-security-policy"), /(^|; )sandbox allow-scripts(;|$)/);
  assert.match(got.headers.get("content-security-policy"), /connect-src 'none'/);
});

test("a snippet in a code block is not a page, and a message without one has none", async () => {
  const room = await s.newRoom();
  const snippet = await say(room, "plain", "How do I make text bold?");
  assert.equal((await fetchRaw(`/api/rooms/${room}/messages/${snippet.id}/page`)).status, 404);
  const mine = (await s.get(`/api/rooms/${room}/messages`)).body.find((m) => m.from === "you");
  assert.equal((await fetchRaw(`/api/rooms/${room}/messages/${mine.id}/page`)).status, 404);
  assert.equal((await fetchRaw(`/api/rooms/${room}/messages/nonsense/page`)).status, 404);
});

test("agents at work in one folder at the same time: what one made is not listed with the other's answer", async () => {
  // One project, so one folder. The runner starts a command and waits for an OK; meanwhile the maker makes a page.
  const project = (await s.post("/api/projects", { name: "Shared desk" })).body.id;
  const slow = (await s.post("/api/rooms", { project })).body.id;
  await s.post(`/api/rooms/${slow}/messages`, { text: "run: ls", to: ["runner"] });
  let question;
  for (let tries = 0; tries < 200 && !question; tries++) {
    question = (await s.get("/api/state")).body.asks.find((ask) => ask.room === slow);
    if (!question) await new Promise((done) => setTimeout(done, 25));
  }
  const quick = (await s.post("/api/rooms", { project })).body.id;
  const made = await say(quick, "maker", "make page: Poster");
  const folder = path.dirname(path.dirname(made.files[0].replace(/^~/, process.env.HOME)));
  // Two more files appear while the runner is still at it: one in another agent's own place, one anywhere else.
  fs.mkdirSync(path.join(folder, "artifacts", "maker"), { recursive: true });
  fs.writeFileSync(path.join(folder, "artifacts", "maker", "second.html"), "<!doctype html><title>Second</title>");
  fs.writeFileSync(path.join(folder, "notes-from-the-command.txt"), "written by the command");
  await s.post(`/api/asks/${question.id}`, { optionId: "yes" });
  const ran = await s.answerFrom(slow, "runner");

  const names = (ran.files || []).map((file) => file.split("/").slice(-2).join("/"));
  assert.ok(names.some((name) => name.endsWith("notes-from-the-command.txt")), "what changed in the folder during its command is still listed");
  assert.ok(!names.some((name) => name.endsWith("Poster.html")), "the page the other agent said it made is that agent's");
  assert.ok(!names.some((name) => name === "maker/second.html"), "a file in another agent's own place is that agent's");
  assert.deepEqual(made.files.map((file) => file.split("/").pop()), ["Poster.html"]);
});

