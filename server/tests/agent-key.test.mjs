// An OpenAI-style cloud agent backed by the Mac's Keychain (Gateway, etc.):
// - Starts in "sign-in" ("needsKey") when the Keychain has no key yet, without leaking secrets.
// - POST /api/agents/:id/key verifies the key live, rejects bad keys (401), saves valid keys in Keychain,
//   moves the agent to "ready", emits an "agent" event, and unlocks live model listing & chat.
// - POST /api/agents/:id/forget-key removes the key from Keychain and returns the agent to "sign-in".
// - GET /api/agents/:id/icon serves a bundled web/icons/ asset when configured on the agent.
// Run with: cd "$W" && nice -n 10 node --test server/tests/agent-key.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { startServer, fakeKeychain, listen, root } from "./helpers.mjs";

const KEY = "gateway-test-key-0001";
const WRONG = "gateway-wrong-key-9999";
const MODELS = [
  "gateway/deepseek-v4.1-flash-1017-abliterated",
  "moonshotai/kimi-k3.1-pro",
  "amazon/ergo",
  "claude-opus-5.5",
  "gateway/gated-model",
];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function startAuthModelServer() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${KEY}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "Unauthorized" } }));
    }
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: MODELS.map((id) => ({ id })) }));
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        if (parsed.model === "gateway/gated-model") {
          res.writeHead(403, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "Model requires approved access." } }));
        }
        requests.push({ auth, body: parsed });
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Ready from Gateway." } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ requests, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, stop: () => server.close() }));
  });
}

let modelServer;
let keychain;
let s;
let sse;

before(async () => {
  modelServer = await startAuthModelServer();
  keychain = fakeKeychain();
  s = await startServer({
    agents: () => [
      {
        id: "gateway",
        name: "Gateway",
        color: "#111111",
        kind: "openai",
        baseUrl: modelServer.baseUrl,
        apiKeyItem: "abracadabra.gateway",
        apiKeyEnv: "GATEWAY_API_KEY",
        keyUrl: "https://inference.example.com",
        icon: "gateway.png",
        model: "gateway/deepseek-v4.1-flash-1017-abliterated",
        about: "Cloud models through Gateway.",
      },
    ],
    env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool, GATEWAY_API_KEY: "" },
  });
  sse = listen(s);
});

after(async () => {
  sse?.stop();
  await s?.stop();
  modelServer?.stop();
});

async function gatewayNow() {
  for (let tries = 0; tries < 200; tries++) {
    const agent = (await s.get("/api/state")).body.agents.find((one) => one.id === "gateway");
    if (agent && agent.status !== "checking") return agent;
    await sleep(25);
  }
  throw new Error("gateway stayed checking");
}

test("empty Keychain puts the agent in sign-in with needsKey true and exposes no secret", async () => {
  const initial = await gatewayNow();
  assert.equal(initial.status, "sign-in");
  assert.equal(initial.needsKey, true);
  assert.equal(initial.hasKey, false);
  assert.equal(initial.keyUrl, "https://inference.example.com");
  assert.ok(!JSON.stringify((await s.get("/api/state")).body).includes(KEY));
});

test("wrong API key is rejected with 401 and nothing is saved to Keychain", async () => {
  const res = await s.post("/api/agents/gateway/key", { key: WRONG });
  assert.equal(res.status, 401);
  assert.equal(keychain.get("abracadabra.gateway"), "");
  assert.equal((await gatewayNow()).status, "sign-in");
});

test("valid API key saves to Keychain, moves status to ready, emits SSE event, and lists all models", async () => {
  const beforeCount = sse.heard().length;
  const saved = await s.post("/api/agents/gateway/key", { key: `  ${KEY}\n` });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.checked, true);
  assert.equal(saved.body.agent.status, "ready");
  assert.equal(saved.body.agent.hasKey, true);
  assert.equal(keychain.get("abracadabra.gateway"), KEY);
  assert.ok(!JSON.stringify(saved.body).includes(KEY), "saved response must never include raw key");
  assert.ok(!JSON.stringify((await s.get("/api/state")).body).includes(KEY), "state must never include raw key");
  assert.ok(!keychain.asked().some((line) => line.includes(KEY)), "raw key never passed in command line args");

  let readyEvent = false;
  for (let tries = 0; tries < 50; tries++) {
    readyEvent = sse.heard().slice(beforeCount).some((ev) => ev.type === "agent" && ev.data?.id === "gateway" && ev.data?.status === "ready");
    if (readyEvent) break;
    await sleep(20);
  }
  assert.ok(readyEvent, "SSE agent ready event emitted");

  const list = await s.get("/api/agents/gateway/models");
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.models.map((m) => m.id), MODELS);
});

test("selecting a model and chatting sends Bearer key and chosen model, streaming the answer", async () => {
  const picked = await s.post("/api/agents/gateway/model", { model: "moonshotai/kimi-k3.1-pro" });
  assert.equal(picked.status, 200);
  assert.equal(picked.body.model, "moonshotai/kimi-k3.1-pro");

  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Ping Gateway", to: ["gateway"] });
  const reply = await s.answerFrom(room, "gateway");
  assert.equal(reply.text, "Ready from Gateway.");
  assert.equal(reply.model, "moonshotai/kimi-k3.1-pro");

  const sent = modelServer.requests.at(-1);
  assert.equal(sent.auth, `Bearer ${KEY}`);
  assert.equal(sent.body.model, "moonshotai/kimi-k3.1-pro");
});

