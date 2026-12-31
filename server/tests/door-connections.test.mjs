// Keys for every agent, at the door: the door an agent is handed lists its project's key accounts and reads
// through one that the person opened. Here a stand-in agent gets a real door with a real pass.
// No account is connected in these checks, so no key and no outside service is involved: the key itself, the
// switch and the fixed addresses are checked in integration-agent-accounts.test.mjs.
// Run with: node --test server/tests/door-connections.test.mjs
import {privateStore} from "../integrations/service.mjs";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { startServer, fakeAgent, root } from "./helpers.mjs";

let s;
before(async () => {
  s = await startServer({ agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"), {waitMs:15000})] });
});
after(async () => {
  await s?.stop();
});

/** A chat in a project of its own, with what codex was handed for it: the door's own settings, pass included. */
async function chat(name) {
  const project = (await s.post("/api/projects", { name })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["codex"] });
  let door;
  for (let i=0;i<250 && !door;i++) {
    door=s.lines(path.join(s.dir,"codex.jsonl")).flatMap(line=>line.handed || [])
      .find(tool=>tool.name==="shared-memory" && tool.env.some(pair=>pair.name==="ABRACADABRA_ROOM" && pair.value===room));
    if(!door) await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.ok(door,"test agent received this room’s door");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "codex", "X-Abracadabra-Room": room, "Content-Type": "application/json" };
  const ask = (method, address, body, head = headers) => fetch(`${s.base}/api/door/connections/${address}`, { method, headers: head, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  return { project, room, env, ask };
}

test("the door's addresses for connections answer only the door, and in plain words", async () => {
  const { ask, room, project } = await chat("Keys at the door");
  assert.deepEqual(await ask("GET", "list"), { status: 200, body: { connections: [] } });
  const missing = await ask("POST", "read", { connection: "hubspot", path: "/crm/v3/objects/contacts" });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /HubSpot is not connected in this project/);
  const unknown = await ask("POST", "read", { connection: "no-such-service", path: "/x" });
  assert.equal(unknown.status, 404);
  assert.match(unknown.body.error, /no such connection/i);
  assert.equal((await ask("POST", "read", {})).status, 404);
  assert.equal((await ask("GET", "nothing-here")).status, 404);
  const store=privateStore(s.home);
  const key=project.id+"|api|hubspot";
  const bindingId="test";
  store.set(key,{report:{label:"Private label",details:[]},bindingId,public:{}});
  const request={connection:"hubspot",path:"/report",project:"other"};
  assert.deepEqual((await ask("GET","list")).body.connections,[{id:"hubspot",name:"HubSpot",open:false}]);
  assert.equal((await ask("POST","read",request)).status,403);
  const grant=on=>s.post("/api/integrations/"+project.id,{action:"agent-access",id:"hubspot",bindingId,values:{on}});
  assert.equal((await grant(true)).status,200);
  assert.equal((await ask("POST","read",request)).body.data.label,"Private label");
  assert.equal((await grant(false)).status,200);
  assert.equal((await ask("POST","read",request)).status,403);
  await s.post("/api/rooms/"+room+"/stop",{});
  assert.equal((await ask("GET","list")).status,403);
  // Without the door's pass nobody gets in: not a stranger, and not the page either.
  assert.equal((await ask("GET", "list", null, { "Content-Type": "application/json" })).status, 403);
  assert.equal((await s.post("/api/door/connections/read", { connection: "hubspot", path: "/x" })).status, 403);
});

test("an agent's own door offers the two tools and passes the app's words on", async () => {
  const { env, room } = await chat("Keys through the door");
  const door = spawn(process.execPath, [path.join(root, "server/memory-door.mjs")], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  const answers = [];
  readline.createInterface({ input: door.stdout }).on("line", (line) => answers.push(JSON.parse(line)));
  const ask = async (id, method, params) => {
    door.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    for (let tries = 0; tries < 300; tries++) {
      const found = answers.find((item) => item.id === id);
      if (found) return found.result;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`the door did not answer "${method}"`);
  };
  try {
    const { tools } = await ask(1, "tools/list", {});
    const mine = tools.filter((tool) => tool.name.startsWith("connections_"));
    assert.deepEqual(mine.map((tool) => tool.name), ["connections_list", "connections_read"]);
    assert.deepEqual(mine[1].inputSchema.required, ["connection", "path"]);
    assert.match(mine[1].description, /never see it/);
    assert.match(mine[1].description, /not open/);
    const listed = await ask(2, "tools/call", { name: "connections_list", arguments: {} });
    assert.deepEqual([listed.isError, listed.content[0].text], [undefined, "No account is connected with a key in this project. The person connects one in Connections, and opens it to agents there."]);
    const read = await ask(3, "tools/call", { name: "connections_read", arguments: { connection: "hubspot", path: "/crm/v3/objects/contacts", query: { limit: 2 } } });
    assert.deepEqual([read.isError, read.content[0].text], [true, "HubSpot is not connected in this project. The person can connect it in Connections."]);
  } finally {
    door.kill();
    await s.post("/api/rooms/"+room+"/stop",{});
  }
});
