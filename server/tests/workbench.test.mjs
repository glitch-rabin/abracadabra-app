// Uses a private test home and two entirely fictitious projects. No server or provider.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createWorkbench } from "../workbench.mjs";

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "workbench-check-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = { projects: new Map([["alpha", { name: "Margin Press · Launch Kit" }], ["beta", { name: "Other project" }]]) };
  const open = () => createWorkbench({ home, store });
  const db = open();
  const read = (id = "alpha") => db.read(id);
  const act = (type, payload, id = "alpha") => db.act(id, { version: read(id).version, type, payload });
  return { db, home, store, read, act, open };
}
const creative = { direction: "A", headline: "An idea between stops.", note: "Keep the CTA", shape: "4:5", parent: null };
const question = { mode: "one", question: "Which ad deserves another test?", skill: "", agent: "codex" };
const edited = { direction: "B", adId: "UK-8", spend: 20.53, leads: 2, qualified: 1 };
const status = (code) => (error) => error.status === code;

test("workbench reads create no files and only the sample project has sample evidence", (t) => {
  const { read, db, store, home } = fixture(t);
  const work = read();
  assert.equal(work.projectId, "alpha");
  assert.equal(work.request, "new");
  assert.deepEqual(work.rows.map((r) => [r.adId, r.spend / r.leads, r.spend / r.qualified]), [["MP-41", 20, 40], ["MP-54", 10, 80]]);
  assert.deepEqual(read("beta").rows, []);
  assert.equal(read("beta").request, "dismissed");
  assert.throws(() => read("unknown"), status(404));
  store.projects.set("../bad", { name: "Nested" });
  assert.throws(() => db.read("../bad"), status(404));
  assert.deepEqual(fs.readdirSync(home), []);
});

test("an accepted request survives restart without firing agents or spending", (t) => {
  const { read, act, open } = fixture(t);
  act("request", { status: "snoozed" });
  const accepted = act("request", { status: "accepted" });
  assert.equal(accepted.version, 2);
  assert.equal(accepted.turns.length, 0);
  assert.equal(accepted.approved, null);
  assert.equal(accepted.draft, null);
  assert.equal(accepted.receipt, null);
  assert.deepEqual(accepted.log.map((l) => l.type), ["request", "request"]);
  assert.deepEqual(open().read("alpha"), accepted);
  assert.deepEqual(act("request", { status: "accepted" }), accepted);
  assert.equal(read("beta").version, 0);
});

test("version conflicts and invalid commands leave committed state untouched", (t) => {
  const { act, read, db, open } = fixture(t);
  const old = open();
  const original = old.read("alpha");
  const next = act("request", { status: "dismissed" });
  assert.throws(() => old.act("alpha", { type: "request", version: original.version, payload: { status: "accepted" } }), status(409));
  assert.throws(() => db.act("alpha", { type: "workflow" }), status(400));
  for (const [type, payload] of [["skills", { disabled: [""] }], ["request", { status: "bogus" }], ["workflow", { enabled: "false" }], ["crm", null], ["delete"], ["approve", { id: null }]]) {
    assert.throws(() => act(type, payload));
  }
  assert.deepEqual(read(), next);
});

test("report import deduplicates, requires exact values, accepts corrections and supports restoration", (t) => {
  const { act, read } = fixture(t);
  const initial = read();
  const snapshot = act("import", { rows: [edited, edited] });
  assert.equal(snapshot.imported, true);
  assert.deepEqual(snapshot.rows, [edited]);
  assert.deepEqual(act("import", { rows: [edited] }), snapshot);
  assert.throws(() => act("import", { rows: [edited, { ...edited, leads: 12 }] }), status(409));
  for (const row of [{ leads: 1.4 }, { qualified: 5 }, { spend: -1 }, { spend: 0.001 }, { spend: Infinity }, { adId: " " }, { direction: "D" }]) {
    assert.throws(() => act("import", { rows: [{ ...edited, ...row }] }), status(400));
  }
  assert.deepEqual(read(), snapshot);
  const correction = act("import", { rows: [{ ...edited, qualified: null }] });
  assert.equal(correction.rows.length, 1);
  assert.equal(correction.rows[0].qualified, null);
  assert.equal(correction.version, snapshot.version + 1);
  const restored = act("restore");
  assert.equal(restored.imported, false);
  assert.deepEqual(restored.rows, initial.rows);
  assert.equal(read("beta").rows.length, 0);
});

