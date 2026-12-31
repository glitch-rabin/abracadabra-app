import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { googleProviders } from "../integrations/google.mjs";

const [analytics, search] = googleProviders;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const from = "2026-10-01", to = "2026-10-28";
const client_email = "daily@fixture.iam.gserviceaccount.com";
const credentials = JSON.stringify({
  type: "service_account", client_email, private_key_id: "b".repeat(40),
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  token_uri: "https://irrelevant.invalid/",
});
const ga4 = { propertyId: "12345", credentials };
const gsc = { siteUrl: "sc-domain:example.com", credentials };

function connection() {
  const calls = [];
  const token = "fixture-token";
  async function request(url, options) {
    const { method, headers, body } = options;
    calls.push({ url, method, headers, body });
    if (calls.length === 1) return { access_token: token };
    const payload = JSON.parse(body);
    if (payload.dimensions[0] === "date") return {
      rows: [
        { keys: ["2026-10-26"], clicks: 2, impressions: 5 },
        { keys: ["2026-10-24"], clicks: 0, impressions: 9 },
      ],
      metadata: { first_incomplete_date: "2026-10-26" },
    };
    if (payload.dimensions[0] === "query") return {
      rows: [{ keys: ["ad review"], clicks: 2, impressions: 5 }, { keys: ["a@example.com"], clicks: 0, impressions: 1 }],
    };
    if (payload.dimensions[0].name === "date") return {
      rows: [{
        dimensionValues: [{ value: "20261002" }],
        metricValues: [{ value: "52" }, { value: "90" }, { value: "7.5" }],
      }], rowCount: 1,
    };
    return { rows: [{ dimensionValues: [{ value: "/guide?private=1" }], metricValues: [{ value: "42" }] }] };
  }
  function check(scope) {
    assert.equal(calls.length, 3);
    assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
    assert.equal(calls[0].headers["Content-Type"], "application/x-www-form-urlencoded");
    const params = new URLSearchParams(calls[0].body);
    assert.equal(params.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [header, payload, signature] = params.get("assertion").split(".");
    const decode = part => JSON.parse(Buffer.from(part, "base64url").toString());
    assert.equal(decode(header).alg, "RS256");
    const claims = decode(payload);
    assert.equal(claims.scope, "https://www.googleapis.com/auth/" + scope);
    assert.equal(claims.iss, client_email);
    assert.equal(claims.aud, calls[0].url);
    assert.equal(claims.sub, undefined);
    assert.equal(claims.exp - claims.iat, 600);
    assert.ok(verify("RSA-SHA256", Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url")));
    for (const call of calls) {
      assert.equal(call.method, "POST");
      assert.ok(!call.body.includes("PRIVATE KEY"));
      if (call !== calls[0]) {
        assert.equal(call.headers.Authorization, "Bearer " + token);
        assert.equal(call.url, calls[1].url);
      }
    }
  }
  return { request, calls, check, from, to };
}

test("GA4 sends a signed read-only request, preserves fractional key events and strips landing page query strings", async () => {
  const setup = connection();
  const result = await analytics.read(ga4, setup);
  setup.check("analytics.readonly");
  assert.equal(setup.calls[1].url, "https://analyticsdata.googleapis.com/v1beta/properties/12345:runReport");
  const payload = JSON.parse(setup.calls[1].body);
  assert.deepEqual(payload.dateRanges, [{ startDate: from, endDate: to }]);
  assert.deepEqual(payload.metrics.map(x=>x.name), ["sessions", "screenPageViews", "keyEvents"]);
  assert.deepEqual(result.days, [{ date: "2026-10-02", sessions: 52, views: 90, keyEvents: 7.5 }]);
  assert.deepEqual(result.details, [{ title: "/guide", detail: "42 sessions" }]);
  assert.doesNotMatch(JSON.stringify(result), /fixture|PRIVATE KEY|private=1/);
});

test("Search Console uses exact domain or URL prefix properties, keeps sparse dates and flags preliminary data", async () => {
  for (const siteUrl of ["sc-domain:example.com", "https://example.com/site/"]) {
    const setup = connection();
    const result = await search.read({ siteUrl, credentials }, setup);
    setup.check("webmasters.readonly");
    assert.equal(setup.calls[1].url, "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(siteUrl) + "/searchAnalytics/query");
    assert.deepEqual(JSON.parse(setup.calls[1].body), {
      startDate: from, endDate: to, dimensions: ["date"], type: "web", dataState:"all", rowLimit:100,
    });
    assert.deepEqual(result.days, [
      { date: "2026-10-24", clicks: 0, impressions: 9 },
      { date: "2026-10-26", clicks: 2, impressions: 5 },
    ]);
    assert.equal(result.details[0].title, "Preliminary data");
    assert.equal(result.details[1].title, "ad review");
    assert.doesNotMatch(JSON.stringify(result), /fixture|@example/);
  }
});

test("invalid properties and keys never initiate authorization", async () => {
  for (const [provider, input] of [
    [analytics, { ...ga4, propertyId:"G-XXXX" }],
    [search, { ...gsc, siteUrl:"https://name:secret@example.com" }],
    [search, { ...gsc, siteUrl:"example.com" }],
    [analytics, { ...ga4, credentials:"not-json" }],
    [search, { ...gsc, credentials:JSON.stringify({ ...JSON.parse(credentials), private_key:"bad" }) }],
  ]) {
    const setup = connection();
    await assert.rejects(provider.read(input, setup), { safe:true });
    assert.equal(setup.calls.length, 0);
  }
});

test("auth, report and validation failures discard provider errors and secrets", async () => {
  for (const bad of [null, {error:"hidden"}, {}, {rows:[{ keys:["2026-10-30"], clicks:1, impressions:4 }]},
    {rows:[{ keys:["2026-10-26"], clicks:-1, impressions:2 }]}]) {
    const setup = connection();
    const request = async (url, opts) => {
      if (!bad) throw new Error("hidden");
      if (!setup.calls.length) return setup.request(url, opts);
      return bad;
    };
    await assert.rejects(search.read(gsc, {from, to, request}), err => err.safe && !/hidden|token|fixture|PRIVATE KEY/.test(err.message));
  }
});

test("empty data is valid, and no optional breakdown failure erases valid metrics", async () => {
  const setup = connection();
  const empty = await analytics.read(ga4, { from, to, request:(url, opts)=>setup.calls.length ? { dimensionHeaders:[{name:"date"}] } : setup.request(url,opts) });
  assert.deepEqual(empty.days, []);
  const second = connection();
  const result = await analytics.read(ga4, { from, to, request:(url, opts)=>{
    if (second.calls.length===2) throw new Error("hidden");
    return second.request(url,opts);
  }});
  assert.equal(result.days.length, 1);
  assert.deepEqual(result.details, []);
});

const [, , drive, sheets, slides] = googleProviders;
const resourceId = "Doc_Test-123456789";
function workspaceFixture(scope, responses) {
  const calls=[];
  const request=async (address, options)=>{
    const url=new URL(address);
    calls.push({url,options});
    if (calls.length===1) return {access_token:"test-only-access"};
    return responses[calls.length-2];
  };
  function verifyReads(){
    assert.equal(calls.length,responses.length+1);
    assert.equal(calls[0].url.href,"https://oauth2.googleapis.com/token");
    const body=new URLSearchParams(calls[0].options.body);
    const claims=JSON.parse(Buffer.from(body.get("assertion").split(".")[1],"base64url").toString());
    assert.equal(claims.scope,"https://www.googleapis.com/auth/"+scope);
    for (const {url,options} of calls.slice(1)) {
      assert.equal(options.method,"GET");
      assert.equal(options.body,undefined);
      assert.equal(options.headers.Authorization,"Bearer test-only-access");
      assert.ok(!url.href.includes("test-only-access"));
    }
  }
  return {request,calls,verifyReads};
}

test("Drive validates the selected folder before listing its non-trashed children, with metadata access only", async()=>{
  const folder={name:"Launch",mimeType:"application/vnd.google-apps.folder",trashed:false};
  const files=Array.from({length:11},(_,i)=>({name:"Asset "+i,mimeType:"application/vnd.google-apps.presentation",id:"private"}));
  const remote=workspaceFixture("drive.metadata.readonly",[folder,{files}]);
  const result=await drive.read({credentials,folderId:resourceId},remote);
  remote.verifyReads();
  const [folderURL,listURL]=remote.calls.slice(1).map(c=>c.url);
  assert.equal(folderURL.origin+folderURL.pathname,"https://www.googleapis.com/drive/v3/files/"+resourceId);
  assert.equal(listURL.origin+listURL.pathname,"https://www.googleapis.com/drive/v3/files");
  assert.equal(listURL.searchParams.get("q"),"'"+resourceId+"' in parents and trashed = false");
  assert.equal(listURL.searchParams.get("fields"),"files(name,mimeType),incompleteSearch");
  assert.equal(listURL.searchParams.get("includeItemsFromAllDrives"),"true");
  assert.equal(result.label,"Launch");
  assert.equal(result.details.length,10);
  assert.deepEqual(result.details[0],{title:"Asset 0",detail:"Google Slides"});
  assert.doesNotMatch(JSON.stringify(result),/private|test-only-access/);
  for(const invalid of [{...folder,trashed:true},{...folder,mimeType:"text/plain"}]) {
    const bad=workspaceFixture("drive.metadata.readonly",[invalid]);
    await assert.rejects(drive.read({credentials,folderId:resourceId},bad),{safe:true});
    bad.verifyReads();
  }
});

test("Sheets requests tab properties only, excludes grid data and handles hidden tabs",async()=>{
  const remote=workspaceFixture("spreadsheets.readonly",[{
    properties:{title:"Budget"},sheets:[{properties:{title:"Review",hidden:true},data:["private"]}],
  }]);
  const result=await sheets.read({credentials,spreadsheetId:resourceId},remote);
  remote.verifyReads();
  const url=remote.calls[1].url;
  assert.equal(url.origin+url.pathname,"https://sheets.googleapis.com/v4/spreadsheets/"+resourceId);
  assert.equal(url.searchParams.get("includeGridData"),"false");
  assert.equal(url.searchParams.get("fields"),"properties(title),sheets(properties(title,hidden))");
  assert.deepEqual(result,{label:"Budget",details:[{title:"Review",detail:"Tab 1 · Hidden"}]});
});

test("Slides requests no text or notes and summarizes skipped slides and empty pages",async()=>{
  const remote=workspaceFixture("presentations.readonly",[{
    title:"Creative brief",slides:[{objectId:"private"},{objectId:"slide",pageElements:[{objectId:"figure",text:"private"}],
      slideProperties:{isSkipped:true,notesPage:"private"}}],
  }]);
  const result=await slides.read({credentials,presentationId:resourceId},remote);
  remote.verifyReads();
  const url=remote.calls[1].url;
  assert.equal(url.origin+url.pathname,"https://slides.googleapis.com/v1/presentations/"+resourceId);
  assert.equal(url.searchParams.get("fields"),"title,slides(objectId,pageElements(objectId),slideProperties(isSkipped))");
  assert.deepEqual(result,{label:"Creative brief · 2 slides",details:[
    {title:"Slide 1",detail:"0 elements"},{title:"Slide 2",detail:"1 element · Skipped"},
  ]});
});

test("Workspace rejects malformed IDs before authorization and failed resource checks never connect",async()=>{
  for(const provider of [drive,sheets,slides]) {
    const remote=workspaceFixture("",[{}]);
    const key=provider.fields[0].id;
    await assert.rejects(provider.read({credentials,[key]:"../invalid?id=1"},remote),{safe:true});
    assert.equal(remote.calls.length,0);
    await assert.rejects(provider.read({credentials,[key]:resourceId},remote),{safe:true});
  }
});
