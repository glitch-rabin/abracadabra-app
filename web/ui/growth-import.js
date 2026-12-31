// File and paste use the same parser. Only normalized metrics and ad IDs leave this dialog.
const MAX_BYTES = 150_000
const TOO_LARGE = 'Use a CSV or TSV up to 150 KB.'
const sample = 'direction,adId,spend,leads,qualified\nA,AD-1,360,24,9\nB,AD-2,360,36,6'

// A quote can only open a field or escape another quote. Keep the original line
// number so corrections still point to the right place after blank lines.
export function records(text) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const header = text.split('\n').find(line => line.trim()) || ''
  const delimiter = header.includes('\t') ? '\t' : ','
  const rows = []
  let cells = [], field = '', quoted = false, closed = false, line = 1, start = 1
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n'
    if (quoted) {
      if (c === '"' && text[i+1] === '"') { field += '"'; i++ }
      else if (c === '"') { quoted = false; closed = true }
      else { field += c; if (c === '\n') line++ }
    } else if (c === delimiter || c === '\n') {
      cells.push(field.trim())
      field = ''
      closed = false
      if (c === '\n') {
        if (cells.some(Boolean)) rows.push({cells, line:start})
        if (rows.length > 501) throw Error('Import up to 500 rows at a time.')
        cells = []
        start = ++line
      }
    } else if (closed) {
      if (!/\s/.test(c)) throw Error('Row ' + start + ' · Unexpected text after a closing quote.')
    } else if (c === '"') {
      if (field.trim()) throw Error('Row ' + start + ' · Check the quotes around this field.')
      quoted = true
    } else field += c
  }
  if (quoted) throw Error('Row ' + start + ' · Add the missing closing quote.')
  return rows
}

export function readReport(text) {
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) throw Error(TOO_LARGE)
  if (text.includes('\0')) throw Error('Export the report as a UTF-8 CSV or TSV.')
  const lines = records(text)
  const headers = (lines.shift()?.cells || []).map(h => h.toLowerCase().replace(/[\s_-]/g, ''))
  if (headers.includes('')) throw Error('Give each column a name in the first row.')
  if (new Set(headers).size !== headers.length) throw Error('Remove duplicate column names in the first row.')
  const column = (label, ...names) => {
    const matches = headers.filter(h => names.includes(h))
    if (matches.length > 1) throw Error('Keep just one ' + label + ' column.')
    return headers.indexOf(matches[0])
  }
  const dir = column('direction', 'direction', 'creative', 'variant')
  const id = column('ad ID', 'adid', 'ad', 'id')
  const cost = column('spend', 'spend', 'cost', 'spendgbp')
  const count = column('leads', 'leads')
  const q = column('qualified', 'qualified', 'qualifiedleads')
  const missing = ['direction', 'adId', 'spend', 'leads'].filter((_, i) => [dir,id,cost,count][i] === -1)
  if (missing.length) throw Error('Missing columns · ' + missing.join(', '))
  if (!lines.length) throw Error('Add at least one ad below the column names.')
  const index = new Map()
  for (const {cells, line} of lines) {
    const fail = message => { throw Error('Row ' + line + ' · ' + message) }
    if (cells.length !== headers.length) fail('Expected ' + headers.length + ' columns. Found ' + cells.length + '.')
    const direction = cells[dir].toUpperCase(), adId = cells[id]
    if (!['A','B','C'].includes(direction)) fail('Set direction to A, B or C.')
    if (!adId || adId.length > 100) fail('Enter an ad ID of 1–100 characters.')
    const amount = cells[cost].replace(/^£\s*/, '')
    if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) > 1e9) fail('Enter spend in GBP from 0 to 1 billion, e.g. 480.50.')
    if (!/^\d+$/.test(cells[count]) || Number(cells[count]) > 1e9) fail('Enter a whole lead count from 0 to 1 billion.')
    const spend = Number(amount), leads = Number(cells[count])
    const qualified = cells[q] ? Number(cells[q]) : null
    if (qualified != null && (!/^\d+$/.test(cells[q]) || qualified > leads)) fail('Qualified leads must be a whole number between 0 and ' + leads + '.')
    const row = {direction, adId, spend, leads, qualified}
    if (index.has(adId) && JSON.stringify(index.get(adId)) !== JSON.stringify(row)) fail('Resolve conflicting totals or directions for ' + adId + '.')
    index.set(adId, row)
  }
  return {rows:[...index.values()], duplicates:lines.length - index.size}
}

export const exampleDaily = [
  'date,channel,sessions,leads,spend,revenue',
  ...[58,71,63,89,65,78,97].flatMap((n,i)=>[
    ['2026-12-'+(i+8).toString().padStart(2,'0'),'Paid social',n,Math.floor(n/8),60,Math.floor(n/18)*42],
    ['2026-12-'+(i+8).toString().padStart(2,'0'),'Organic search',35+i*3,3+i,0,54+i*12]
  ].map(row=>row.join(',')))
].join('\n')

