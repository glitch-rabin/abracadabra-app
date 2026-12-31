import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createGoogleOAuth, parseDesktopClient } from "../integrations/google-oauth.mjs";
import { googleScopes } from "../integrations/google.mjs";

const client = { clientId: "12345-example.apps.googleusercontent.com", clientSecret: "fixture-secret" };
const scope = googleScopes["search-console"];
const target = { project: "project-one", id: "search-console" };
const options = { ...target, client, scope };
const pair = { access_token: "fixture-access", refresh_token: "1//fixture-refresh", token_type: "Bearer", expires_in: 3600, scope };

async function fixture(t, tokenRequest = () => pair) {
  let time = 0;
  const calls = [], urls = [];
  const flow = createGoogleOAuth({
    clock: () => time,
    open: url => urls.push(new URL(url)),
    requestFactory: () => async (url, { method, headers, body }) => {
      calls.push({ url, method, headers, form: Object.fromEntries(new URLSearchParams(body)) });
      return tokenRequest();
    },
  });
  t.after(() => flow.cancel(target));
  const handle = await flow.begin(options);
  const params = urls[0].searchParams;
  const ref = { ...target, ...handle };
  function callback(query = { code: "4/fixture_code" }, opts = {}) {
    const url = new URL(params.get("redirect_uri"));
    url.search = new URLSearchParams({ state: params.get("state"), ...query });
    return fetch(url, opts);
  }
  return { flow, handle, ref, params, calls, callback, urls, advance: ms => time += ms };
}

test("Desktop configuration is data only and rejects web clients and service accounts", () => {
  const installed = { client_id: client.clientId, client_secret: client.clientSecret, token_uri: "https://ignored.invalid" };
  assert.deepEqual(parseDesktopClient(JSON.stringify({ installed })), client);
  assert.equal(parseDesktopClient(JSON.stringify({ installed: { client_id: client.clientId } })).clientSecret, "");
  for (const file of [{ web: installed }, { type: "service_account" }, null, { installed: { client_id: "bad" } },
    { installed: { ...installed, client_secret: "\n" } }, { installed: { client_id: client.clientId + ".invalid" } }]) {
    assert.throws(() => parseDesktopClient(JSON.stringify(file)), err => err.safe && !err.message.includes(client.clientSecret));
  }
  assert.throws(() => parseDesktopClient("x".repeat(20000)), /Desktop/);
});

