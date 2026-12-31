// Service accounts need viewer access on each selected property. The credential
// JSON is data only. Neither the target hosts nor scopes come from that file.
import { createPrivateKey, sign } from "node:crypto";

const tokenURL = "https://oauth2.googleapis.com/token";
// Both the desktop sign-in and the service account use the same read-only scope.
export const googleScopes = Object.freeze({
  analytics: "https://www.googleapis.com/auth/analytics.readonly",
  "search-console": "https://www.googleapis.com/auth/webmasters.readonly",
  drive: "https://www.googleapis.com/auth/drive.metadata.readonly",
  sheets: "https://www.googleapis.com/auth/spreadsheets.readonly",
  slides: "https://www.googleapis.com/auth/presentations.readonly",
});
const credentialsField = {
  id: "credentials", type: "textarea", secret: true, label: "Service account JSON",
  placeholder: "Paste the complete JSON key from Google Cloud",
};

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { safe: true, status });
}

function assertion(source, scope) {
  const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
  try {
    if (typeof source !== "string" || source.length > 16384) throw new Error();
    const { type, client_email, private_key, private_key_id } = JSON.parse(source);
    if (type !== "service_account" || typeof client_email !== "string" ||
        !/^[a-z0-9._+-]+@[a-z0-9.-]+\.gserviceaccount\.com$/i.test(client_email) ||
        typeof private_key !== "string" || !private_key.startsWith("-----BEGIN PRIVATE KEY-----")) throw new Error();
    const key = createPrivateKey(private_key);
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength < 2048) throw new Error();
    const kid = typeof private_key_id === "string" && /^[a-f0-9]{40}$/i.test(private_key_id) ? private_key_id : undefined;
    const iat = Math.floor(Date.now() / 1000);
    const body = encode({ alg: "RS256", typ: "JWT", kid }) + "." +
      encode({ iss: client_email, scope, aud: tokenURL, iat, exp: iat + 600 });
    return body + "." + sign("RSA-SHA256", Buffer.from(body), key).toString("base64url");
  } catch {
    fail("Paste a valid Google Cloud service account JSON key, including its private key.");
  }
}

function bearer(token, message = "Sign in to Google again to continue.") {
  if (typeof token !== "string" || !/^[\w.~+\/=-]{1,8192}$/.test(token)) fail(message);
  return { Authorization: "Bearer " + token, "Content-Type": "application/json" };
}

// Only the connection service can supply an OAuth token. Never read one from a form.
export async function authorize(credentials, scope, request, accessToken) {
  if (accessToken !== undefined) return bearer(accessToken);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: assertion(credentials, scope),
  }).toString();
  const message = "Couldn’t sign in to Google. Check the service account key and this Mac’s clock.";
  let data;
  try {
    data = await request(tokenURL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  } catch { fail(message); }
  return bearer(data?.access_token, message);
}

const invalid = "Google returned an incomplete report. Try syncing again.";
async function report(request, url, headers, body, denied) {
  let data;
  try {
    data = await request(url, body === undefined ? { method: "GET", headers } : { method: "POST", headers, body: JSON.stringify(body) });
  } catch (error) {
    if (error?.status === 429) fail("Google’s reporting quota was reached. Try again later.");
    if (error?.status >= 500) fail("Google’s reporting service is temporarily unavailable. Try again later.");
    fail(denied);
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || data.error || (data.rows !== undefined && !Array.isArray(data.rows))) fail(invalid);
  return data;
}

function amount(value) {
  if ((typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))) ||
      !Number.isFinite(+value) || +value < 0 || +value > Number.MAX_SAFE_INTEGER) fail(invalid);
  return +value;
}

