import test from "node:test";
import assert from "node:assert/strict";
import { extraProviders } from "../integrations/extra.mjs";

const token = "fixture-key-never-return";
const fixtures = {
  arena: {
    url: "https://api.are.na/v3/me",
    reply: { type: "User", email: "private@example.com", name: "hidden", id: 123,
      counts: { channels: 7, followers: 0, following: 5, notifications: 42 } },
    expected: { label: "Are.na profile", details: [
      { title: "Channels owned", detail: "7" }, { title: "Followers", detail: "0" }, { title: "Following", detail: "5" },
    ] },
  },
  frameio: {
    url: "https://api.frame.io/v4/accounts?page_size=10&sort=display_name_asc",
    reply: { data: [
      { display_name: " Studio\nTeam ", id: "private", roles: ["admin", "member"], adobe_id: "hidden" },
      { display_name: "External", image: "https://example.com/private" },
    ], links: { next: "https://example.com/skip" } },
    expected: { label: "Frame.io accounts", details: [
      { title: "Studio Team", detail: "admin, member" }, { title: "External", detail: "Frame.io account" },
    ] },
  },
  topaz: {
    url: "https://api.topazlabs.com/account/v1/credits/balance",
    headers: { "X-API-Key": token },
    reply: { available_credits: 0, reserved_credits: 3, total_credits: 3, api_key: token },
    expected: { label: "Topaz API balance", details: [
      { title: "Available credits", detail: "0" }, { title: "Reserved credits", detail: "3" }, { title: "Total credits", detail: "3" },
    ] },
  },
};

const providers = Object.fromEntries(extraProviders.map(p => [p.id, p]));
const read = (id, data) => providers[id].read({ token }, { request: async () => data });
const safe = e => e.safe === true && !e.message.includes(token);

test("each connector makes a single fixed authenticated GET and returns just its documented summary", async () => {
  assert.deepEqual(Object.keys(providers).sort(), Object.keys(fixtures).sort());
  for (const provider of extraProviders) {
    const { url, reply, headers, expected } = fixtures[provider.id];
    assert.match(provider.docs, /^https:\/\//);
    assert.equal(provider.fields.length, 1);
    assert.equal(provider.fields[0].secret, true);
    assert.equal(provider.fields[0].type, "password");
    const calls = [];
    const report = await provider.read({ token, url: "https://example.com/ignored" }, {
      request: async (...args) => { calls.push(args); return reply; },
    });
    assert.deepEqual(calls, [[url, { method: "GET", headers: headers ?? { Authorization: "Bearer " + token } }]]);
    assert.deepEqual(report, expected);
  }
});

test("supports empty accounts and optional credit fields and caps Frame.io at ten names", async () => {
  assert.deepEqual((await read("frameio", { data: [] })).details, []);
  const data = Array.from({ length: 12 }, (_, i) => ({ display_name: "Name " + i }));
  assert.equal((await read("frameio", { data })).details.length, 10);
  assert.deepEqual((await read("topaz", { available_credits: 9 })).details, [{ title: "Available credits", detail: "9" }]);
});

test("rejects incomplete data, invalid counts and reflected secrets without echoing upstream text", async () => {
  for (const [id, reply] of [
    ["arena", { type: "User", counts: { channels: -1, following: 2, followers: 2 } }],
    ["arena", { type: "User", counts: { followers: 2 } }],
    ["frameio", { data: [{ id: "hidden" }] }],
    ["frameio", { data: [{ display_name: token }] }],
    ["topaz", { available_credits: null }],
    ["topaz", { available_credits: 9, reserved_credits: -1 }],
  ]) await assert.rejects(read(id, reply), safe);
});

test("invalid tokens never reach the network and provider errors remain safe", async () => {
  for (const provider of extraProviders) {
    let calls = 0;
    const request = async () => { calls++; };
    for (const input of ["", "Bearer " + token, token + "\r\nX-Test: 1", "x".repeat(8193)])
      await assert.rejects(provider.read({ token: input }, { request }), safe);
    assert.equal(calls, 0);
    await assert.rejects(read(provider.id, { error: token }), safe);
    for (const status of [401, 403, 429, 500]) {
      const reject = async () => { throw Object.assign(new Error(token), { status }); };
      await assert.rejects(provider.read({ token }, { request: reject }), safe);
    }
  }
});
