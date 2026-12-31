// A fake provider and Keychain with a real, temporary loopback redirect.
// Only the callback URL on 127.0.0.1 is ever fetched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { generateKeyPairSync } from "node:crypto";
import { createIntegrations } from "../integrations/service.mjs";
import { googleProviders, googleScopes } from "../integrations/google.mjs";

const id = "search-console", siteUrl = "sc-domain:example.org";
const installed = { client_id: "1234-example.apps.googleusercontent.com", client_secret: "fixture-secret" };
const client = JSON.stringify({ installed });
const tokenUrl = "https://oauth2.googleapis.com/token";
const siteList = "https://www.googleapis.com/webmasters/v3/sites";

function fixture(t, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-google-signin-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const keys = new Map(), calls = [], browser = [];
  const state = { now: Date.parse("2026-12-14T11:00:00Z"), clicks: 34 };
  const vault = {
    async readKey(key) { return keys.get(key); },
    async writeKey(key, value) { keys.set(key, value); return true; },
    async removeKey(key) { keys.delete(key); },
  };
  async function fetcher(address, options) {
    const url = String(address);
    calls.push({ url, ...options });
    if (url === tokenUrl) {
      const form = new URLSearchParams(options.body);
      if (form.has("assertion")) return Response.json({ access_token: "fixture-service-account" });
      if (form.has("refresh_token")) {
        if (state.revoked) return Response.json({ error: "fixture-denied" }, { status: 400 });
        return Response.json({ access_token: "fixture-renewed", scope: googleScopes[id] });
      }
      return Response.json({
        access_token: "fixture-access", refresh_token: "fixture-refresh",
        scope: browser.at(-1).searchParams.get("scope"), token_type: "Bearer",
      });
    }
    if (url === siteList && state.discoveryError)
      return Response.json({ error: "fixture-private" }, { status: state.discoveryError });
    if (url === siteList) return Response.json({
      siteEntry: [{ siteUrl, permissionLevel: "siteOwner" }, { siteUrl: "sc-domain:hidden.org", permissionLevel: "siteUnverifiedUser" }],
    });
    if (url === siteList + "/" + encodeURIComponent(siteUrl) + "/searchAnalytics/query") {
      if (state.blocked) return Response.json({ error: "fixture-blocked" }, { status: 403 });
      if (state.wait) { state.started.resolve(); await state.wait.promise; }
      const { dimensions, endDate } = JSON.parse(options.body);
      return Response.json({ rows: [{ keys: [dimensions[0] === "date" ? endDate : "growth"], clicks: state.clicks, impressions: 120 }] });
    }
    if (url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/abc_123456?"))
      return Response.json({ properties: { title: "Launch" }, sheets: [{ properties: { title: "Plans" } }] });
    throw new Error("Unexpected fixture request");
  }
  const create = () => createIntegrations({
    home, providers: googleProviders, env, vault, fetcher, clock: () => state.now, googleOpen: url => browser.push(new URL(url)),
  });
  const service = create();
  function act(action, values = {}, project = "one", tool = id) {
    return service.act(project, { action, id: tool, values });
  }
  const row = (project = "one", tool = id) => service.list(project).find(p => p.id === tool);
  async function callback() {
    const params = browser.at(-1).searchParams;
    const url = new URL(params.get("redirect_uri"));
    assert.equal(url.hostname, "127.0.0.1");
    url.search = new URLSearchParams({ state: params.get("state"), code: "fixture-code" });
    assert.equal((await fetch(url)).status, 200);
  }
  async function choose(values = { client }) {
    const ticket = await act("oauth-start", values);
    await callback();
    await act("oauth-check", ticket);
    return { ...ticket, siteUrl };
  }
  function verifyPrivate(...values) {
    const dir = path.join(home, "connections");
    const records = fs.existsSync(dir) ? fs.readdirSync(dir).map(name => fs.readFileSync(path.join(dir, name), "utf8")) : [];
    const combined = JSON.stringify([...values, ...records, ...keys.values(), service.list("one"), service.list("two")]);
    assert.doesNotMatch(combined, /fixture-|1234-example|hidden\.org|BEGIN PRIVATE KEY/);
    for (const key of keys.values()) {
      assert.match(key, /^[0-9a-f]{64}$/);
      assert.ok(records.every(record => !record.includes(key)));
    }
  }
  return { state, calls, browser, keys, create, row, act, callback, choose, verifyPrivate };
}

test("One desktop client works across projects, while consent and selected property stay local to one project", async t => {
  const { act, calls, row, browser, callback, keys, verifyPrivate } = fixture(t);
  assert.equal(row().oauth.configured, false);
  await assert.rejects(act("oauth-start"), { safe: true });
  await assert.rejects(act("oauth-start", { client: JSON.stringify({ web: installed }) }), { safe: true });
  assert.equal(browser.length, 0);
  const ticket = await act("oauth-start", { client });
  assert.deepEqual(Object.keys(ticket), ["session", "expiresInMs"]);
  assert.equal(ticket.expiresInMs, 300_000);
  assert.equal(row("two", "sheets").oauth.configured, true);
  assert.equal(row().connected, false);
  assert.equal(keys.size, 1);
  assert.deepEqual(await act("oauth-check", ticket), { state: "waiting" });
  await assert.rejects(act("oauth-connect", { ...ticket, siteUrl }), { safe: true });
  await callback();
  assert.equal(calls.length, 1);
  await assert.rejects(act("oauth-check", ticket, "two"), { safe: true });
  await assert.rejects(act("oauth-check", ticket, "one", "analytics"), { safe: true });
  const check = await act("oauth-check", ticket);
  assert.equal(check.state, "ready");
  assert.deepEqual(check.choices.map(c => c.value), [siteUrl]);
  assert.deepEqual(Object.keys(check.choices[0]).sort(), ["label", "value"]);
  assert.deepEqual(await act("oauth-check", ticket), check);
  assert.equal(calls.filter(call => call.url === siteList).length, 1);
  assert.equal(calls.at(-1).headers.Authorization, "Bearer fixture-access");
  await assert.rejects(act("oauth-connect", { ...ticket, siteUrl }, "two"), { safe: true });
  await assert.rejects(act("oauth-connect", { ...ticket, siteUrl: "sc-domain:hidden.org" }), { safe: true });
  assert.equal(calls.length, 2);
  const result = await act("oauth-connect", { ...ticket, siteUrl, accessToken: "fixture-injected" });
  assert.deepEqual(result, { ok: true });
  assert.equal(row().connected, true);
  assert.equal(row().authMethod, "oauth");
  assert.deepEqual(row().values, { siteUrl });
  assert.equal(row().report.days[0].clicks, 34);
  assert.equal(row("two").connected, false);
  assert.equal(keys.size, 2);
  assert.equal(calls.at(-1).headers.Authorization, "Bearer fixture-access");
  await assert.rejects(act("oauth-connect", { ...ticket, siteUrl }), { safe: true });
  verifyPrivate(ticket, check, result);
});

test("Retry listing Google properties after consent without opening another browser or saving a failed connection", async t => {
  const { act, calls, row, browser, callback, state } = fixture(t);
  const ticket = await act("oauth-start", { client });
  await callback();
  for (const [provider, status] of [[403, 403], [429, 429], [500, 503]]) {
    state.discoveryError = provider;
    await assert.rejects(act("oauth-check", ticket), e => e.safe && e.status === status && !/fixture/.test(e.message));
    assert.equal(row().connected, false);
  }
  state.discoveryError = 0;
  const ready = await act("oauth-check", ticket);
  assert.deepEqual(ready, { state: "ready", choices: [{ value: siteUrl, label: "example.org · Domain" }] });
  await act("oauth-connect", { session: ticket.session, siteUrl, deferReport: true });
  assert.equal(row().connected, true);
  assert.equal(browser.length, 1);
  assert.equal(calls.filter(call => call.url === tokenUrl).length, 1);
});

test("A verified OAuth property can connect without a report and choose a period after restart",async t=>{
  const {act,choose,row,state,create,calls,verifyPrivate}=fixture(t);
  const ticket=await choose();
  state.blocked=true;
  const n=calls.length;
  await act("oauth-connect",{...ticket,deferReport:true});
  assert.equal(calls.length,n);
  assert.equal(row().connected,true);
  assert.equal(row().syncedAt,null);
  assert.equal(row().report,undefined);
  const service=create();
  const config={dataset:"daily",from:"2026-02-11",to:"2026-02-17",view:"table"};
  const build=()=>service.act("one",{action:"build-report",id,values:{config}});
  await assert.rejects(build(),{safe:true});
  assert.ok(row().problem);
  assert.equal(row().connected,true);
  state.blocked=false;
  await build();
  assert.deepEqual(row().config,config);
  assert.equal(row().report.days[0].date,config.to);
  assert.equal(row().problem,"");
  const prev=row().report;
  await assert.rejects(act("build-report",{config:{days:500}}),{safe:true});
  assert.deepEqual(row().report,prev);
  verifyPrivate();
});

test("Refresh after restart uses the sealed grant and preserves the last report if Google revokes access", async t => {
  const { act, choose, create, row, state, calls, keys, verifyPrivate } = fixture(t);
  await act("oauth-connect", await choose());
  const second = create();
  state.now += 86400000;
  state.clicks = 55;
  const refresh = () => second.act("one", { action: "refresh", id, values: { refreshToken: "fixture-injected", siteUrl: "x" } });
  await refresh();
  const renew = calls.findLast(call => call.url === tokenUrl);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(renew.body)), {
    grant_type: "refresh_token", refresh_token: "fixture-refresh", client_id: installed.client_id, client_secret: installed.client_secret,
  });
  assert.equal(calls.at(-1).headers.Authorization, "Bearer fixture-renewed");
  const before = row();
  assert.equal(before.report.days[0].clicks, 55);
  state.revoked = true;
  await assert.rejects(refresh(), err => err.safe && !err.message.includes("fixture"));
  assert.deepEqual(row().report, before.report);
  assert.equal(row().syncedAt, before.syncedAt);
  assert.ok(row().problem);
  assert.equal(keys.size, 2);
  verifyPrivate();
});

