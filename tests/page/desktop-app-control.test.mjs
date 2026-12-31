import test from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../../server/tests/helpers.mjs";
import { watchPage, needsTheTool } from "./window.mjs";

test("App control rechecks macOS access on return and changes targets only on confirmation", async t => {
  needsTheTool();
  const s = await startServer();
  t.after(() => s.stop());
  const p = (await s.post("/api/projects", { name: "Campaign" })).body;
  async function exercise() {
    const wait = async (selector, label) => {
      window.step = label || selector;
      for (;;) {
        const match = [...document.querySelectorAll(selector)].find(node =>
          !node.disabled && node.getClientRects().length && (!label || node.textContent.trim() === label));
        if (match) return match;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    };
    const select = async id => {
      const picker = await wait(".ct-control select");
      picker.value = id;
      picker.dispatchEvent(new Event("change"));
    };
    const click = async label => (await wait(".ct-control button", label)).click();
    const apps = [{ name: "Reader", id: "test.reader" }, { name: "Writer", id: "test.writer" }];
    let selected = "", session = "", authorized = false, reads = 0;
    const fetch = window.fetch;
    window.writes = [];
    // Never call the native helper, even for discovery or opening System Settings.
    window.fetch = async (url, options) => {
      if (!String(url).includes("/api/app-control/")) return fetch(url, options);
      if (options?.body) {
        const body = JSON.parse(options.body);
        window.writes.push(body);
        if (body.action === "assign") { selected = body.id; session = "assigned-" + selected; }
        return Response.json({ ok: true });
      }
      reads++;
      const actions = selected ? [{ id: "focus", label: "Bring to front" }] : [];
      if (selected && authorized) actions.push({ id: "minimize", label: "Minimize window" });
      return Response.json({ apps, selected, actions, authorized, session });
    };
    (await wait(".ct-area", "This Mac")).click();
    (await wait('.ct-row[data-id="app-control"]')).click();
    await select("test.reader");
    await click("Open Accessibility settings");
    await wait(".ct-control select");
    authorized = true;
    window.dispatchEvent(new Event("focus"));
    await wait(".ct-control .ct-ready", "Accessibility allowed");
    window.preserved = document.querySelector(".ct-control select").value;
    await click("Assign app");
    await wait(".ct-control button", "Minimize window");
    authorized = false;
    window.dispatchEvent(new Event("focus"));
    await wait(".ct-control button", "Open Accessibility settings");
    window.stale = document.querySelector(".ct-control").innerText.includes("Minimize window");
    await click("Change app");
    await select("test.writer");
    await click("Cancel");
    await wait(".ct-control-target strong", "Reader");
    await click("Change app");
    await select("test.writer");
    await click("Replace app");
    await wait(".ct-control-target strong", "Writer");
    (await wait(".ct-detail .ct-close")).click();
    const before = reads;
    window.dispatchEvent(new Event("focus"));
    window.afterClose = reads - before;
    window.step = "done";
  }
  const result = await watchPage(s.base + "/?tab=studio&settings=connections&project=" + p.id, {
    dir: s.dir, open: 3900, first: "void (" + exercise + ")()",
    read: "({step:window.step, writes:window.writes, preserved:window.preserved, stale:window.stale, afterClose:window.afterClose})",
  });
  assert.deepEqual(result, {
    step: "done", preserved: "test.reader", stale: false, afterClose: 0,
    writes: [
      { action: "permissions", id: "", session: "" },
      { action: "assign", id: "test.reader", session: "" },
      { action: "assign", id: "test.writer", session: "assigned-test.reader" },
    ],
  });
});

test("Find commands filters locally by voice and requires a separate confirmation to use one handle", async t => {
  needsTheTool();
  const s = await startServer();
  t.after(() => s.stop());
  const p = (await s.post("/api/projects", {name:"Demo"})).body;
  async function exercise() {
    const wait = async (selector, label) => {
      window.step = label || selector;
      for (;;) {
        const match = [...document.querySelectorAll(selector)].find(n =>
          !n.disabled && n.getClientRects().length && (!label || n.textContent.trim() === label));
        if (match) return match;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };
    const click = async label => (await wait(".ct-control button", label)).click();
    const selected = "test.writer", session = "one";
    const apps = [{id:selected,name:"Writer"}];
    const fetch = window.fetch;
    window.writes = [];
    window.fetch = async (url, options) => {
      if (!String(url).includes("/api/app-control/")) return fetch(url, options);
      if (!options?.body) return Response.json({apps,selected,session,authorized:true,actions:[{id:"focus",label:"Bring to front"}]});
      const body = JSON.parse(options.body);
      window.writes.push(body);
      if (body.action === "inspect") return Response.json({expiresInMs:120000,commands:[
        {kind:"menu",label:"View › Zoom",handle:"a"},
        {kind:"shortcut",label:"Split clip · ⌘B",handle:"b"},
        {kind:"button",label:"Next",handle:"c"},
      ]});
      return Response.json({ok:true});
    };
    const fake = async message => {
      if (message.action === "start") window.speech = message.id;
      return {ok:true};
    };
    window.SpeechRecognition = window.webkitSpeechRecognition = class {start(){ throw Error("No browser speech"); }};
    await wait(".ct-area", "This Mac");
    document.dispatchEvent(new KeyboardEvent("keydown",{key:"k",metaKey:true,bubbles:true}));
    const palette = await wait("#palette-input");
    palette.value = "Control a Mac app";
    palette.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait(".palette-item b", "Control a Mac app")).click();
    const install = () => {
      const handlers = window.webkit.messageHandlers;
      const dictation = {postMessage:fake};
      for (const [target,key,value] of [[handlers,"dictation",dictation],[window.webkit,"messageHandlers",{shell:handlers.shell,dictation}]]) {
        try { Object.defineProperty(target,key,{value,configurable:true}); } catch {}
        if (window.webkit.messageHandlers.dictation?.postMessage === fake) break;
      }
    };
    install();
    await click("Find commands");
    const mic = await wait(".ct-command-mic");
    install();
    if (window.webkit.messageHandlers.dictation?.postMessage !== fake) { window.step = "missing stub"; return; }
    mic.click();
    await new Promise(resolve => setTimeout(resolve, 40));
    window.dispatchEvent(new CustomEvent("abra-dictation",{detail:{id:window.speech,type:"final",text:"clip split"}}));
    window.count = document.querySelectorAll(".ct-command-row").length;
    (await wait(".ct-command-row")).click();
    window.review = (await wait(".ct-command-review strong")).textContent;
    await click("Back");
    window.typed = (await wait(".ct-control input")).value;
    (await wait(".ct-command-row")).click();
    const run = await wait(".ct-control button", "Run once");
    window.previous = window.writes.length;
    run.click();
    run.click();
    await wait(".ct-control button", "Find commands");
    window.step = "done";
  }
  const result = await watchPage(s.base + "/?tab=studio&settings=connections&project=" + p.id, {
    dir:s.dir, open:3900, first:"void (" + exercise + ")()",
    read:"({step:window.step,writes:window.writes, previous:window.previous, count:window.count, review:window.review,typed:window.typed})",
  });
  assert.deepEqual(result, {
    step:"done", previous:1, count:1, review:"Split clip · ⌘B", typed:"clip split",
    writes:[{action:"inspect",id:"test.writer",session:"one"},{action:"invoke",id:"test.writer",session:"one",handle:"b"}],
  });
});
