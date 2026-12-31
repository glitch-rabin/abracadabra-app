// Keys for every agent: what an agent may read through an account the person connected with a key.
// The Keychain, the network and the clock run in memory; files live in a disposable profile.
// No real service is called and no real key is used.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createIntegrations, transport } from "../integrations/service.mjs";
import { accountApis, addressOf, examplesOf, planRequest } from "../integrations/agent-accounts.mjs";
import { googleProviders } from "../integrations/google.mjs";
import { directProviders } from "../integrations/direct.mjs";
import { githubProviders } from "../integrations/github.mjs";
import { workspaceProviders } from "../integrations/workspace.mjs";
import { creativeProviders } from "../integrations/creative.mjs";
import { extraProviders } from "../integrations/extra.mjs";
import { visibilityProviders } from "../integrations/visibility.mjs";

const token = "fixture-private-token-93629368";
const everyProvider = [...googleProviders, ...directProviders, ...githubProviders, ...workspaceProviders, ...creativeProviders, ...extraProviders, ...visibilityProviders];
const refused = (fn, words) => assert.throws(fn, (err) => err.safe === true && words.test(err.message), String(words));

test("every account that is connected with a key has one fixed address for agents", async () => {
  assert.deepEqual(everyProvider.map((provider) => provider.id).filter((id) => !accountApis[id]), []);
  const values = { token, region: "EU", projectId: "123", site: "example.com", propertyId: "123456789", siteUrl: "sc-domain:example.com" };
  for (const {id} of everyProvider) {
    const fields = id==="promptwatch" ? {...values,projectId:""} : values;
    assert.ok(addressOf(id,fields),id);
    refused(()=>planRequest(id,fields,{path:"/anything"}),/connected property|not open/);
    for (const example of examplesOf(id,fields)) {
      const plan = planRequest(id,fields,example,{ Authorization:"Bearer google-access" });
      assert.ok(plan.url.startsWith(addressOf(id,fields)+"/"),id);
      assert.ok(!plan.url.includes(token));
      await transport(async()=>Response.json({}))(plan.url,plan);
    }
  }
});

test("an agent names a path, never an address", () => {
  const ask = (path, more = {}) => planRequest("hubspot", { token }, { path, ...more });
  const plan = ask("/crm/v3/objects/contacts", { query: { limit: 2, properties: ["email", "firstname"], archived: false } });
  assert.equal(plan.url, "https://api.hubapi.com/crm/v3/objects/contacts?limit=2&properties=email&properties=firstname&archived=false");
  assert.equal(plan.method, "GET");
  assert.equal(plan.headers.Authorization, `Bearer ${token}`);
  assert.equal(plan.body, undefined);
  for (const bad of ["https://evil.example/x", "//evil.example/x", "/../x", "/a/../../b", "/a\\b", "/x?y=1", "/x#y", "x", "", "/%2e%2e/x", "/a/%2E%2E/b", "/x\ny", `/${"a".repeat(600)}`, 7, null]) {
    refused(() => ask(bad), /path/i);
  }
  refused(() => planRequest("no-such-service", { token }, { path: "/x" }), /no such connection/i);
  refused(() => ask("/crm/v3/objects/contacts", { query: { after: { nested: 1 } } }), /query/i);
  refused(() => ask("/crm/v3/objects/contacts", { query: "a=1" }), /query/i);
});

test("an address stays inside the account that was connected", () => {
  const posthog = planRequest("posthog", { region: "EU", projectId: "123", token }, { path: "/insights", query: { limit: 5 } });
  assert.equal(posthog.url, "https://eu.posthog.com/api/projects/123/insights?limit=5");
  assert.equal(planRequest("posthog", { region: "us", projectId: "9", token }, { path: "/insights" }).url, "https://us.posthog.com/api/projects/9/insights");
  refused(() => planRequest("posthog", { region: "moon", projectId: "9", token }, { path: "/insights" }), /reconnect/i);
  const report = planRequest("analytics", { propertyId: "properties/123456789" }, { path: "/properties/123456789:runReport", body: { metrics: [{ name: "sessions" }] } }, { Authorization: "Bearer google-access" });
  assert.equal(report.url, "https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport");
  assert.equal(report.method, "POST");
  assert.equal(report.headers.Authorization, "Bearer google-access");
  refused(() => planRequest("analytics", { propertyId: "123456789" }, { path: "/properties/555:runReport", body: {} }, { Authorization: "Bearer x" }), /connected property/i);
  refused(() => planRequest("plausible", { site: "example.com", token }, { path: "/v2/query", body: { site_id: "other.example", metrics: ["visitors"] } }), /connected site/i);
  assert.equal(planRequest("plausible", { site: "example.com", token }, { path: "/v2/query", body: { site_id: "example.com", metrics: ["visitors"], date_range: "7d" } }).method, "POST");
});