test("sample analysis is based on active report, agent, mode and CRM availability", (t) => {
  const { act, read } = fixture(t);
  const first = act("turn", question).turns[0];
  assert.equal(first.answers[0].agent, "codex");
  assert.match(first.answers[0].text, /£40.*£80/);
  act("crm", { enabled: false });
  const compare = act("turn", { ...question, mode: "compare", agent: "claude" }).turns.at(-1);
  assert.deepEqual(compare.answers.map((a) => a.agent), ["claude", "codex"]);
  assert.match(compare.answers[0].text, /incomplete/);
  assert.doesNotMatch(compare.answers[0].text, /£40|£80/);
  assert.equal(act("choose", { turn: compare.id, index: 1 }).turns.at(-1).chosen, 1);
  assert.throws(() => act("choose", { turn: compare.id, index: 2 }), status(400));
  assert.throws(() => act("choose", { turn: compare.id, index: 0 }, "beta"), status(400));
  assert.equal(act("turn", { ...question, mode: "swarm" }).turns.at(-1).answers.length, 3);
  act("skills", { disabled: ["growth", "growth"] });
  assert.deepEqual(read().skills, ["growth"]);
  assert.throws(() => act("turn", { ...question, skill: "growth" }), status(409));
  const other = act("turn", { ...question, skill: "growth" }, "beta");
  assert.doesNotMatch(JSON.stringify(other), /Margin Press|Editorial|Transit route|MP-41|£40/);
  act("crm", { enabled: true });
  act("import", { rows: [{ ...edited, leads: 0, qualified: 0 }] });
  const fallback = act("turn", question).turns.at(-1);
  assert.doesNotMatch(fallback.answers[0].text, /Infinity|NaN|£40|£80|Transit route/);
  assert.match(fallback.answers[0].text, /Direction B/);
  assert.match(read().turns[0].answers[0].text, /£40/);
});

test("Growth carries the selected ad and denominator through Chats, Studio and report changes", t => {
  const { act, read, open } = fixture(t);
  const pick = { adId:"MP-54", direction:"B" };
  const run = metric => act("turn", { ...question, ...pick, metric, mode:"swarm" }).turns.at(-1);
  const leads = run("leads");
  assert.equal(leads.metric, "leads");
  assert.match(leads.answers[0].text, /MP-54.*£10 per lead.*MP-41.*£20 per lead/);
  assert.ok(leads.answers.every(a => a.text.includes("MP-54") && a.text.includes("per lead")));
  const qualified = run("qualified");
  assert.match(qualified.answers[0].text, /MP-54.*£80 per qualified lead.*MP-41.*£40 per qualified lead/);
  assert.equal(open().read("alpha").turns.at(-1).metric, "qualified");
  act("choose", { turn:leads.id, index:0 });
  const selected = act("brief", { ...pick, turn:leads.id, text:leads.answers[0].text });
  assert.equal(selected.evidence.row.adId, pick.adId);
  assert.match(selected.brief, /£10 per lead/);
  act("crm", { enabled:false });
  assert.ok(read().turns.every(t => t.stale));
  const fallback = run("qualified");
  assert.equal(fallback.metric, "leads");
  assert.match(fallback.answers[0].text, /CRM is off.*£10 per lead/);
  assert.doesNotMatch(fallback.answers[0].text, /£80|£40/);
});

test("Growth compares the exact ad to its cheapest peer without merging ads or interpreting IDs as skills", t => {
  const { act, read } = fixture(t);
  const pick = { adId:"Search", direction:"B" };
  const rows = [
    { ...edited, adId:"Other", spend:50 },
    { ...edited, adId:"Peer", spend:10 },
    { ...edited, ...pick, spend:15, qualified:null },
  ];
  act("import", { rows });
  const ask = { ...question, ...pick, question:"Compare Search with Peer", metric:"qualified" };
  const turn = act("turn", ask).turns[0];
  assert.equal(turn.metric, "leads");
  assert.match(turn.answers[0].text, /Missing qualified.*Search.*£7\.50? per lead.*Peer.*£5 per lead/);
  assert.doesNotMatch(turn.answers[0].text, /Paperworks|Other/);
  act("import", { rows:[{ ...edited, ...pick, qualified:0 }] });
  const zero = act("turn", ask).turns.at(-1);
  assert.match(zero.answers[0].text, /0 qualified leads/);
  assert.doesNotMatch(zero.answers[0].text, /NaN|Infinity|£0 per qualified lead/);
  const before = read();
  assert.throws(() => act("turn", { ...ask, metric:"clicks" }), status(400));
  assert.throws(() => act("turn", { ...question, metric:"leads" }), status(400));
  assert.throws(() => act("turn", { ...ask, direction:"C" }), status(409));
  assert.deepEqual(read(), before);
});

