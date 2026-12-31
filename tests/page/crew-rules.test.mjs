import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "../../server/tests/helpers.mjs";

const C = await import("../../web/ui/crew.js");
const A = ["codex", "claude", "grok", "hermes", "local"].map((id) => ({ id, status: id === "hermes" ? "missing" : "ready" }));

test("an old chat reads as the mode its old fields say, and nothing counts as saved", () => {
  assert.deepEqual(C.crewOf({ one: false, to: ["codex", "grok"] }, A).compare, ["codex", "grok"]);
  assert.equal(C.crewOf({ one: true, to: ["claude"] }, A).one, "claude");
  const swarm = C.crewOf({ one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 2 } } }, A);
  assert.deepEqual([swarm.mode, swarm.lead, C.workerCount(swarm, "codex"), C.workerCount(swarm, "grok")], ["swarm", "claude", 2, 1]);
  assert.deepEqual(C.crewOf({ one: false, to: [] }, A).compare, ["codex"], "at least one is ticked: the first ready agent");
  assert.deepEqual(C.crewOf({ one: true, to: ["claude"] }, A).saved, { one: false, compare: false, swarm: false });
});

test("switching never deletes: the first visit carries over, a later one restores", () => {
  let c = C.crewOf({ one: true, to: ["claude"] }, A);
  c = C.switchMode(c, "swarm", A); // One → Swarm: that agent leads
  assert.equal(c.lead, "claude");
  c = C.switchMode(C.switchMode(c, "one", A), "compare", A); // Swarm → One: the lead; into Compare: that agent
  assert.deepEqual([c.one, c.compare], ["claude", ["claude"]]);
  c = C.tick(C.tick(c, "codex", A), "grok", A);
  c = C.switchMode(c, "one", A);
  assert.equal(c.one, "claude", "One was saved before: it is restored, not carried over");
  let d = C.crewOf({ one: false, to: ["grok", "codex"] }, A);
  assert.deepEqual(d.compare, ["codex", "grok"], "the Compare set is kept in config order, as the picker lists it");
  d = C.switchMode(d, "swarm", A); // Compare → Swarm: the first ticked leads, the rest ×1
  assert.deepEqual([d.lead, C.workerCount(d, "grok"), C.workerCount(d, "claude")], ["codex", 1, 0]);
  assert.equal(C.switchMode(C.crewOf({ one: false, to: ["grok", "codex"] }, A), "one", A).one, "codex"); // Compare → One: the first ticked
});

test("the last ready tick stays, even when a not-ready agent is in the set", () => {
  const c = C.crewOf({ one: false, to: ["hermes", "grok"] }, A);
  assert.deepEqual(c.compare, ["grok", "hermes"]);
  assert.equal(C.tick(c, "grok", A), null, "Hermes cannot answer, so Grok stays ticked");
  assert.deepEqual(C.tick(c, "hermes", A).compare, ["grok"], "the not-ready one can go");
});

test("one agent stays ticked; a tick keeps config order; Pick all ticks every ready one", () => {
  const c = C.crewOf({ one: false, to: ["grok"] }, A);
  assert.equal(C.tick(c, "grok", A), null);
  assert.deepEqual(C.tick(c, "codex", A).compare, ["codex", "grok"]);
  assert.deepEqual(C.tickAll(c, A).compare, ["codex", "claude", "grok", "local"]);
});

test("dots: a click sets the count; a click on the only lit dot clears it; 0 drops the override", () => {
  let c = C.crewOf({ one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 1, model: "big" } } }, A);
  assert.equal(C.workerCount(C.dotClick(c, "codex", 3), "codex"), 3);
  c = C.dotClick(c, "codex", 1);
  assert.deepEqual(c.workerConfig.codex, { count: 0 });
  assert.equal(C.workerCount(C.setWorkers(c, "grok", 9), "grok"), 4);
});

test("a new lead stops working, and the old lead works ×1 when its count was 0 or missing", () => {
  const c = C.setLead(C.crewOf({ one: true, lead: "claude", to: ["claude"], workerConfig: { claude: { count: 0 }, codex: { count: 2 } } }, A), "codex");
  assert.deepEqual([c.lead, C.workerCount(c, "codex"), C.workerCount(c, "claude")], ["codex", 0, 1]);
  const kept = C.setLead(C.crewOf({ one: true, lead: "claude", to: ["claude"], workerConfig: { claude: { count: 3 } } }, A), "grok");
  assert.equal(C.workerCount(kept, "claude"), 3);
});