test("reading is open, changing is not", () => {
  const search = planRequest("hubspot", { token }, { path: "/crm/v3/objects/contacts/search", body: { limit: 1, filterGroups: [] } });
  assert.equal(search.method, "POST");
  assert.equal(search.headers["Content-Type"], "application/json");
  assert.equal(search.body, JSON.stringify({ limit: 1, filterGroups: [] }));
  refused(() => planRequest("hubspot", { token }, { path: "/crm/v3/objects/contacts", body: { properties: { email: "a@b.c" } } }), /not open/i);
  refused(() => planRequest("slack", { token }, { path: "/chat.postMessage", body: { channel: "C1", text: "hi" } }), /not open/i);
  refused(() => planRequest("firecrawl", { token }, { path: "/scrape", body: { url: "https://example.com" } }), /not open/i);
  refused(() => planRequest("hubspot", { token }, { path: "/crm/v3/objects/contacts/search", body: "limit=1" }), /body/i);
  refused(() => planRequest("hubspot", { token }, { path: "/crm/v3/objects/contacts/search", body: { query: "x".repeat(120_000) } }), /body/i);
  for (const [id,path] of [
    ["slack","/auth.revoke"], ["github","/user"], ["linear","/graphql"],
    ["plausible","/v1/stats/aggregate"], ["search-console","/sites"], ["analytics","/properties"],
    ["sheets","/spreadsheets/other"], ["drive","/files"], ["slides","/presentations/other"],
    ["promptwatch","/projects"], ["meta-ads","/me"], ["posthog","/query/"],
  ]) refused(()=>planRequest(id,{token,propertyId:"1",siteUrl:"https://example.com/"},{path}),/not open|connected property/);
  for (const query of ["query { issues { nodes { title } } }","mutation { change }","subscription { updates }"]) {
    refused(()=>planRequest("linear",{token},{path:"/graphql",body:{query}}),/not open/);
  }
  refused(()=>planRequest("posthog",{token,region:"US",projectId:"5"},{path:"/query/",body:{query:{kind:"HogQLQuery"}}}),/not open/);
  refused(()=>planRequest("hubspot",{token},{path:"/crm/v3/objects/contacts",query:{method:"whatever"}}),/not open/);
  refused(()=>planRequest("analytics",{propertyId:"1"},{path:"/properties/1:runReport",body:{property:"properties/2"}}),/not open/);
});

test("a URL-prefix site is encoded by the adapter and stays inside one property",()=>{
  const fields={siteUrl:"https://example.com/guide/"};
  const [ask]=examplesOf("search-console",fields);
  const auth={Authorization:"Bearer test-access"};
  assert.equal(planRequest("search-console",fields,ask,auth).url,
    "https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.com%2Fguide%2F/searchAnalytics/query");
  refused(()=>planRequest("search-console",{siteUrl:"https://other.example/"},ask,auth),/connected property/);
  refused(()=>planRequest("search-console",fields,{...ask,query:{siteUrl:"https://other.example/"}},auth),/not open/);
});

test("custom queries receive only the correct provider credentials",()=>{
  const notion=planRequest("notion",{token},examplesOf("notion")[0]);
  assert.match(notion.headers["Notion-Version"],/^\d{4}-\d\d-\d\d$/);
  assert.equal(notion.headers.Authorization,"Bearer "+token);
  const projectId="00000000-0000-0000-0000-000000000001";
  const [ask]=examplesOf("promptwatch");
  const headers=planRequest("promptwatch",{token,projectId},ask).headers;
  assert.deepEqual([headers["X-API-Key"],headers["X-Project-Id"]],[token,projectId]);
  refused(()=>planRequest("promptwatch",{token,projectId},{...ask,query:{...ask.query,projectId:"other"}}),/not open/);
  refused(()=>planRequest("hubspot",{token:"has space"},{path:"/crm/v3/objects/contacts"}),/reconnect/i);
  refused(()=>planRequest("analytics",{propertyId:"1"},examplesOf("analytics",{propertyId:"1"})[0]),/sign in/i);
});

