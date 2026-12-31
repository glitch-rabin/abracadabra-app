// Read only the two optional aggregate files in the configured directory.
// The desktop runtime has no dependency on the sandbox snapshot collector.
import fs from 'node:fs'
import path from 'node:path'

const check = condition => { if (!condition) throw new Error('Invalid aggregate file') }
function counts(input,fields) {
  return Object.fromEntries(fields.split(' ').map(key=>{
    const value = input[key]
    check(Number.isSafeInteger(value) && value>=0)
    return [key,value]
  }))
}

function validDay(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day
}

function knownZone(zone) {
  if (typeof zone !== 'string' || zone.length > 64) return false
  try { new Intl.DateTimeFormat('en',{timeZone:zone}); return true } catch { return false }
}

// Rebuild a snapshot from the permitted counts. Only sequential anonymous
// labels survive, regardless of any extra project metadata in the file.
function snapshotSummary(data) {
  const { capturedAt, projects, timeZone } = data
  check(typeof capturedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(capturedAt) &&
    validDay(capturedAt.slice(0,10)) && Number.isFinite(Date.parse(capturedAt)) && Array.isArray(projects))
  return {
    capturedAt:new Date(capturedAt).toISOString(),
    // The zone the snapshot's days are counted in, when it names one this machine knows.
    ...(knownZone(timeZone) ? { timeZone } : {}),
    projects:projects.map((project,index)=>{
      let letters = ''
      for (let n=index+1; n; n=Math.floor((n-1)/26)) letters = String.fromCharCode(65+(n-1)%26) + letters
      const label = 'Project ' + letters
      check(project.label===label && typeof project.limited==='boolean' && Array.isArray(project.days))
      let last = ''
      const days = project.days.map(day=>{
        check(validDay(day.date) && day.date>last)
        last = day.date
        return {date:day.date,...counts(day,'rooms picture video page sound')}
      })
      return {label,limited:project.limited,days}
    })
  }
}

export function archiveSummary(data) {
  // Only the known date windows are supported by this archived report.
  const pages = ['Conversational search','Prompt','Build vs. buy','Prompt adherence','Agent harness']
  check(Array.isArray(data.crawl) && data.crawl.length===14 && Array.isArray(data.pages) && data.pages.length===pages.length)
  const crawl = data.crawl.map((day,i)=>{
    const date = new Date(Date.UTC(2026,9,20+i)).toISOString().slice(0,10)
    check(day.date===date)
    return {date,...counts(day,'requests bytes ms')}
  })
  const position = data.web.position
  check(Number.isFinite(position) && position>=0)
  const glossary = counts(data.glossary,'impressions total clicks')
  check(glossary.total>=glossary.impressions && glossary.impressions>0)
  return {
    crawl,glossary,
    pages:pages.map((name,i)=>({name,...counts(data.pages[i],'impressions')})),
    analytics:counts(data.analytics,'users views events keyEvents direct social'),
    web:{...counts(data.web,'impressions clicks'),position},
    ai:counts(data.ai,'impressions urls'),
    index:counts(data.index,'indexed excluded')
  }
}

export function growthSources(folder) {
  function read(name,validate) {
    try {
      if (typeof folder!=='string' || !folder || !fs.lstatSync(path.resolve(folder)).isDirectory()) return null
      const file = path.join(folder,name)
      const stat = fs.lstatSync(file)
      if (!stat.isFile() || stat.nlink!==1 || stat.size>1_000_000) return null
      const fd = fs.openSync(file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      try { return validate(JSON.parse(fs.readFileSync(fd,'utf8'))) }
      finally { fs.closeSync(fd) }
    } catch { return null }
  }
  return {
    local:read('growth-snapshot.json',snapshotSummary),
    archive:read('growth-archive.json',archiveSummary)
  }
}
