import { test } from "node:test";
import assert from "node:assert/strict";
import { comparisonOf, comparisonDraft, createCompareHandoff } from "../../web/ui/compare-handoff.js";
import { newCrew } from "../../web/ui/crew.js";

const agents = new Map(["codex", "claude"].map(id => [id, { id, name: id, status: "ready" }]));
const trigger = { id: "q1", room: "r1", from: "you", kind: "msg", text: "@all which headline works?" };
const a = { id: "a", kind: "msg", room: "r1", round: "q1", from: "codex", model: "Alpha", text: "Shorter.\nAsk @claude.", steps: [{ text: "Tool trace" }] };
const b = { ...a, id: "b", from: "claude", model: "Beta", text: "Keep team@example.com." };
const round = { key: trigger.id, trigger, takes: [b, a], live: [] };
const valid = patch => comparisonOf({ ...round, ...patch }, "r1", agents);

test("only finished answers in the same visible question and room qualify", () => {
  for (const patch of [
    { trigger: null }, { trigger: { ...trigger, from: "claude" } }, { trigger: { ...trigger, room: "r2" } },
    { key: "q2" }, { live: [{}] }, { workers: [{}] }, { synth: [{}] }, { liveSynth: [{}] },
    { takes: [a] }, { takes: [a, b, { ...a, picked: true }] },
  ]) assert.equal(valid(patch), null);
  const invalid = [{ failed: true }, { stopped: true }, { byItself: true }, { draft: true },
    { delegation: "delegated" }, { swarmRound: "q1" }, { kind: "note" }, { kind: "tool" },
    { room: "r2" }, { round: "q2" }, { text: " " }, { from: "system" }, { from: "you" }];
  for (const patch of invalid) assert.equal(valid({ takes: [a, { ...b, ...patch }] }), null);
  const mixed = valid({ takes: [b, ...invalid.map((patch, id) => ({ ...b, id, ...patch })), a] });
  assert.deepEqual(mixed.answers, [a, b]);
});

test("quoted evidence follows the displayed order and cannot activate mentions", () => {
  const existing = "Keep this.\n";
  const d = comparisonDraft(valid(), agents, "combine", existing);
  assert.equal(d.text.slice(0, d.start), existing + "\n\n");
  assert.match(d.text, /Original question\n> ＠all which headline works\?/);
  assert.match(d.text, /Answer 1 · codex · Alpha\n> Shorter\.\n> Ask ＠claude\./);
  assert.match(d.text, /Answer 2 · claude · Beta\n> Keep team@example\.com\./);
  assert.doesNotMatch(d.text, /Tool trace/);
  assert.match(comparisonDraft(valid(), agents, "critique").text, /^Critique/);
  assert.ok(comparisonDraft(valid(), agents, "combine", d.text).error);
  assert.ok(comparisonDraft(valid(), agents, "combine", "@everyone read").error);
});

test("long inputs leave editing room and fairly excerpt each source without cutting a surrogate pair", () => {
  const long = text => ({ ...a, text: text.repeat(20_000) });
  const sample = { question: trigger, answers: [long("🪻"), long("ñ"), b] };
  const d = comparisonDraft(sample, agents, "critique", "x".repeat(2500));
  assert.ok(d.text.length <= 19_000);
  assert.equal(d.shortened, true);
  assert.ok(d.text.isWellFormed());
  assert.ok(d.text.includes("🪻".repeat(3000)));
  assert.ok(d.text.includes("ñ".repeat(6000)));
  assert.ok(d.text.endsWith("team@example.com."));
  assert.equal(d.text.match(/\[excerpt\]/g).length, 2);
  assert.ok(comparisonDraft(sample, agents, "critique", "x".repeat(19_500)).error);
});

test("a stale menu cannot change projects, answer sets, or a pending draft", () => {
  const state = { agents, roomId: "r1", lists: new Map() };
  const input = { value: "Keep this.", focus() {}, setSelectionRange() {} };
  const attached = new Map([["r1", [{ id: "file" }]]]);
  const picks = { claude: { model: "small", effort: "high" } };
  const crew = { ...newCrew(null, {}, [...agents.values()]), mode: "swarm", picks };
  const room = { id: "r1", project: "p1" };
  let menu, saved, current = round;
  const noop = () => {};
  const action = createCompareHandoff({
    state, input, attached, flash: noop, mark: noop, grow: noop, closeSuggest: noop, modelLine: noop,
    el: (_tag, _attrs, ...children) => children, act: (_label, _icon, click) => ({ click, setAttribute: noop }),
    box: { crew: () => crew, saveCrew: value => { saved = value; }, renderSend: noop },
    openMenu: (_anchor, items) => { menu = items; }, onScreen: id => state.roomId === id,
    currentRoom: () => room, findRound: () => current,
  });
  action(round)[0].click({});
  const run = menu.find(item => item.label === "claude").run;
  state.roomId = "r2";
  run();
  state.roomId = "r1";
  room.project = "p2";
  run();
  room.project = "p1";
  current = { ...round, takes: [a, { ...b, id: "changed" }] };
  run();
  assert.equal(saved, undefined);
  assert.equal(input.value, "Keep this.");
  current = round;
  run();
  assert.equal(saved.mode, "one");
  assert.equal(saved.one, "claude");
  assert.deepEqual(saved.picks, picks);
  assert.deepEqual(saved.compare, crew.compare);
  assert.deepEqual(attached.get("r1"), [{ id: "file" }]);
  assert.match(input.value, /^Keep this\.\n\nCombine/);
});