export function importPanel(ctx, cancel, confirm, dailyParser) {
  const e = ctx.el
  const daily = Boolean(dailyParser)
  const exampleText = daily ? exampleDaily : sample
  let rows = [], generation = 0, saving = false
  const paste = e('textarea', {rows:3, placeholder:exampleText, 'aria-label':daily?'Daily results CSV':'Paid results CSV',
    'aria-describedby':'gr-csv-info', oninput:preview, spellcheck:'false', autocapitalize:'none'})
  const info = e('p', {id:'gr-csv-info', 'aria-live':'polite', hidden:true})
  const table = e('div', {class:'gr-scroll', hidden:true})
  const file = e('input', {type:'file', accept:'.csv,.tsv,.txt', hidden:true, onchange:chooseFile})
  const button = (label, onclick, kind='gr-btn') => e('button', {type:'button', class:kind, onclick},label)
  const choose = button('Choose file…', () => file.click())
  const example = button('Try example', () => { paste.value = exampleText; preview() }, 'gr-btn gr-link')
  const back = button('Cancel', () => { generation++; cancel() })
  const apply = button('Import results', submit, 'gr-btn gr-cta')
  apply.disabled = true

  function status(text, error=false) {
    info.hidden = !text
    info.className = error ? 'gr-error' : 'gr-muted'
    info.textContent = text
    paste.setAttribute('aria-invalid', String(error))
  }

  function clear() {
    rows = []
    table.replaceChildren()
    table.hidden = true
    apply.disabled = true
  }

  function preview() {
    generation++
    clear()
    if (!paste.value.trim()) return status('')
    try {
      if (daily) {
        const data = dailyParser(paste.value)
        const metrics = Object.keys(data.metrics)
        const row = (tag,fields)=>e('tr',{},fields.map(value=>e(tag,{text:value})))
        status(data.dates.length+' days · '+data.channels.length+' channels · '+metrics.join(', '))
        table.append(e('table',{'aria-label':'Daily totals preview'},
          e('thead',{},row('th',['Channel',...metrics.map(k=>k[0].toUpperCase()+k.slice(1))])),
          e('tbody',{},data.channels.map((label,i)=>row('td',[label,...metrics.map(k=>
            (['spend','revenue'].includes(k)?'£':'')+data.metrics[k][i].reduce((a,b)=>a+b,0).toLocaleString('en-GB',{maximumFractionDigits:2}))])))))
        rows = [data]
        table.hidden=false
        apply.disabled=false
        return
      }
      const report = readReport(paste.value)
      rows = report.rows
      const missing = rows.filter(r => r.qualified == null).length
      const details = [
        rows.length + (rows.length === 1 ? ' ad' : ' ads'),
        rows.length > 3 && 'Showing first 3',
        report.duplicates > 0 && report.duplicates + (report.duplicates === 1 ? ' duplicate skipped' : ' duplicates skipped'),
        missing > 0 && 'Missing qualified counts for ' + missing,
      ]
      status(details.filter(Boolean).join(' · '))
      const row = (tag, fields) => e('tr', {}, fields.map(value => e(tag, {}, String(value ?? '—'))))
      table.append(e('table', {'aria-label':'Import preview'},
        e('thead', {}, row('th', ['Direction','Ad ID','Spend (£)','Leads','Qualified'])),
        e('tbody', {}, rows.slice(0,3).map(r => row('td', [r.direction,r.adId,r.spend,r.leads,r.qualified])))))
      table.hidden = false
      apply.disabled = false
    } catch (err) { status(err.message, true) }
  }

  async function chooseFile() {
    const selected = file.files[0]
    if (!selected || saving) return
    const request = ++generation
    file.value = ''
    clear()
    status('Reading file…')
    try {
      if (selected.size > MAX_BYTES) throw Error(TOO_LARGE)
      const text = await selected.text()
      if (request !== generation) return
      paste.value = text
      preview()
    } catch (err) {
      if (request === generation) status(err.message === TOO_LARGE ? TOO_LARGE : 'Couldn’t read that file. Try pasting the rows.', true)
    }
  }

  async function submit() {
    if (saving || !rows.length) return
    generation++
    saving = true
    const controls = [paste, choose, example, back, apply]
    controls.forEach(control => { control.disabled = true })
    apply.textContent = 'Importing…'
    try {
      if (await confirm(daily ? rows[0] : rows, daily && paste.value.trim()===exampleText)) return
      status('Import failed. Review the report and try again.', true)
    } catch (err) { status(err.message, true) }
    saving = false
    controls.forEach(control => { control.disabled = false })
    apply.textContent = 'Import results'
  }

  return e('section', {class:'gr-import gr-stack'},
    e('p', {}, daily ? 'One row per date and channel. Include 2–90 consecutive days and up to five channels. Use GBP for spend and revenue.' :
      'Paste rows or choose a file. Use one date range, GBP spend and directions A–C. Qualified counts are optional.'),
    daily && e('details',{class:'gr-entry'},e('summary',{},'Supported columns and channels'),
      e('p',{},'Include date (YYYY-MM-DD), channel and at least one of sessions, leads, qualified, conversions, spend, revenue, impressions or clicks.'),
      e('p',{},'Use Direct, Organic search, Paid search, Organic social, Paid social, Referral, AI referrals, Email, Display, Affiliates or Other.')),
    e('div', {class:'gr-bar'}, file, choose, example),
    paste, info, table,
    e('small', {class:'gr-muted'}, daily ? 'This replaces the daily report for this project in this tab. Paid placements stay unchanged.' : ctx.work.imported
      ? 'This replaces your previous import. Only the original report can be restored.'
      : ctx.work.rows?.length ? 'This replaces the sample report. You can restore it later.' : 'Up to 500 rows · 150 KB'),
    e('div', {class:'gr-bar'}, e('span', {class:'gr-spacer'}), back, apply))
}
