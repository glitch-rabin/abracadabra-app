// The phone's link (server/phone.mjs): the code a phone pairs with, how long a phone stays paired, and what is cut
// when that is over.
// - The code goes to the Mac's own page that asked for one. No status, no event and no paired phone ever sees it.
// - A phone's pass runs out on the server. What a phone has open is cut when its pass runs out, when it is taken
//   off, and when the link is switched off; and switching off does not wait for anybody.
// - What comes through the link is told by a pass of its own, never taken for the desktop.
// - A tunnel that ends by itself closes the link and says why. The way you chose is the one that comes back after a
//   restart, or none.
// The phones here are stand-ins that pair through the real link. In a check it listens on this Mac only.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";
import { PhoneBridge } from "../phone.mjs";
import { Passes, passFile } from "../pass.mjs";

process.env.ABRACADABRA_TEST_LOOPBACK = "1"; // the links made in this file listen on this Mac only

let s;
before(async () => {
  s = await startServer({ agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
});
after(async () => {
  await s?.stop();
});

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Pair a stand-in phone: gives what it calls the link with. */
async function pair(link, code) {
  const paired = await fetch(`${link}/pair/${code}`, { redirect: "manual" });
  assert.equal(paired.status, 302);
  return paired.headers.get("set-cookie").split(";")[0];
}
/** Keep a stream open, the way a page does. `over` is settled when it was cut; `text` is what it heard. */
function listen(address, cookie, pagePass) {
  const heard = { text: "", open: false };
  heard.over = new Promise((done) => {
    const req = http.get(address, { headers: { Cookie: cookie, Accept: "text/event-stream", ...(pagePass ? { "X-Abracadabra-Page": pagePass } : {}) } }, (res) => {
      heard.open = res.statusCode === 200;
      heard.status = res.statusCode;
      res.setEncoding("utf8");
      res.on("data", (chunk) => (heard.text += chunk));
      res.on("close", () => done(true));
      res.on("error", () => {});
    });
    req.on("error", () => done(true));
    heard.stop = () => req.destroy();
  });
  return heard;
}
const until = async (what, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (what()) return true;
  return false;
};

test("the code to pair with goes to the page that asked for it, and nowhere else", async () => {
  const desktop = listen(`${s.base}/api/events`, s.pass, s.pagePass);
  assert.ok(await until(() => desktop.text.includes("hello")), "authenticated desktop stream opened");
  const started = await s.post("/api/phone/start", { mode: "lan" });
  assert.equal(started.status, 200);
  assert.equal(started.body.pairing, false, "switching the link on makes no code by itself");
  assert.doesNotMatch(JSON.stringify(started.body), /\/pair\/|<svg/);
  const link = `http://127.0.0.1:${started.body.bridgePort}`;

  const asked = await s.post("/api/phone/pair");
  const code = asked.body.pair.url.split("/").pop();
  assert.match(code, /^[0-9a-f]{32}$/);
  assert.match(asked.body.pair.svg, /<svg/);
  const status = await s.get("/api/phone");
  assert.equal(status.body.pairing, true, "a status says that a code waits, not which one");
  assert.ok(!JSON.stringify(status.body).includes(code) && !JSON.stringify(status.body).includes("<svg"));

  const cookie = await pair(link, code);
  assert.equal((await fetch(`${link}/pair/${code}`, { redirect: "manual" })).status, 403, "a code works once");
  // A phone that is paired already asks, and listens, while a code for another one is made.
  const phone = listen(`${link}/api/events`, cookie);
  await until(() => phone.text.includes("hello"));
  const second = (await s.post("/api/phone/pair")).body.pair.url.split("/").pop();
  const seen = await (await fetch(`${link}/api/phone`, { headers: { Cookie: cookie } })).text();
  assert.ok(!seen.includes(second) && !seen.includes("<svg"), "the paired phone is not told the code");
  const refused = await fetch(`${link}/api/phone/pair`, { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(refused.status, 403);
  await until(() => desktop.text.includes("event: phone"));
  await wait(100);
  for (const [who, heard] of [["the Mac's own page", desktop], ["the phone", phone]]) {
    assert.match(heard.text, /event: phone/, `${who} hears that the link changed`);
    for (const secret of [code, second, "<svg", "/pair/"]) assert.ok(!heard.text.includes(secret), `${who} is told no code in an event`);
  }
  desktop.stop();
  phone.stop();
  await s.post("/api/phone/stop");
});

test("what comes through the link never passes for the desktop, whatever it says", async () => {
  // A server that shows what it is handed, in place of the app.
  const got = [];
  const stand = http.createServer((req, res) => (got.push(req.headers), res.writeHead(200, { "Content-Type": "application/json" }).end("{}")));
  await new Promise((done) => stand.listen(0, "127.0.0.1", done));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-phone-"));
  const passes = new Passes(passFile(home), stand.address().port);
  const bridge = new PhoneBridge({ home, port: stand.address().port, passes });
  try {
    const link = `http://127.0.0.1:${(await bridge.start({ mode: "lan" })).bridgePort}`;
    const cookie = await pair(link, bridge.mintPair().pair.url.split("/").pop());
    await fetch(`${link}/api/state`, { headers: { Cookie: `${cookie}; ${passes.cookie().split(";")[0]}`, "x-abracadabra-client": "desktop" } });
    const req = { headers: got.at(-1) };
    assert.equal(passes.phone(req), true);
    assert.equal(passes.page(req), false, "not even with the desktop's own pass sent along");
    assert.equal(req.headers["x-abracadabra-client"], "phone");
    // Another site open in the phone's browser is not let through on the phone's pass.
    for (const headers of [{ Origin: "http://elsewhere.example" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" }]) {
      const before = got.length;
      assert.equal((await fetch(`${link}/api/state`, { headers: { Cookie: cookie, ...headers } })).status, 403, JSON.stringify(headers));
      assert.equal(got.length, before, "it did not reach the app");
    }
  } finally {
    await bridge.stop();
    stand.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  // On the app itself: the phone's pass alone changes nothing that is for the Mac's own page.
  const phoneCookie = new Passes(passFile(s.home), Number(new URL(s.base).port)).phoneCookie();
  const project = (await s.get("/api/state")).body.projects[0].id;
  for (const address of [`/api/workbench/${project}`, `/api/integrations/${project}`, `/api/project-inbox/${project}`, "/api/growth-sources"]) {
    assert.equal((await fetch(s.base + address, { headers: { Cookie: phoneCookie } })).status, 403, address);
  }
});

/** A link in this process, on a stand-in app that keeps every stream open, with a clock of its own. */
async function link() {
  let clock = Date.parse("2027-01-10T10:00:00Z");
  const streams = new Set();
  const app = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("event: hello\ndata: {}\n\n");
    streams.add(res);
    res.on("close", () => streams.delete(res));
  });
  await new Promise((done) => app.listen(0, "127.0.0.1", done));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-phone-"));
  const passes = new Passes(passFile(home), app.address().port);
  const make = () => new PhoneBridge({ home, port: app.address().port, passes, now: () => clock });
  const bridge = make();
  const base = `http://127.0.0.1:${(await bridge.start({ mode: "lan" })).bridgePort}`;
  const phone = async () => {
    const cookie = await pair(base, bridge.mintPair().pair.url.split("/").pop());
    const heard = listen(`${base}/api/events`, cookie);
    assert.ok(await until(() => heard.text.includes("hello")), "the stream is open");
    return { cookie, heard, id: bridge.status().devices.at(-1).id };
  };
  return {
    bridge, base, streams, phone, make, home, app,
    kept: () => JSON.parse(fs.readFileSync(path.join(home, "phone.json"), "utf8")),
    later: (ms) => (clock += ms),
    end: async () => {
      await bridge.stop();
      app.closeAllConnections();
      app.close();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}
const DAY = 24 * 3600_000;
const soon = (promise, ms = 1500) => Promise.race([promise, wait(ms).then(() => "still open")]);

test("a phone stays paired for thirty days, by the server's own count, and its open stream ends with it", async () => {
  const l = await link();
  try {
    const old = await l.phone();
    l.later(20 * DAY);
    const young = await l.phone();
    assert.equal((await fetch(l.base + "/api/state", { headers: { Cookie: old.cookie } }).then((res) => (res.body.cancel(), res.status))), 200);
    l.later(10 * DAY); // the first one's thirty days are over; the browser's own count is not asked
    assert.equal((await fetch(l.base + "/api/state", { headers: { Cookie: old.cookie, Accept: "application/json" } })).status, 401);
    l.bridge.sweep(); // what the link does by itself once a minute
    assert.equal(await soon(old.heard.over), true, "its stream was cut");
    assert.deepEqual(l.bridge.status().devices.map((device) => device.id), [young.id]);
    assert.deepEqual(l.kept().devices.map((device) => device.id), [young.id], "and it is gone from the file");
    assert.equal(young.heard.open, true);
    assert.equal(await soon(young.heard.over, 150), "still open", "the other phone goes on");
  } finally {
    await l.end();
  }
});

test("a phone that is taken off is cut in the middle of its stream, on both sides", async () => {
  const l = await link();
  try {
    const [gone, stays] = [await l.phone(), await l.phone()];
    assert.equal(l.streams.size, 2);
    l.bridge.revoke({ id: gone.id });
    assert.equal(await soon(gone.heard.over), true);
    assert.ok(await until(() => l.streams.size === 1), "what ran for it on the app's side ended too");
    assert.equal(await soon(stays.heard.over, 150), "still open");
    assert.equal((await fetch(l.base + "/api/state", { headers: { Cookie: gone.cookie, Accept: "application/json" } })).status, 401);
    // All of them: nor does a phone that was about to pair.
    const code = l.bridge.mintPair().pair.url;
    l.bridge.revoke({ all: true });
    assert.equal(await soon(stays.heard.over), true);
    assert.equal((await fetch(l.base + new URL(code).pathname, { redirect: "manual" })).status, 403);
  } finally {
    await l.end();
  }
});

test("a failed removal can be retried by id, expiry retries by itself, and failed pairing gives no access", async () => {
  const l = await link();
  const file = path.join(l.home, "phone.json");
  const block = () => { fs.renameSync(file, file + ".before"); fs.mkdirSync(file); };
  const repair = () => { fs.rmdirSync(file); fs.renameSync(file + ".before", file); };
  try {
    const removed = await l.phone(), expired = await l.phone();
    block();
    assert.throws(() => l.bridge.revoke({ id: removed.id }));
    assert.match(l.bridge.status().problem, /Saving failed/);
    const code = l.bridge.mintPair().pair.url;
    const denied = await fetch(l.base + new URL(code).pathname, { redirect: "manual" });
    assert.equal(denied.status, 503);
    assert.equal(denied.headers.has("set-cookie"), false);
    assert.deepEqual(l.bridge.status().devices.map((d) => d.id), [expired.id]);
    repair();
    l.bridge.revoke({ id: removed.id });
    assert.deepEqual(l.kept().devices.map((d) => d.id), [expired.id]);
    assert.equal(l.bridge.status().problem, "");
    assert.throws(() => l.bridge.revoke({ id: removed.id }), /not found/);
    block();
    l.later(30 * DAY);
    l.bridge.sweep();
    assert.equal(await soon(expired.heard.over), true);
    assert.match(l.bridge.status().problem, /Saving failed/);
    repair();
    l.bridge.sweep();
    assert.equal(l.kept().devices.length, 0);
    assert.equal(l.bridge.status().problem, "");
  } finally {
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) repair();
    await l.end();
  }
});

test("a settings write failure never strands a running phone connection", async () => {
  const l = await link();
  const file = path.join(l.home, "phone.json");
  try {
    const first = await l.phone(), second = await l.phone();
    fs.renameSync(file, file + ".before");
    fs.mkdirSync(file);
    assert.throws(() => l.bridge.revoke({ id: first.id }));
    assert.equal(await soon(first.heard.over), true);
    await assert.rejects(l.bridge.stop());
    assert.equal(l.bridge.status().enabled, false);
    assert.equal(await soon(second.heard.over), true);
    fs.rmdirSync(file);
    fs.renameSync(file + ".before", file);
    await l.bridge.stop();
    assert.equal(l.kept().enabled, false);
    assert.equal(l.kept().devices.length, 1);
  } finally {
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) fs.rmdirSync(file);
    await l.end();
  }
});

test("switching off is written down first, waits for nobody, and ends every stream and the code to pair with", async () => {
  const l = await link();
  try {
    const phone = await l.phone();
    const code = l.bridge.mintPair().pair.url;
    const off = l.bridge.stop();
    assert.equal(l.kept().enabled, false, "written down before anything else: a crash now does not bring it back");
    assert.equal(await soon(off.then(() => "off")), "off", "an open stream does not hold it up");
    assert.equal(await soon(phone.heard.over), true);
    assert.ok(await until(() => l.streams.size === 0));
    // On again, on the same port or another: the old code is worth nothing.
    const again = (await l.bridge.start({ mode: "lan" })).bridgePort;
    assert.equal((await fetch(`http://127.0.0.1:${again}${new URL(code).pathname}`, { redirect: "manual" })).status, 403);
    await l.bridge.stop();
    // After a restart of the app it stays off, and one that was on comes back with no code waiting.
    const next = l.make();
    await next.resume();
    assert.equal(next.status().enabled, false);
    await next.start({ mode: "lan" });
    next.shutdown();
    const back = l.make();
    await back.resume();
    assert.deepEqual([back.status().enabled, back.status().pairing], [true, false]);
    await back.stop();
  } finally {
    await l.end();
  }
});

test("a start that a stop overtook ends as stopped", async () => {
  const l = await link();
  try {
    await l.bridge.stop();
    const start = l.bridge.start({ mode: "lan" });
    const stop = l.bridge.stop();
    await assert.rejects(start, /switched off meanwhile/);
    await stop;
    assert.equal(l.bridge.status().enabled, false);
    assert.equal(l.kept().enabled, false);
  } finally {
    await l.end();
  }
});

test("off ends the public tunnel, also one that takes its time to stop, and an earlier one says nothing about the next", async () => {
  const l = await link();
  // A stand-in for cloudflared: it writes down that it runs, gives its address, and takes no notice of being asked to stop.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "abra-tunnel-"));
  const ran = path.join(bin, "ran");
  const program = (more = "") =>
    fs.writeFileSync(path.join(bin, "cloudflared"), `#!${process.execPath}\nprocess.on("SIGTERM", () => {});\nrequire("fs").appendFileSync(${JSON.stringify(ran)}, process.pid + "\\n");\n${more || 'console.error("https://made-up-" + process.pid + ".trycloudflare.com");\nsetInterval(() => {}, 1000);'}\n`, { mode: 0o755 });
  const pids = () => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").split("\n").filter(Boolean).map(Number) : []);
  const alive = (pid) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  l.bridge.agentPath = () => bin;
  try {
    program();
    await l.bridge.stop();
    await l.bridge.start({ mode: "tunnel" });
    await l.bridge.stop();
    assert.deepEqual(pids().map(alive), [false], "it is gone when off says it is off");
    // Off and on again in one go: the first one's end leaves the second one's address alone.
    await l.bridge.start({ mode: "tunnel" });
    const off = l.bridge.stop();
    await off;
    await l.bridge.start({ mode: "tunnel" });
    await wait(150);
    const last = pids().at(-1);
    assert.equal(l.bridge.status().tunnelUrl, `https://made-up-${last}.trycloudflare.com`);
    // Another way in ends the tunnel too.
    await l.bridge.start({ mode: "lan" });
    assert.deepEqual([pids().map(alive), l.bridge.status().tunnelUrl], [[false, false, false], ""]);
    await l.bridge.start({ mode: "tunnel" });
    l.bridge.shutdown();
    assert.ok(await until(() => !pids().some(alive)), "and so does the end of the app");
    await l.bridge.stop();
    // A tunnel that does not come up: nothing is left open instead of it.
    program("process.exit(1);");
    await assert.rejects(l.bridge.start({ mode: "tunnel" }), /exited unexpectedly/);
    assert.equal(l.bridge.status().enabled, false);
  } finally {
    for (const pid of pids()) if (alive(pid)) process.kill(pid, "SIGKILL");
    await l.end();
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

/** A stand-in for cloudflared in a folder of its own. It gives an address, and runs until `end()`; `broken()`: it never comes up. */
function standInTunnel() {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "abra-tunnel-"));
  const over = path.join(bin, "over");
  const write = (code) => fs.writeFileSync(path.join(bin, "cloudflared"), `#!${process.execPath}\n${code}\n`, { mode: 0o755 });
  write(`console.error("https://made-up-" + process.pid + ".trycloudflare.com");\nsetInterval(() => require("fs").existsSync(${JSON.stringify(over)}) && process.exit(1), 20);`);
  return { path: () => bin, end: () => fs.writeFileSync(over, ""), broken: () => write("process.exit(1);"), remove: () => fs.rmSync(bin, { recursive: true, force: true }) };
}

test("a tunnel that ends by itself closes the link, tells the page, and says why", async () => {
  const l = await link();
  const tunnel = standInTunnel();
  const told = [];
  Object.assign(l.bridge, { agentPath: tunnel.path, emit: (type, data) => told.push(data) });
  try {
    const phone = await l.phone();
    await l.bridge.start({ mode: "tunnel" });
    assert.deepEqual([l.bridge.status().mode, l.bridge.status().problem], ["tunnel", ""]);
    told.length = 0;
    tunnel.end();
    assert.ok(await until(() => told.length), "the page is told");
    assert.equal(await soon(phone.heard.over), true, "what a phone has open is cut");
    assert.ok(await until(() => told.at(-1).enabled === false));
    for (const status of [told.at(-1), l.bridge.status()]) assert.deepEqual([status.enabled, status.url, /tunnel program ended by itself.*link is off/.test(status.problem)], [false, "", true]);
    assert.equal(l.kept().enabled, false);
    await assert.rejects(fetch(l.base), "it is not left open on the Wi-Fi in place of the tunnel");
    // On again, the reason has done its work. Switched off by you, there is none.
    assert.equal((await l.bridge.start({ mode: "lan" })).problem, "");
    assert.equal((await l.bridge.stop()).problem, "");
  } finally {
    await l.end();
    tunnel.remove();
  }
});

test("the way you chose is kept: a tunnel comes back as a tunnel after a restart, or the link stays off and says so", async () => {
  const l = await link();
  const tunnel = standInTunnel();
  const again = () => Object.assign(l.make(), { agentPath: tunnel.path });
  l.bridge.agentPath = tunnel.path;
  let next = null;
  try {
    assert.equal(l.kept().tunnel, undefined, "nothing is written down for the ways there always were");
    await l.bridge.start({ mode: "tunnel" });
    assert.deepEqual([l.kept().enabled, l.kept().tunnel], [true, true]);
    l.bridge.shutdown(); // the app ends, with the link on
    next = again();
    await next.resume();
    assert.deepEqual([next.status().enabled, next.status().mode, /^https:\/\/made-up-/.test(next.status().url)], [true, "tunnel", true]);
    next.shutdown();
    // The tunnel does not come up this time: no other way in is opened instead.
    tunnel.broken();
    next = again();
    await next.resume();
    assert.deepEqual([next.status().enabled, /tunnel did not start.*link is off/.test(next.status().problem)], [false, true]);
    assert.equal(l.kept().enabled, false);
    // Another way chosen after that is the one that comes back.
    await next.start({ mode: "lan" });
    assert.equal(l.kept().tunnel, undefined);
    next.shutdown();
    // A file from before the way was written down: the link comes back as it always did.
    fs.writeFileSync(path.join(l.home, "phone.json"), JSON.stringify({ enabled: true, devices: [] }));
    next = again();
    await next.resume();
    assert.deepEqual([next.status().enabled, next.status().mode === "tunnel", next.status().problem], [true, false, ""]);
  } finally {
    await next?.stop();
    await l.end();
    tunnel.remove();
  }
});

test("a tunnel that is asked for twice while it starts, and does not come up, leaves no other way in open", async () => {
  const l = await link();
  const tunnel = standInTunnel();
  let next = null;
  try {
    l.bridge.shutdown();
    // No connection yet, as right after the Mac was started: the tunnel tries for a while, and ends.
    fs.writeFileSync(path.join(l.home, "phone.json"), JSON.stringify({ enabled: true, tunnel: true, devices: [] }));
    fs.writeFileSync(path.join(tunnel.path(), "cloudflared"), `#!${process.execPath}\nsetTimeout(() => process.exit(1), 400);\n`, { mode: 0o755 });
    next = Object.assign(l.make(), { agentPath: tunnel.path });
    const back = next.resume();
    assert.ok(await until(() => next.bridgePort), "it listens already, for the tunnel");
    const base = `http://127.0.0.1:${next.bridgePort}`;
    await assert.rejects(next.start({ mode: "tunnel" }), "you pressed it too, in that moment");
    await back;
    assert.equal(next.status().enabled, false);
    assert.deepEqual([l.kept().enabled, /link is off/.test(next.status().problem)], [false, true]);
    await assert.rejects(fetch(base), "nothing is open on the Wi-Fi in its place");
  } finally {
    await next?.stop();
    await l.end();
    tunnel.remove();
  }
});

test("a tunnel that does not start leaves a link that was on already as it was", async () => {
  const l = await link();
  const tunnel = standInTunnel();
  l.bridge.agentPath = tunnel.path;
  try {
    const before = l.bridge.status().mode;
    tunnel.broken();
    await assert.rejects(l.bridge.start({ mode: "tunnel" }), /exited unexpectedly/);
    assert.deepEqual([l.bridge.status().enabled, l.bridge.status().mode, l.bridge.status().problem], [true, before, ""]);
    assert.deepEqual([l.kept().enabled, l.kept().tunnel], [true, undefined], "and it is what comes back after a restart");
  } finally {
    await l.end();
    tunnel.remove();
  }
});

test("a new secret in the file \"pass\" signs paired phones out too: they have to be paired again", async () => {
  const l = await link();
  try {
    const phone = await l.phone();
    l.bridge.shutdown();
    await wait(50); // its connections are closed before the next one listens on the same port
    fs.renameSync(path.join(l.home, "pass"), path.join(l.home, "pass.old"));
    const next = new PhoneBridge({ home: l.home, port: l.app.address().port, passes: new Passes(passFile(l.home), l.app.address().port), now: () => Date.parse("2027-01-10T10:00:00Z") });
    try {
      await next.resume();
      const base = `http://127.0.0.1:${next.bridgePort}`;
      const ask = (cookie) => fetch(`${base}/api/state`, { headers: { Cookie: cookie, Accept: "application/json" } }).then((res) => (res.body.cancel(), res.status));
      assert.equal(await ask(phone.cookie), 401);
      assert.equal(next.status().devices.length, 1, "it stays on the list until you take it off, or its thirty days are over");
      assert.equal(await ask(await pair(base, next.mintPair().pair.url.split("/").pop())), 200);
    } finally {
      await next.stop();
    }
  } finally {
    await l.end();
  }
});

test("with the tunnel the link listens on this Mac only, also when it was on your Wi-Fi before", async () => {
  // What it asks to listen on is written down here, and it listens on this Mac whatever it asked for.
  const real = http.Server.prototype.listen;
  const asked = new Map(); // a server -> the address it asked for
  http.Server.prototype.listen = function (port, host, ...rest) {
    asked.set(this, host);
    return real.call(this, port, "127.0.0.1", ...rest);
  };
  delete process.env.ABRACADABRA_TEST_LOOPBACK;
  const l = await link();
  const tunnel = standInTunnel();
  l.bridge.agentPath = tunnel.path;
  const [app] = asked.keys(); // the app itself, which the link stands in front of
  const now = () => [...asked].filter(([server]) => server !== app && server.listening).map(([, host]) => host);
  try {
    assert.deepEqual(now(), ["0.0.0.0"], "your Wi-Fi: a phone has to reach it");
    const { bridgePort } = l.bridge.status();
    await l.bridge.start({ mode: "tunnel" });
    assert.deepEqual([now(), l.bridge.status().bridgePort], [["127.0.0.1"], bridgePort], "moved, on the port the tunnel was given");
    await l.bridge.start({ mode: "lan" });
    assert.deepEqual(now(), ["0.0.0.0"]);
    // A tunnel that does not come up leaves the link that was on as it was.
    tunnel.broken();
    await assert.rejects(l.bridge.start({ mode: "tunnel" }));
    assert.deepEqual([now(), l.bridge.status().enabled], [["0.0.0.0"], true]);
    await l.bridge.stop();
    assert.deepEqual(now(), []);
    // From off: at no moment on the Wi-Fi.
    asked.clear();
    await assert.rejects(l.bridge.start({ mode: "tunnel" }));
    assert.deepEqual([...asked.values()], ["127.0.0.1"]);
  } finally {
    http.Server.prototype.listen = real;
    process.env.ABRACADABRA_TEST_LOOPBACK = "1";
    await l.end();
    tunnel.remove();
  }
});

test("a second press while the link moves waits for it, and a move that fails leaves no address behind", async () => {
  const real = http.Server.prototype.listen;
  let taken = false; // the port is gone by the time it wants it back
  http.Server.prototype.listen = function (port, host, ...rest) {
    if (!taken) return real.call(this, port, "127.0.0.1", ...rest);
    setImmediate(() => this.emit("error", Object.assign(new Error("in use"), { code: "EADDRINUSE" })));
    return this;
  };
  delete process.env.ABRACADABRA_TEST_LOOPBACK;
  const l = await link();
  const tunnel = standInTunnel();
  l.bridge.agentPath = tunnel.path;
  try {
    const { bridgePort } = l.bridge.status();
    await l.bridge.start({ mode: "tunnel" });
    await l.bridge.start({ mode: "lan" });
    // Both want the tunnel; the second comes while the first is between its two servers.
    const first = l.bridge.start({ mode: "tunnel" });
    assert.ok(await until(() => l.bridge.server === null || l.bridge.host === "127.0.0.1"));
    const second = l.bridge.start({ mode: "tunnel" });
    await Promise.allSettled([first, second]);
    assert.deepEqual([l.bridge.status().enabled, l.bridge.status().bridgePort, l.bridge.server.address().port], [true, bridgePort, bridgePort], "still the port the tunnel was given");
    taken = true;
    await assert.rejects(l.bridge.start({ mode: "lan" }));
    const after = l.bridge.status();
    assert.deepEqual([after.enabled, after.bridgePort], [false, 0]);
    assert.doesNotMatch(String(after.url || ""), new RegExp(`:${bridgePort}`));
  } finally {
    http.Server.prototype.listen = real;
    process.env.ABRACADABRA_TEST_LOOPBACK = "1";
    await l.end();
    tunnel.remove();
  }
});
