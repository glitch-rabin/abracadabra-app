// The words of an answer are turned into a little markup on the page (web/ui/inline.js): code, bold, links,
// a file to open, an agent's name. An agent, a web page it read or a file it quoted writes those words, so
// nothing in them may ever reach the page as a tag or an attribute of its own.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatInline } from "../../web/ui/inline.js";

// The only tags the formatter itself writes, letter for letter. Whatever is left after these are taken out
// must hold no tag at all.
const OURS = /<a href="[^"<>]*" target="_blank" rel="noopener noreferrer">|<\/a>|<button type="button" class="text-file" data-file="[^"<>]*">|<\/button>|<\/?code>|<\/?strong>|<\/?em>|<span class="at" style="[^"<>]*">|<\/span>/g;
const nobody = () => null;
const format = (words, lookup = nobody, paint = () => "") => formatInline(words, lookup, paint);

/** What is left of the markup once the formatter's own tags are taken out. */
const rest = (html) => html.replace(OURS, "");

const ATTACKS = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  '`<script>alert(1)</script>`',
  '**<b onclick=alert(1)>bold</b>**',
  '*<i onmouseover=alert(1)>soft</i>*',
  '[press](javascript:alert(1))',
  '[press](JaVaScRiPt:alert(1))',
  '[press](data:text/html,<script>alert(1)</script>)',
  '[press](vbscript:msgbox(1))',
  '[press](https://a.example/"onmouseover="alert(1))',
  '[press](<https://a.example/ "onmouseover="alert(1)>)',
  "[press](https://a.example/'onmouseover='alert(1))",
  '[press](../notes"onclick="alert(1))',
  '[press](<../notes"onclick="alert(1)>)',
  '[<img src=x onerror=alert(1)>](https://a.example/)',
  'https://a.example/?q="><script>alert(1)</script>',
  "https://a.example/?q='><svg onload=alert(1)>",
  '| a | <svg onload=alert(1)> |',
  '&lt;script&gt; stays as it was written, & so does this',
];

test("nothing an answer says reaches the page as a tag of its own", () => {
  for (const words of ATTACKS) {
    const html = format(words);
    assert.doesNotMatch(rest(html), /[<>]/, `a tag got through for: ${words}\n${html}`);
  }
});

test("a link opens only a web address: never a script, a data page or anything else", () => {
  for (const words of ATTACKS) {
    for (const [, target] of format(words).matchAll(/<a href="([^"]*)"/g))
      assert.match(target, /^https?:\/\//i, `a link to something else got through for: ${words}`);
  }
  assert.doesNotMatch(format("[press](javascript:alert(1))"), /<a /);
  assert.doesNotMatch(format("[press](data:text/html,hi)"), /<a /);
});

test("a quote inside an address cannot end the attribute it sits in", () => {
  const html = format('[press](<https://a.example/ "onmouseover="alert(1)>)');
  assert.equal(html, '<a href="https://a.example/ &quot;onmouseover=&quot;alert(1)" target="_blank" rel="noopener noreferrer">press</a>');
  const file = format('[open](<../notes"onclick="alert(1)>)');
  assert.equal(file, '<button type="button" class="text-file" data-file="../notes&quot;onclick=&quot;alert(1)">open</button>');
  // Without the angle brackets an address ends at the first bracket: the rest stays plain text.
  const bare = format('[press](https://a.example/"onmouseover="alert(1))');
  assert.doesNotMatch(bare, /onmouseover="/);
});

test("an agent's name and its colour are written as text too", () => {
  const agent = { id: "helper", name: '<b>Helper</b>"' };
  const html = format("ask @helper", () => agent, () => 'color:red" onclick="alert(1)');
  assert.doesNotMatch(rest(html), /[<>]/);
  assert.equal((html.match(/"/g) || []).length, 4, "only the formatter's own two attributes hold a quote");
  assert.match(html, /&lt;b&gt;Helper&lt;\/b&gt;&quot;/);
});

test("the markup it is for still works", () => {
  assert.equal(format("run `npm test` now"), "run <code>npm test</code> now");
  assert.equal(format("**done** and *soft*"), "<strong>done</strong> and <em>soft</em>");
  assert.equal(format("[the docs](https://a.example/docs)"), '<a href="https://a.example/docs" target="_blank" rel="noopener noreferrer">the docs</a>');
  assert.equal(format("see [app.js](web/app.js)"), 'see <button type="button" class="text-file" data-file="web/app.js">app.js</button>');
});