test("Browser → ephemeral loopback → Google exchange uses an independent state and PKCE proof", async t => {
  const { flow, ref, calls, urls, handle, params, callback } = await fixture(t);
  assert.deepEqual(Object.keys(handle), ["session", "expiresInMs"]);
  assert.equal(handle.expiresInMs, 300_000);
  assert.equal(urls[0].origin + urls[0].pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(params.get("scope"), scope);
  assert.equal(params.get("access_type"), "offline");
  assert.match(params.get("prompt"), /consent/);
  assert.equal(params.get("client_id"), client.clientId);
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.match(params.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.match(params.get("state"), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(handle.session, params.get("state"));
  assert.doesNotMatch(urls[0].href, /fixture-secret|code_verifier|project-one/);
  assert.deepEqual(flow.poll(ref), { state: "waiting" });
  for (const invalid of [{ project: "other" }, { id: "analytics" }, { session: params.get("state") }]) {
    assert.throws(() => flow.poll({ ...ref, ...invalid }), /expired/);
    flow.cancel({ ...ref, ...invalid });
  }
  assert.equal((await callback({ state: "unknown", code: "123" })).status, 400);
  assert.equal((await callback({ iss: "https://ignored.invalid", code: "123" })).status, 400);
  assert.equal((await callback(undefined, { method: "POST" })).status, 400);
  assert.equal(calls.length, 0);
  const response = await callback();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.doesNotMatch(await response.text(), /fixture|project-one|googleusercontent/);
  const [{ form, method, url, headers }] = calls;
  assert.equal(method, "POST");
  assert.equal(headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(url, "https://oauth2.googleapis.com/token");
  assert.equal(form.grant_type, "authorization_code");
  assert.equal(form.code, "4/fixture_code");
  assert.equal(form.redirect_uri, params.get("redirect_uri"));
  assert.equal(form.client_id, client.clientId);
  assert.equal(form.client_secret, client.clientSecret);
  assert.equal(createHash("sha256").update(form.code_verifier).digest("base64url"), params.get("code_challenge"));
  const grant = { state: "ready", accessToken: pair.access_token, refreshToken: pair.refresh_token, client };
  assert.deepEqual(flow.poll(ref), grant);
  assert.deepEqual(flow.poll(ref), grant);
  await assert.rejects(callback()); // Listener consumed and closed.
  assert.equal(calls.length, 1);
  flow.cancel(ref);
  assert.throws(() => flow.poll(ref), /expired/);
  assert.equal(await flow.refresh(grant), pair.access_token);
  assert.deepEqual(calls[1].form, {
    grant_type: "refresh_token", refresh_token: pair.refresh_token, client_id: client.clientId, client_secret: client.clientSecret,
  });
});

test("Denial stays local and no authorization response can leak into errors or HTML", async t => {
  const { callback, flow, ref, calls } = await fixture(t);
  const response = await callback({ error: "access_denied", error_description: "fixture-sensitive", code: "4/fixture_code" });
  assert.equal(response.status, 400);
  assert.doesNotMatch(await response.text(), /fixture/);
  assert.equal(calls.length, 0);
  assert.throws(() => flow.poll(ref), err => err.safe && /wasn’t completed/.test(err.message) && !/fixture/.test(err.message));
  assert.throws(() => flow.poll(ref), /expired/);
});

test("Declined, incomplete, wrong-scope and invalid token responses fail closed", async t => {
  for (const provider of [
    () => { throw Object.assign(new Error("fixture-provider"), { status: 400 }); },
    () => ({ ...pair, refresh_token: "" }),
    () => ({ ...pair, scope: googleScopes.analytics }),
    () => ({ ...pair, access_token: "fixture\ninvalid" }),
    () => ({ ...pair, expires_in: 0 }),
  ]) {
    const { callback, flow, ref } = await fixture(t, provider);
    const response = await callback();
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /fixture/);
    assert.throws(() => flow.poll(ref), err => err.safe && !err.message.includes("fixture"));
    flow.cancel(ref);
  }
});

test("A cancelled token exchange cannot reappear after a user restarts the same sign-in", async t => {
  const started = Promise.withResolvers(), pending = Promise.withResolvers();
  const { flow, ref, callback, urls } = await fixture(t, () => { started.resolve(); return pending.promise; });
  const late = callback();
  await started.promise;
  const replacement = await flow.begin(options);
  assert.notEqual(urls[0].searchParams.get("state"), urls[1].searchParams.get("state"));
  pending.resolve(pair);
  assert.equal((await late).status, 400);
  assert.throws(() => flow.poll(ref), /expired/);
  assert.deepEqual(flow.poll({ ...target, ...replacement }), { state: "waiting" });
  flow.cancel(target);
  assert.throws(() => flow.poll({ ...target, ...replacement }), /expired/);
});

test("Time spent launching the browser counts toward the picker's deadline", async t => {
  let time = 0;
  const flow = createGoogleOAuth({ clock: () => time, open: () => { time += 12_000; } });
  t.after(() => flow.cancel(target));
  const handle = await flow.begin(options);
  assert.equal(handle.expiresInMs, 288_000);
  time += handle.expiresInMs;
  assert.throws(() => flow.poll({ ...target, ...handle }), /expired/);
});

test("Pending and completed sessions both expire after five minutes", async t => {
  const pending = await fixture(t);
  pending.advance(300000);
  assert.equal((await pending.callback()).status, 400);
  assert.equal(pending.calls.length, 0);
  assert.throws(() => pending.flow.poll(pending.ref), /expired/);
  const ready = await fixture(t);
  assert.equal((await ready.callback()).status, 200);
  ready.advance(300000);
  assert.throws(() => ready.flow.poll(ready.ref), /expired/);
});

test("Only the chosen connector’s scope can launch and browser failures are sanitized", async () => {
  let redirect;
  const flow = createGoogleOAuth({ open(url) {
    redirect = new URL(url).searchParams.get("redirect_uri");
    throw new Error("fixture-sensitive");
  } });
  await assert.rejects(flow.begin({ ...options, scope: googleScopes.analytics }), /read access/);
  assert.equal(redirect, undefined);
  await assert.rejects(flow.begin(options), err => err.safe && !err.message.includes("fixture"));
  await assert.rejects(fetch(redirect));
});
