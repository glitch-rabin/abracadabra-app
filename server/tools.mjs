import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { runReviewed } from "./tool-sandbox.mjs";
import { spawn } from "node:child_process";
import { writeWhole } from "./write.mjs";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const KINDS = new Set(["script", "ui"]);
const RUNTIMES = new Set(["node", "python3"]);

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function cleanLine(value, max = 140) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function slugify(value) {
  return cleanLine(value, 50)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function sanitizeInputs(raw) {
  if (!Array.isArray(raw)) return [];
  const allowedTypes = new Set(["text", "textarea", "number", "select", "file"]);
  return raw
    .slice(0, 12)
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const id = slugify(item.id || item.name || item.label);
      if (!id) return null;
      const type = allowedTypes.has(item.type) ? item.type : "text";
      return {
        id,
        label: cleanLine(item.label || item.id, 60),
        type,
        placeholder: cleanLine(item.placeholder || "", 120),
        default: item.default !== undefined ? String(item.default).slice(0, 200) : "",
        ...(type === "select" && Array.isArray(item.options) ? { options: item.options.slice(0, 20).map((o) => cleanLine(o, 60)).filter(Boolean) } : {}),
      };
    })
    .filter(Boolean);
}

/** Split markdown/long copy cleanly into <=275-char X thread posts. */
function splitXThread(rawText) {
  const clean = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!clean) throw failure(400, "Paste some text or Markdown to split into a thread.");
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const posts = [];
  const maxBody = 266; // room for "1/N " prefix
  let current = "";
  const push = () => {
    if (current.trim()) posts.push(current.trim());
    current = "";
  };
  for (const para of paragraphs) {
    if (!current && para.length <= maxBody) {
      current = para;
      continue;
    }
    if (current && `${current}\n\n${para}`.length <= maxBody) {
      current = `${current}\n\n${para}`;
      continue;
    }
    push();
    if (para.length <= maxBody) {
      current = para;
      continue;
    }
    // Split long paragraph by sentence, then word fallback.
    const sentences = para.match(/[^.!?]+[.!?]*\s*/g) || [para];
    for (const s of sentences) {
      const part = s.trim();
      if (!part) continue;
      if (current && `${current} ${part}`.length <= maxBody) {
        current = `${current} ${part}`;
      } else if (part.length <= maxBody) {
        push();
        current = part;
      } else {
        push();
        for (const word of part.split(/\s+/)) {
          if (current && `${current} ${word}`.length <= maxBody) current = `${current} ${word}`;
          else {
            push();
            current = word.slice(0, maxBody);
          }
        }
      }
    }
  }
  push();
  const total = posts.length;
  const numbered = posts.map((text, idx) => (total > 1 ? `${idx + 1}/${total} ${text}` : text));
  return {
    ok: true,
    output: numbered.join("\n\n---\n\n"),
    posts: numbered,
    files: [],
  };
}

