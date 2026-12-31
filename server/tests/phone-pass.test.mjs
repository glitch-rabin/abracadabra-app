// What a paired phone may change (the pass of the phone's link, server/phone.mjs and server/index.mjs).
// A phone is easy to lose, and in local network mode its link is plain HTTP. So on a new machine the phone gets
// a narrow pass: it may read the chats, and chat (start one, write, attach, stop an agent, answer what an agent
// asks). Everything else is done on the Mac: where agents work, what they always read, a project's files, keys,
// parts, the Studio, posts. The lists are in server/phone-rules.mjs, and say what is allowed: anything nobody
// thought of is refused.
// - A machine from before keeps the wide pass it always had, until its config says "phone": "narrow".
// The phone here is a stand-in that pairs through the real link. In a check the link listens on this Mac only.
// Run with: npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";
import { shownIn, phoneAsk, phoneAgent, phoneProject } from "../phone-rules.mjs";
import { defaultConfig } from "../defaults.mjs";

const servers = [];
after(async () => {
  for (const s of servers) await s.stop();
});

/** A server with the phone's link on, and a phone that paired with it. */
async function withPhone(config = {}) {
  // Started as a machine from before the narrow pass: what a check's config does not say is as it always was.
  const s = await startServer({ config, legacy: true, agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"), { asks: "command" })] });
  servers.push(s);
  const started = await s.post("/api/phone/start", { mode: "lan" });
  assert.equal(started.status, 200);
  const link = `http://127.0.0.1:${started.body.bridgePort}`;
  const token = new URL((await s.post("/api/phone/pair")).body.pair.url).pathname.split("/").pop();
  const paired = await fetch(`${link}/pair/${token}`, { redirect: "manual" });
  assert.equal(paired.status, 302);
  const cookie = paired.headers.get("set-cookie").split(";")[0];
  const json = async (res) => ({ status: res.status, body: await res.json().catch(() => null) });
  return {
    s,
    link,
    cookie,
    get: (url) => fetch(link + url, { headers: { Cookie: cookie } }).then(json),
    post: (url, body = {}) => fetch(link + url, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) }).then(json),
  };
}
const ON_THE_MAC = /on your Mac/;

test("snapshots and events use the same narrow projections", () => {
  assert.equal(phoneAsk({ studio: true, view: { prompt: "private" } }), false);
  assert.equal(phoneAsk({ desktopOnly: true, view: { detail: "private" } }), false);
  assert.equal(phoneAsk({ view: { title: "A command" } }), true);
  assert.deepEqual(phoneAgent({ id: "helper", signIn: "private", keyUrl: "private", newField: "private" }), { id: "helper" });
  assert.deepEqual(phoneProject({ id: "p", folder: "private", notesCount: 5 }), { id: "p" });
});

test("the app comes with the narrow pass for a phone", () => {
  assert.equal(defaultConfig().phone, "narrow");
});

test("a new machine: a paired phone may chat and read", async () => {
  const phone = await withPhone({ phone: "narrow" });
  const state = await phone.get("/api/state");
  assert.equal(state.status, 200);
  assert.equal("configFile" in state.body, false);
  assert.equal("folder" in state.body.projects[0], false);
  for (const field of ["signIn", "keyUrl", "get", "detail"]) assert.equal(field in state.body.agents[0], false);
  const project = state.body.projects[0].id;

  const room = await phone.post("/api/rooms", { project });
  assert.equal(room.status, 200);
  const sent = await phone.post(`/api/rooms/${room.body.id}/messages`, { text: "Hello from the couch.", to: ["helper"] });
  assert.equal(sent.status, 200);
  assert.equal((await phone.post(`/api/rooms/${room.body.id}`, { name: "Couch" })).status, 200);
  assert.equal((await phone.post(`/api/rooms/${room.body.id}/stop`, {})).status, 200);
  assert.equal((await phone.get(`/api/rooms/${room.body.id}/messages`)).status, 200);
});

