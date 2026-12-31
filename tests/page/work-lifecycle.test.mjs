import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {fakeAgent, startServer} from "../../server/tests/helpers.mjs";
import {needsTheTool, watchPage} from "./window.mjs";

test("A project request can visit chat, approve a reply, finish and reopen without sending anything", async t => {
  needsTheTool();
  let log;
  const s = await startServer({agents: dir => {
    log = path.join(dir, "agent.jsonl");
    return [fakeAgent("claude", log)];
  }});
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", {name:"Margin Press"})).body.id;
  const other = (await s.post("/api/projects", {name:"Orchard"})).body.id;
  const request = {title:"Review the insert", body:"Check the notebook headline.", reply:"Keep the shorter headline."};

  async function exercise(request) {
    async function wait(selector, predicate = () => true) {
      window.step = selector;
      for (;;) {
        const node = [...document.querySelectorAll(selector)].find(n =>
          n.getClientRects().length && !n.disabled && !n.closest("[inert]") && predicate(n));
        if (node) return node;
        await new Promise(resolve => setTimeout(resolve, 35));
      }
    }
    async function fill(selector, value) {
      const field = await wait(selector);
      field.value = value;
      field.dispatchEvent(new Event("input", {bubbles:true}));
    }
    async function act(state, action) {
      const row = ".pi-work[data-state=" + state + "]";
      const details = await wait(row);
      if (!details.open) details.querySelector("summary").click();
      (await wait(row + " [data-work-action=" + action + "]")).click();
    }
    try {
      (await wait("#work-new")).click();
      await fill("#work-title", request.title);
      await fill("#work-body", request.body);
      (await wait("#work-create")).click();
      await act("active", "open-work");
      await wait(".work-chat-review");
      await wait("#input", n => n.value.includes(request.body));
      // With no model reply yet, the same action opens a blank reply editor.
      (await wait(".work-chat-review")).click();
      await fill("#work-reply", request.reply);
      await act("active", "review");
      await act("review", "approve");
      await act("approved", "complete");
      (await wait("[data-work-view=done]")).click();
      await act("done", "reopen");
      window.step = "finished";
    } catch (err) {
      window.step += " / " + String(err);
    }
  }

  const result = await watchPage(s.base + "/?tab=inbox&project=" + encodeURIComponent(project), {
    first:"void (" + exercise + ")(" + JSON.stringify(request) + ")",
    read:'({step:window.step,notice:document.querySelector(".pi-status")?.textContent})',
    dir:s.dir, open:5600,
  });
  assert.equal(result.step, "finished", JSON.stringify(result));
  // Verify the server state, not just the visible tab. The room and reviewed
  // text must survive a restart. No other project should acquire this work.
  await s.restart();
  async function read(id) {
    const response = await fetch(s.base + "/api/project-inbox/" + encodeURIComponent(id), {headers:{Cookie:s.pass}});
    assert.equal(response.status, 200);
    return (await response.json()).work;
  }
  const work = await read(project);
  assert.equal(work.length, 1);
  assert.deepEqual(await read(other), []);
  const [item] = work;
  assert.equal(item.title, request.title);
  assert.equal(item.reply, request.reply);
  assert.equal(item.status, "active");
  assert.deepEqual(item.history.map(event => event.action),
    ["create-work", "open-work", "review", "approve", "complete", "reopen"]);
  const {rooms, turns} = (await s.get("/api/state")).body;
  const room = rooms.find(r => r.id === item.roomId);
  assert.equal(room?.project, project);
  assert.equal(room.workId, item.id);
  assert.equal(turns.length, 0);
  assert.deepEqual(s.prompts(log), []);
});
