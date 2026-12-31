// Only known bundles in the application's configured Mac app roots are eligible.
// No user-supplied path, URL, argument, shell command or automation permission.
import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { childEnv } from "../child-env.mjs";

const execute = promisify(execFile);
const failure = (status, message) => Object.assign(new Error(message), {status, safe:true});
const catalog = [
  ["affinity","Affinity",/^Affinity(?: Designer| Photo| Publisher)?(?: [23])?$/, /^com\.(?:canva|seriflabs)\.affinity(?:designer|photo|publisher)?(?:2)?$/i],
  ["illustrator","Illustrator",/^Adobe Illustrator(?: CC)?(?: \d{4})?$/, /^com\.adobe\.illustrator$/i],
  ["indesign","InDesign",/^Adobe InDesign(?: CC)?(?: \d{4})?$/, /^com\.adobe\.indesign$/i],
  ["blender","Blender",/^Blender(?: \d+(?:\.\d+){0,2})?$/, /^org\.blenderfoundation\.blender$/i],
  ["unity","Unity",/^Unity(?: Hub)?$/, /^com\.unity3d\.(?:unityhub|unityeditor(?:5\.x)?)$/i],
  ["premiere","Premiere Pro",/^Adobe Premiere(?: Pro)?(?: CC)?(?: \d{4})?$/, /^com\.adobe\.(?:adobepremierepro|premierepro(?:\.\d{1,2})?)$/i],
  ["aftereffects","After Effects",/^Adobe After Effects(?: CC)?(?: \d{4})?$/, /^com\.adobe\.aftereffects$/i],
  ["resolve","DaVinci Resolve",/^DaVinci Resolve(?: Studio)?(?: \d{1,2})?$/, /^com\.blackmagic-design\.davinciresolve(?:appstore|lite)?$/i],
  ["keynote","Keynote",/^Keynote$/, /^com\.apple\.iwork\.keynote$/i],
].map(([id,label,match,bundle])=>({id,label,match,bundle}));

function children(dir) {
  try {
    return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name)
      .sort((a,b)=>b.localeCompare(a,"en",{numeric:true}));
  } catch { return []; }
}

function* candidates(root, entries, app) {
  // Unity Hub installs each editor in its own version directory.
  if (app.id === "unity" && entries.includes("Unity")) {
    const editors = path.join(root,"Unity","Hub","Editor");
    try {
      if (fs.realpathSync(editors) === editors) {
        for (const version of children(editors).filter(v=>/^\d+\.\d+\.\d+[a-z]\d+$/i.test(v)).slice(0,8)) {
          yield path.join(editors,version,"Unity.app");
        }
      }
    } catch { /* The Hub or its editor folder may not exist. */ }
  }
  const matches=entries.filter(name=>app.match.test(name.replace(/\.app$/,"")));
  if (app.id==="affinity" && matches.includes("Affinity.app")) yield path.join(root,"Affinity.app");
  for (const name of matches.slice(0,12)) {
    const candidate=path.join(root,name);
    if (name.endsWith(".app")) {
      if (app.id!=="affinity" || name!=="Affinity.app") yield candidate;
      continue;
    }
    // Adobe, Resolve and older Unity installs use a named enclosing folder.
    for (const child of children(candidate).filter(c=>c.endsWith(".app") && app.match.test(c.slice(0,-4))).slice(0,6)) {
      yield path.join(candidate,child);
    }
  }
}

function verified(candidate,app) {
  try {
    const plist=path.join(candidate,"Contents","Info.plist");
    if (fs.realpathSync(plist)!==plist) return false;
    const info=fs.lstatSync(plist);
    if (!info.isFile() || info.size>2*1024*1024) return false;
    const id=execFileSync("/usr/bin/plutil",["-extract","CFBundleIdentifier","raw","-o","-",plist],{
      encoding:"utf8",timeout:1200,stdio:["ignore","pipe","ignore"],maxBuffer:2048,
    }).trim();
    return app.bundle.test(id);
  } catch { return false; }
}

async function launchMac(file) {
  if (process.env.ABRACADABRA_NO_OPEN) throw failure(409,"App launching is disabled for this profile.");
  await execute("/usr/bin/open",["-a",file],{timeout:12000,env:childEnv()});
}

export function createMac({roots,launch=launchMac}) {
  const directories=roots.filter(r=>typeof r==="string" && path.isAbsolute(r) && path.resolve(r)!==path.sep);
  function locations(){
    const locations=[];
    for(const dir of directories){
      try {
        const root=fs.realpathSync(dir);
        if(root!==path.sep) locations.push({root,entries:children(root)});
      } catch { /* An optional Applications folder may not exist. */ }
    }
    return locations;
  }
  function find(app,dirs) {
    for(const {root,entries} of dirs){
      for(const candidate of candidates(root,entries,app)){
        if (verified(candidate,app)) return candidate;
      }
    }
  }
  return {
    list(){
      const dirs=locations();
      return catalog.map(app=>({id:app.id,label:app.label,installed:Boolean(find(app,dirs))}));
    },
    async open(id){
      const app=catalog.find(item=>item.id===id);
      if(!app) throw failure(404,"Unknown Mac application.");
      const file=find(app,locations());
      if(!file) throw failure(409,app.label+" was not found. Check your Applications folder.");
      try { await launch(file); }
      catch { throw failure(409,"Couldn’t open "+app.label+". Check the app on this Mac."); }
    },
  };
}
