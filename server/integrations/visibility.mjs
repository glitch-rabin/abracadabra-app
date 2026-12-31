import {reportOptions,readBreakdown} from "./promptwatch-reports.mjs";

// Promptwatch v2 returns daily visibility scores on a 0–100 scale.
// https://promptwatch.com/docs/api-reference/visibility/visibility-time-series
function fail(message) {
  throw Object.assign(new Error(message), { safe: true });
}

const api = "https://server.promptwatch.com/api/v2/";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const rejected = "Promptwatch rejected this key. Copy an active key from Settings → API Keys.";
const incomplete = "Promptwatch didn’t return valid project details. Check the key and try again.";

export function keyHeaders(token, projectId = "") {
  if (typeof token !== "string" || !/^[\x21-\x7e]{8,8192}$/.test(token))
    fail("Paste your Promptwatch API key without spaces or line breaks.");
  if (typeof projectId !== "string" || (projectId && !uuid.test(projectId)))
    fail("Choose a Promptwatch project for this organization key, or use a project key.");
  return { "X-API-Key": token, ...(projectId && { "X-Project-Id": projectId }) };
}

async function get(request, path, headers) {
  try {
    return await request(api + path, { method: "GET", headers });
  } catch (error) {
    if (error?.status === 401) fail(rejected);
    if (error?.status === 403) {
      if (path === "auth/validate" || path === "projects")
        fail("Promptwatch denied project access. Check your key’s permissions or use a project key.");
      if (!headers["X-Project-Id"])
        fail("Promptwatch denied report access. For an organization key, reconnect and choose a project.");
      fail("This key can’t read the selected Promptwatch project. Check access or choose another project.");
    }
    if (error?.status === 429) fail("Promptwatch’s request limit was reached. Try again later.");
    if (error?.status === 404 && headers["X-Project-Id"])
      fail("Promptwatch couldn’t find the selected project. Reconnect and choose another project.");
    if (error?.status === 400 || error?.status === 422)
      fail("Promptwatch rejected the request. Check the project selection and try again.");
    if (error?.name === "TimeoutError" || error?.name === "AbortError")
      fail("Promptwatch took too long to respond. Check your connection and try again.");
    if (error?.status >= 500) fail("Promptwatch is temporarily unavailable. Try again later.");
    fail("Couldn’t reach Promptwatch. Check your internet connection and try again.");
  }
}

// https://promptwatch.com/docs/api-reference/authentication/validate-api-key
// Discover without a project header. A project-scoped key selects its own
// project, while an organization key needs a choice before the report call.
export async function promptwatchChoices(values, request) {
  const token = values?.token;
  const headers = keyHeaders(token);
  const result = await get(request, "auth/validate", headers);
  if (result?.valid === false) fail(rejected);
  const keyType = result?.keyType;
  if (result?.valid !== true || !["project", "organization"].includes(keyType)) fail(incomplete);

  let projects = keyType === "project" ? [result.project] : result.availableProjects;
  // https://promptwatch.com/docs/api-reference/projects/list-projects
  if (projects == null) projects = (await get(request, "projects", headers))?.projects;
  if (!Array.isArray(projects)) fail(incomplete);
  if (!projects.length) fail("This key has no accessible Promptwatch projects. Ask the organization owner for access.");

  const choices = [], seen = new Set(), counts = new Map();
  for (const project of projects) {
    const { id, name } = project || {};
    if (typeof id !== "string" || !uuid.test(id) || id.includes(token) ||
        typeof name !== "string" || !name.trim() || name.includes(token)) fail(incomplete);
    if (seen.has(id)) continue;
    seen.add(id);
    const label = name.trim().replace(/\s+/g, " ").slice(0, 150);
    counts.set(label, (counts.get(label) || 0) + 1);
    choices.push({ value: keyType === "project" ? "" : id, label });
  }
  for (const choice of choices) {
    if (counts.get(choice.label) > 1) choice.label += " · " + choice.value;
  }
  return { keyType, choices };
}

function validDay(date) {
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

// A checked key and a usable report are separate facts. Use 422 only
// for a successful JSON response we cannot interpret. No remote text,
// project identifiers, credentials or score values belong in an error.
function unreadable(reason) {
  throw Object.assign(new Error("Promptwatch " + reason), {safe:true, status:422});
}

function bucketDate(raw) {
  if (validDay(raw)) return raw;
  // Some JSON encoders serialize a calendar day as an ISO midnight.
  // Preserve the provider's day instead of shifting it into the Mac's zone.
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0{1,9})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(raw)
      && validDay(raw.slice(0,10))) return raw.slice(0,10);
  unreadable("returned a day we couldn’t read. Expected a calendar date or midnight timestamp.");
}

function score(raw) {
  if (raw === null) return null;
  // Decimal strings only. Number("") and Number(false) both give fake zeroes.
  const value = typeof raw === "string" && /^\d{1,3}(?:\.\d{1,16})?$/.test(raw) ? Number(raw) : raw;
  if (!Number.isFinite(value)) unreadable("returned a missing or non-numeric visibility score.");
  if (value < 0 || value > 100) unreadable("returned a visibility score outside the 0–100 range.");
  return value;
}