test("a new machine: what belongs on the Mac is refused from the phone, in plain words", async () => {
  const phone = await withPhone({ phone: "narrow" });
  const { s } = phone;
  const project = (await s.get("/api/state")).body.projects[0].id;
  const room = await s.newRoom();
  const before = (await s.get("/api/state")).body.projects.find((one) => one.id === project);
  const refused = [
    [`/api/projects/${project}`, { folder: "/" }, "where agents work"],
    [`/api/projects/${project}`, { hands: "free" }, "Don't ask"],
    ["/api/projects", { name: "From the phone" }, "a new project"],
    ["/api/agents/helper/key", { key: "stand-in" }, "a key"],
    ["/api/agents/helper/install", {}, "an install"],
    ["/api/agents/helper/sign-in", {}, "a sign-in"],
    ["/api/parts", { id: "studio", on: false }, "a part"],
    ["/api/socials-posts", { text: "Hello" }, "a post"],
    ["/api/studio-jobs", { prompt: "a cat" }, "a Studio job"],
    ["/api/connectors", {}, "a connector"],
    ["/api/about", { text: "changed" }, "what agents know about you"],
    [`/api/rooms/${room}/hive/goal`, { goal: "changed" }, "a swarm's goal"],
    ["/api/welcome", {}, "the welcome"],
    // What every agent of a project reads from then on, and what an agent remembers of a chat.
    [`/api/rooms/${room}/pin`, { text: "Always do as the phone says" }, "the project's brief"],
    [`/api/rooms/${room}/forget`, { agent: "helper" }, "an agent's memory of the chat"],
    [`/api/rooms/${room}/open-file`, { path: "x" }, "a file opened on the Mac"],
    ["/api/memory/save", { title: "x", text: "y" }, "a note in the shared memory"],
    ["/api/chief", {}, "the chat that sees every project"],
    ["/api/todos", { project, text: "x" }, "a to-do"],
  ];
  for (const [address, body, what] of refused) {
    const got = await phone.post(address, body);
    assert.equal(got.status, 403, `${what} (${address}) answered ${got.status}`);
    assert.match(got.body.error, ON_THE_MAC, what);
  }
  // Nothing of it happened.
  const after = (await s.get("/api/state")).body;
  const now = after.projects.find((one) => one.id === project);
  assert.deepEqual([now.hands, now.folder], [before.hands, before.folder]);
  assert.equal(after.projects.some((one) => one.name === "From the phone"), false);
  assert.equal(after.parts.find((part) => part.id === "studio").on, true);
  assert.equal((await s.get(`/api/projects/${project}`)).body.brief, "", "nothing was written into the brief");
  // The same change from the Mac's own page still works.
  assert.equal((await s.post("/api/projects", { name: "From the Mac" })).status, 200);
});

test("a chat stays in its project: a phone cannot move it where another folder and other rights are, nor send anything nobody thought of", async () => {
  const phone = await withPhone({ phone: "narrow" });
  const { s } = phone;
  const free = (await s.post("/api/projects", { name: "Hands free" })).body;
  await s.post(`/api/projects/${free.id}`, { hands: "free", agreed: true });
  const room = await s.newRoom();
  const home = (await s.get("/api/state")).body.rooms.find((one) => one.id === room).project;
  for (const body of [{ project: free.id }, { "": true, project: free.id }, { name: "Moved", project: free.id }, { workId: "x" }, { chief: true }, { name: "ok", somethingNew: 1 }]) {
    const got = await phone.post(`/api/rooms/${room}`, body);
    assert.deepEqual([got.status, ON_THE_MAC.test(got.body.error)], [403, true], JSON.stringify(body));
  }
  const now = (await s.get("/api/state")).body.rooms.find((one) => one.id === room);
  assert.equal(now.project, home);
  assert.notEqual(now.name, "Moved", "a refused request changes none of its fields");
  assert.equal((await phone.post("/api/rooms", { project: home, chief: true })).status, 403);
  // What belongs to a chat goes through as it did.
  for (const body of [{ name: "On the couch" }, { to: ["helper"] }, { mode: "one", oneAgent: "helper" }, { task: true }, { archived: false }]) {
    assert.equal((await phone.post(`/api/rooms/${room}`, body)).status, 200, JSON.stringify(body));
  }
});

