// The comparison, selection and Studio handoff all use the same denominator.
export const money = n => n == null ? '—' : '£' + n.toLocaleString('en-GB', {maximumFractionDigits:2})
export const number = n => n == null ? '—' : n.toLocaleString('en-GB')
export const ratio = (a,b) => b && a != null ? (a/b*100).toLocaleString('en-GB',{maximumFractionDigits:1})+'%' : '—'
export const names = {A:'Editorial', B:'Transit Route', C:'Sketch Ticket'}
export const views = ['stream','performance','visibility','experiments']
export const cleanView = view => views.includes(view) ? view : 'performance'

// Keep missing costs last in both orders. Preserve original order for ties.
export function orderAds(rows, model, sort) {
  if (!sort) return rows
  function value(r) {
    if (sort.column === 'cost') return model.rate(r)
    if (sort.column === 'spend') return r.spend
    return r[model.metric]
  }
  return [...rows].sort((a,b)=>{
    const left = value(a), right = value(b)
    if (left == null || right == null) return Number(left == null)-Number(right == null)
    return sort.descending ? right-left : left-right
  })
}

export function report(work, margin, ui) {
  const {rows,crm} = work
  const sample = margin && !work.imported
  const missing = rows.filter(r => r.qualified == null).length
  const canQualify = crm && rows.length > 0 && !missing
  const quality = canQualify && !ui.leads
  const metric = quality ? 'qualified' : 'leads'
  const unit = quality ? 'qualified lead' : 'lead'
  const rate = r => r[metric] ? r.spend/r[metric] : null
  const name = r => sample ? names[r.direction] : r.adId
  const label = r => sample ? name(r)+' · '+r.adId : r.adId+' · Direction '+r.direction
  const totals = rows.reduce((acc,r) => {
    acc.cents += Math.round(r.spend * 100)
    acc.leads += r.leads
    if (canQualify) acc.qualified += r.qualified
    return acc
  },{cents:0,leads:0,qualified:canQualify ? 0 : null})
  totals.spend = totals.cents/100
  const warning = !crm ? 'CRM is off. Lead costs alone can’t show lead quality.' :
    missing ? 'Missing qualified counts for '+missing+' of '+rows.length+' ads. Comparing all leads.' : ''
  const evidence = r => [
    label(r),money(r.spend)+' spent',number(r.leads)+' leads',
    crm && r.qualified != null ? number(r.qualified)+' qualified' : 'qualification unknown',
    rate(r) == null ? 'no cost per '+unit+' yet' : money(rate(r))+' per '+unit
  ].join(' · ')
  const source = sample ? 'UK · 1–14 Dec 2026 · Sample' : 'Imported CSV · GBP'
  const selected = rows.find(r=>r.adId === ui.ad) || rows[0]
  const candidates = rows.filter(r=>r !== selected && rate(r) != null)
  const peer = candidates.reduce((best,r)=>!best || rate(r)<rate(best) ? r : best, null)
  function reading() {
    if (!selected) return ''
    const cost = rate(selected)
    if (cost == null) return 'No '+unit+'s for this ad yet. Cost per '+unit+' is unavailable.'
    if (!peer) return rows.length>1 ? 'Only this ad has '+unit+'s. A cost comparison needs a second result.' :
      'Add another creative from the same period to compare costs.'
    const other = rate(peer)
    if (Math.round(other*100)===Math.round(cost*100)) return 'Both '+name(selected)+' and '+name(peer)+' cost '+money(cost)+' per '+unit+'.'
    const diff = Math.abs(cost-other)
    const gap = other && diff/other < 1 ? ratio(diff,other) : money(diff)
    return name(selected)+' costs '+gap+(cost<other?' less':' more')+' per '+unit+' than '+name(peer)+'.'
  }
  const comparison = selected ? [selected,peer,...candidates.filter(r=>r!==peer)].filter(Boolean).slice(0,3) : []
  const prompt = source+'. Compare cost per '+unit+'. '+comparison.map(evidence).join('. ')+'. What should I check before changing spend?'
  const brief = selected && source+' · '+evidence(selected)+'. '+(sample ?
    'Test a new opening line for UK team orders. Keep the audience, offer and “Pocket the idea.” fixed.' :
    'Test a new opening line. Keep the audience and offer fixed.')+' Compare cost per '+unit+' at equal spend.'
  return {sample,canQualify,quality,unit,metric,totals,name,rate,label,warning,reading:reading(),selected,peer,prompt,brief,source}
}
