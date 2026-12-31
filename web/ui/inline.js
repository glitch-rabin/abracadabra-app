// Only tokenize source text. Formatting is never run over a tag, URL or attribute we generated.
const entities = { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" };
const escape = s => s.replace(/[&<>"']/g, c => entities[c]);
const pattern = /[\x60]([^\x60\n]+)[\x60]|\[([^\[\]\n]+)\]\((?:<([^<>\n]+)>|([^\s()<>]+))\)|(?<![^\s(])(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])|\*\*([^*\n]+)\*\*|(?<![^\s(])\*([^*\s][^*\n]*?)\*(?=[\s).,;:!?]|$)|(?<![\w@/.])@([A-Za-z][\w-]*)/g;
function link(target, text) {
  if (/^https?:\/\//i.test(target)) {
    try {
      const url = new URL(target);
      if (url.protocol === "https:" || url.protocol === "http:")
        return '<a href="' + escape(target) + '" target="_blank" rel="noopener noreferrer">' + escape(text) + '</a>';
    } catch { /* Show unrecognized links as text. */ }
  } else if (/^(?:~?\/|\.{1,2}\/|[\w.-]+\/)/.test(target)) {
    return '<button type="button" class="text-file" data-file="' + escape(target) + '">' + escape(text) + '</button>';
  }
  return null;
}

export function formatInline(raw, lookup, paint) {
  let result = "", end = 0;
  for (const match of raw.matchAll(pattern)) {
    const [source,code,label,wrapped,bare,address,strong,em,handle] = match;
    result += escape(raw.slice(end,match.index));
    end = match.index + source.length;
    if (code) result += "<code>" + escape(code) + "</code>";
    else if (label || address) result += link(address || wrapped || bare,label || address) ?? escape(source);
    else if (strong) result += "<strong>" + escape(strong) + "</strong>";
    else if (em) result += "<em>" + escape(em) + "</em>";
    else {
      const agent = lookup(handle);
      result += agent ? '<span class="at" style="' + escape(paint(agent.id)) + '">@' + escape(agent.name) + '</span>' : escape(source);
    }
  }
  return result + escape(raw.slice(end));
}