function dailyReport(payload, from, to) {
  // v2 documents a bare list. Accept only an unambiguous wrapped list
  // with the same row contract, never a different metric or error object.
  let rows = payload;
  if (!Array.isArray(rows) && rows && typeof rows === "object") {
    if (rows.error || rows.success === false || rows.errors?.length || rows.hasMore === true || rows.nextCursor)
      unreadable("returned an error or an unfinished page instead of a complete visibility report.");
    const lists = ["data","series","timeSeries"].filter(k => Array.isArray(rows[k]));
    if (lists.length === 1) rows = rows[lists[0]];
  }
  if (!Array.isArray(rows)) unreadable("didn’t return a list of daily visibility scores.");
  if (rows.length > 2 * 92) unreadable("returned too many rows for a daily visibility report.");
  const measured = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object" || !Object.hasOwn(row,"date") || !Object.hasOwn(row,"value"))
      unreadable("returned a row without both a date and a value.");
    const date = bucketDate(row.date);
    if (date < from || date > to) continue;
    const value = score(row.value);
    if (measured.has(date) && measured.get(date) !== value)
      unreadable("returned conflicting scores for the same day.");
    measured.set(date,value);
  }
  if (rows.length && !measured.size) unreadable("returned dates outside the requested period.");
  return [...measured].filter(([,value]) => value !== null)
    .map(([date, visibility]) => ({date,visibility}))
    .sort((a,b) => a.date.localeCompare(b.date));
}

// Brand analytics is a separate query. Only the selected project's SELF
// brand is included. Counts are additive, daily scores are not.
async function brandReport(get,config,from,to) {
  const query=new URLSearchParams({startDate:from,endDate:to,range:"daily",limit:1});
  if(config.model)query.set("models",config.model);
  if(config.monitor)query.set("llmMonitorId",config.monitor);
  const result=await get("analytics/brands/visibility-over-time?"+query);
  if(!Array.isArray(result))unreadable("didn’t return a daily brand report.");
  const points=result.filter(r=>r?.brand?.relation==="SELF");
  if(result.length && !points.length)unreadable("didn’t return the current brand.");
  const counts=new Map();
  for (const point of points) {
    const day=bucketDate(point.date);
    if(day<from || day>to)continue;
    const {mentionCount:mentions,totalResponses:responses}=point;
    if(![mentions,responses].every(n=>Number.isSafeInteger(n) && n>=0))
      unreadable("returned an invalid count in the brand report.");
    const old=counts.get(day);
    if(old && (old.mentions!==mentions || old.responses!==responses))
      unreadable("returned conflicting counts for the same day.");
    counts.set(day,{mentions,responses});
  }
  const days=dailyReport(points.map(p=>({date:p.date,value:p.averageVisibility})),from,to);
  if(days.length!==counts.size)unreadable("returned counts without a corresponding brand score.");
  return {label:"Brand performance",metrics:{visibility:"Brand visibility",mentions:"Mentions",responses:"Responses"},
    days:days.map(day=>({...day,...counts.get(day.date)}))};
}

function checkedOutput(output,token) {
  if(JSON.stringify(output).includes(token))fail("Promptwatch returned unsafe report content.");
  return output;
}

const promptwatch = {
  reportSpec:{
    maxDays:92,filters:true,limits:[5,10,20,50],
    datasets:[
      {id:"visibility",title:"Visibility over time",kind:"series",scores:["visibility"]},
      {id:"brand",title:"Brand performance",kind:"series",scores:["visibility"]},
      {id:"citations",title:"Most cited pages",kind:"list"},
      {id:"weak-prompts",title:"Lowest visibility prompts",kind:"list"},
      {id:"top-prompts",title:"Highest visibility prompts",kind:"list"},
    ]
  },
  async options({token,projectId=""},{request}) {
    const headers=keyHeaders(token,projectId);
    return checkedOutput(await reportOptions(path=>get(request,path,headers)),token);
  },
  id: "promptwatch", name: "Promptwatch", asset: "promptwatch.png", group: "Growth",
  docs: "https://promptwatch.com/docs/getting-started",
  help: "Create a read-only key in Promptwatch → Settings → API Keys. With an organization key, you’ll choose which project to sync.",
  fields: [
    { id: "token", label: "API key", type: "password", secret: true, placeholder: "Paste a read-only Promptwatch key" },
    { id: "projectId", label: "Project ID (organization keys only)", type: "text", optional: true, placeholder: "Promptwatch project UUID" },
  ],
  async read({ token, projectId = "" }, { request, from, to, config = {} }) {
    const headers = keyHeaders(token, projectId);
    if (!validDay(from) || !validDay(to) || from > to || Date.parse(to) - Date.parse(from) >= 92 * 86400000)
      fail("Choose a valid reporting period.");

    if(config.dataset==="brand")
      return checkedOutput(await brandReport(path=>get(request,path,headers),config,from,to),token);
    if(config.dataset && config.dataset!=="visibility")
      return checkedOutput(await readBreakdown(path=>get(request,path,headers),{...config,from,to}),token);
    const query = new URLSearchParams({ range: "day", startDate: from, endDate: to });
    if(config.monitor)query.set("llmMonitorId",config.monitor);
    if(config.model)query.set("models",config.model);
    const payload = await get(request, "visibility-time-series?" + query, headers);
    const days = dailyReport(payload, from, to);
    const latest = days.at(-1);
    return {
      label: "AI visibility", metrics: { visibility: "Visibility score" }, days,
      details: [latest
        ? { title: "Latest score · " + latest.date, detail: latest.visibility + " / 100" }
        : { title: "No responses", detail: "No visibility scores in this period." }],
    };
  },
};

export const visibilityProviders = [promptwatch];