test("forget-key removes the Keychain entry and returns status to sign-in", async () => {
  const res = await s.post("/api/agents/gateway/forget-key", {});
  assert.equal(res.status, 200);
  assert.equal(res.body.status, "sign-in");
  assert.equal(res.body.hasKey, false);
  assert.equal(keychain.get("abracadabra.gateway"), "");
});

test("configured models allowlist filters live /v1/models, gives clean names, and sends raw IDs on chat", async () => {
  const curatedKeychain = fakeKeychain();
  curatedKeychain.set(KEY, "abracadabra.gateway");
  const curated = await startServer({
    agents: () => [
      {
        id: "curated",
        name: "Gateway",
        kind: "openai",
        baseUrl: modelServer.baseUrl,
        apiKeyItem: "abracadabra.gateway",
        model: "gateway/deepseek-v4.1-flash-1017-abliterated",
        models: [
          { id: "gateway/deepseek-v4.1-flash-1017-abliterated", name: "DeepSeek V4.1 Flash (Abliterated)" },
          { id: "amazon/ergo", name: "Amazon Ergo" },
        ],
      },
    ],
    env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: curatedKeychain.tool, GATEWAY_API_KEY: "" },
  });
  try {
    const listed = await curated.get("/api/agents/curated/models");
    assert.equal(listed.status, 200);
    assert.deepEqual(
      listed.body.models.map(({ id, name }) => ({ id, name })),
      [
        { id: "gateway/deepseek-v4.1-flash-1017-abliterated", name: "DeepSeek V4.1 Flash (Abliterated)" },
        { id: "amazon/ergo", name: "Amazon Ergo" },
      ],
    );

    const refused = await curated.post("/api/agents/curated/model", { model: "claude-opus-5.5" });
    assert.equal(refused.status, 400);

    const picked = await curated.post("/api/agents/curated/model", { model: "amazon/ergo" });
    assert.equal(picked.status, 200);
    assert.equal(picked.body.model, "amazon/ergo");
    assert.equal(picked.body.modelLabel, "Amazon Ergo");

    const room = await curated.newRoom();
    await curated.post(`/api/rooms/${room}/messages`, { text: "Check curated", to: ["curated"] });
    const reply = await curated.answerFrom(room, "curated");
    assert.equal(reply.text, "Ready from Gateway.");
    assert.equal(reply.model, "Amazon Ergo");
    assert.equal(modelServer.requests.at(-1).body.model, "amazon/ergo");

    // Stale per-chat pick that is no longer in the agent's allowlist falls back cleanly.
    const staleRoom = await curated.newRoom();
    await curated.post(`/api/rooms/${staleRoom}`, { picks: { curated: { model: "gateway/gated-model" } } });
    await curated.post(`/api/rooms/${staleRoom}/messages`, { text: "Check stale pick", to: ["curated"] });
    const staleReply = await curated.answerFrom(staleRoom, "curated");
    assert.equal(staleReply.text, "Ready from Gateway.");
    assert.equal(staleReply.model, "Amazon Ergo");
    assert.equal(modelServer.requests.at(-1).body.model, "amazon/ergo");
  } finally {
    await curated.stop();
  }
});

test("HTTP 403 on a gated model surfaces upstream error, keeps key ready, and switching models works", async () => {
  const gatedKeychain = fakeKeychain();
  gatedKeychain.set(KEY, "abracadabra.gateway");
  const gated = await startServer({
    agents: () => [
      {
        id: "gated",
        name: "Gateway",
        kind: "openai",
        baseUrl: modelServer.baseUrl,
        apiKeyItem: "abracadabra.gateway",
        model: "gateway/gated-model",
      },
    ],
    env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: gatedKeychain.tool, GATEWAY_API_KEY: "" },
  });
  try {
    const room = await gated.newRoom();
    await gated.post(`/api/rooms/${room}/messages`, { text: "Try gated", to: ["gated"] });
    let note;
    for (let tries = 0; tries < 200; tries++) {
      const messages = (await gated.get(`/api/rooms/${room}/messages`)).body;
      note = messages.find((m) => m.kind === "note");
      if (note) break;
      await sleep(25);
    }
    assert.ok(note, "error note posted for 403");
    assert.ok(note.text.includes("Gateway answered 403: Model requires approved access."), note.text);
    assert.ok(!note.text.includes("needs an API key"), note.text);

    const after403 = (await gated.get("/api/state")).body.agents.find((a) => a.id === "gated");
    assert.equal(after403.status, "ready");
    assert.equal(after403.hasKey, true);
    assert.equal(gatedKeychain.get("abracadabra.gateway"), KEY);

    const switched = await gated.post("/api/agents/gated/model", { model: "amazon/ergo" });
    assert.equal(switched.status, 200);
    const room2 = await gated.newRoom();
    await gated.post(`/api/rooms/${room2}/messages`, { text: "Try allowed", to: ["gated"] });
    const reply = await gated.answerFrom(room2, "gated");
    assert.equal(reply.text, "Ready from Gateway.");
  } finally {
    await gated.stop();
  }
});