test("Only a verified report may replace a connection. Removal invalidates pending grants and keeps the desktop client", async t => {
  const { act, choose, row, state, keys, calls, verifyPrivate } = fixture(t);
  const choice = await choose();
  state.blocked = true;
  await assert.rejects(act("oauth-connect", choice), { safe: true });
  assert.equal(row().connected, false);
  assert.equal(keys.size, 1);
  state.blocked = false;
  await act("oauth-connect", choice);
  const original = row(), saved = [...keys];
  const replacement = await choose({});
  state.blocked = true;
  await assert.rejects(act("oauth-connect", replacement), { safe: true });
  assert.deepEqual(row(), original);
  assert.deepEqual([...keys], saved);
  const count = calls.length;
  await act("disconnect");
  assert.equal(keys.size, 1);
  assert.equal(row().oauth.configured, true);
  assert.equal(row().connected, false);
  assert.equal(row().report, undefined);
  await assert.rejects(act("oauth-connect", replacement), { safe: true });
  await assert.rejects(act("refresh"), { safe: true });
  assert.equal(calls.length, count);
  verifyPrivate();
});

test("Cancellation during a first report prevents a late save", async t => {
  const { act, choose, state, row, keys } = fixture(t);
  const choice = await choose();
  state.started = Promise.withResolvers();
  state.wait = Promise.withResolvers();
  const connecting = act("oauth-connect", choice);
  await state.started.promise;
  await act("oauth-cancel", { session: choice.session });
  state.wait.resolve();
  await assert.rejects(connecting, { safe: true });
  await assert.rejects(act("oauth-check", choice), { safe: true });
  assert.equal(row().connected, false);
  assert.equal(keys.size, 1);
});