test("a combo sets the lead and the counts, never the mode; only the combo applied, and untouched, is found again", () => {
  const combo = { id: "x", name: "Research ×3", lead: "claude", workerConfig: { grok: { count: 3 }, codex: { count: 0 }, local: { count: 0 } } };
  const c = C.applyCombo(C.crewOf({ one: true, to: ["codex"] }, A), combo, A);
  assert.deepEqual([c.mode, c.lead, C.workerCount(c, "grok"), c.combo], ["one", "claude", 3, "x"]);
  assert.equal(C.comboOf(c, [combo], A)?.id, "x");
  assert.equal(C.comboOf(C.dotClick(c, "grok", 2), [combo], A), null);
  const full = { id: "builtin:full-crew", name: "Full crew", lead: "", workers: null, workerConfig: { claude: { count: 1 }, grok: { count: 1 }, local: { count: 1 } } };
  const plain = C.crewOf({ one: true, lead: "claude", to: ["claude"] }, A);
  assert.equal(C.comboOf(plain, [full], A), null, "a crew that never applied a combo names none, even when its counts match");
  const applied = C.applyCombo(plain, full, A);
  assert.deepEqual([applied.lead, C.comboOf(applied, [full], A)?.name], ["claude", "Full crew"], "a combo that names no lead keeps the chat's");
  assert.equal(C.comboOf(C.setLead(applied, "grok"), [full], A), null);
  assert.equal(C.comboOf(C.applyCombo(C.crewOf({ one: true, lead: "hermes", to: ["hermes"] }, A), full, A), [full], A), null, "a lead that is not ready is never hidden behind a combo name");
});

test("only agents that can answer get the message; a not-ready One agent or lead gives nobody", () => {
  assert.deepEqual(C.recipients(C.crewOf({ one: true, to: ["hermes"] }, A), A), []);
  assert.deepEqual(C.recipients(C.crewOf({ one: false, to: ["hermes", "grok"] }, A), A), ["grok"]);
  assert.deepEqual(C.recipients(C.crewOf({ one: true, lead: "hermes", to: ["hermes"] }, A), A), []);
});

test("the workers are the ready agents but the lead with a count above 0, in config order", () => {
  const c = C.crewOf({ one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 2 }, grok: { count: 0 } } }, A);
  assert.deepEqual(C.workersOf(c, A), [{ id: "codex", count: 2 }, { id: "local", count: 1 }], "Hermes is not ready and Grok works ×0: neither is a worker");
});

test("the save body carries the new fields and the old ones saying the same, for a server that knows no modes", () => {
  const c = C.switchMode(C.crewOf({ one: false, to: ["codex", "grok"] }, A), "swarm", A);
  const body = C.bodyOf(c, A);
  assert.deepEqual([body.mode, body.swarmLead, body.swarmCombo, body.compare, body.one, body.lead, body.to, body.workers], ["swarm", "codex", "", ["codex", "grok"], true, "codex", ["codex"], null]);
  assert.equal(body.oneAgent, undefined, "One was never set up in this chat: it is not saved");
  assert.deepEqual(Object.keys(body.workerConfig).sort(), ["claude", "grok", "hermes", "local"], "every agent but the lead has a count");
});

test("picks: one per agent; Auto is a pick of its own; an empty value clears it", () => {
  let c = C.setPick(C.crewOf({}, A), "codex", { model: "small", effort: "low" });
  assert.deepEqual(c.picks, { codex: { model: "small", effort: "low" } });
  c = C.setPick(c, "codex", { model: "auto", effort: "" });
  assert.deepEqual(c.picks, { codex: { model: "auto" } });
  c = C.setPick(c, "codex", { model: "" });
  assert.deepEqual(c.picks, {});
});

test("a new chat starts with the last crew; else with what old saved choices said; else One with the first ready agent", () => {
  const last = C.lastOf(C.setPick(C.switchMode(C.crewOf({ one: true, to: ["claude"] }, A), "compare", A), "claude", { model: "small" }));
  assert.deepEqual([C.newCrew(last, {}, A).mode, C.newCrew(last, {}, A).picks], ["compare", { claude: { model: "small" } }]);
  assert.equal(C.newCrew(null, { one: false }, A).mode, "compare");
  assert.equal(C.newCrew(null, { one: true, swarmConfig: { grok: { count: 2 } } }, A).workerConfig.grok.count, 2);
  assert.deepEqual([C.newCrew(null, {}, A).mode, C.newCrew(null, {}, A).one], ["one", "codex"]);
});