// ---------------------------------------------------------------- the switch, and a read through the app

const hubspot = {
  id: "hubspot", name: "HubSpot",
  fields: [{ id: "token", type: "password", secret: true, label: "Private app token" }],
  async read(values, { request, to }) {
    await request("https://api.hubapi.com/crm/v3/objects/contacts/search", { method: "POST", headers: { Authorization: `Bearer ${values.token}` }, body: "{}" });
    return { label: "Portal 42", metrics: { contacts: "New contacts" }, days: [{ date: to, contacts: 1 }] };
  },
};
const posthog = {
  id: "posthog", name: "PostHog",
  fields: [{ id: "region", type: "text", label: "Cloud region" }, { id: "projectId", type: "text", label: "Project ID" }, { id: "token", type: "password", secret: true, label: "Personal API key" }],
  async read(values, { to }) { return { label: `Project ${values.projectId}`, metrics: { events: "Events" }, days: [{ date: to, events: 3 }] }; },
};

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-agent-accounts-"));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const keys = new Map();
  const requests = [];
  const vault = {
    async writeKey(name, value) { keys.set(name, value); return true; },
    async readKey(name) { return keys.get(name) || ""; },
    async removeKey(name) { keys.delete(name); },
  };
  const state = { time: Date.parse("2026-12-15T08:00:00Z"), respond: () => Response.json({ total: 2, results: [{ id: "1", properties: { email: "a@example.com" } }] }) };
  const fetcher = async (url, options) => { requests.push({ url: String(url), ...options }); return state.respond(url, options); };
  const service = createIntegrations({ home, providers: [hubspot, posthog], vault, fetcher, clock: () => state.time });
  const row = (project = "one", id = "hubspot") => service.list(project).find((provider) => provider.id === id);
  return { service, requests, state, row, home };
}

test("an account is closed to agents until the person opens it, and the key never leaves the app", async (t) => {
  const { service, requests, state, row } = fixture(t);
  assert.deepEqual(service.agentAccounts("one"), []);
  await service.act("one", { action: "connect", id: "hubspot", values: { token } });
  assert.equal(row().agents, false);
  assert.equal(row().agentApi, true);
  assert.deepEqual(service.agentAccounts("one"), [{ id: "hubspot", name: "HubSpot", open: false }]);
  await assert.rejects(service.agentRead("one", { connection: "hubspot", path: "/crm/v3/objects/contacts" }), (err) => err.safe && err.status === 403 && /Agents can read/.test(err.message) && /HubSpot/.test(err.message));
  const before = requests.length;

  await service.act("one", { action: "agent-access", id: "hubspot", values: { on: true }, bindingId: row().bindingId });
  assert.equal(row().agents, true);
  assert.equal(service.agentAccounts("one")[0].open, true);
  const got = await service.agentRead("one", { connection: "hubspot", path: "/crm/v3/objects/contacts", query: { limit: 2 } });
  assert.deepEqual(got, { connection: "hubspot", name: "HubSpot", method: "GET", address: "https://api.hubapi.com/crm/v3/objects/contacts?limit=2", cut: false, size: got.size, data: { total: 2, results: [{ id: "1", properties: { email: "a@example.com" } }] } });
  const sent = requests.at(-1);
  assert.equal(requests.length, before + 1);
  assert.equal(sent.url, "https://api.hubapi.com/crm/v3/objects/contacts?limit=2");
  assert.equal(sent.method, "GET");
  assert.equal(sent.headers.Authorization, `Bearer ${token}`);
  assert.ok(!JSON.stringify([got, service.agentAccounts("one"), service.list("one")]).includes(token), "nothing that goes back holds the key");

  // An answer that repeats the key is not passed on.
  state.respond = () => Response.json({ echo: `Bearer ${token}` });
  await assert.rejects(service.agentRead("one", { connection: "hubspot", path: "/crm/v3/objects/contacts" }), (err) => err.safe && /key itself/.test(err.message));
  // A refusal by the service comes back in plain words, with its number and nothing of its body.
  state.respond = () => new Response(JSON.stringify({ message: "secret detail" }), { status: 403 });
  await assert.rejects(service.agentRead("one", { connection: "hubspot", path: "/crm/v3/objects/contacts" }), (err) => err.safe && /HubSpot/.test(err.message) && /403/.test(err.message) && !/secret detail/.test(err.message));
  // A long answer is cut for the agent, and says so.
  state.respond = () => Response.json({ rows: "x".repeat(90_000) });
  const long = await service.agentRead("one", { connection: "hubspot", path: "/crm/v3/objects/contacts" });
  assert.equal(long.cut, true);
  assert.equal(long.data, undefined);
  assert.equal(long.text.length, 60_000);
  assert.ok(long.size > 90_000);
});

