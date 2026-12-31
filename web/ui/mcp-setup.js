// Shared by the confirmation form and server. Only a public HTTPS address is
// accepted here. Local processes and secret-bearing URLs stay in agent settings.
export function customTarget(tool,values) {
  const slug=tool==="custom" ? values?.name : tool;
  const url=values?.url;
  const fail=message=>{throw Object.assign(new Error(message),{safe:true,status:400})};
  if (typeof slug!=="string" || !/^[a-z][a-z0-9-]{0,38}[a-z0-9]$/.test(slug))
    fail("Use a name with 2–40 lowercase letters, numbers or hyphens, starting with a letter.");
  if (typeof url!=="string" || url.length>256 ||
      !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~-]{1,32})*\/?$/i.test(url) ||
      /\/\.{1,2}(?:\/|$)/.test(url))
    fail("Use the public HTTPS endpoint without keys, query parameters or a port.");
  let host;
  try { host=new URL(url).hostname; } catch {}
  if (!host || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(host) ||
      /\.(?:local|localhost|home|lan|internal|test|invalid|onion)$/.test(host) ||
      host.split(".").some(s=>s.startsWith("xn--")))
    fail("Enter a public domain for your remote MCP server.");
  return {name:tool==="custom" ? "custom-"+slug : slug+"-mcp", url, custom:true};
}
