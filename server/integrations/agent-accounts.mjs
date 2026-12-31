// All accounts have /report and /refresh through their existing provider.
// Only the operations below also accept a question directly from an agent.
// A vendor hostname alone does not make an arbitrary GET a read.
import {siteProperty} from "./google.mjs";
import {keyHeaders} from "./visibility.mjs";

const refuse = (message,status=400) => Object.assign(new Error(message),{safe:true,status});
const denied = () => refuse("That read is not open. Use a path and parameters from connections_list, or /refresh for the provider report.",403);
const base = {
  analytics:"https://analyticsdata.googleapis.com/v1beta",
  "search-console":"https://www.googleapis.com/webmasters/v3",
  posthog(fields) {
    const region = String(fields.region).toLowerCase();
    if (!["us","eu"].includes(region) || !/^[1-9]\d{0,17}$/.test(fields.projectId))
      throw refuse("Reconnect PostHog with a region and project ID.",409);
    return "https://"+region+".posthog.com/api/projects/"+fields.projectId;
  },
  plausible:"https://plausible.io/api",
  "meta-ads":"https://graph.facebook.com/v27.0",
  github:"https://api.github.com",
  promptwatch:"https://server.promptwatch.com/api/v2",
  hubspot:"https://api.hubapi.com",
  attio:"https://api.attio.com/v2",
  notion:"https://api.notion.com/v1",
  linear:"https://api.linear.app",
  airtable:"https://api.airtable.com/v0",
  asana:"https://app.asana.com/api/1.0",
  slack:"https://slack.com/api",
  dropbox:"https://api.dropboxapi.com/2",
  vercel:"https://api.vercel.com",
  drive:"https://www.googleapis.com/drive/v3",
  sheets:"https://sheets.googleapis.com/v4",
  slides:"https://slides.googleapis.com/v1",
  figma:"https://api.figma.com/v1",
  elevenlabs:"https://api.elevenlabs.io",
  runway:"https://api.dev.runwayml.com/v1",
  firecrawl:"https://api.firecrawl.dev/v2",
  fal:"https://api.fal.ai/v1",
  vimeo:"https://api.vimeo.com",
  arena:"https://api.are.na/v3",
  frameio:"https://api.frame.io/v4",
  topaz:"https://api.topazlabs.com",
};

export const accountApis = Object.freeze(Object.fromEntries(Object.entries(base).map(([id,address])=>[id,{base:address}])));
export function addressOf(id,fields={}) {
  if (!Object.hasOwn(base,id)) return "";
  try { return typeof base[id]==="function" ? base[id](fields) : base[id]; }
  catch { return ""; }
}

