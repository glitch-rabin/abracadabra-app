// The phone's page under the narrow pass (server/index.mjs, phoneNarrow).
// A paired phone opens the app through the phone's link. With the narrow pass the page must still come up and
// chat, with no refusal shown just for opening it, and a change that belongs on the Mac must be refused.
// Checked in the engine the Mac app uses (WebKit), at a phone's size, in a window that never shows on screen.
// The link listens on this Mac only in a check.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
let link;
before(async () => {
  needsTheTool();
  s = await startServer({ config: { phone: "narrow" }, agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
  link = `http://127.0.0.1:${(await s.post("/api/phone/start", { mode: "lan" })).body.bridgePort}`;
});
after(async () => {
  await s?.stop();
});

/** A fresh pairing address: each one works once. */
const pairing = async () => `${link}/pair/${new URL((await s.post("/api/phone/pair")).body.pair.url).pathname.split("/").pop()}`;
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(500);`).join(" ")} })(); "started"`;

test("the panel on the Mac asks for a code when the link is switched on, and never shows one it was not given", async () => {
  const mac = await startServer({ config: { phone: "narrow" }, agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
  try {
    const seen = await watchPage(`${mac.base}/?settings=parts`, {
      first: steps(
        "await wait(1500)",
        `document.querySelector('.settings-nav-item[data-section="phone"]').click()`,
        "await wait(500)",
        'window.__off = { code: Boolean(document.querySelector(".phone-qr-box svg")) }',
        'document.querySelector("#phone-toggle-btn").click()',
        "await wait(1200)",
        'window.__on = { code: Boolean(document.querySelector(".phone-qr-box svg")), url: document.querySelector(".phone-url")?.textContent || "", wifi: Boolean(document.querySelector("#phone-open-wifi")), says: document.querySelector("#settings-content")?.innerText || "" }',
        // Somewhere else the link changes: the status that comes then carries no code, and this one still counts.
        'await fetch("/api/phone/revoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) })',
      ),
      open: 7800,
      read: `({ off: window.__off, on: window.__on, after: Boolean(document.querySelector(".phone-qr-box svg")) })`,
      dir: mac.dir,
    });
    assert.equal(seen.off.code, false);
    assert.equal(seen.on.code, true, "you switched it on to pair a phone");
    assert.match(seen.on.url, /\/pair\/[0-9a-f]{32}$/);
    assert.match(seen.on.says, /stay on this Mac/, "it says what a phone may do");
    assert.equal(seen.after, false, "all phones were taken off, and the code with them");
  } finally {
    await mac.stop();
  }
});

test("a link that closed by itself says why on the panel", async () => {
  // A stand-in for the tunnel's program: it gives an address, and ends a moment later.
  const tunnel = `#!${process.execPath}\nconsole.error("https://made-up-for-a-check.trycloudflare.com"); setTimeout(() => process.exit(1), 900);\n`;
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "abra-tunnel-"));
  fs.writeFileSync(path.join(bin, "cloudflared"), tunnel, { mode: 0o755 });
  const mac = await startServer({ env: { PATH: `${bin}:${process.env.PATH}` }, agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
  try {
    assert.equal((await mac.post("/api/phone/start", { mode: "tunnel" })).status, 200);
    for (let tries = 0; tries < 200 && (await mac.get("/api/phone")).body.enabled; tries++) await new Promise((done) => setTimeout(done, 25));
    const seen = await watchPage(`${mac.base}/?settings=parts`, {
      first: steps("await wait(1500)", `document.querySelector('.settings-nav-item[data-section="phone"]').click()`),
      open: 3600,
      read: '({ why: document.querySelector("#phone-problem")?.textContent || "", code: Boolean(document.querySelector(".phone-qr-box svg")) })',
      dir: mac.dir,
    });
    assert.deepEqual(seen, { why: "The tunnel program ended by itself, so the phone link is off.", code: false });
  } finally {
    await mac.stop();
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test("a paired phone opens the app and writes a message; nothing is refused just for opening it", async () => {
  const seen = await watchPage(await pairing(), {
    size: "390x844",
    first: steps(
      "await wait(1500)",
      'window.__opened = { app: Boolean(document.querySelector("#input")), flash: (document.querySelector("#flash")?.textContent || "").trim(), from: location.pathname }',
      // The page's own way of sending: the same address its Send button calls, with what the phone's link adds.
      'window.__sent = await fetch("/api/state").then((res) => res.json()).then((state) => fetch("/api/rooms/" + state.rooms[0].id + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Hello from the couch", to: ["helper"] }) })).then((res) => res.status)',
      "await wait(2500)",
      'window.__refused = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "From the phone" }) }).then(async (res) => ({ status: res.status, says: (await res.json()).error }))',
    ),
    open: 8200,
    read: `({ opened: window.__opened, sent: window.__sent, refused: window.__refused, flash: (document.querySelector("#flash")?.textContent || "").trim(), mine: document.body.innerText.includes("Hello from the couch") })`,
    dir: s.dir,
  });
  assert.deepEqual(seen.opened, { app: true, flash: "", from: "/" });
  assert.equal(seen.sent, 200, "writing a message is let through");
  assert.equal(seen.mine, true, "the message shows in the chat on the phone");
  assert.equal(seen.flash, "", "no refusal was shown for chatting");
  assert.deepEqual(seen.refused, { status: 403, says: "Do this on your Mac. A phone may chat, and answer what an agent asks." });
  const rooms = (await s.get("/api/state")).body.rooms;
  const texts = (await Promise.all(rooms.map((room) => s.get(`/api/rooms/${room.id}/messages`)))).flatMap((got) => got.body).map((message) => message.text || "");
  assert.ok(texts.includes("Hello from the couch"), "the server has the phone's message");
});
