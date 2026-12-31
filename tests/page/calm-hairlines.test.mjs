import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsTheTool } from "./window.mjs";
import { calmServer, look, steps, CALM, CLICK, FOCUS, ATTACH } from "./calm.mjs";

let calm;
before(async () => {
  needsTheTool();
  calm = await calmServer();
});
after(async () => {
  await calm?.stop();
});

const LINES = (q) => `(() => { ${CALM} const at = document.querySelector(${JSON.stringify(q)}); return at ? hairlines(at) : ["missing " + ${JSON.stringify(q)}]; })()`;

test("the reader finds a 1 px box and a 0.5 px ring, and passes a filled chip and a small dot", async () => {
  const fixture = `document.body.insertAdjacentHTML("beforeend", '<div id="calm-fixture"><div style="width:120px;height:30px;border:1px solid rgb(0 0 0 / .2)"></div><div style="width:120px;height:30px;box-shadow:0 0 0 .5px rgb(0 0 0 / .1)"></div><div style="width:120px;height:30px;background:rgb(0 0 0 / .06);border-radius:12px"></div><div style="width:10px;height:10px;border:1px solid red"></div></div>')`;
  assert.equal((await look(calm.s, calm.rooms.one, LINES("#calm-fixture"), { flow: steps(fixture) })).length, 2);
});

test("the ring tokens draw no ring, in light and in dark", async () => {
  const probe = `document.body.insertAdjacentHTML("beforeend", '<div id="calm-fixture">' + ["--glass-shine", "--glass-drop", "--shadow"].map((t) => '<i style="display:block;width:100px;height:40px;box-shadow:var(' + t + ')"></i>').join("") + '</div>')`;
  for (const theme of ["light", "dark"]) assert.deepEqual(await look(calm.s, calm.rooms.one, LINES("#calm-fixture"), { theme, flow: steps(probe) }), []);
});

test("the ⊕ menu draws no hairline", async () => {
  assert.deepEqual(await look(calm.s, calm.rooms.one, LINES("#plus-menu"), { flow: steps(CLICK("#box-plus")) }), []);
});

test("the box draws no hairline: at rest, focused, and with a picture and a file on the message, also over the photo", async () => {
  for (const flow of ["", steps(FOCUS("#input")), steps(ATTACH, "await wait(800)")]) for (const sky of ["", "dawn"]) assert.deepEqual(await look(calm.s, calm.rooms.one, LINES("#desk"), { flow, sky }), []);
});

test("the crew picker draws no hairline in One, in Compare and in Compare's Model and effort view", async () => {
  assert.deepEqual(await look(calm.s, calm.rooms.one, LINES("#crew"), { flow: steps(CLICK("#crew-chip")) }), []);
  assert.deepEqual(await look(calm.s, calm.rooms.compare, LINES("#crew"), { flow: steps(CLICK("#crew-chip")) }), []);
  assert.deepEqual(await look(calm.s, calm.rooms.compare, LINES("#crew"), { flow: steps(CLICK("#crew-chip"), CLICK("#crew .crew-me")) }), []);
});

test("the faces in the chip and the picker wear a soft shadow and no ring", async () => {
  const RINGS = `[...document.querySelectorAll("#crew-chip .buddy, #crew-chip .buddy-icon, #crew .buddy, #crew .buddy-icon")].filter((n) => /0px 0px 0px (0\\.5|1)px/.test(getComputedStyle(n).boxShadow)).map((n) => n.className)`;
  assert.deepEqual(await look(calm.s, calm.rooms.compare, RINGS, { flow: steps(CLICK("#crew-chip")) }), []);
});

test("the crew picker draws no hairline in Swarm, with the lead's models, the lead's effort, a seat's panel and the models to add open", async () => {
  for (const extra of ["", CLICK("#crew-lead-pick"), CLICK("#crew-lead-effort"), CLICK(".crew-ovr .crew-me"), CLICK("#crew-seat-add")]) {
    const flow = steps(CLICK("#crew-chip"), ...(extra ? [extra] : []));
    assert.deepEqual(await look(calm.s, calm.rooms.swarm, `[...${LINES("#crew")}, ...(document.querySelector("#crew-side")?.matches(":popover-open") ? ${LINES("#crew-side")} : [])]`, { flow }), []);
  }
});