test("worker selection preserves order, requires distinct supported agents and matches the mode", (t) => {
  const { act, read, open } = fixture(t);
  const run = (mode, workers) => act("turn", { ...question, mode, workers }).turns.at(-1).answers.map((a) => a.agent);
  assert.deepEqual(run("one", []), ["codex"]);
  assert.deepEqual(run("compare", ["hermes"]), ["codex", "hermes"]);
  assert.deepEqual(run("swarm", ["grok", "claude"]), ["codex", "grok", "claude"]);
  assert.deepEqual(run("swarm"), ["codex", "claude", "hermes"]);
  const before = read();
  for (const [mode, workers] of [
    ["swarm", ["grok", "grok"]], ["swarm", ["codex", "hermes"]], ["swarm", ["grok"]],
    ["compare", ["bogus"]], ["compare", "claude"], ["compare", null], ["compare", []],
    ["compare", ["grok", "hermes"]], ["one", ["hermes"]],
  ]) assert.throws(() => run(mode, workers), status(400));
  assert.deepEqual(open().read("alpha"), before);
});

test("revision selection invalidates stale approvals and enforces project-scoped parents", (t) => {
  const { act, read } = fixture(t);
  const id = act("revise", creative).selected;
  const draft = { revision: id, network: "linkedin", text: "One more stop." };
  assert.throws(() => act("draft", draft), status(409));
  act("approve", { id });
  act("draft", draft);
  assert.throws(() => act("revise", { ...creative, parent: id }, "beta"), status(400));
  assert.throws(() => act("revise", { ...creative, direction: "B", parent: id }), status(400));
  const second = act("revise", { ...creative, parent: id, shape: "9:16", headline: "Updated" });
  assert.notEqual(id, second.selected);
  assert.equal(second.approved, null);
  assert.equal(second.draft, null);
  assert.equal(second.revisions[0].headline, creative.headline);
  assert.throws(() => act("publish", draft), status(409));
  assert.throws(() => act("approve", { id }), status(409));
  act("select", { id });
  act("approve", { id });
  act("brief", { direction: "B", text: "Test a new direction" });
  assert.equal(read().selected, null);
  assert.equal(read().approved, null);
});

test("a receipt binds the exact reviewed copy and records a verdict for that revision only", (t) => {
  const { act, read, open } = fixture(t);
  const id = act("revise", creative).selected;
  const draft = { revision: id, network: "linkedin", text: "One more stop." };
  act("approve", { id });
  assert.throws(() => act("publish", draft), status(409));
  act("draft", draft);
  const finding = { verdict: "Inconclusive", finding: "Waiting for full CRM coverage." };
  assert.throws(() => act("verdict", finding), status(409));
  assert.throws(() => act("publish", { ...draft, network: "x" }), status(409));
  assert.throws(() => act("publish", { ...draft, text: "different" }), status(409));
  const sent = act("publish", draft);
  assert.equal(sent.receipt.revision, id);
  assert.equal(sent.receipts.length, 1);
  assert.deepEqual(act("publish", draft), sent);
  assert.throws(() => act("draft", { ...draft, text: "changed" }), status(409));
  act("verdict", finding);
  assert.equal(open().read("alpha").finding, finding.finding);
  const follow = act("turn", { ...question, question: "Plan a follow-up from the previous decision" }).turns.at(-1);
  assert.match(follow.answers[0].text, /Inconclusive/);
  const another = act("revise", { ...creative, shape: "1:1", parent: id });
  assert.equal(another.receipt, null);
  assert.equal(another.verdict, "");
  const prior = act("select", { id });
  assert.equal(prior.receipt.id, sent.receipt.id);
  assert.equal(prior.verdict, finding.verdict);
  assert.equal(read("beta").receipts.length, 0);
});

