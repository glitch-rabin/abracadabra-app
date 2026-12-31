// Public by default. Private repo tokens are scoped by the user. Only daily
// counts and repository totals cross this boundary, never issues or identities.
const DAY=86400000;
function check(ok, message="GitHub returned an incomplete report. Retry the sync.") {
  if(!ok) throw Object.assign(new Error(message),{safe:true});
}
function date(ms) { return new Date(ms).toISOString().slice(0,10); }
function stamp(value) {
  const ms=Date.parse(value);
  check(Number.isFinite(ms) && date(ms)===value);
  return ms;
}
async function read({repo,token=""},{request,from,to}) {
  check(typeof repo==="string" && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/i.test(repo) &&
    !/\/\.{1,2}$/.test(repo), "Enter the repository as owner/repo.");
  check(typeof token==="string" && (!token || /^[A-Za-z0-9_]{8,512}$/.test(token)), "Enter a GitHub token or leave it blank for a public repository.");
  const first=stamp(from),end=stamp(to)+DAY;
  check(first<end && end-first<=28*DAY);
  const url="https://api.github.com/repos/"+repo;
  const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"Abracadabra-Desktop"};
  if(token) headers.Authorization="Bearer "+token;
  const get=async suffix=>{
    try { return await request(url+suffix,{method:"GET",headers}); }
    catch(error) {
      if(error?.status===404) check(false,"Check the repository name and token access. Private repositories need a read token.");
      if(error?.status===401) check(false,"Check the GitHub token or remove it to use public access.");
      if(error?.status===403 || error?.status===429) check(false,"GitHub denied access or reached its rate limit. Check Issues read access and retry later.");
      check(false,"Couldn’t read the GitHub repository. Check access and retry.");
    }
  };
  const meta=await get("");
  check(typeof meta?.full_name==="string" && meta.full_name.toLowerCase()===repo.toLowerCase());
  check([meta.stargazers_count,meta.forks_count].every(n=>Number.isSafeInteger(n) && n>=0));
  const details=[
    {title:"Stars",detail:meta.stargazers_count.toLocaleString("en-US")},
    {title:"Forks",detail:meta.forks_count.toLocaleString("en-US")},
  ];
  const days=new Map();
  for(let t=first;t<end;t+=DAY) days.set(date(t),{date:date(t),issues:0,pullRequests:0});
  // GitHub lists pull requests alongside issues. "since" filters the last
  // update, so sort and stop by creation time. Skip the incomplete current day.
  const seen=new Set();
  let previous=Infinity;
  for(let page=1;page<=24;page++){
    const query=new URLSearchParams({state:"all",sort:"created",direction:"desc",since:new Date(first-1000).toISOString().replace(".000Z","Z"),per_page:"100",page:String(page)});
    const items=await get("/issues?"+query);
    check(Array.isArray(items) && items.length<=100);
    for (const item of items) {
      const n=item?.number;
      const ms=Date.parse(item?.created_at);
      check(typeof item?.created_at==="string" && Number.isFinite(ms) && ms<=previous && Number.isSafeInteger(n) && n>0 && !seen.has(n));
      previous=ms;
      seen.add(n);
      if (ms>=first && ms<end) days.get(date(ms))[item.pull_request?"pullRequests":"issues"]++;
    }
    if (items.length<100 || previous<first) return {
      label:meta.full_name, details, metrics:{issues:"Issues opened",pullRequests:"Pull requests opened"},days:[...days.values()],
    };
  }
  check(false,"This repository is too busy for a complete GitHub sync. No partial totals were saved.");
}

export const githubProviders=[{
  id:"github",name:"GitHub",asset:"github.svg",group:"Growth",
  docs:"https://docs.github.com/en/rest/issues/issues#list-repository-issues",
  help:"Track issues and pull requests opened each day. Public repositories work without a key. For private repositories, grant read access to Metadata, Issues and Pull requests.",
  fields:[
    {id:"repo",label:"Repository",type:"text",placeholder:"owner/repo"},
    {id:"token",label:"Fine-grained token (optional)",type:"password",secret:true,optional:true,placeholder:"Leave blank for public access"},
  ],read,
}];