test("A shared desktop client can authorize Sheets separately and discard URL extras", async t => {
  const { act, choose, row, browser, callback, calls, verifyPrivate } = fixture(t);
  await act("oauth-connect", await choose());
  const sheets = (action, values) => act(action, values, "two", "sheets");
  const ticket = await sheets("oauth-start");
  assert.equal(browser.at(-1).searchParams.get("scope"), googleScopes.sheets);
  await callback();
  assert.deepEqual(await sheets("oauth-check", ticket), { state: "ready", choices: [] });
  await sheets("oauth-connect", { ...ticket, spreadsheetId: "https://docs.google.com/spreadsheets/d/abc_123456/edit?key=fixture-sensitive#gid=17" });
  const sheet = row("two", "sheets");
  assert.deepEqual(sheet.values, { spreadsheetId: "abc_123456" });
  assert.equal(sheet.report.label, "Launch");
  assert.doesNotMatch(calls.at(-1).url, /fixture-sensitive/);
  await act("disconnect");
  assert.equal(row("two", "sheets").connected, true);
  verifyPrivate();
});

test("Managed client skips local setup and ignores imported overrides", async t => {
  const { act, choose, row, keys, verifyPrivate } = fixture(t, {
    ABRACADABRA_GOOGLE_CLIENT_ID: installed.client_id, ABRACADABRA_GOOGLE_CLIENT_SECRET: installed.client_secret,
  });
  assert.equal(row().oauth.configured, true);
  assert.equal(row().oauth.managed, true);
  await act("oauth-connect", await choose({ client: "broken" }));
  assert.equal(keys.size, 1);
  verifyPrivate();
  await act("disconnect");
  assert.equal(keys.size, 0);
});

test("Legacy service account access still works with OAuth available", async t => {
  const { act, row, calls, verifyPrivate } = fixture(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const credentials = JSON.stringify({
    type: "service_account", client_email: "daily@test.iam.gserviceaccount.com",
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
  });
  await act("connect", { siteUrl, credentials });
  assert.equal(row().authMethod, "service-account");
  await act("refresh");
  assert.equal(calls.at(-1).headers.Authorization, "Bearer fixture-service-account");
  verifyPrivate();
});
