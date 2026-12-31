// Reviewed scripts are data transforms. They never run in the project folder.
// The interpreter receives only its source, declared inputs and report projection.
// A Mac without the required interpreter or sandbox cannot run a custom script.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const error = (status, message) => Object.assign(new Error(message), { status });
const launcher = "/usr/bin/sandbox-exec";

function runtimeFor(runtime, search) {
  if (process.platform !== "darwin" || !fs.existsSync(launcher))
    throw error(503, "A Mac with script isolation is required to run this tool.");
  if (runtime === "node") {
    if (Number(process.versions.node.split(".")[0]) < 22)
      throw error(503, "This tool needs Node 22 or newer.");
    return { executable: fs.realpathSync(process.execPath), args: ["--no-warnings", "--permission"] };
  }
  // Only use a system-wide Python framework. A project-local python, a shell
  // shim or an active virtual environment is not a trusted interpreter.
  for (const folder of search.split(":")) {
    if (!/^\/Library\/Frameworks\/Python\.framework\/Versions\/(3\.\d+|Current)\/bin$/.test(folder) &&
        !["/usr/local/bin","/opt/homebrew/bin"].includes(folder)) continue;
    try {
      const executable = fs.realpathSync(path.join(folder,"python3"));
      if (!/^\/Library\/Frameworks\/Python\.framework\/Versions\/3\.\d+\/bin\/python3\.\d+$/.test(executable)) continue;
      const framework = path.dirname(path.dirname(executable));
      return { executable, framework, args: ["-I", "-B", "-S"] };
    } catch { /* No framework at this location. */ }
  }
  throw error(503, "Install the Python 3 framework from python.org or use a Node tool.");
}

function profileFor({ executable, framework }, entry) {
  // Dynamic paths are always sandbox parameters. Parent folders permit stat
  // only, which is needed by the Mac interpreter to resolve its executable.
  const params = { INTERPRETER:executable, ENTRY:entry };
  const parents = new Set();
  for (const file of [executable,entry]) {
    for (let dir=path.dirname(file);dir!=="/";dir=path.dirname(dir)) parents.add(dir);
  }
  const folders = [...parents].map((dir,i) => {
    params["FOLDER"+i] = dir;
    return '(literal (param "FOLDER'+i+'"))';
  });
  if (framework) {
    params.FRAMEWORK = framework;
    params.LAUNCHER = path.join(framework, "Resources/Python.app/Contents/MacOS/Python");
  }
  const rules = [
    "(version 1)",
    "(deny default)",
    '(import "system.sb")',
    '(allow process-exec (literal (param "INTERPRETER")))',
    '(allow file-read* file-map-executable (literal (param "INTERPRETER")))',
    '(allow file-read* (literal (param "ENTRY")) (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))',
    '(allow file-read-metadata '+folders.join(" ")+')',
    ...(framework ? [
      '(allow process-exec (literal (param "LAUNCHER")))',
      '(allow file-read* file-map-executable (subpath (param "FRAMEWORK")))',
    ] : []),
    "(allow sysctl-read)",
    "(deny process-fork)",
    "(deny network*)",
    "(deny file-write*)",
  ];
  return [...Object.entries(params).flatMap(([k,v]) => ["-D",k+"="+v]), "-p",rules.join("\n")];
}

export async function runReviewed({ tool, payload, work, search }) {
  const runtime = runtimeFor(tool.runtime,search);
  if (Buffer.byteLength(payload) > 65536) throw error(413,"Use fewer report fields or smaller inputs (64 KB maximum).");
  const dir = fs.mkdtempSync(path.join(work,".run-"));
  try {
    const entry = path.join(fs.realpathSync(dir),tool.entry);
    fs.writeFileSync(entry,tool.code,{mode:0o600,flag:"wx"});
    const args = [...profileFor(runtime,entry),runtime.executable,...runtime.args];
    if (!runtime.framework) args.push("--allow-fs-read="+entry);
    args.push(entry);
    const start = Date.now();
    return await new Promise((resolve,reject) => {
      const child = spawn(launcher,args,{
        cwd:"/", env:{ TOOL_INPUT: payload, LANG:"en_US.UTF-8" },
        stdio:["pipe","pipe","pipe"],
      });
      let stdout="", stderr="", failure;
      const stop = (err) => {
        if (failure) return;
        failure = err;
        child.kill("SIGKILL");
      };
      const timer = setTimeout(() => stop(error(504,"Tool timed out after 30 seconds.")),30000);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data",chunk=>{
        if (failure) return;
        stdout+=chunk;
        if (stdout.length>64000) stop(error(413,"Output is too large. Limit the tool result to 64,000 characters."));
      });
      child.stderr.on("data",chunk=>{ if (stderr.length<2000) stderr+=chunk.slice(0,2000); });
      child.stdin.on("error",()=>{}); // A script can read TOOL_INPUT and close stdin.
      child.once("error",()=>{failure=error(503,"Could not start the isolated runtime on this Mac.");});
      child.once("close",code=>{
        clearTimeout(timer);
        if (failure) return reject(failure);
        if (code!==0) {
          if (/^sandbox-exec:/m.test(stderr)) return reject(error(503,"Mac isolation unavailable. The tool did not run."));
          return reject(error(422,"Tool stopped. "+(stderr||"Check the script and its declared inputs.").slice(-480)));
        }
        resolve({ok:true, empty:!stdout.trim(), output:(stdout||stderr||"Done.").trim(), files:[], ms:Date.now()-start});
      });
      child.stdin.end(payload);
    });
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