/** Run local ffmpeg to trim/crop a video inside the project folder and save into <project>/studio/. */
function runVideoTrim({ folder, inputs }) {
  return new Promise((resolve, reject) => {
    const rawFile = String(inputs.file || "").trim();
    if (!rawFile) return reject(failure(400, 'Enter a video path inside this project (for example: "studio/clip.mp4").'));
    const root = fs.realpathSync(folder);
    const resolved = path.resolve(root, rawFile.replace(/^~\//, `${process.env.HOME || ""}/`));
    let realIn;
    try {
      realIn = fs.realpathSync(resolved);
    } catch {
      return reject(failure(404, `Video file not found: ${rawFile}`));
    }
    if (!realIn.startsWith(root + path.sep) && realIn !== root) {
      return reject(failure(403, "Video file must be inside this project's folder."));
    }
    const start = Math.max(0, Number(inputs.start) || 0);
    const duration = Math.max(0, Number(inputs.duration) || 0);
    const aspect = String(inputs.aspect || "original");
    const outDir = path.join(root, "studio");
    fs.mkdirSync(outDir, { recursive: true });
    if (fs.lstatSync(outDir).isSymbolicLink() || fs.realpathSync(outDir)!==outDir) return reject(failure(403,"Choose a project with a local Studio folder."));
    const base = path.basename(realIn, path.extname(realIn)).replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 32) || "clip";
    const outFile = path.join(outDir, `${base}-edit-${Date.now().toString(36)}.mp4`);

    const args = ["-y"];
    if (start > 0) args.push("-ss", String(start));
    args.push("-i", realIn);
    if (duration > 0) args.push("-t", String(duration));
    if (aspect === "9:16") {
      args.push("-vf", "crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2");
    } else if (aspect === "1:1") {
      args.push("-vf", "crop='min(iw,ih)':'min(iw,ih)',scale=1080:1080");
    }
    args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "aac", "-movflags", "+faststart", outFile);

    const started = Date.now();
    const child = spawn("ffmpeg", args, { cwd: root, env:{ PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" }, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(failure(504, "ffmpeg timed out after 60 seconds."));
    }, 60_000);
    child.stderr.on("data", (d) => (err += d.toString("utf8").slice(-2000)));
    child.once("error", () => {
      clearTimeout(timer);
      reject(failure(500, "ffmpeg is not installed or could not be started on this Mac."));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !fs.existsSync(outFile)) {
        return reject(failure(500, `ffmpeg failed (exit ${code}): ${err.split("\n").slice(-3).join(" ").trim()}`));
      }
      const rel = path.relative(root, outFile);
      resolve({
        ok: true,
        output: `Exported ${rel} (${aspect}${duration ? `, ${duration}s` : ""}) in ${((Date.now() - started) / 1000).toFixed(1)}s. Ready in Studio.`,
        files: [rel],
        ms: Date.now() - started,
      });
    });
  });
}

const BUILTINS = [
  {
    id: "builtin:video-trim",
    name: "Video Quick-Trim & 9:16",
    description: "Trim a project clip and crop to vertical 9:16 or 1:1 with local ffmpeg. Saves straight into studio/.",
    kind: "script",
    builtin: true,
    inputs: [
      { id: "file", label: "Project video path", type: "text", placeholder: "studio/clip.mp4", default: "" },
      { id: "start", label: "Start (seconds)", type: "number", placeholder: "0", default: "0" },
      { id: "duration", label: "Length (seconds, 0 = full)", type: "number", placeholder: "15", default: "0" },
      { id: "aspect", label: "Aspect ratio", type: "select", options: ["original", "9:16", "1:1"], default: "9:16" },
    ],
  },
  {
    id: "builtin:thread-splitter",
    name: "Markdown → X Thread",
    description: "Split a draft, brief, or note into crisp numbered ≤275-char X posts ready to copy or drop into Socials.",
    kind: "script",
    builtin: true,
    inputs: [
      { id: "text", label: "Draft or note text", type: "textarea", placeholder: "Paste your post or bullet points…", default: "" },
    ],
  },
];

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const publicMeta = ({ code, ...meta }) => ({...meta, version:digest({code,...meta}),builtin:false});

