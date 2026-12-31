// Only fixed, vendor-published remote MCP endpoints. The caller owns the
// user's confirmation, collision check, client launch and browser sign-in.
// Each URL is paired with the vendor's setup reference for future review.
const endpoints = new Map([
  // https://promptwatch.com/docs/mcp/setup
  ["promptwatch", "https://server.promptwatch.com/mcp"],
  // https://www.searchable.com/features/mcp
  ["searchable", "https://app.searchable.com/api/mcp-server/mcp"],
  // https://mcp.tryprofound.com/
  ["profound", "https://mcp.tryprofound.com/mcp"],
  // https://www.canva.dev/docs/apps/mcp/verify-app/
  ["canva", "https://api.canva.com/connect/v1/mcp"],
  // https://flora.ai/guides/how-to-add-image-and-video-generation-to-cursor-codex-or-claude-code
  ["flora", "https://agents.flora.ai/mcp"],
  // https://www.magnific.com/ai/docs/magnific-mcp
  ["magnific", "https://mcp.magnific.com"],
  // https://attio.com/apps/mcp
  ["attio", "https://mcp.attio.com/mcp"],
  // https://www.framer.com/help/articles/getting-started-with-framer-mcp/
  ["framer", "https://mcp.framer.com/mcp"],
  // https://vercel.com/docs/agent-resources/vercel-mcp
  ["vercel", "https://mcp.vercel.com"],
  // https://university.clay.com/docs/connect-to-clay-mcp
  ["clay", "https://api.clay.com/v3/mcp"],
  // https://docs.apollo.io/docs/apollo-mcp
  ["apollo", "https://mcp.apollo.io/mcp"],
  // https://www.granola.ai/integrations/codex
  ["granola", "https://mcp.granola.ai/mcp"],
  // https://developers.notion.com/guides/mcp/get-started-with-mcp
  ["notion", "https://mcp.notion.com/mcp"],
  // https://support.airtable.com/articles/9897799762-using-the-airtable-mcp-server
  ["airtable", "https://mcp.airtable.com/mcp"],
  // https://www.firecrawl.dev/blog/firecrawl-mcp-in-cursor
  ["firecrawl", "https://mcp.firecrawl.dev/v2/mcp-oauth"],
  // https://help.dropbox.com/integrations/connect-dropbox-mcp-server
  ["dropbox", "https://mcp.dropbox.com/mcp"],
  // https://fal.ai/docs/documentation/setting-up/mcp
  ["fal", "https://mcp.fal.ai/mcp-relay"],
  // https://mcp.runwayml.com/
  ["runway", "https://mcp.runwayml.com/mcp"],
  // https://developer.vimeo.com/api/mcp-server
  ["vimeo", "https://mcp.vimeo.com/mcp"],
  // https://www.recraft.ai/mcp
  ["recraft", "https://mcp.recraft.ai/mcp"],
  // https://www.photoroom.com/mcp/codex
  ["photoroom", "https://mcp.photoroom.com/mcp"],
  // https://help.jitter.video/en/articles/17600405-connect-jitter-to-your-ai-assistant-with-the-mcp-server
  ["jitter", "https://mcp.jitter.video"],
  // https://zapier.com/blog/best-mcp-servers-codex/
  ["zapier", "https://mcp.zapier.com/api/v1/connect"],
  // https://docs.stripe.com/mcp
  ["stripe", "https://mcp.stripe.com"],
  // https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/
  ["figma", "https://mcp.figma.com/mcp"],
  // https://linear.app/integrations/codex-mcp
  ["linear", "https://mcp.linear.app/mcp"],
  // https://elevenlabs.io/docs/eleven-agents/operate/hosted-mcp
  ["elevenlabs", "https://api.elevenlabs.io/v1/mcp"],
]);

export function setupFor(id) {
  const url = endpoints.get(id);
  return url ? {name:id,url} : undefined;
}

const fail = (status,message) => Object.assign(new Error(message),{safe:true,status});
export async function runSetup(id, {run,exists} = {}) {
  const target = setupFor(id);
  if (!target) throw fail(404,"This tool requires an existing agent connector.");
  if (exists !== false) throw fail(409,"Check existing Codex connections and rescan. No settings were overwritten.");
  if (typeof run !== "function") throw fail(503,"Codex setup is unavailable.");
  // Never return the CLI's output. Login links and tokens belong in the browser.
  try { await run(target.name,target.url); }
  catch (error) {
    if (error?.safe===true) throw error;
    throw fail(502,"Couldn’t finish Codex setup. Check Codex, then rescan.");
  }
  return {ok:true};
}