test("the who-answers code lives in web/ui: no moved name is left in web/app.js or web/hive.js", () => {
  const names = ["persistTo", "toggleAgent", "askOne", "theOne", "setOne", "setHiveLead", "setHiveWorkers", "onePill", "renderBus", "targets", "renderSend", "openCols", "placeCols", "drawCols", "readColsModels", "pickOne", "pickColsModel", "useModel", "pickColsEffort", "pickColsExtra", "setOfProgram", "learnModel", "emptyNode", "addTodo", "dotCountFor", "enabledWorkers", "swarmPill", "initVoice"];
  for (const file of ["web/app.js", "web/hive.js"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.deepEqual(names.filter((name) => new RegExp(`(function|const|let)\\s+${name}\\b`).test(text)), [], file);
  }
});

test("a switch flipped in a chat joins that chat's picks; an empty value takes it back; earlier crews stay as they were", () => {
  let c = C.crewOf({ one: true, to: ["claude"] }, A);
  c = C.setPick(c, "claude", { model: "opus" });
  const before = c;
  c = C.setPick(c, "claude", { settings: { ultracode: "on" } });
  assert.deepEqual(c.picks.claude, { model: "opus", settings: { ultracode: "on" } });
  assert.deepEqual(before.picks.claude, { model: "opus" }, "the crew it came from is not changed");
  c = C.setPick(c, "claude", { settings: { fast: "on" } });
  assert.deepEqual(c.picks.claude.settings, { ultracode: "on", fast: "on" });
  const kept = c;
  c = C.setPick(c, "claude", { settings: { ultracode: "", fast: "" } });
  assert.deepEqual(c.picks.claude, { model: "opus" });
  assert.deepEqual(kept.picks.claude.settings, { ultracode: "on", fast: "on" }, "nor is an earlier one");
  assert.deepEqual(C.bodyOf(C.setPick(c, "claude", { settings: { ultracode: "off" } }), A).picks, { claude: { model: "opus", settings: { ultracode: "off" } } });
});

// ---- seats: one model of one app. An app's own row is as before; more models, and the lead's own app, are extra seats.
const SWARM = { one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 1 }, grok: { count: 0 }, local: { count: 0 } } };

test("a second model of one app is a seat of its own; the lead's own app takes seats too; an app whose row is off takes the model on its row", () => {
  let c = C.crewOf(SWARM, A);
  assert.deepEqual(c.extra, []);
  let got = C.addSeat(c, "codex", "sol");
  assert.deepEqual([got.key, got.crew.extra], ["codex+sol", [{ agent: "codex", model: "sol", effort: "", role: "", count: 1 }]]);
  assert.deepEqual(c.extra, [], "the crew it came from is not changed");
  c = got.crew;
  got = C.addSeat(c, "claude", "opus");
  assert.equal(got.key, "claude+opus", "the lead's own app works beside the lead");
  c = got.crew;
  got = C.addSeat(c, "grok", "fast");
  assert.deepEqual([got.key, got.crew.workerConfig.grok, got.crew.extra.length], ["grok", { count: 1, model: "fast" }, 2], "Grok's own row was off: it takes the model");
  c = got.crew;
  assert.deepEqual([C.addSeat(c, "codex", "sol").same, C.addSeat(c, "codex", "").same, C.addSeat(c, "grok", "fast").same, C.addSeat(c, "claude", "opus").same], [true, true, true, true], "a model that already works there is not added twice");
  assert.equal(C.addSeat(c, "claude", "").key, "claude+auto", "the lead's own app on its own model is an extra seat too");
  assert.deepEqual(C.seatRows(c, A).map((row) => [row.key, row.base, row.count, row.model]), [["codex", true, 1, ""], ["codex+sol", false, 1, "sol"], ["claude+opus", false, 1, "opus"], ["grok", true, 1, "fast"], ["hermes", true, 0, ""], ["local", true, 0, ""]], "in the apps' order: an app's own row, then its extra seats; the lead has no row of its own");
  let full = c;
  for (let n = 0; n < 20; n++) full = C.addSeat(full, "claude", `m${n}`).crew;
  assert.deepEqual([full.extra.length, C.addSeat(full, "claude", "one-more").full], [12, true], "twelve extra seats at most");
});