test("the switch belongs to one account in one project", async (t) => {
  const { service, row } = fixture(t);
  await service.act("one", { action: "connect", id: "hubspot", values: { token } });
  const first = row().bindingId;
  await service.act("one", { action: "agent-access", id: "hubspot", values: { on: true }, bindingId: first });
  // Another project has no such account, and cannot borrow this one.
  assert.deepEqual(service.agentAccounts("two"), []);
  await assert.rejects(service.agentRead("two", { connection: "hubspot", path: "/crm/v3/objects/contacts" }), (err) => err.safe && err.status === 404);
  await assert.rejects(service.agentRead("one", { connection: "posthog", path: "/x" }), (err) => err.safe && err.status === 404 && /not connected/.test(err.message));
  await assert.rejects(service.agentRead("one", { connection: "nope", path: "/x" }), (err) => err.safe && err.status === 404);
  await assert.rejects(service.agentRead("one", {}), (err) => err.safe);
  // A refresh keeps the switch: it is the same account.
  await service.act("one", { action: "refresh", id: "hubspot", bindingId: first });
  assert.equal(row().agents, true);
  // An account that is connected anew is closed again: it may be someone else's key.
  await service.act("one", { action: "connect", id: "hubspot", values: { token: `${token}-next` }, bindingId: first });
  assert.notEqual(row().bindingId, first);
  assert.equal(row().agents, false);
  // A sheet that still shows the old account cannot open the new one.
  await assert.rejects(service.act("one", { action: "agent-access", id: "hubspot", values: { on: true }, bindingId: first }), (err) => err.safe && err.status === 409);
  assert.equal(row().agents, false);
  // Only a plain yes opens it, and it can be closed again.
  await service.act("one", { action: "agent-access", id: "hubspot", values: { on: "true" }, bindingId: row().bindingId });
  assert.equal(row().agents, false);
  await service.act("one", { action: "agent-access", id: "hubspot", values: { on: true }, bindingId: row().bindingId });
  await service.act("one", { action: "agent-access", id: "hubspot", values: { on: false }, bindingId: row().bindingId });
  assert.equal(row().agents, false);
  await assert.rejects(service.act("two", { action: "agent-access", id: "hubspot", values: { on: true } }), (err) => err.safe && err.status === 409);
});

test("a connected account keeps to its own project in the address too", async (t) => {
  const { service, requests, row } = fixture(t);
  await service.act("one", { action: "connect", id: "posthog", values: { region: "EU", projectId: "123", token } });
  await service.act("one", { action: "agent-access", id: "posthog", values: { on: true }, bindingId: row("one", "posthog").bindingId });
  assert.equal(service.agentAccounts("one")[0].address, "https://eu.posthog.com/api/projects/123");
  await service.agentRead("one", { connection: "posthog", path: "/insights", query: {limit:3} });
  assert.equal(requests.at(-1).url, "https://eu.posthog.com/api/projects/123/insights?limit=3");
  assert.equal(requests.at(-1).method, "GET");
  await assert.rejects(service.agentRead("one", { connection: "posthog", path: "/feature_flags", body: { name: "x" } }), (err) => err.safe && /not open/i.test(err.message));
});