function connectionSpec(value=[]) {
  if (!Array.isArray(value) || value.length>5) throw failure(400,"Declare up to five report connections.");
  const seen=new Set();
  return value.map(item=>{
    const {provider,fields}=item||{};
    if(typeof provider!=="string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(provider) || seen.has(provider) ||
       !Array.isArray(fields) || !fields.length || fields.length>16 ||
       fields.some(f=>typeof f!=="string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(f) || f==="date" || f==="constructor"))
      throw failure(400,"Declare each provider once with a list of numeric report fields.");
    seen.add(provider);
    return {provider,fields:[...new Set(fields)]};
  });
}

function definition(id,{name,description="",kind="script",runtime="node",inputs=[],connections,code,by="you"}) {
  if (!cleanLine(name,60)) throw failure(400,"Give the tool a clear name.");
  if (!SLUG_RE.test(id)) throw failure(400,"Tool slug must be 2–41 lowercase letters/numbers/dashes.");
  if (!KINDS.has(kind)||!RUNTIMES.has(runtime)) throw failure(400,"Choose Node, Python or an HTML app.");
  if(typeof code!=="string"||!code.trim()||Buffer.byteLength(code)>250000) throw failure(400,"Provide source code up to 250 KB.");
  const requires=connectionSpec(connections);
  if (kind==="ui" && requires.length) throw failure(400,"Only isolated script tools can request report fields.");
  const entry=kind==="ui"?"index.html":runtime==="python3"?"run.py":"run.mjs";
  return {id,name:cleanLine(name,60),description:cleanLine(description,240),kind,runtime,entry,
    inputs:sanitizeInputs(inputs),connections:requires,by:cleanLine(by,40),code};
}

function regular(file) {
  if (!fs.lstatSync(file).isFile()) throw failure(400,"Expected a regular tool file.");
  return fs.readFileSync(file,"utf8");
}

function privateDirectory(folder) {
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  if(!fs.lstatSync(folder).isDirectory()) throw failure(409,"Tool storage is unavailable.");
  return folder;
}

// Project selections and immutable sources are separate. A new proposal or a
// project import cannot inherit an approval and cannot erase a previous source.
// Companion files stay outside legacy tool directories for reversible migration.
export class Tools {
  constructor({home,store,emit,agentPath,reports=()=>[]}) {
    this.store=store;
    this.emit=emit;
    this.search=agentPath;
    this.reports=reports;
    this.dir=privateDirectory(path.join(home,"tools"));
    this.library=privateDirectory(path.join(this.dir,".reviewed"));
  }

  #project(project) {
    if(!project?.id || this.store.projects.get(project.id)!==project)
      throw failure(400,"Choose an existing project before working with tools.");
    return digest(project.id);
  }

  #read(id,project) {
    const key=this.#project(project);
    if(!SLUG_RE.test(id)) throw failure(400,"Choose a personal tool.");
    const folder=path.join(this.library,id);
    const index=path.join(folder,"library.json");
    let record={projects:{}};
    if(fs.existsSync(folder)) {
      if(!fs.lstatSync(folder).isDirectory()) throw failure(400,"Invalid tool storage.");
      if(fs.existsSync(index)) record=JSON.parse(regular(index));
    }
    let fallback=record.shared;
    const legacyDir=path.join(this.dir,id);
    let legacy;
    if (!fallback && !record.projects[key] && fs.existsSync(legacyDir) && fs.lstatSync(legacyDir).isDirectory()) {
      const meta=JSON.parse(regular(path.join(legacyDir,"tool.json")));
      const entry=meta.kind==="ui"?"index.html":meta.runtime==="python3"?"run.py":"run.mjs";
      if(meta.entry && meta.entry!==entry) throw failure(400,"Review the saved tool entry.");
      legacy=definition(id,{...meta,code:regular(path.join(legacyDir,entry))});
      fallback={...publicMeta(legacy),updatedAt:cleanLine(meta.updatedAt)};
    }
    const row=record.projects[key] || {history:fallback?[fallback]:[]};
    const save=()=>{
      privateDirectory(folder);
      record.projects[key]=row;
      writeWhole(index,JSON.stringify(record));
      this.emit?.("tools",{changed:true});
    };
    const source=meta=>{
      if(!meta || !/^[0-9a-f]{64}$/.test(meta.version)) throw failure(409,"Select a saved version.");
      const file=path.join(folder,meta.version+".json");
      const value=fs.existsSync(file)?JSON.parse(regular(file)):legacy;
      if(!value || publicMeta(value).version!==meta.version || value.id!==id)
        throw failure(409,"Source changed. Request a new version.");
      return value;
    };
    const snapshot=tool=>{
      privateDirectory(folder);
      const meta=publicMeta(tool);
      const file=path.join(folder,meta.version+".json");
      if(!fs.existsSync(file)) writeWhole(file,JSON.stringify(tool));
      return meta;
    };
    if(legacy) {
      // Persist only when an operator or agent saves a change.
      const commit=save;
      return {row,record,source,snapshot,save:()=>{snapshot(legacy);commit();}};
    }
    return {row,record,source,snapshot,save};
  }

  #access(meta,project,reports=[]) {
    const binding=[];
    const data={};
    const scopes=meta.connections.map(({provider,fields})=>{
      const match=reports.find(row=>row.id===provider);
      const available=Boolean(match?.connected && !match.problem && match.syncedAt && match.report?.days?.length &&
        fields.every(f=>Object.hasOwn(match.report.metrics||{},f)));
      if(available) {
        binding.push(digest([provider,match.bindingId,match.values,match.label,match.authMethod,match.config,fields]));
        data[provider]=match.report.days.map(day=>({
          date:day.date,...Object.fromEntries(fields.map(f=>[f,Number.isFinite(day[f])?day[f]:null]))
        }));
      }
      return {provider,fields,available,label:cleanLine(match?.label,170),syncedAt:match?.syncedAt};
    });
    return {scopes,data,ready:scopes.every(s=>s.available),access:digest(["review-v1",project.id,meta.version,binding])};
  }

  #describe(row,project,reports) {
    const meta=row.history[0];
    if(!meta || row.removed) throw failure(404,"This tool is unavailable for this project.");
    const {scopes,ready,access}=this.#access(meta,project,reports);
    const approved=ready && !!row.approvalId && row.approval===access;
    return {...meta,scopes,approved,approvalId:approved?row.approvalId:null,agentAccess:approved && row.agents===true,versionCount:row.history.length};
  }

  list(project,{agent=false}={}) {
    if(!project) return BUILTINS;
    this.#project(project);
    const names=new Set([this.dir,this.library].flatMap(dir=>fs.readdirSync(dir,{withFileTypes:true})
      .filter(d=>d.isDirectory() && SLUG_RE.test(d.name)).map(d=>d.name)));
    const out=[];
    let reports;
    for (const id of names) {
      try {
        const {row,record}=this.#read(id,project);
        if(row.removed || !row.history.length) continue;
        if(row.history[0].connections.length) reports??=this.reports(project);
        const meta=this.#describe(row,project,reports);
        if(!agent && record.sharedBy===digest(project.id)) meta.shared=record.shared?.version;
        if(!agent || (meta.agentAccess && meta.approved)) out.push(meta);
      } catch { /* Damaged or unsupported legacy entries never become executable. */ }
    }
    return [...out.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),...BUILTINS];
  }

  // Agents may propose a new version, never approve, select or remove one.
  create(spec,project) {
    const id=slugify(spec.slug||spec.name);
    const tool=definition(id,spec);
    const {row,snapshot,save}=this.#read(id,project);
    const meta=snapshot(tool);
    if(meta.version!==row.history[0]?.version || row.removed) {
      row.history=[{...meta,updatedAt:new Date().toISOString()},...row.history.filter(m=>m.version!==meta.version)];
      row.approval=null;
      row.approvalId=null;
      row.agents=false;
      row.removed=false;
      save();
    }
    return {id,name:meta.name,kind:meta.kind,version:meta.version};
  }

  inspect(id,project,version) {
    const {row,source}=this.#read(id,project);
    const meta=row.history.find(m=>m.version===version);
    if(!meta||row.removed) throw failure(409,"Tool version changed. Review the latest version.");
    const tool=source(meta);
    const {ready,scopes,access}=this.#access(publicMeta(tool),project,tool.connections.length?this.reports(project):[]);
    return {tool:{...tool,version},access,ready,scopes,current:row.history[0].version,
      history:row.history.map(({version,updatedAt})=>({version,updatedAt}))};
  }

  review(id,project,{action,version,access,current,agents}) {
    const {row,record,source,save}=this.#read(id,project);
    const latest=row.history[0];
    if (!latest || row.removed || latest.version!==current)
      throw failure(409,"The tool changed. Open the latest version.");
    if(action==="approve") {
      const meta=row.history.find(m=>m.version===version);
      if(!meta) throw failure(409,"Select a saved version.");
      const tool=source(meta);
      const review=this.#access(publicMeta(tool),project,tool.connections.length?this.reports(project):[]);
      if(!review.ready || review.access!==access)
        throw failure(409,"The project connection changed. Review its access again.");
      row.history=[meta,...row.history.filter(m=>m.version!==version)];
      row.approval=access;
      row.approvalId=randomUUID();
      row.agents=agents===true;
    } else if(action==="share") {
      const details=this.#describe(row,project,latest.connections.length?this.reports(project):[]);
      if(!details.approved) throw failure(409,"Approve this version before sharing its definition.");
      if(record.sharedBy && record.sharedBy!==digest(project.id)) throw failure(409,"Another project shares this definition. Give your copy a different name.");
      record.shared=latest;
      record.sharedBy=digest(project.id);
    } else if(action==="unshare") {
      if(record.sharedBy!==digest(project.id)) throw failure(409,"Only the sharing project can withdraw this definition.");
      delete record.shared;
      delete record.sharedBy;
    } else if(action==="revoke" || action==="remove") {
      row.approval=null;
      row.approvalId=null;
      row.agents=false;
      row.removed=action==="remove";
      if(row.removed && record.sharedBy===digest(project.id)) {
        delete record.shared;
        delete record.sharedBy;
      }
    } else throw failure(400,"Unknown review action.");
    save();
    return {ok:true};
  }

  #authorized(id,project,{version,agent=false,approvalId}) {
    const {row,source}=this.#read(id,project);
    const meta=row.history[0];
    if(!meta || row.removed || meta.version!==version) throw failure(409,"Select the current tool version.");
    const tool=source(meta);
    const auth=this.#access(publicMeta(tool),project,tool.connections.length?this.reports(project):[]);
    if(!auth.ready || auth.access!==row.approval || (agent && !row.agents))
      throw failure(403,"Review this tool and its access in this project's Tools panel first.");
    if(!row.approvalId || (approvalId!==undefined && approvalId!==row.approvalId))
      throw failure(409,"Tool approval changed. Review the schedule before running it again.");
    return {tool,auth,grant:row.approvalId};
  }

  uiHtml(id,project,version) {
    const {tool}=this.#authorized(id,project,{version});
    if(tool.kind!=="ui") throw failure(400,"Select an interactive tool.");
    return tool.code;
  }

  async run(id,{project,inputs={},version,agent=false,approvalId}={}) {
    this.#project(project);
    if(!inputs || typeof inputs!=="object" || Array.isArray(inputs)) throw failure(400,"Use named tool inputs.");
    if(id==="builtin:thread-splitter") return splitXThread(inputs.text);
    if(id==="builtin:video-trim") return runVideoTrim({folder:this.store.folderOf(project),inputs});
    const {tool,auth,grant}=this.#authorized(id,project,{version,agent,approvalId});
    if(tool.kind==="ui") return {ok:true,kind:"ui",url:"/api/tools/"+id+"/ui?"+new URLSearchParams({project:project.id,version}),output:"Open the reviewed app in Tools."};
    const input=Object.fromEntries(tool.inputs.map(field=>[field.id, Object.hasOwn(inputs,field.id)?inputs[field.id]:field.default]));
    if(Object.keys(inputs).some(k=>!Object.hasOwn(input,k)) || Object.values(input).some(v=>!["string","number","boolean"].includes(typeof v)))
      throw failure(400,"Only the reviewed input fields are accepted.");
    if(tool.connections.length) input.$reports=auth.data;
    const result=await runReviewed({tool, payload:JSON.stringify(input),work:this.library,search:this.search?.()||process.env.PATH||""});
    // A revocation or reassignment while the child ran invalidates its output.
    this.#authorized(id,project,{version,agent,approvalId:grant});
    return result;
  }
}