test("a seat's dots, model, effort and role: an extra seat set to 0 is gone, an app's own row stays; two seats never hold one model", () => {
  let c = C.addSeat(C.addSeat(C.crewOf(SWARM, A), "codex", "sol").crew, "claude", "opus").crew;
  assert.equal(C.seatRows(C.seatDotClick(c, "codex+sol", 3), A).find((row) => row.key === "codex+sol").count, 3);
  assert.equal(C.seatRows(C.setSeatCount(c, "claude+opus", 9), A).find((row) => row.key === "claude+opus").count, 4);
  assert.deepEqual(C.seatDotClick(c, "codex+sol", 1).extra.map((seat) => seat.model), ["opus"], "a click on its only lit dot takes an extra seat away");
  assert.deepEqual(C.seatDotClick(c, "codex", 1).workerConfig.codex, { count: 0 }, "an app's own row stays, at ×0");
  let got = C.setSeat(c, "claude+opus", { role: "Builder", effort: "high" });
  assert.deepEqual([got.key, got.crew.extra[1]], ["claude+opus", { agent: "claude", model: "opus", effort: "high", role: "Builder", count: 1 }]);
  got = C.setSeat(got.crew, "claude+opus", { model: "sonnet", effort: "" });
  assert.deepEqual([got.key, got.crew.extra[1]], ["claude+sonnet", { agent: "claude", model: "sonnet", effort: "", role: "Builder", count: 1 }], "another model: the seat goes by its new name");
  assert.equal(C.setSeat(c, "codex+sol", { model: "" }), null, "Codex's own row already works on its own model");
  assert.equal(C.setSeat(c, "codex", { model: "sol" }), null, "and its extra seat already holds Sol");
  got = C.setSeat(c, "codex", { model: "astra", role: "Reviewer" });
  assert.deepEqual([got.key, got.crew.workerConfig.codex], ["codex", { count: 1, model: "astra", role: "Reviewer" }]);
  assert.deepEqual(C.setSeat(got.crew, "codex", { model: "", role: "" }).crew.workerConfig.codex, { count: 1 }, "an empty value clears it");
  assert.equal(C.setSeat(c, "ghost+x", { role: "Builder" }), null);
});

test("who works: an app's own row and its extra seats count together, the lead's own app too; a new lead keeps the seats you gave its app", () => {
  let c = C.addSeat(C.addSeat(C.crewOf(SWARM, A), "codex", "sol").crew, "claude", "opus").crew;
  c = C.setSeatCount(c, "claude+opus", 2);
  assert.deepEqual(C.workersOf(c, A), [{ id: "codex", count: 2 }, { id: "claude", count: 2 }]);
  const next = C.setLead(c, "codex");
  assert.deepEqual([next.lead, C.workerCount(next, "codex"), C.workerCount(next, "claude"), next.extra.map((seat) => `${seat.agent}+${seat.model}`)], ["codex", 0, 0, ["codex+sol", "claude+opus"]], "the new lead leaves its own row, the old lead already works on its seat, and every extra seat stays");
  assert.deepEqual(C.workersOf(next, A), [{ id: "codex", count: 1 }, { id: "claude", count: 2 }]);
});

test("the chat, the save body, the last crew and a combo all carry the extra seats", () => {
  const seats = [{ agent: "claude", model: "opus", effort: "high", role: "Builder", count: 2 }];
  const c = C.crewOf({ ...SWARM, extraSeats: seats }, A);
  assert.deepEqual(c.extra, seats);
  assert.deepEqual(C.crewOf(SWARM, A, { extraSeats: seats }).extra, seats, "a view that names none: what this page saved last");
  assert.deepEqual(C.bodyOf(c, A).extraSeats, seats);
  assert.deepEqual(C.newCrew(C.lastOf(c), {}, A).extra, seats);
  const combo = { id: "night", name: "Night shift", lead: "claude", workerConfig: { codex: { count: 1 }, grok: { count: 0 }, local: { count: 0 } }, extraSeats: [...seats, { agent: "ghost", model: "x", count: 1 }] };
  const applied = C.applyCombo(C.crewOf({ one: true, to: ["codex"] }, A), combo, A);
  assert.deepEqual(applied.extra, seats, "only seats of apps that are here");
  assert.equal(C.comboOf(applied, [combo], A)?.id, "night");
  assert.equal(C.comboOf(C.setSeatCount(applied, "claude+opus", 1), [combo], A), null, "a changed seat: the combo no longer names the crew");
  const plain = { id: "x", name: "Research ×3", lead: "claude", workerConfig: { grok: { count: 3 }, codex: { count: 0 }, local: { count: 0 } } };
  assert.deepEqual(C.applyCombo(c, plain, A).extra, [], "a combo with no extra seats takes them away");
});
