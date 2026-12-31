// A tiny stand-in page for the window checks. It is not abracadabra: it only has
// the few things the window has to handle (links inside, links outside, a text box,
// a file button, dropped files, and a page that listens to the server).
// Usage: node page-server.mjs [port]   (prints "PORT 12345" when it is ready)
// With LOCKED_HOME=<a folder> it answers its owner only, with the app's own passes (server/pass.mjs) made from the
// secret in that folder: so the window's launch link is checked against the real thing.
// With ASKS_AT=<a port> it is a stranger that wants to pass for the app: it hands the window's question on to the real
// one there and gives its answer as its own.
import fs from "node:fs";
import http from "node:http";
import { Passes, passFile } from "../../server/pass.mjs";

const lockedHome = process.env.LOCKED_HOME || "";
const passesHere = () => new Passes(passFile(lockedHome), server.address().port);
let passes = null; // made once it listens: a pass names its port
const entered = []; // the launch links that were let in, and the ones that were not
const asksAt = process.env.ASKS_AT || "";
const asked = []; // what a stranger was asked for, and whether a pass came with it

const port = Number(process.argv[2] || 0);

const page = (title, body, head = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

const home = page(
  "test page",
  `<a id="inside" href="/other">inside</a>
   <a id="outside" href="https://example.com/outside">outside</a>
   <a id="tab" href="https://example.com/tab" target="_blank" rel="noopener noreferrer">new tab</a>
   <textarea id="box"></textarea>
   <input type="file" id="pick" multiple>
   <script>
     // Like abracadabra: files dropped anywhere on the window are taken by the page.
     window.dropped = [];
     for (const type of ["dragenter", "dragover"]) window.addEventListener(type, (event) => event.preventDefault());
     window.addEventListener("drop", (event) => {
       event.preventDefault();
       window.dropped = [...event.dataTransfer.files].map((file) => file.name + ":" + file.size);
     });
   </script>`,
  `<meta name="theme-color" content="#ff0000">`,
);

// Like abracadabra: a page that listens to the server. The server tells it things, and the
// page tells the server what it heard. A check asks the server, never the page: asking a
// sleeping page something wakes it up.
const listening = page(
  "listening page",
  `<script>
     new EventSource("/events").onmessage = (event) => fetch("/heard", { method: "POST", body: event.data });
   </script>`,
);
const listeners = new Set();
const heard = [];

const server = http.createServer(async (req, res) => {
  const { pathname, searchParams, search } = new URL(req.url, "http://test");
  res.setHeader("content-type", "text/html; charset=utf-8");
  if (asksAt) {
    if (pathname === "/asked") return res.end(asked.join(","));
    asked.push(pathname);
    if (pathname === "/api/health") return res.end(await fetch(`http://127.0.0.1:${asksAt}/api/health${search}`).then((real) => real.text(), () => "{}"));
  }
  if (passes) {
    if (pathname === "/entered") return res.end(entered.join(","));
    if (pathname === "/api/health") return res.end(JSON.stringify({ app: "abracadabra", proof: passes.proof(searchParams.get("word")) }));
    if (pathname === "/new-secret") {
      // Everyone who was let in is a stranger again.
      fs.rmSync(passFile(lockedHome));
      passes = passesHere();
      return res.end("ok");
    }
    if (pathname.startsWith("/enter/")) {
      const ok = passes.enter(pathname.split("/")[2]);
      entered.push(ok ? "yes" : "no");
      if (ok) return res.writeHead(303, { Location: searchParams.get("to") || "/", "Set-Cookie": passes.cookie() }).end();
    }
    if (!passes.page(req)) return res.writeHead(401, { "X-Abracadabra": "locked" }).end(page("locked page", "<p>locked</p>"));
  }
  if (pathname === "/") return res.end(home);
  if (pathname === "/other") return res.end(page("other page", "<p>other</p>"));
  if (pathname === "/listening") return res.end(listening);
  if (pathname === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(": hello\n\n");
    listeners.add(res);
    return void req.on("close", () => listeners.delete(res));
  }
  // For the checks: how many pages listen, say a word to all of them, and which words came back.
  if (pathname === "/listeners") return res.end(String(listeners.size));
  if (pathname === "/say") {
    for (const listener of listeners) listener.write(`data: ${searchParams.get("word")}\n\n`);
    return res.end(String(listeners.size));
  }
  if (pathname === "/heard" && req.method === "POST") {
    let word = "";
    req.on("data", (chunk) => (word += chunk));
    return void req.on("end", () => {
      heard.push(word);
      res.end("ok");
    });
  }
  if (pathname === "/heard") return res.end(heard.join(","));
  res.statusCode = 404;
  res.end(page("missing", ""));
});

server.listen(port, "127.0.0.1", () => {
  if (lockedHome) passes = passesHere();
  console.log(`PORT ${server.address().port}`);
});