// Only return dates actually reported. A delayed Search Console day is not a zero.
function daysFor(rows, from, to, map) {
  const days = new Map();
  for (const row of rows) {
    const day = map(row);
    if (typeof day.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !Number.isFinite(Date.parse(day.date)) ||
        new Date(day.date).toISOString().slice(0, 10) !== day.date || day.date < from || day.date > to || days.has(day.date)) fail(invalid);
    days.set(day.date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// One failed breakdown should not hide a valid daily report.
async function highlights(load, map) {
  try {
    const result = await load();
    return (result.rows || []).slice(0, 5).flatMap(row => {
      const { title, detail } = map(row);
      if (typeof title !== "string" || !title.trim() || title === "(not set)" || title.includes("@")) return [];
      return [{ title: title.replace(/\p{C}+/gu, " ").trim().slice(0, 110), detail }];
    });
  } catch { return []; }
}

const analytics = {
  id: "analytics", name: "Google Analytics 4", group: "Growth", asset: "analytics.svg",
  help: "Enable the Google Analytics Data API in Google Cloud. In GA4, add the service account email as a Viewer under Property access management.",
  docs: "https://developers.google.com/analytics/devguides/reporting/data/v1/quickstart-client-libraries",
  fields: [
    { id: "propertyId", label: "GA4 property ID", type: "text", placeholder: "123456789" },
    credentialsField,
  ],
  async read(values, { request, from, to, accessToken }) {
    const id = String(values.propertyId || "").trim().replace(/^properties\//, "");
    if (!/^[1-9]\d{0,19}$/.test(id)) fail("Use the numeric property ID in GA4 Admin → Property details. A G- measurement ID won’t work here.");
    const headers = await authorize(values.credentials, googleScopes.analytics, request, accessToken);
    const url = "https://analyticsdata.googleapis.com/v1beta/properties/" + id + ":runReport";
    const run = (dimension, metrics, extra) => report(request, url, headers, {
      dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: dimension }],
      metrics: metrics.map(name => ({ name })), ...extra,
    }, "Couldn’t read that GA4 property. Check its ID, Viewer access and the Google Analytics Data API.");
    const daily = await run("date", ["sessions", "screenPageViews", "keyEvents"], { keepEmptyRows: true });
    if (!daily.rows && !Array.isArray(daily.dimensionHeaders)) fail(invalid);
    if (daily.rowCount != null && daily.rowCount !== (daily.rows?.length || 0)) fail(invalid);
    const days = daysFor(daily.rows || [], from, to, row => {
      const raw = row?.dimensionValues?.[0]?.value;
      if (typeof raw !== "string" || !/^\d{8}$/.test(raw)) fail(invalid);
      const date = raw.slice(0,4) + "-" + raw.slice(4,6) + "-" + raw.slice(6);
      const metric = i => amount(row.metricValues?.[i]?.value);
      return { date, sessions: metric(0), views: metric(1), keyEvents: metric(2) };
    });
    const details = days.length ? await highlights(
      () => run("landingPage", ["sessions"], { orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: "5" }),
      row => ({ title: row.dimensionValues[0].value.split(/[?#]/)[0], detail: amount(row.metricValues[0].value) + " sessions" })
    ) : [];
    return { label: "Property " + id, days, metrics: { sessions: "Sessions", views: "Views", keyEvents: "Key events" }, details };
  },
};

export function siteProperty(value) {
  const raw = String(value || "").trim();
  if (/^sc-domain:(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(raw)) return raw.toLowerCase();
  try {
    const url = new URL(raw);
    if (/^https?:\/\//i.test(raw) && !url.username && !url.password && !/[?#\\\s]/.test(raw) && raw.length <= 500) return url.href;
  } catch { /* Show the expected format below. */ }
  fail("Use the exact Search Console property, such as sc-domain:example.com or https://example.com/.");
}

const search = {
  id: "search-console", name: "Google Search Console", group: "Growth", asset: "search-console.png",
  help: "Enable the Google Search Console API in Google Cloud. Under Settings → Users and permissions, grant the service account email read access. Recent search totals can change.",
  docs: "https://developers.google.com/webmaster-tools/v1/how-tos/authorizing",
  fields: [
    { id: "siteUrl", label: "Search Console property", type: "text", placeholder: "sc-domain:example.com or https://example.com/" },
    credentialsField,
  ],
  async read(values, { request, from, to, accessToken }) {
    const site = siteProperty(values.siteUrl);
    const headers = await authorize(values.credentials, googleScopes["search-console"], request, accessToken);
    const url = "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(site) + "/searchAnalytics/query";
    const run = dimension => report(request, url, headers, {
      startDate: from, endDate: to, dimensions: [dimension], type: "web", dataState: "all",
      rowLimit: dimension === "query" ? 5 : 100,
    }, "Couldn’t read that Search Console property. Check the property address, account access and Search Console API.");
    const daily = await run("date");
    if (!daily.rows && typeof daily.responseAggregationType !== "string") fail(invalid);
    const days = daysFor(daily.rows || [], from, to, row => ({
      date: row?.keys?.[0], clicks: amount(row?.clicks), impressions: amount(row?.impressions),
    }));
    const details = days.length ? await highlights(() => run("query"), row => ({
      title: row.keys[0], detail: amount(row.clicks) + " clicks · " + amount(row.impressions) + " impressions",
    })) : [];
    const partial = daily.metadata?.first_incomplete_date ?? daily.metadata?.firstIncompleteDate;
    if (typeof partial === "string" && /^\d{4}-\d{2}-\d{2}$/.test(partial) && partial >= from && partial <= to)
      details.unshift({ title: "Preliminary data", detail: "Google is still processing dates from " + partial + "." });
    return { label: site, days, metrics: { clicks: "Clicks", impressions: "Impressions" }, details };
  },
};

// The picker only receives the property identifier and a readable label. It
// never needs a Google token, a raw account response or a pagination cursor.
export async function googleChoices(id, accessToken, request) {
  if (id !== "search-console" && id !== "analytics") return [];
  const headers = bearer(accessToken);
  // Discovery runs after consent. Failures here can be retried with the same
  // short-lived grant. Never send Google's raw error body to the page.
  const invalid = "Google returned an incomplete property list. Try again.";
  async function list(url, denied) {
    let data;
    try {
      data = await request(url, { method: "GET", headers });
    } catch (error) {
      if (error?.status === 403) fail(denied, 403);
      if (error?.status === 429) fail("Google’s request limit was reached. Wait a moment and try again.", 429);
      if (error?.status >= 400 && error.status < 500) fail(denied);
      fail("Couldn’t load your Google properties. Check your connection and try again.", 503);
    }
    if (!data || typeof data !== "object" || Array.isArray(data) || data.error) fail(invalid, 503);
    return data;
  }
  const choices = new Map();
  const add = (value, label) => {
    if (!choices.has(value)) choices.set(value, { value, label });
    if (choices.size > 5000) fail("Too many properties to list. Sign in with a more specific account.");
  };
  if (id === "search-console") {
    const data = await list("https://www.googleapis.com/webmasters/v3/sites",
      "Couldn’t list your sites. Check Google Search Console access and enable the Search Console API.");
    if (data.siteEntry !== undefined && !Array.isArray(data.siteEntry)) fail(invalid, 503);
    for (const entry of data.siteEntry || []) {
      if (!["siteOwner", "siteFullUser", "siteRestrictedUser"].includes(entry?.permissionLevel) ||
          entry.platformProperty || typeof entry.siteUrl !== "string") continue;
      let site;
      try { site = siteProperty(entry.siteUrl); } catch { continue; }
      add(site, site.startsWith("sc-domain:") ? site.slice(10) + " · Domain" : site);
    }
  } else {
    const seen = new Set();
    const params = new URLSearchParams({ pageSize: "200" });
    const name = value => typeof value === "string" ? value.replace(/\p{C}+/gu, " ").trim().slice(0, 100) : "";
    while (true) {
      const data = await list("https://analyticsadmin.googleapis.com/v1beta/accountSummaries?" + params,
        "Couldn’t list GA4 properties. Check Analytics access and enable the Google Analytics Admin API.");
      if (data.accountSummaries !== undefined && !Array.isArray(data.accountSummaries)) fail(invalid, 503);
      for (const account of data.accountSummaries || []) {
        if (!account || (account.propertySummaries !== undefined && !Array.isArray(account.propertySummaries))) fail(invalid, 503);
        for (const property of account.propertySummaries || []) {
          if (typeof property?.property !== "string") continue;
          const value = /^properties\/([1-9]\d{0,19})$/.exec(property.property)?.[1];
          if (!value) continue;
          const path = [name(account.displayName), name(property.displayName)].filter(Boolean).join(" / ");
          add(value, path ? path + " · " + value : "Property " + value);
        }
      }
      const next = data.nextPageToken;
      if (next === undefined || next === "") break;
      if (typeof next !== "string" || next.length > 4096 || seen.has(next) || seen.size >= 19) fail(invalid, 503);
      seen.add(next);
      params.set("pageToken", next);
    }
  }
  return [...choices.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// Extract IDs locally. Query parameters and fragments on shared links do not
// belong in connection storage or outbound requests.
const resourceLinks = {
  drive: /^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?)?folders\/([A-Za-z0-9_-]{8,256})\/?$/,
  sheets: /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{8,256})(?:\/[\w-]*)?$/,
  slides: /^https:\/\/docs\.google\.com\/presentation\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{8,256})(?:\/[\w-]*)?$/,
};
export function normalizeGoogleResource(id, value) {
  if (!Object.hasOwn(resourceLinks, id)) fail("Choose Drive, Sheets or Slides.");
  const raw = typeof value === "string" ? value.trim() : "";
  if (/^[A-Za-z0-9_-]{8,256}$/.test(raw)) return raw;
  const resource = raw.length <= 4096 && resourceLinks[id].exec(raw.split(/[?#]/, 1)[0])?.[1];
  if (!resource) fail("Paste a valid " + ({ drive: "Drive folder", sheets: "Google Sheets", slides: "Google Slides" })[id] + " link or ID.");
  return resource;
}

// Workspace resources are identified by an ID, never a caller-provided endpoint.
// Field masks keep cell values, slide contents, notes and file bytes off the wire.
function workspace({ id, name, group, key, kind, docs, help, read }) {
  const label = kind[0].toUpperCase() + kind.slice(1) + " link or ID";
  return {
    id, name, asset: id + ".svg", group, docs,
    help: "Enable the " + name + " API. Share the " + kind + " with the service account email as a Viewer. " + help,
    fields: [{ id: key, label, type: "text", placeholder: "Paste a " + kind + " link or ID" }, credentialsField],
    async read(values, { request, accessToken }) {
      const resource = normalizeGoogleResource(id, values[key]);
      const headers = await authorize(values.credentials, googleScopes[id], request, accessToken);
      const get = (url, query) => report(request, url + "?" + new URLSearchParams(query), headers, undefined,
        "Couldn’t read the " + kind + ". Check the link, Viewer access and the " + name + " API.");
      return read(resource, get);
    },
  };
}

function titleOf(value) {
  if (typeof value !== "string" || !value.trim()) fail(invalid);
  return value.replace(/\p{C}+/gu, " ").trim().slice(0, 120);
}

const drive = workspace({
  id: "drive", name: "Google Drive", group: "Collaboration",
  key: "folderId", kind: "folder", docs: "https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list",
  help: "Sync lists up to ten recently modified items directly inside this folder.",
  async read(id, get) {
    const base = "https://www.googleapis.com/drive/v3/files";
    // A successful list query can also be empty for a missing or inaccessible
    // folder. Check access and resource type before accepting an empty result.
    const folder = await get(base + "/" + id, { fields: "name,mimeType,trashed", supportsAllDrives: true });
    if (folder.trashed || folder.mimeType !== "application/vnd.google-apps.folder")
      fail("Choose an accessible Google Drive folder outside the trash.");
    const label = titleOf(folder.name);
    const list = await get(base, {
      q: "'" + id + "' in parents and trashed = false",
      fields: "files(name,mimeType),incompleteSearch", orderBy: "modifiedTime desc", pageSize: 10,
      supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    if (!Array.isArray(list.files) || list.incompleteSearch) fail(invalid);
    const types = new Map([
      ["folder", "Folder"], ["document", "Google Doc"], ["spreadsheet", "Google Sheet"],
      ["presentation", "Google Slides"], ["shortcut", "Shortcut"],
    ]);
    const details = list.files.slice(0, 10).map(file => {
      const mime = file?.mimeType;
      if (typeof mime !== "string") fail(invalid);
      const kind = mime.startsWith("application/vnd.google-apps.") ? types.get(mime.split(".").at(-1)) : null;
      return { title: titleOf(file.name), detail: kind || "File" };
    });
    return { label, details };
  },
});

const sheets = workspace({
  id: "sheets", name: "Google Sheets", group: "Collaboration",
  key: "spreadsheetId", kind: "spreadsheet", docs: "https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get",
  help: "Sync lists the first ten tabs and their visibility. Cell values stay in Sheets.",
  async read(id, get) {
    const book = await get("https://sheets.googleapis.com/v4/spreadsheets/" + id, {
      fields: "properties(title),sheets(properties(title,hidden))", includeGridData: false,
    });
    if (!Array.isArray(book.sheets) || !book.sheets.length) fail(invalid);
    const details = book.sheets.slice(0,10).map((tab, index) => ({
      title: titleOf(tab?.properties?.title),
      detail: "Tab " + (index + 1) + (tab.properties.hidden ? " · Hidden" : " · Visible"),
    }));
    return { label: titleOf(book.properties?.title), details };
  },
});

const slides = workspace({
  id: "slides", name: "Google Slides", group: "Presentations",
  key: "presentationId", kind: "presentation", docs: "https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/get",
  help: "Sync shows the slide count and the first ten slides’ element counts. Text and speaker notes stay in Slides.",
  async read(id, get) {
    const deck = await get("https://slides.googleapis.com/v1/presentations/" + id, {
      fields: "title,slides(objectId,pageElements(objectId),slideProperties(isSkipped))",
    });
    if (!Array.isArray(deck.slides)) fail(invalid);
    const n = deck.slides.length;
    const details = deck.slides.slice(0,10).map((slide, i) => {
      if (!slide || (slide.pageElements !== undefined && !Array.isArray(slide.pageElements))) fail(invalid);
      const count = slide.pageElements?.length || 0;
      return {
        title: "Slide " + (i + 1),
        detail: count + (count === 1 ? " element" : " elements") + (slide.slideProperties?.isSkipped ? " · Skipped" : ""),
      };
    });
    return { label: titleOf(deck.title) + " · " + n + (n === 1 ? " slide" : " slides"), details };
  },
});

export const googleProviders = [analytics, search, drive, sheets, slides];