// The examples and the request gate use the same set of exact paths.
// Paths with a resource name are constructed only from the verified connection.
function operations(id,fields) {
  const day = ago => new Date(Date.now()-ago*86400000).toISOString().slice(0,10);
  const dates = {startDate:day(9),endDate:day(3)};
  switch(id) {
    case "analytics": {
      const property=String(fields.propertyId||"").replace(/^properties\//,"");
      if(!/^\d+$/.test(property)) throw refuse("Reconnect Google Analytics to a property.",409);
      return [{
        path:"/properties/"+property+":runReport",
        body:{metrics:[{name:"sessions"}], dateRanges:[dates]},
        keys:["metrics","dimensions","dateRanges","dimensionFilter","metricFilter","orderBys","limit","offset","keepEmptyRows"],
      }];
    }
    case "search-console":
      return [{
        path:"/sites/"+encodeURIComponent(siteProperty(fields.siteUrl))+"/searchAnalytics/query",
        body:{...dates,dimensions:["query"],rowLimit:10},
        keys:["startDate","endDate","dimensions","type","dataState","rowLimit","startRow","dimensionFilterGroups","aggregationType"],
      }];
    case "plausible":
      return [{path:"/v2/query",body:{site_id:fields.site,date_range:"7d",metrics:["visitors"]},
        keys:["site_id","date_range","metrics","dimensions","filters","order_by","pagination","include"]}];
    case "posthog":
      return [{path:"/insights",query:{limit:10},keys:["limit","offset"]}];
    case "promptwatch":
      return [{path:"/visibility-time-series",query:{...dates,range:"day"},keys:["startDate","endDate","range","models"]}];
    case "hubspot":
      return [
        {path:"/crm/v3/objects/contacts",query:{limit:10},keys:["limit","after","properties","archived"]},
        {path:"/crm/v3/objects/contacts/search",body:{limit:10,filterGroups:[]},
          keys:["limit","filterGroups","query","sorts","properties","after"]},
      ];
    case "notion":
      return [{path:"/search",body:{page_size:10},keys:["query","sort","filter","start_cursor","page_size"]}];
    case "attio":
      return ["people","companies"].map(name=>({path:"/objects/"+name+"/records/query",
        body:{limit:10},keys:["limit","offset","filter","sorts"]}));
    default:return [];
  }
}
export function examplesOf(id,fields={}) {
  try { return operations(id,fields).map(({keys,...example})=>example); }
  catch { return []; }
}
const plain = v=>v && typeof v==="object" && !Array.isArray(v);
const simple = v=>["string","number","boolean"].includes(typeof v) && String(v).length<=1000;
function auth(id,fields,given) {
  if (id==="analytics" || id==="search-console") {
    if(!given?.Authorization) throw refuse("Sign in to Google again in Connections.",409);
    return {Authorization:given.Authorization};
  }
  if (id==="promptwatch") return keyHeaders(fields.token,fields.projectId);
  if(typeof fields.token!=="string" || !/^[\x21-\x7e]{8,8192}$/.test(fields.token))
    throw refuse("Reconnect this account in Connections.",409);
  return {Authorization:"Bearer "+fields.token,...(id==="notion" ? {"Notion-Version":"2026-12-01"} : {})};
}

export function planRequest(id,fields,{path,query,body}={},given) {
  if(!Object.hasOwn(base,id)) throw refuse("There is no such connection. Call connections_list.",404);
  const operation=operations(id,fields).find(op=>op.path===path);
  if(!operation) {
    if(id==="analytics" || id==="search-console") throw refuse("Use the connected property path from connections_list.",403);
    throw denied();
  }
  const post=!!operation.body;
  if(post && !plain(body))throw refuse("Give a body for this report or search.");
  if((!post && body!=null) || (post && query!=null && (!plain(query) || Object.keys(query).length)))throw denied();
  const params=post ? body : query??{};
  if(!plain(params)) throw refuse("Use named query values.");
  if(Object.keys(params).some(k=>!operation.keys.includes(k)))throw denied();
  if(id==="plausible" && (!fields.site || body.site_id!==fields.site))
    throw refuse("Use the connected site for Plausible.",403);
  if(id==="promptwatch") {
    const valid = d=>typeof d==="string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d));
    const {startDate,endDate,range}=params;
    if(!valid(startDate)|| !valid(endDate)|| range!=="day" || endDate<startDate || Date.parse(endDate)-Date.parse(startDate)>=92*86400000)
      throw refuse("Choose a daily Promptwatch period of up to 92 days.");
  }
  const text=post?JSON.stringify(body):undefined;
  if(text?.length>100_000)throw refuse("The body is over 100,000 characters.");
  const url=new URL((typeof base[id]==="function"?base[id](fields):base[id])+operation.path);
  if(!post)for(const [key,value] of Object.entries(params)) {
    const values=Array.isArray(value) ? value : [value];
    if(values.length>40 || !values.every(simple))throw refuse("Use plain query values.");
    for(const entry of values)url.searchParams.append(key,String(entry));
  }
  if(url.href.length>8192)throw refuse("Shorten this query.");
  const headers={Accept:"application/json",...auth(id,fields,given),...(post?{"Content-Type":"application/json"}:{})};
  return {url:url.href,method:post?"POST":"GET",headers,body:text};
}