test("search brief changes reset the simulated recheck and the workflow stays scoped", (t) => {
  const { act, read } = fixture(t);
  assert.throws(() => act("recheck"), status(409));
  const query = { ...question, question: "Who ships 100 custom pocket notebooks to London?" };
  assert.match(act("turn", query).turns.at(-1).answers[0].text, /Paperworks/);
  assert.doesNotMatch(act("turn", query, "beta").turns.at(-1).answers[0].text, /Paperworks/);
  act("search", { text: "Verify shipping times." });
  assert.equal(act("recheck").rechecked, true);
  assert.match(act("turn", query).turns.at(-1).answers[0].text, /both completed answers.*Verify shipping times/);
  assert.equal(act("search", { text: "Verify shipping in London." }).rechecked, false);
  assert.equal(act("workflow", { enabled: true }).workflow, true);
  assert.equal(read("beta").workflow, false);
  assert.equal(read("beta").searchBrief, "");
});

test("a saved crew is ordered, local to a project, optional and explicitly forgettable", t => {
  const { act, read, open } = fixture(t);
  assert.equal(read().crew, null);
  const agents = ["hermes", "codex", "grok"];
  const saved = act("crew", { agents });
  assert.deepEqual(open().read("alpha").crew, agents);
  assert.deepEqual(act("crew", { agents }), saved);
  assert.equal(read("beta").crew, null);
  for (const invalid of [undefined, "hermes", [], ["codex"], ["unknown", "codex", "grok"],
    ["codex", "grok", "codex"], [...agents, "claude"]]) {
    assert.throws(() => act("crew", { agents: invalid }), status(400));
  }
  assert.deepEqual(read(), saved);
  assert.equal(act("crew", { agents: null }).crew, null);
  assert.equal(open().read("alpha").crew, null);
});

test("a brief keeps its exact ad and CRM baseline through corrections, restores and revision changes", t => {
  const { read, act, open } = fixture(t);
  const row = read().rows[0];
  const proposal = { direction: row.direction, adId: row.adId, text: "Edit the opening line." };
  assert.throws(() => act("brief", proposal, "beta"), status(409));
  assert.throws(() => act("brief", { ...proposal, direction: "B" }), status(409));
  const saved = act("brief", { ...proposal, evidence: { row: edited } });
  assert.deepEqual(saved.evidence, { row, crm: true, version: 0, stale: false });
  assert.deepEqual(act("brief", proposal), saved);
  const first = act("revise", creative);
  assert.deepEqual(first.revisions[0].evidence, saved.evidence);
  const other = act("import", { rows: [row, edited] });
  assert.equal(other.evidence.stale, false);
  const newer = act("import", { rows: [{ ...row, qualified: 1 }] });
  assert.equal(newer.evidence.stale, true);
  assert.deepEqual(newer.evidence.row, row);
  assert.equal(newer.revisions[0].evidence.stale, true);
  assert.equal(act("restore").evidence.stale, false);
  assert.equal(act("crm", { enabled: false }).evidence.stale, true);
  const second = act("brief", { ...proposal, text: "Test volume instead." });
  assert.equal(second.evidence.crm, false);
  assert.equal(second.evidence.stale, false);
  const next = act("revise", { ...creative, parent: first.selected });
  assert.equal(next.revisions[0].evidence.crm, true);
  assert.equal(next.revisions[1].evidence.crm, false);
  assert.equal(act("crm", { enabled: true }).evidence.stale, true);
  const original = act("select", { id: first.selected });
  assert.deepEqual(original.evidence, saved.evidence);
  assert.equal(original.brief, proposal.text);
  assert.equal(act("brief", { direction: "B", text: "Try another offer." }).evidence, null);
  assert.equal(act("select", { id: next.selected }).evidence.stale, true);
  assert.equal(open().read("alpha").brief, second.brief);
});

function delivery(act, direction = "A") {
  const id = act("revise", { ...creative, direction }).selected;
  act("approve", { id });
  const draft = { revision:id, network:"linkedin", text:"Ideas between stops" };
  act("draft", draft);
  return act("publish", draft).receipt;
}

