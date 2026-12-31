import {desktopColumns} from "./tool-catalog.js";

// Product first. Methods (API, agent, launch) live on that product's details.
// An alternative method can surface in filtered results without duplicating a row.
export const sections = ["All","Studio","Growth","Workspace","This Mac"];
const layout = [
  ["Studio","Studio providers","higgsfield kie fal flora magnific runway"],
  ["Growth","Analytics & ads","analytics meta-ads posthog plausible"],
  ["Growth","Search & AI visibility","search-console promptwatch searchable profound"],
  ["Workspace","Apps & agents","agents tools phone custom"],
  ["This Mac","App control","app-control computer"],
  ["Growth","CRM & prospecting","hubspot attio salesforce clay apollo"],
  ["Studio","Design & inspiration","figma canva framer mobbin arena savee"],
  ["Workspace","Files & documents","drive dropbox notion sheets slides airtable"],
  ["Growth","Publishing & outreach","linkedin tiktok socials gmail"],
  ["Studio","Image editing","photoroom recraft topaz"],
  ["Workspace","Team & projects","slack granola linear asana"],
  ["Studio","Video & audio","elevenlabs frameio vimeo jitter remotion"],
  ["Workspace","Development & automation","github vercel firecrawl n8n zapier"],
  ["This Mac","Image editors","preview photoshop pixelmator affinity illustrator indesign"],
  ["This Mac","Video & 3D","premiere aftereffects resolve blender unity"],
  ["This Mac","Presentations","keynote"],
];
export const connectionCategories = layout.map(([,title])=>title);
export const studioProviderIds=layout[0][2].split(" ");
// `classic`: is the older workspace (web/classic) part of this copy of the app? Exchanging files with a Mac app opens
// there and nowhere else: without it such an app is listed only while it is still connected, so it can be let go.
export function desktopGroups(providers,apps,section,control,classic=true) {
  const byId=new Map(providers.map(p=>[p.id,{...p}]));
  if(control)byId.set("app-control",control);
  for (const group of desktopColumns.flat()) for (const tool of group.tools) {
    const app=tool.target==="classic" && apps.find(a=>a.id===(tool.destination||tool.id));
    if(tool.target==="classic" && !classic && !app?.enabled)continue;
    byId.set(tool.id,app ? {...tool,app,connected:app.enabled&&app.installed} : tool);
  }
  for(const [id,route] of byId) {
    if(!id.startsWith("agent-") || !byId.has(id.slice(6)))continue;
    const main=byId.get(id.slice(6));
    byId.set(main.id,{...main,alternate:route});
    byId.delete(id);
  }
  const groups=[];
  const take=ids=>ids.map(id=>{const item=byId.get(id);byId.delete(id);return item}).filter(Boolean);
  for(const [area,title,ids] of layout) {
    const tools=take(ids.split(" "));
    // Keep custom bindings in the selected category even if their connector is unavailable.
    for(const [id,item] of byId) if(item.category===title) {
      tools.push(item);
      byId.delete(id);
    }
    if(section==="All" || section===area)groups.push({area,title,tools});
  }
  // Unknown tools keep their advertised category until curated.
  if(section==="All")for(const [title,tools] of Object.entries(Object.groupBy([...byId.values()],t=>t.group||"Other")))groups.push({title,tools});
  const stacks=[[],[]],height=[0,0];
  for (const group of groups) {
    if(!group.tools.length)continue;
    const side=Number(height[0]>height[1]);
    stacks[side].push(group);
    height[side]+=group.tools.length+1.5;
  }
  return stacks;
}
