// A model server on this machine that answers but holds no model cannot answer anyone: it is not "ready".
// (Seen for real: Ollama running with nothing pulled yet says {"object":"list","data":null}.)
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startServer, fakeModelServer } from "./helpers.mjs";

/** A model server that answers the way Ollama does when nothing was pulled yet. */
function emptyModelServer() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"object":"list","data":null}');
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, stop: () => server.close() })));
}
const agentOf = async (s, id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
const settled = async (s, id) => {
  for (let tries = 0; tries < 200; tries++) {
    const agent = await agentOf(s, id);
    if (agent.status !== "checking") return agent;
    await new Promise((done) => setTimeout(done, 25));
  }
  return agentOf(s, id);
};

test("a local model server with no model is not ready, and says the one step that is left", async () => {
  const empty = await emptyModelServer();
  const s = await startServer({ agents: () => [{ id: "local", name: "Local", kind: "openai", baseUrl: empty.baseUrl }] });
  try {
    const agent = await settled(s, "local");
    assert.equal(agent.status, "off");
    assert.match(agent.detail, /has no model yet/);
    assert.match(agent.detail, /ollama pull/);
  } finally {
    await s.stop();
    empty.stop();
  }
});

test("with one model in it, the same kind of server is ready", async () => {
  const full = await fakeModelServer(["a-model"]);
  const s = await startServer({ agents: () => [{ id: "local", name: "Local", kind: "openai", baseUrl: full.baseUrl }] });
  try {
    assert.equal((await settled(s, "local")).status, "ready");
  } finally {
    await s.stop();
    full.stop();
  }
});

test("a server whose model is named in the config is trusted to have it, list or no list", async () => {
  const empty = await emptyModelServer();
  const s = await startServer({ agents: () => [{ id: "gateway", name: "Gateway", kind: "openai", baseUrl: empty.baseUrl, model: "named-in-config" }] });
  try {
    assert.equal((await settled(s, "gateway")).status, "ready");
  } finally {
    await s.stop();
    empty.stop();
  }
});