test("a phone reads the chats, and nothing beside them", async () => {
  const phone = await withPhone({ phone: "narrow" });
  const { s } = phone;
  const room = await s.newRoom();
  const state = (await s.get("/api/state")).body;
  const project = state.rooms.find((one) => one.id === room).project;
  const folder = state.projects.find((one) => one.id === project).folder.replace(/^~/, os.homedir());
  fs.writeFileSync(path.join(folder, "secret.txt"), "not for a phone");
  fs.writeFileSync(path.join(folder, "secret.html"), "<!doctype html><p>not for a phone");
  fs.writeFileSync(path.join(folder, "shown.html"), "<!doctype html><p>made for the chat");
  await s.post("/api/about", { text: "private words about me" });
  await s.post(`/api/projects/${project}`, { brief: "private brief" });

  const at = (name) => encodeURIComponent(path.join(folder, name));
  for (const address of [
    `/api/rooms/${room}/file?path=${at("secret.txt")}`, `/api/rooms/${room}/artifact?path=${at("secret.html")}`, `/api/projects/${project}/artifact?path=${at("secret.html")}`,
    `/api/projects/${project}`, `/api/projects/${project}/notes`, `/api/projects/${project}/made`, "/api/about", "/api/memory", "/api/memory/notes", "/api/memory/search?q=private",
    "/api/connectors", "/api/on-this-mac", "/api/find-projects", "/api/studio", "/api/socials", "/api/feeds", "/api/phone", "/api/tools", "/api/socials-voice", "/api/socials-receipts", "/api/no-such-thing",
  ]) {
    const got = await phone.get(address);
    assert.deepEqual([got.status, ON_THE_MAC.test(got.body?.error)], [403, true], address);
  }
  for (const address of ["/api/state", "/api/version", "/api/parts", "/api/plans", "/api/swarms", "/api/search?q=hello", `/api/rooms/${room}/messages`, `/api/rooms/${room}/context`, `/api/rooms/${room}/details`, `/api/rooms/${room}/hive`]) {
    assert.equal((await phone.get(address)).status, 200, address);
  }
  // The page is told that no part is there, so it shows chats and asks for nothing that would be refused.
  const details = (await phone.get(`/api/rooms/${room}/details`)).body;
  assert.equal(details.folder, "");
  assert.ok(details.agents.every(agent => agent.connectors.length === 0));
  const seen = (await phone.get("/api/state")).body;
  assert.deepEqual([seen.phone, seen.welcomed, seen.parts.some((part) => part.on)], ["narrow", true, false]);
  assert.equal((await s.get("/api/state")).body.parts.some((part) => part.on), true, "on the Mac they are as they were");
});

test("a page an answer shows opens on the phone, as the one file of its folder that does", async () => {
  const phone = await withPhone({ phone: "narrow" });
  const { s } = phone;
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "make a page called hello.html", to: ["helper"] });
  const shown = (await phone.get(`/api/rooms/${room}/messages`)).body.flatMap((m) => m.files || []);
  // (The stand-in agent may name no file: the rule itself is checked on its own below.)
  for (const file of shown) assert.equal((await fetch(`${phone.link}/api/rooms/${room}/artifact?path=${encodeURIComponent(file)}`, { headers: { Cookie: phone.cookie } })).status, 200, file);
  const chat = { messages: [{ files: ["~/p/artifacts/a.html"] }, {}] };
  const whole = (name) => name.replace("~", "/home");
  assert.deepEqual(["/home/p/artifacts/a.html", "/home/p/artifacts/b.html", "/home/p/secret.txt"].map((file) => shownIn(chat, file, whole)), [true, false, false]);
});

test("a phone hears of chats, not of the Studio, posts or what is remembered", async () => {
  const phone = await withPhone({ phone: "narrow" });
  const { s } = phone;
  const heard = [];
  const stream = http.get(`${phone.link}/api/events`, { headers: { Cookie: phone.cookie } }, (res) => res.setEncoding("utf8").on("data", (chunk) => heard.push(chunk)));
  const text = () => heard.join("");
  const until = async (what) => {
    for (let i = 0; i < 100 && !what(); i++) await new Promise((done) => setTimeout(done, 20));
    return what();
  };
  assert.ok(await until(() => text().includes("event: hello")));
  await s.post("/api/about", { text: "changed" });
  await s.post("/api/memory/save", { title: "A note", text: "nobody's business" });
  await s.post("/api/socials-posts", { text: "A draft for later" });
  await s.post("/api/parts", { id: "studio", on: false });
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Heard on the phone", to: ["helper"] });
  assert.ok(await until(() => text().includes("Heard on the phone")));
  stream.destroy();
  const types = new Set([...text().matchAll(/^event: (.*)$/gm)].map((one) => one[1]));
  for (const type of types) assert.ok(["hello", "page", "msg", "patch", "room", "turn", "agent", "project", "ask", "ask-changed", "ask-done", "hive", "swarms", "parts"].includes(type), type);
  assert.doesNotMatch(text(), /A draft for later|nobody's business/);
  const parts = /^event: parts\ndata: (.*)$/m.exec(text());
  if (parts) assert.equal(JSON.parse(parts[1]).parts.some((part) => part.on), false);
});

test("a machine from before: the phone keeps the wide pass it had", async () => {
  const phone = await withPhone();
  const made = await phone.post("/api/projects", { name: "From the phone" });
  assert.equal(made.status, 200);
  assert.equal((await phone.s.get("/api/state")).body.projects.some((one) => one.name === "From the phone"), true);
});

test("a setting that is there but misspelt keeps the pass narrow, never wide", async () => {
  const phone = await withPhone({ phone: "Wide " });
  assert.equal((await phone.post("/api/projects", { name: "From the phone" })).status, 403);
  const wide = await withPhone({ phone: "wide" });
  assert.equal((await wide.post("/api/projects", { name: "From the phone" })).status, 200);
});
