// The waiting worker has no turn in the thread. It must be visible and independently cancellable.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fakeAgent, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

test("the Swarm queue appears only while a task waits and Cancel leaves the running worker alone", async t => {
  needsTheTool();
  const s = await startServer({
    config: { hive: { maxConcurrentWorkers: 1 } },
    agents: dir => [fakeAgent("lead", path.join(dir, "lead.log")), fakeAgent("worker", path.join(dir, "worker.log"), { waitMs: 30000 })],
  });
  t.after(() => s.stop());
  const chat = "/api/rooms/" + s.room;
  await s.post(chat, { mode: "swarm", swarmLead: "lead", workerConfig: { worker: { count: 2 } } });
  await s.post(chat + "/messages", { text: "Research", to: ["lead"] });
  await s.answerFrom(s.room, "lead");
  const door = s.lines(path.join(s.dir, "lead.log")).find(line => line.handed).handed.find(tool => tool.name === "shared-memory");
  const pass = door.env.find(item => item.name === "ABRACADABRA_PASS").value;
  for (const task of ["Test one", "Test two"]) {
    const res = await fetch(s.base + "/api/door/hive/delegate", {
      method: "POST", body: JSON.stringify({ agent: "worker", task }),
      headers: { Authorization: "Bearer " + pass, "Content-Type": "application/json", "X-Abracadabra-Agent": "lead", "X-Abracadabra-Room": s.room },
    });
    assert.equal(res.status, 200);
  }
  const run = async () => {
    const wait = () => new Promise(resolve => setTimeout(resolve, 25));
    const bar = () => document.querySelector("#hive-bar:not([hidden])");
    while (!bar()?.querySelector("button")) await wait();
    window.strip = bar().textContent;
    window.visible = bar().getBoundingClientRect().height > 0;
    bar().querySelector("button").click();
    while (bar()) await wait();
    window.cancelled = true;
  };
  const seen = await watchPage(s.base + "/?tab=chats#" + s.room, {
    dir: s.dir, open: 2500, first: "void (" + run + ")()",
    read: "({strip:window.strip,visible:window.visible,cancelled:window.cancelled})",
  });
  assert.equal(seen.visible, true);
  assert.match(seen.strip, /1 queued.*Test two.*Cancel/);
  assert.equal(seen.cancelled, true);
  const jobs = (await s.get(chat + "/hive")).body.delegations;
  assert.deepEqual(jobs.map(d => d.status), ["running", "stopped"]);
  await s.post(chat + "/stop");
});