test("manual results require a selected receipt, valid numbers and a distinct placement", t => {
  const { act, read } = fixture(t);
  const payload = { placement:"LA-01", spend:132.49, days:7, leads:12, qualified:5 };
  assert.throws(() => act("result", payload), status(409));
  act("brief", { adId: "MP-41", direction:"A", text:"Review placement." });
  const sent = delivery(act);
  assert.equal(sent.result, undefined);
  const result = { receipt:sent.id, ...payload };
  assert.throws(() => act("result", result, "beta"), status(409));
  assert.throws(() => act("result", { ...result, receipt:"bogus" }), status(409));
  const before = read();
  for (const change of [{ placement:" " }, { placement: "x".repeat(101) }, { days:0 }, { days:1.2 }, {days:366},
    { spend:-1 }, { spend:Infinity }, { spend:1.111 }, { spend:1e10 }, { spend:"1" }, { leads:NaN },
    { leads:-12 }, { leads:2.5 }, { leads:1e10 }, { qualified:13 }, { qualified:-1 }, { qualified:null }, { qualified:1.2 }]) {
    assert.throws(() => act("result", { ...result, ...change }), status(400));
  }
  assert.deepEqual(read(), before);
  assert.throws(() => act("result", { ...result, placement:"MP-54" }), status(409));
  act("import", { rows: [edited] });
  assert.throws(() => act("result", { ...result, placement:"MP-41" }), status(409));
  const zero = act("result", { ...result, leads:0, qualified:0, spend:0, days:1 });
  assert.equal(zero.receipt.result.spend, 0);
  assert.equal(zero.verdict, "");
  assert.deepEqual(zero.rows, [edited]);
  assert.equal(zero.receipt.result.needsReview, false);
});

test("result corrections preserve findings for review and cannot transfer placements between receipts", t => {
  const { act, open } = fixture(t);
  const first = delivery(act);
  const payload = { receipt:first.id, placement:"After-1", spend:121.20, days:7, leads:12, qualified:5 };
  const added = act("result", payload);
  assert.match(added.log.at(-1).label, /Added/);
  assert.deepEqual(added.receipt, added.receipts[0]);
  const decision = { verdict:"Change", finding:"Longer window needed." };
  const recorded = act("verdict", decision);
  assert.deepEqual(act("result", payload), recorded);
  const newValues = { ...payload, placement:"After-2", leads:14, days:14 };
  const corrected = act("result", newValues);
  assert.match(corrected.log.at(-1).label, /Corrected/);
  assert.equal(corrected.receipt.result.needsReview, true);
  assert.equal(corrected.finding, decision.finding);
  assert.deepEqual(open().read("alpha").receipts[0].result, corrected.receipt.result);
  const reviewed = act("verdict", decision);
  assert.equal(reviewed.receipt.result.needsReview, false);
  const second = delivery(act, "B");
  assert.throws(() => act("result", payload), status(409));
  for (const placement of ["After-1", " After-2 "]) {
    assert.throws(() => act("result", { ...payload, receipt:second.id, placement }), status(409));
  }
  act("result", { ...payload, receipt:second.id, placement:"After-3" });
  const selected = act("select", { id:first.revision });
  assert.deepEqual(selected.receipt, reviewed.receipt);
  assert.equal(selected.receipts.length, 2);
  assert.equal(selected.receipts[1].result.placement, "After-3");
});

test("chat carries a selected ad to Studio and guards against a superseded comparison", (t) => {
  const { act, read } = fixture(t);
  const pick = { adId:"MP-54", direction:"B" };
  const turn = act("turn", { ...question, ...pick }).turns[0];
  const brief = { ...pick, text:turn.answers[0].text, turn:turn.id };
  assert.throws(() => act("brief", brief),status(409));
  act("choose", {turn:turn.id,index:0});
  assert.throws(() => act("brief", {...brief, direction:"A", adId:"MP-41"}),status(409));
  const rows = read().rows;
  act("import", {rows:[{...rows[0],qualified:10},rows[1]]});
  assert.equal(read().turns[0].stale,true);
  assert.throws(() => act("brief",brief),status(409));
  act("restore");
  assert.equal(read().turns[0].stale,false);
  assert.equal(act("brief",brief).evidence.row.adId,"MP-54");
  assert.equal(read().direction,"B");
});
