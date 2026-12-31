import test from "node:test";
import assert from "node:assert/strict";
import { googleChoices, googleProviders, googleScopes, normalizeGoogleResource } from "../integrations/google.mjs";

const accessToken = "fixture-token.123";
const resource = "AbC_deF-1234";
const links = {
  drive: "https://drive.google.com/drive/u/0/folders/" + resource + "?resourcekey=secretFixture",
  sheets: "https://docs.google.com/spreadsheets/d/" + resource + "/edit?usp=secretFixture#gid=1",
  slides: "https://docs.google.com/presentation/u/2/d/" + resource + "/edit#slide=id.secretFixture",
};

function fake(...responses) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url: new URL(url), ...options });
    const result = responses.shift();
    if (result instanceof Error) throw result;
    return result;
  };
  return { calls, request };
}

test("Search Console only offers verified, supported properties, preserving domain and URL-prefix distinctions", async () => {
  const remote = fake({ siteEntry: [
    { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
    { siteUrl: "https://example.com/guide/", permissionLevel: "siteFullUser" },
    { siteUrl: "https://example.com/", permissionLevel: "siteRestrictedUser" },
    { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
    { siteUrl: "sc-domain:unverified.example", permissionLevel: "siteUnverifiedUser" },
    { siteUrl: "sc-domain:unknown.example" },
    { siteUrl: "https://name:password@example.com/", permissionLevel: "siteOwner" },
    { siteUrl: "sc-creator-profile:tiktok.com/user/test", permissionLevel: "siteOwner", platformProperty: {} },
    null,
  ] });
  assert.deepEqual(await googleChoices("search-console", accessToken, remote.request), [
    { value: "sc-domain:example.com", label: "example.com · Domain" },
    { value: "https://example.com/", label: "https://example.com/" },
    { value: "https://example.com/guide/", label: "https://example.com/guide/" },
  ]);
  assert.equal(remote.calls.length, 1);
  assert.equal(remote.calls[0].method, "GET");
  assert.equal(remote.calls[0].url.href, "https://www.googleapis.com/webmasters/v3/sites");
  assert.equal(remote.calls[0].headers.Authorization, "Bearer " + accessToken);
});

test("GA4 follows encoded page tokens and returns one choice per valid numeric property", async () => {
  const nextPageToken = "x+/=&pageSize=19";
  const remote = fake({
    nextPageToken,
    accountSummaries: [{ displayName: "Alpha", propertySummaries: [
      { property: "properties/120", displayName: "UK\nstore", parent: "accounts/secretFixture" },
      { property: "properties/0" }, { property: "properties/19:runReport" }, {},
    ] }],
  }, { accountSummaries: [{}, { propertySummaries: [
    { property: "properties/120", displayName: "Duplicate" }, { property: "properties/23" },
  ] }] });
  assert.deepEqual(await googleChoices("analytics", accessToken, remote.request), [
    { value: "120", label: "Alpha / UK store · 120" },
    { value: "23", label: "Property 23" },
  ]);
  assert.equal(remote.calls.length, 2);
  for (const call of remote.calls) {
    assert.equal(call.method, "GET");
    assert.equal(call.headers.Authorization, "Bearer " + accessToken);
    assert.equal(call.url.origin + call.url.pathname, "https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    assert.deepEqual(call.url.searchParams.getAll("pageSize"), ["200"]);
  }
  assert.equal(remote.calls[0].url.searchParams.has("pageToken"), false);
  assert.equal(remote.calls[1].url.searchParams.get("pageToken"), nextPageToken);
});

test("Empty discovery is valid. Pagination cycles, malformed lists and access failures are sanitized", async () => {
  for (const id of ["analytics", "search-console"]) {
    assert.deepEqual(await googleChoices(id, accessToken, fake({}).request), []);
    for (const response of [[], { siteEntry: {}, accountSummaries: {} }, new Error("secretFixture"), { error: "secretFixture" }]) {
      await assert.rejects(googleChoices(id, accessToken, fake(response).request),
        err => err.safe && !/secretFixture|fixture-token/.test(err.message));
    }
    const remote = fake();
    await assert.rejects(googleChoices(id, "bad\nheader", remote.request), { safe: true });
    assert.equal(remote.calls.length, 0);
  }
  const repeated = { nextPageToken: "again", accountSummaries: [] };
  const remote = fake(repeated, repeated);
  await assert.rejects(googleChoices("analytics", accessToken, remote.request), { safe: true });
  assert.equal(remote.calls.length, 2);
});

test("Workspace accepts matching Google links or IDs and discards query parameters and fragments", async () => {
  for (const [id, link] of Object.entries(links)) {
    const remote = fake();
    assert.deepEqual(await googleChoices(id, accessToken, remote.request), []);
    assert.equal(remote.calls.length, 0);
    assert.equal(normalizeGoogleResource(id, " " + link + " "), resource);
    assert.equal(normalizeGoogleResource(id, resource), resource);
    for (const rejected of [
      link.replace(".google.com", ".google.com.invalid"), link.replace("https:", "http:"),
      link.replace("https://", "https://name:secret@"), link.replace(resource, resource + "%2Ftest"),
      id === "slides" ? links.sheets : links.slides, "http://localhost/", "../id", "short", null,
    ]) {
      assert.throws(() => normalizeGoogleResource(id, rejected), err => err.safe && !/secret|secretFixture/.test(err.message));
    }
  }
  assert.equal(normalizeGoogleResource("drive", "https://drive.google.com/drive/folders/" + resource), resource);
});

test("All five read-only adapters accept a server token and keep links and credentials out of requests and reports", async () => {
  const cases = {
    analytics: ["analytics.readonly", "123", { dimensionHeaders: [] }],
    "search-console": ["webmasters.readonly", "sc-domain:example.com", { responseAggregationType: "byProperty" }],
    drive: ["drive.metadata.readonly", links.drive, { name: "Launch", mimeType: "application/vnd.google-apps.folder" }, { files: [] }],
    sheets: ["spreadsheets.readonly", links.sheets, { properties: { title: "Budget" }, sheets: [{ properties: { title: "Jan" } }] }],
    slides: ["presentations.readonly", links.slides, { title: "Sales", slides: [] }],
  };
  assert.equal(googleProviders.length, 5);
  for (const provider of googleProviders) {
    const [scope, value, ...responses] = cases[provider.id];
    assert.equal(googleScopes[provider.id], "https://www.googleapis.com/auth/" + scope);
    const remote = fake(...responses);
    const input = { [provider.fields[0].id]: value };
    const context = { accessToken, request: remote.request, from: "2026-11-01", to: "2026-11-28" };
    const report = await provider.read(input, context);
    assert.doesNotMatch(JSON.stringify(report), /fixture-token|secretFixture/);
    assert.equal(remote.calls.length, responses.length);
    for (const call of remote.calls) {
      assert.equal(call.headers.Authorization, "Bearer " + accessToken);
      assert.doesNotMatch(call.url.href + (call.body || ""), /oauth2|fixture-token|secretFixture|docs\.google\.com|drive\.google\.com/);
      if (links[provider.id]) assert.ok(call.url.href.includes(resource));
    }
    await assert.rejects(provider.read(input, { ...context, accessToken: "bad\nheader" }), { safe: true });
    await assert.rejects(provider.read({ ...input, accessToken }, { ...context, accessToken: undefined }), { safe: true });
    assert.equal(remote.calls.length, responses.length);
  }
});
