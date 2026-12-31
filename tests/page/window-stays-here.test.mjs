// The window a page check looks through is kept on this Mac. A page that asks any other address for a picture
// or for anything else gets nothing, and nothing leaves this Mac: a check reads nothing from a real network.
// (The samples of the stand-in feeds once named the networks' own picture servers, so every check that drew a
// sample asked those servers for a picture. The samples were moved, and the window itself is locked since.)
// The "other address" here is this Mac under its second name ([::1]), which the window does not let through
// either: so the check can count what arrives there, and asks nothing of a real network itself.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"); // one point, as a picture

/** A small server of pictures on this Mac that keeps what it was asked for. */
const pictures = (host) =>
  new Promise((resolve) => {
    const asked = [];
    const server = http.createServer((req, res) => {
      asked.push(req.url);
      res.writeHead(200, { "Content-Type": "image/gif", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      res.end(GIF);
    });
    server.listen(0, host, () => resolve({ asked, port: server.address().port, stop: () => new Promise((done) => server.close(done)) }));
  });

let s;
let here; // at 127.0.0.1: the address every stand-in of a check answers at
let elsewhere; // at [::1]: not let through
before(async () => {
  needsTheTool();
  s = await startServer();
  here = await pictures("127.0.0.1");
  elsewhere = await pictures("::1");
});
after(async () => {
  await s?.stop();
  await here?.stop();
  await elsewhere?.stop();
});

/** A page that asks both addresses for a picture and for a read, and what came of each. */
const asks = () => ({
  first: `(() => {
    const picture = (address) => new Promise((done) => { const img = new Image(); img.onload = () => done("came"); img.onerror = () => done("did not come"); img.src = address; });
    const read = (address) => fetch(address).then((res) => (res.ok ? "came" : "did not come"), () => "did not come");
    Promise.all([picture("http://127.0.0.1:${here.port}/here.gif"), picture("http://[::1]:${elsewhere.port}/elsewhere.gif"), read("http://127.0.0.1:${here.port}/here-read"), read("http://[::1]:${elsewhere.port}/elsewhere-read")]).then((got) => { window.__seen = got; });
  })(); "started"`,
  open: 2500,
  read: `window.__seen || null`,
  dir: s.dir,
});

test("the window of a check only reaches this Mac's own address: what a page asks of any other address does not come, and is never asked for", async () => {
  const seen = await watchPage(`${s.base}/`, asks());
  assert.deepEqual(seen, ["came", "did not come", "came", "did not come"], "a picture and a read: from this Mac's own address they come, from elsewhere they do not");
  assert.deepEqual([[...here.asked].sort(), elsewhere.asked], [["/here-read", "/here.gif"], []], "the other address was never asked");
});

test("a look that says so may reach other addresses: that is for looking at your real page, whose feeds show pictures that live at the networks", async () => {
  elsewhere.asked.length = 0;
  const seen = await watchPage(`${s.base}/`, { ...asks(), outside: true });
  assert.deepEqual(seen, ["came", "came", "came", "came"]);
  assert.deepEqual([...elsewhere.asked].sort(), ["/elsewhere-read", "/elsewhere.gif"]);
});
