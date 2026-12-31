import { test } from "node:test";
import assert from "node:assert/strict";
import { openAppControl } from "../web/ui/app-control.js";

const app = { id: "example.sample", name: "Sample" };
const focus = { id: "focus", label: "Bring to front" };
const zoom = { id: "zoom", label: "Toggle window zoom" };
const assigned = { selected: app.id, session: "first", actions: [focus] };

// In-memory UI and HTTP doubles keep the tests independent of macOS and
// never inspect, open or control real applications.
function fixture(initial = {}) {
  const walk = node => [node, ...(node.children || []).flatMap(walk)];
  const el = (tag, attrs = {}, ...children) => ({
    tag, ...attrs, children: children.flat().filter(Boolean),
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    addEventListener(event, fn) { this["on" + event] = fn; },
    setAttribute(key, value) { this[key] = value; },
    querySelectorAll(tags) { return walk(this).filter(n => tags.split(",").includes(n.tag)); },
  });
  const modal = el("dialog");
  const state = { apps: [app], selected: "", session: "", authorized: false, actions: [], ...initial };
  const calls = [], updates = [];
  const mock = {
    read: () => structuredClone(state),
    post: () => ({ ok: true }),
  };
  function open(project = {id: "p/1", name: "Project"}) {
    return openAppControl({
      el, icon: () => el("svg"), project, modal,
      detail(mark, title, subtitle, ...body) {
        modal.open = true;
        modal.replaceChildren(mark, title, subtitle, ...body);
      },
      async api(path, body) {
        assert.equal(path, "/api/app-control/p%2F1");
        calls.push(body || "GET");
        return body ? mock.post(body) : mock.read();
      },
      onUpdate: () => updates.push("updated"),
    });
  }
  const find = label => walk(modal).find(n => n["aria-label"] === label);
  return { open, modal, mock, calls, updates, state, find, click: label => find(label).onclick(),
    text: () => walk(modal).map(n => n.text || n.textContent).filter(Boolean).join(" ") };
}

test("assignment and permissions are separate, explicit project actions", async () => {
  const t = fixture();
  await t.open();
  assert.deepEqual(t.calls, ["GET"]);
  const picker = t.find("Choose an app");
  assert.ok(t.find("Assign app").disabled);
  picker.value = "other.id";
  picker.onchange();
  await t.click("Assign app");
  assert.deepEqual(t.calls, ["GET"]);
  picker.value = app.id;
  picker.onchange();
  assert.equal(t.find("Assign app").disabled, false);
  assert.match(t.text(), /example\.sample/);
  t.mock.post = () => Object.assign(t.state, assigned);
  await t.click("Assign app");
  assert.deepEqual(t.calls.slice(1), [{ action: "assign", id: app.id, session: "" }, "GET"]);
  assert.equal(t.find("Choose an app"), undefined);
  assert.ok(t.find(focus.label));
  assert.equal(t.find(zoom.label), undefined);
  assert.ok(t.find("Open Accessibility settings"));
  await t.click("Open Accessibility settings");
  assert.deepEqual(t.calls.slice(-2), [{ action: "permissions", id: app.id, session: "first" }, "GET"]);
  assert.equal(t.find(zoom.label), undefined);
  Object.assign(t.state, {actions:[focus, zoom], authorized:true});
  await t.click("Refresh");
  assert.equal(t.calls.at(-1), "GET");
  assert.ok(t.find(zoom.label));
  assert.equal(t.find("Open Accessibility settings"), undefined);
  t.mock.post = () => Object.assign(t.state, { selected:"", actions:[], session:"second" });
  await t.click("Disconnect");
  assert.deepEqual(t.calls.slice(-2), [{ action:"disconnect", id:app.id, session:"first" }, "GET"]);
  assert.ok(t.find("Choose an app"));
  assert.equal(t.find(focus.label), undefined);
  assert.deepEqual(t.updates, ["updated", "updated"]);
});

test("commands target one instance once, even across double clicks and a failed re-read", async () => {
  const t = fixture({ ...assigned, authorized:true, actions:[focus, zoom] });
  await t.open();
  let finish;
  t.mock.post = () => new Promise(resolve => { finish = resolve; });
  t.mock.read = () => { throw new Error("Offline"); };
  const pending = t.click(zoom.label);
  assert.equal(t.find("Disconnect").disabled, true);
  await t.click(zoom.label);
  await t.click(focus.label);
  finish({ ok:true });
  await pending;
  assert.deepEqual(t.calls, ["GET", { action:"perform", command:"zoom", id:app.id, session:"first" }, "GET"]);
  assert.equal(t.find(zoom.label), undefined);
  assert.match(t.text(), /Offline/);
  t.mock.read = () => t.state;
  await t.click("Refresh");
  assert.deepEqual(t.calls.slice(2), ["GET", "GET"]);
  assert.ok(t.find(zoom.label));
});

test("an app restart invalidates commands and requires explicit reassignment", async () => {
  const t = fixture(assigned);
  await t.open();
  t.mock.post = () => {
    Object.assign(t.state, { problem:"App restarted", actions:[] });
    throw new Error("Command refused");
  };
  await t.click(focus.label);
  assert.match(t.text(), /App restarted/);
  assert.match(t.text(), /Command refused/);
  assert.equal(t.find(focus.label), undefined);
  t.mock.post = () => Object.assign(t.state, { problem:"", session:"second", actions:[focus] });
  await t.click("Reassign app");
  assert.deepEqual(t.calls.slice(-2), [{action:"assign", id:app.id, session:"first"}, "GET"]);
  assert.ok(t.find(focus.label));
  Object.assign(t.state, { apps:[], actions:[], problem:"App quit" });
  await t.click("Refresh");
  assert.equal(t.find(focus.label), undefined);
  assert.equal(t.find("Reassign app"), undefined);
  assert.ok(t.find("Disconnect"));
});

test("missing project, unavailable helper and closed dialogs never trigger control", async () => {
  const t = fixture({apps:[], problem:"Helper unavailable"});
  await t.open({});
  assert.deepEqual(t.calls, []);
  await t.open();
  assert.match(t.text(), /Helper unavailable/);
  assert.equal(t.find("Assign app"), undefined);
  t.mock.read = () => { t.modal.open = false; return { ...t.state, ...assigned, apps:[app] }; };
  await t.click("Refresh");
  assert.equal(t.find(focus.label), undefined);
  assert.deepEqual(t.calls, ["GET", "GET"]);
});
