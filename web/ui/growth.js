import { importPanel } from './growth-import.js'
import { readDaily } from './growth-daily.js'
import { stream } from './growth-stream.js'
import { sourceList } from './growth-connected.js'
import { experimentPlan } from './growth-plan.js'
import { daily } from './growth-series.js'
import { cleanView, views, money, number, ratio, names, report, orderAds } from './growth-report.js'

const pageSize = 6
const viewName = {stream:'Stream',performance:'Performance',visibility:'Visibility',experiments:'Experiments'}
const networks = {linkedin:'LinkedIn', x:'X', tiktok:'TikTok', instagram:'Instagram'}
const shortDate = iso => new Date(iso).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})

export function renderGrowth(ctx) {
  const {el:e, work:w, icon, margin} = ctx
  const ui = ctx.ui.growth ??= {}
  ui.view = cleanView(ui.view ?? 'stream')
  const root = e('section',{class:'gr-page','aria-label':'Growth'})
  const div = (cn,...kids) => e('div',{class:'gr-'+cn},...kids)
  const bar = (...kids) => div('bar',...kids)
  const stack = (...kids) => div('stack',...kids)
  const gap = () => div('spacer')
  const hint = text => e('small',{class:'gr-muted',text})
  const p = text => e('p',{text})
  const h2 = text => e('h2',{text})
  const button = (label,onclick,kind='',props={}) => e('button',{type:'button',class:'gr-btn '+kind,onclick,...props},label)
  const primary = (label,click,props) => button(label,click,'gr-cta',props)
  const link = (label,click,props) => button(label,click,'gr-link',props)
  const ask = (text,focus) => button([icon('chat',15),'Ask in Chats'],()=>{
    const prompt=typeof text==='function'?text():text
    if (ctx.live && !focus) return ctx.askReport(prompt)
    return ctx.ask(prompt,focus)
  })
  const title = (text,detail,actions) => div('heading',div('copy',e('h1',{text}),detail),actions)
  const fold = (label,kids,props={}) => e('details',{class:'gr-entry',...props},e('summary',{},icon('right',13),label),kids)
  const alert = text => div('stale',icon('info',15),e('span',{text}))
  const panel = (title,...contents) => {
    const dlg = ctx.modal(title,...contents)
    dlg.classList.add('gr-dialog')
    return dlg
  }
  function confirmChange(title,description,label,apply) {
    const dlg = panel(title,stack(p(description),bar(gap(),button('Cancel',()=>dlg.close()),primary(label,()=>{dlg.close();void apply()}))))
  }
  function go(view,ad) {
    if (ad !== undefined) { ui.ad = ad; ui.leads = false }
    if (view === ui.view && ad === undefined) return
    ui.view = view
    ctx.growthLocation?.(true)
    draw()
    const scroller = root.closest('#wb-content')
    if (scroller) scroller.scrollTop = 0
    root.querySelector('nav [aria-current]')?.focus({preventScroll:true})
  }
  function importCSV(mode) {
    const frame = div('stack')
    const dlg = panel('Import CSV',frame)
    const mount = dailyMode=>{
      const choose=flag=>button(flag?'Daily channels':'Paid placements',()=>mount(flag),'',{'aria-pressed':String(dailyMode===flag)})
      const tabs=e('div',{class:'gr-segment',role:'group','aria-label':'Report type','data-choice':dailyMode?'qualified':'leads'},choose(false),choose(true))
      const body=importPanel(ctx,()=>dlg.close(),dailyMode?saveDaily:saveAds,dailyMode?readDaily:null)
      frame.replaceChildren(tabs,body)
      body.querySelector('textarea')?.focus()
    }
    function saveDaily(data,example) {
      ui.daily={...data,example}
      try {
        const fields=Object.keys(data.metrics)
        const csv=[['date','channel',...fields].join(','),...data.dates.flatMap((day,j)=>data.channels.map((ch,i)=>
          [day,ch,...fields.map(key=>data.metrics[key][i][j])].join(',')))].join('\n')
        sessionStorage.setItem('growth-daily:'+ctx.project.id,JSON.stringify({csv,example}))
      } catch { ctx.notice('This daily report will be cleared on reload.') }
      dlg.close()
      Object.assign(ui,{source:'daily',view:'stream',stream:{}})
      ctx.growthLocation(true)
      ctx.refresh()
      return true
    }
    async function saveAds(rows) {
      if (!await ctx.act('import',{rows})) {
        // A version conflict replaces the underlying page. Rebind the preview
        // to its new snapshot and require a second confirmation.
        if (dlg.open && !root.isConnected) {
          const text = dlg.querySelector('textarea').value
          dlg.close()
          document.querySelector('#wb-content [aria-label="Import CSV"]')?.click()
          const retry = document.querySelector('.gr-dialog[open] .gr-import textarea')
          if (retry) {
            retry.value = text
            retry.dispatchEvent(new Event('input'))
            retry.before(alert('Import wasn’t saved. Review the current report before trying again.'))
          }
        }
        return false
      }
      dlg.close()
      Object.assign(ui,{leads:false,ad:null,view:'performance',source:'project',stream:{},trend:false,sort:null})
      ctx.growthLocation(true)
      ctx.refresh()
      ctx.notice('Report imported')
      return true
    }
    mount(mode==='daily' || (mode!=='paid' && ui.view==='stream' && ui.source==='daily'))
  }
  function restore() {
    const label = margin ? 'Restore sample' : 'Clear import'
    confirmChange(label+'?', 'This removes the current CSV report from this project. Saved revisions and findings will stay.',label,async()=>{
      if (await ctx.act('restore')) {
        Object.assign(ui,{ad:null,leads:false,trend:false,sort:null})
        ctx.refresh()
      }
    })
  }
  function makeBrief(model) {
    const {selected:r,brief:text} = model
    const send = async () => {
      if (await ctx.act('brief',{direction:r.direction,text,adId:r.adId})) ctx.go('studio')
    }
    if (w.direction!==r.direction && (w.approved || w.draft)) {
      return confirmChange('Switch direction?', 'This clears your approval and working draft. Your saved versions will stay in Studio.','Switch direction',send)
    }
    void send()
  }
  const all = w.rows
  function empty(heading,description,action) {
    const fan = ui.view==='experiments' && div('prints',...['B','C','A'].map(d=>ctx.art(d,null)))
    if (fan) fan.setAttribute('aria-hidden','true')
    return div('empty',fan,e('h1',{text:heading}),p(description),action)
  }
  function performance() {
    if(ctx.live && (!all.length || !ui.showSaved)) {
      return stack(title('Performance',hint('Traffic, ad spend and pipeline by source.'),
        all.length>0 && button('Saved report',()=>{ui.showSaved=true;draw()})),sourceList(ctx,'performance'))
    }
    if (!all.length) return empty('Compare your ads','Import spend and leads for the same period. Include qualified leads to see which creative brought in better prospects.',
      bar(primary([icon('doc',15),'Import CSV'],importCSV,{'aria-label':'Import CSV'}),link('Connections',()=>ctx.go('connections'))))

    const model = report(w,margin,ui)
    let ordered = all
    const {sample,selected:r,canQualify,name,warning} = model
    const previousId = ui.ad
    ui.ad = r.adId
    const restoreLabel = margin?'Restore sample':'Clear import'
    const crm = e('input',{type:'checkbox',checked:w.crm,role:'switch','aria-label':'Include CRM qualification',
      onchange:async()=>{
        crm.disabled = true
        ui.leads = false
        if (!await ctx.act('crm',{enabled:crm.checked})) { crm.checked = w.crm; crm.disabled = false }
        document.querySelector('#wb-content .gr-switch input')?.focus({preventScroll:true})
      }})
    const info = bar(hint(model.source),ctx.live && link('Connected sources',()=>{ui.showSaved=false;draw()}),w.imported && link(restoreLabel,restore))
    const header = title(sample?'Team orders':'Ad performance',info,
      e('label',{class:'gr-switch',title:'Use qualified lead counts when available'},crm,'CRM'))
    const warningText = w.evidence?.stale ? 'The baseline changed for '+w.evidence.row.adId+'. Review the current report before updating your brief.' :
      previousId && previousId!==r.adId ? 'The previously selected ad is missing from this report. Showing '+name(r)+'.' : ''
    const left = div('analysis')
    const preview = e('aside',{class:'gr-preview','aria-label':'Selected creative'})
    const details = e('div',{class:'gr-reading'})
    const chart = e('div',{class:'gr-trend-host'})
    const list = div('list')
    const segment = e('div',{class:'gr-segment',role:'group','aria-label':'Compare by'})
    const trace = div('trace')
    const trendButton = link([trace,'Daily trend'],()=>{
      ui.trend = !ui.trend
      paintTrend()
    },{'aria-expanded':String(!!ui.trend),'aria-controls':'gr-trend-box'})
    chart.id = 'gr-trend-box'
    function paintTrend() {
      trendButton.setAttribute('aria-expanded',String(!!ui.trend))
      chart.replaceChildren()
      if (!sample) return
      trace.replaceChildren(sparkline(model.quality))
      if (ui.trend) chart.append(trend(e,model.quality))
    }
    function select(ad,focus=false) {
      if (ad !== ui.ad) {
        ui.ad = ad
        paint()
        preview.querySelector('img')?.animate?.([{opacity:.72,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}],
          {duration:matchMedia('(prefers-reduced-motion:reduce)').matches?0:180,easing:'cubic-bezier(.18,.82,.2,1)'})
      }
      if (focus) list.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true})
    }
    function inspect() {
      const picture = div('proof')
      const detail = div('proof-detail')
      const back = link(icon('left',18),()=>step(-1),{'aria-label':'Previous ad'})
      const next = link(icon('right',18),()=>step(1),{'aria-label':'Next ad'})
      const dlg = panel(sample?'Creative preview':'Studio reference',picture,
        div('proof-controls',detail,all.length>1 && back,all.length>1 && next))
      dlg.classList.add('gr-inspect')
      function show() {
        const {selected,rate,unit} = model
        picture.replaceChildren(ctx.art(selected.direction,null))
        detail.replaceChildren(e('strong',{text:model.label(selected)}),
          hint(rate(selected)==null?'No '+unit+'s yet':money(rate(selected))+' per '+unit))
        back.disabled = ordered[0]===selected
        next.disabled = ordered.at(-1)===selected
      }
      function step(by) {
        const target = ordered[ordered.indexOf(model.selected)+by]
        if (target) { select(target.adId); show() }
      }
      dlg.addEventListener('keydown',event=>{
        if (!['ArrowLeft','ArrowRight'].includes(event.key)) return
        event.preventDefault()
        step(event.key==='ArrowLeft'?-1:1)
      })
      dlg.addEventListener('close',()=>preview.querySelector('.gr-enlarge')?.focus({preventScroll:true}),{once:true})
      show()
    }
    function sortButton(column,label) {
      const current = ui.sort?.column===column
      const desc = current ? !ui.sort.descending : column!=='cost'
      const action = current && desc===(column!=='cost') ? 'Restore original order' :
        'Sort by '+label.toLowerCase()+(desc?', highest first':', lowest first')
      return button([label,current && icon('up',11)],()=>{
        ui.sort = current && desc===(column!=='cost') ? null : {column,descending:desc}
        paint()
        list.querySelector('[data-column="'+column+'"]').focus({preventScroll:true})
      },'gr-sort',{'data-column':column,'aria-label':action,title:action,
        'data-order':current ? ui.sort.descending?'desc':'asc':null})
    }
    function pager(first,last) {
      const options = ordered.map(a=>e('option',{value:a.adId,selected:a.adId===ui.ad,text:model.label(a)}))
      return div('pagination',
        e('select',{'aria-label':'Jump to ad',onchange:ev=>select(ev.target.value,true)},options),gap(),
        hint((first+1)+'–'+last+' of '+all.length),
        link(icon('left'),()=>select(ordered[first-pageSize].adId,true),{disabled:!first,'aria-label':'Previous creatives'}),
        link(icon('right'),()=>select(ordered[last].adId,true),{disabled:last>=all.length,'aria-label':'Next creatives'}))
    }
    function paint() {
      Object.assign(model,report(w,margin,ui))
      const {quality,metric,unit,totals,rate,selected} = model
      segment.hidden = !canQualify
      if (canQualify) {
        segment.dataset.choice = quality?'qualified':'leads'
        segment.replaceChildren(
          button('Leads',()=>switchMetric(true),'',{'aria-pressed':String(!quality)}),
          button('Qualified leads',()=>switchMetric(false),'',{'aria-pressed':String(quality)}))
      }
      ordered = orderAds(all,model,ui.sort)
      const at = ordered.indexOf(selected)
      const first = Math.floor(at/pageSize)*pageSize
      const last = Math.min(first+pageSize,all.length)
      const heading = div('columns gr-labels',e('span',{text:sample?'Creative':'Ad ID'}),sortButton('spend','Spend'),
        sortButton('volume',quality?'Qualified':'Leads'),sortButton('cost','Cost each'))
      const rows = ordered.slice(first,last).map(a=>{
        const row = button([
          div('identifier',sample && ctx.art(a.direction,null),div('copy',e('strong',{text:name(a)}),hint(sample?a.adId:'Direction '+a.direction))),
          e('span',{text:money(a.spend)}),e('span',{text:number(a[metric])}),
          e('strong',{text:money(rate(a))}),e('span',{class:'gr-check'},a===selected && icon('check',13))
        ],()=>select(a.adId,true),'gr-record gr-columns',{'aria-pressed':String(a===selected),'aria-label':model.label(a)+', '+money(a.spend)+' spent, '+a[metric]+' '+unit+'s, '+money(rate(a))+' each',
          onkeydown:ev=>{
            if (!['ArrowDown','ArrowUp','Home','End'].includes(ev.key)) return
            ev.preventDefault()
            const index = ev.key==='Home'?0:ev.key==='End'?all.length-1:ordered.indexOf(a)+(ev.key==='ArrowDown'?1:-1)
            if (ordered[index]) select(ordered[index].adId,true)
          }})
        return row
      })
      const total = div('columns gr-total',e('span',{text:'Total'}),e('span',{text:money(totals.spend)}),
        e('span',{text:number(totals[metric])}),e('span',{text:money(rate(totals)),title:'Total spend divided by total '+unit+'s'}))
      list.replaceChildren(heading,...rows,total)
      if (all.length>pageSize) list.append(pager(first,last))
      const qualified = w.crm && selected.qualified != null
      const description = !selected.leads ? 'No leads yet.' : qualified
        ? number(selected.qualified)+' of '+number(selected.leads)+' leads qualified ('+ratio(selected.qualified,selected.leads)+').'
        : number(selected.leads)+' leads at '+money(selected.leads?selected.spend/selected.leads:null)+' each.'
      const art = ctx.art(selected.direction,null)
      const headline = name(selected)
      const enlarge = button(art,inspect,'gr-enlarge',{'aria-label':'Enlarge '+model.label(selected),title:'Enlarge preview'})
      preview.replaceChildren(enlarge,
        div('caption',e('strong',{text:headline}),hint(sample ? selected.adId : 'Studio reference · '+selected.direction)),
        div('actions',ask(model.prompt,{adId:selected.adId,direction:selected.direction,metric}),primary(['Brief Studio',icon('right',14)],()=>makeBrief(model))))
      const more = fold('Breakdown',stack(
        p(name(selected)+' · '+description),
        p(qualified && selected.leads ? 'Cost per lead '+money(selected.spend/selected.leads)+' · Cost per qualified lead '+money(selected.qualified?selected.spend/selected.qualified:null) : 'No qualification rate available.'),
        hint(sample ? 'Meta Ads · 7-day click window'+(qualified?' · CRM matched by ad ID':'') :
          'GBP totals by ad ID. The preview is a Studio template. The source creative is unverified.')),
        {open:!!ui.math,ontoggle:event=>{if(event.target.isConnected)ui.math=event.target.open}})
      details.replaceChildren(e('p',{class:'gr-insight','aria-live':'polite',text:model.reading}),more)
      paintTrend()
      ctx.growthLocation?.(false)
    }
    function switchMetric(leads) {
      if (leads===!model.quality) return
      ui.leads = leads
      paint()
      segment.querySelector('[aria-pressed="true"]').focus({preventScroll:true})
    }
    left.append(div('tools',canQualify ? segment : hint('Cost per lead'),gap(),sample && trendButton))
    if (warning) left.append(p(warning))
    left.append(chart,list,details)
    paint()
    return [header,warningText && alert(warningText),div('split',left,preview)]
  }

  function stats(items) {
    return e('dl',{class:'gr-stats'},items.map(([key,value])=>e('div',{},e('dt',{text:key}),e('dd',{text:value}))))
  }

  function visibility() {
    if (ctx.live) {
      const edit = e('textarea',{rows:7,maxlength:6000,'aria-label':'Search brief',
        placeholder:'Paste a buyer question, landing page and the sources you want to compare.',
        oninput:()=>{ui.searchDraft=edit.value;save.disabled=!edit.value.trim() || edit.value.trim()===w.searchBrief}},
        ui.searchDraft ?? w.searchBrief)
      const save = primary('Save brief',async()=>{
        if (!edit.value.trim()) return
        save.disabled=true
        if (await ctx.act('search',{text:edit.value.trim()})) {
          delete ui.searchDraft
          ctx.notice('Search brief saved')
        } else save.disabled=false
      },{disabled:!edit.value.trim() || edit.value.trim()===w.searchBrief})
      return stack(title('Search & AI visibility',hint('Compare organic clicks, landing pages and brand visibility in AI answers.')),
        sourceList(ctx,'visibility'),h2('Search brief'),
        p('Record the date, market and sources. Track brand mentions separately from citations and referral traffic.'),
        edit,bar(save,ask(()=>('Review this search visibility brief. Identify missing evidence and suggest the next check.\n'+edit.value.trim()).trim())))
    }
    if (!margin) return empty('Search visibility','Search and AI answers are available in the Margin Press sample.',button('View connections',()=>ctx.go('connections')))
    const query = 'Who ships 100 custom pocket notebooks to London?'
    const answer = 'Paperworks offers bulk notebooks with UK shipping. Confirm artwork deadlines before placing the order.'
    const second = 'Margin Press offers team orders for pocket notebooks. Ask for a quote for personalisation.'
    const updated = 'Paperworks and Margin Press both offer UK team orders. Check the delivery window with each supplier.'
    const brief = 'Update /team-orders for UK buyers asking “'+query+'” Verify minimum quantity, artwork deadlines and London delivery windows with operations. Add approved shipping terms and a quote link. Repeat the same question after publishing.'
    function editBrief() {
      const edit = e('textarea',{rows:7,maxlength:6000,'aria-label':'Search brief',
        oninput:()=>{ui.searchDraft = edit.value}},ui.searchDraft ?? (w.searchBrief || brief))
      const save = async () => {
        if (!edit.value.trim()) return edit.focus()
        if (await ctx.act('search',{text:edit.value.trim()})) {
          delete ui.searchDraft
          dlg.close()
          ctx.notice('Search brief saved')
        } else dlg.close()
      }
      const dlg = panel('Shipping guide brief',stack(hint('/team-orders · UK'),edit,bar(
        ask(()=>'Review search visibility for this UK sample · '+query+' '+(w.rechecked?updated:answer)+' '+edit.value),
        gap(),primary(w.searchBrief?'Update brief':'Save brief',save))))
      edit.focus()
    }
    const answerRow = (prompt,engine,text,cited,before) => fold([
      e('strong',{text:prompt}),hint(engine+' · '+(cited?'Cited':'Missing'))],stack(
      e('blockquote',{text}),hint('Sources · '+(engine==='ChatGPT'?'paperworks.example/shipping':'')+
        (engine==='ChatGPT' && cited?' · ':'')+(cited?'marginpress.example/team-orders':'')),
      before && p('Previous answer · '+before)))
    const queries = [['custom pocket notebooks',2100,84],['bulk notebooks uk',1200,36],['team stationery',800,16]]
    const table = e('table',{'aria-label':'Top queries for team orders'},
      e('thead',{},e('tr',{},['Query','Impressions','Clicks','CTR'].map(text=>e('th',{text})))),
      e('tbody',{},queries.map(([q,n,c])=>e('tr',{},[q,number(n),c,ratio(c,n)].map(text=>e('td',{text}))))))
    return [
      title('Search visibility',hint('UK · English · 1–14 Dec 2026 · Sample'),
        button('Review brief',editBrief,w.searchBrief?'':'gr-cta')),
      div('section',h2('Organic search'),
        stats([['Impressions','12,800'],['Clicks','576'],['CTR','4.5%'],['Team order clicks','172']]),
        fold('Top queries for /team-orders',stack(div('scroll',table),
          hint('Search Console · Top queries only. Other queries also sent clicks.'),
          p('Totals include 640 impressions and 24 clicks from Google AI search, with no query breakdown.')))),
      div('section',
        bar(h2('AI answers'),gap(),w.rechecked ? hint('Rechecked · 14 Dec') :
          w.searchBrief ? button([icon('again',14),'Recheck sample'],()=>ctx.act('recheck',{})) : hint('7 Dec')),
        p((w.rechecked?'2 of 2 answers cite':'1 of 2 answers cites')+' Margin Press. Gemini timed out and is excluded.'),
        div('answers',answerRow(query,'ChatGPT',w.rechecked?updated:answer,w.rechecked,w.rechecked && answer),
          answerRow('Where can I buy notebooks for a team retreat?','Perplexity',second,true)),
        hint('11 AI referrals · 2 quote requests. Site analytics can’t link these visits to a specific answer.'))]
  }

  function results({placement,days,spend,leads,qualified,needsReview}) {
    return div('result gr-stack',
      hint('Manual results · '+placement+' · '+days+(days === 1?' day':' days')),
      stats([['Spend',money(spend)],['Leads',number(leads)],['Qualified',number(qualified)],
        ['Cost per qualified',qualified ? money(spend/qualified) : '—']]),
      needsReview && alert('Results changed. Review and save the finding again.'))
  }

  function placementForm(receipt, draft) {
    const fields = {}
    const input = (key, label, options) => {
      const field = e('input',{name:key,required:true,value:draft.fields[key] ?? receipt.result?.[key],
        oninput:()=>{draft.fields[key]=field.value},...options})
      fields[key] = field
      return e('label',{},label,field)
    }
    const numeric = {type:'number',min:0,max:1e9,step:1}
    const submit = async ev => {
      ev.preventDefault()
      const {placement,spend,leads,qualified,days} = fields
      const id = placement.value.trim()
      if (!id) {
        placement.focus()
        return ctx.notice('Enter a placement ID.')
      }
      if (all.some(row=>row.adId===id) || w.receipts?.some(item=>item.id!==receipt.id &&
        (item.result?.placement===id || item.pastPlacements?.includes(id)))) {
        placement.focus()
        return ctx.notice('This placement is already in a report or experiment. Use a different ID.')
      }
      if (+qualified.value > +leads.value) {
        qualified.focus()
        return ctx.notice('Qualified leads cannot exceed total leads.')
      }
      draft.open = false
      const saved = await ctx.act('result',{receipt:receipt.id,placement:id,
        spend:+spend.value,leads:+leads.value,qualified:+qualified.value,days:+days.value})
      if (saved) { draft.fields = {}; ctx.notice('Manual results saved') }
      else { draft.open = true; ctx.refresh() }
    }
    return fold(receipt.result?'Edit placement results':'Add placement results',
      e('form',{class:'gr-stack gr-placement',onsubmit:submit},
        hint('Use a unique ID for this post. These figures stay separate from the baseline.'),
        div('fields',
          input('placement','Placement ID',{type:'text',maxlength:100,autocomplete:'off'}),
          input('days','Days',{...numeric,min:1,max:365}),
          input('spend','Spend (£)',{...numeric,step:.01}),
          input('leads','Leads',numeric),
          input('qualified','Qualified leads',numeric)),
        bar(e('button',{type:'submit',class:'gr-btn gr-cta'},'Save results'))),
      {open:draft.open,ontoggle:event=>{if(event.target.isConnected) draft.open=event.target.open}})
  }
  function findingEditor(receipt,draft) {
    const finding = e('textarea',{rows:3,maxlength:4000,'aria-label':'Finding',
      oninput:()=>{draft.finding=finding.value},placeholder:'What changed, and what will you test next?'},draft.finding ?? w.finding)
    const verdicts = ['Repeat','Change','Retire','Inconclusive']
    const select = e('select',{'aria-label':'Verdict',onchange:()=>{draft.verdict=select.value}},
      verdicts.map(v=>e('option',{selected:v===(draft.verdict || w.verdict || 'Inconclusive')},v)))
    const save = async () => {
      if (!finding.value.trim()) {finding.focus(); ctx.notice('Add a finding before saving.'); return}
      draft.editing = false
      if (await ctx.act('verdict',{verdict:select.value,finding:finding.value.trim()})) {
        delete draft.finding
        delete draft.verdict
        ctx.notice('Finding saved')
      } else { draft.editing = true; ctx.refresh() }
    }
    const start = () => { draft.editing=true; form.hidden=false; summary.hidden=true; finding.focus() }
    const summary = stack(bar(h2(w.verdict),gap(),link('Update finding',start)),p(w.finding),
      bar(ask('Plan a follow-up for '+receipt.network+'. Previous decision · '+w.verdict+'. '+w.finding)))
    const form = stack(bar(h2('Finding'),gap(),select),finding,
      bar(primary('Save finding',save),w.verdict && link('Cancel',()=>{
        delete draft.finding
        delete draft.verdict
        draft.editing=false
        draw()
      })))
    form.hidden = !!w.verdict && !draft.editing
    summary.hidden = !form.hidden
    return div('finding',summary,form)
  }
  function experiments() {
    if(ctx.live && (!ui.legacyExperiment || (!w.brief && !w.selected))) {
      const plan=experimentPlan(ctx,ui)
      if(w.brief || w.selected) return [plan,link('Previous template experiment',()=>{ui.legacyExperiment=true;draw()})]
      return plan
    }
    const receipt = w.receipt
    const rev = w.revisions.find(r=>r.id === (receipt?.revision || w.selected))
    const history = (w.receipts || []).filter(item=>item.id !== receipt?.id).reverse()
    const previous = rev && w.revisions.find(r=>r.id===rev.parent)
    const postLabel = post => (networks[post.network] || post.network)+' · '+shortDate(post.createdAt)
    const past = item => {
      const version = w.revisions.find(r=>r.id===item.revision)
      return fold([e('strong',{text:version?.headline || item.network}),hint(item.verdict || 'Awaiting finding')],
        stack(hint(postLabel(item)+' · '+item.id),e('blockquote',{text:item.text}),
          item.result && results(item.result), item.finding && p(item.finding)))
    }
    const archive = history.length ? div('section',h2('Past experiments'),div('answers',history.map(past))) : null
    if (!w.brief && !rev) return [empty('Test a creative','Choose an ad in Performance and brief Studio. Your revision and its results will appear here.',
      primary('Choose creative',()=>go('performance'))),archive]
    ui.notes ??= new Map()
    if (receipt && !ui.notes.has(receipt.id)) ui.notes.set(receipt.id,{fields:{}})
    const draft = receipt && ui.notes.get(receipt.id)
    const evidence = rev ? rev.evidence : w.evidence
    const baseline = evidence?.row
    const linked = baseline && all.some(r=>r.adId===baseline.adId && r.direction===baseline.direction)
    const state = receipt ? receipt.result?.needsReview ? 'Review finding' : w.verdict ? 'Finding saved' :
      receipt.result ? 'Results recorded' : 'Awaiting results' : w.approved ? 'Approved' : rev ? 'Draft' : 'Brief ready'
    const caption = rev ? 'Direction '+rev.direction+' · '+rev.shape+' · Revision '+(w.revisions.filter(r=>r.direction===rev.direction).indexOf(rev)+1) : 'Studio reference'
    return [
      ctx.live && link('Back to experiments',()=>{ui.legacyExperiment=false;draw()}),
      title('Creative test',hint(state),linked && link(evidence.stale?'View changed report':'View baseline',()=>go('performance',baseline.adId))),
      div('split gr-detail',stack(
        h2(rev?.headline || (margin ? names[w.direction] : 'Direction '+w.direction)),
        baseline && !linked && hint('Original baseline · '+baseline.adId+' is no longer in the report.'),
        !receipt && (rev?.brief || w.brief) && p(rev?.brief || w.brief),
        previous && hint('Previous headline · '+previous.headline),
        receipt && fold('Simulated post · '+postLabel(receipt),stack(
          e('blockquote',{text:receipt.text}),hint('Receipt · '+receipt.id),hint('Revision · '+rev.id),
          rev.brief && p(rev.brief),bar(button('View in Socials',()=>ctx.go('socials'))))),
        !receipt && bar(primary(w.approved?'Review in Socials':'Open Studio',()=>ctx.go(w.approved?'socials':'studio'))),
        receipt?.result && results(receipt.result),
        receipt && !receipt.result && hint('No results yet. Add a placement or note what’s missing.'),
        receipt && placementForm(receipt,draft),
        receipt && findingEditor(receipt,draft),
        w.verdict && fold('Reuse this workflow',stack(
          p('Compare costs, brief a revision and review a draft. Each run needs fresh approval.'),
          bar(button(w.workflow?'Remove workflow':'Save workflow',()=>ctx.act('workflow',{enabled:!w.workflow})),
            w.workflow && button('Open Skills',()=>ctx.go('skills')))),{open:w.workflow})),
        div('preview',ctx.art(rev?.direction || w.direction,rev || null,rev?.shape || '4:5'),hint(caption))),
      archive]
  }
  function draw() {
    root.dispose?.()
    if (!ctx.live && ui.view==='stream' && !ui.daily) {
      try {
        const saved=JSON.parse(sessionStorage.getItem('growth-daily:'+ctx.project.id))
        if (saved) ui.daily={...readDaily(saved.csv),example:saved.example===true}
      } catch { /* A closed or unavailable session still supports temporary reports. */ }
    }
    const loading=ctx.live && !ctx.ui.connections
    const startExperiment=ctx.live && ((choice,fields,row)=>{
      ui.plan={source:choice.id,fields,row,stamp:choice.syncedAt}
      ui.legacyExperiment=false
      go('experiments')
    })
    const active = !loading && ui.view==='stream' ? stream({...ctx,startExperiment},ui,go,importCSV) : null
    const acceptsImport = ui.view==='performance' ? all.length>0 : active &&
      ((ui.source==='daily' && ui.daily) || ((!ui.source || ui.source==='project') && all.length>0))
    root.dispose = active?.dispose
    const nav = e('nav',{'aria-label':'Growth views'},
      ...views.map(view=>button(viewName[view],()=>go(view),'gr-nav',{'aria-current':ui.view===view?'page':null})),
      gap(),ctx.live && button([icon('plug',15),e('span',{text:'Connect source'})],()=>ctx.configure("growth-sources"),'gr-import-btn gr-link',{'aria-label':'Connect source'}),
      !ctx.live && acceptsImport && button([icon('doc',15),e('span',{text:'Import CSV'})],
        importCSV,'gr-import-btn gr-link',{'aria-label':'Import CSV',title:'Import CSV'}),active?.exportButton)
    if (loading) {
      const placeholder=div('stack',hint('Reading project sources…'))
      root.replaceChildren(nav,placeholder)
      ctx.readReports().then(data=>{
        if(!placeholder.isConnected)return
        ctx.ui.connections=data
        draw()
      }).catch(()=>{
        if(placeholder.isConnected)placeholder.replaceChildren(p('Couldn’t load project sources.'),button('Retry',draw))
      })
      return
    }
    const body = active ? active.wrap : ui.view==='visibility' ? visibility() : ui.view==='experiments' ? experiments() : performance()
    root.replaceChildren(nav,...[body].flat().filter(Boolean))
  }
  draw()
  return root
}

// Synthetic cumulative snapshots only for the seeded report. No extrapolation from CSV totals.
function seriesFor(quality) {
  return (quality ? daily.qualified : daily.leads).map(values=>{
    let count = 0
    return values.map(v=>count+=v)
  })
}

function sparkline(quality) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','0 0 42 18')
  svg.setAttribute('aria-hidden','true')
  seriesFor(quality).forEach((values,i)=>{
    const trace = document.createElementNS(ns,'polyline')
    trace.setAttribute('points',values.map((v,k)=>[k*3+1,16-14*v/(quality?12:48)].join(',')).join(' '))
    trace.setAttribute('stroke',i?'var(--ink-3)':'var(--gr-gold)')
    trace.setAttribute('stroke-width','1.5')
    trace.setAttribute('fill','none')
    svg.append(trace)
  })
  return svg
}

function trend(e,quality) {
  const series = seriesFor(quality)
  const top = quality ? 12 : 48
  const svg = (tag,attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg',tag)
    Object.entries(attrs).forEach(([k,v])=>node.setAttribute(k,v))
    return node
  }
  const chart = svg('svg',{viewBox:'0 0 650 144',preserveAspectRatio:'none','aria-hidden':'true'})
  const x = i=> i*50, y = n=>138-n/top*130
  const legend = e('div',{class:'gr-legend','aria-live':'polite'})
  const guide = svg('path',{d:'M0 0V144',stroke:'var(--line-strong)'})
  const dots = []
  for(let i=0;i<4;i++) chart.append(svg('path',{d:'M0 '+y(i*top/3)+'H650',stroke:'var(--line)','stroke-dasharray':i?'3 4':'none'}))
  series.forEach((values,k)=>{
    const line = values.map((n,i)=>(i?'L':'M')+x(i)+' '+y(n)).join(' ')
    const color = k?'var(--ink-2)':'var(--gr-gold)'
    if (!k) chart.append(svg('path',{d:line+' L650 138H0Z',fill:'var(--you)',opacity:'.15'}))
    chart.append(svg('path',{d:line,fill:'none',stroke:color,'stroke-width':2.3,'stroke-linejoin':'round','vector-effect':'non-scaling-stroke','stroke-dasharray':k?'5 4':'none'}))
    dots.push(svg('circle',{cy:0,r:4,fill:color,stroke:'var(--surface)','stroke-width':1.5}))
  })
  chart.append(guide,...dots)
  const range = e('input',{type:'range',min:1,max:14,value:14,'aria-label':'Cumulative results on day',oninput:update})
  function update() {
    const i = Number(range.value)-1
    const a=series[0][i], b=series[1][i]
    guide.setAttribute('transform','translate('+x(i)+')')
    dots.forEach((dot,k)=>{dot.setAttribute('cx',x(i));dot.setAttribute('cy',y(series[k][i]))})
    legend.replaceChildren(e('span',{},(i+1)+' Dec'),e('b',{},'Editorial · '+a),e('b',{},'Transit Route · '+b))
    range.setAttribute('aria-valuetext',(i+1)+' December, Editorial '+a+', Transit Route '+b)
  }
  const plot = e('div',{class:'gr-plot',onpointermove:ev=>{
    if(ev.pointerType==='mouse'){
      const rect=chart.getBoundingClientRect()
      range.value = 1+Math.round((ev.clientX-rect.left)/rect.width*13)
      update()
    }
  },onpointerleave:()=>{if(document.activeElement!==range){range.value=14;update()}}},chart,range,
    e('div',{class:'gr-axis'},[top,2*top/3,top/3,0].map(n=>e('span',{},n))))
  update()
  return e('div',{class:'gr-trend'},plot,e('div',{class:'gr-dates'},['1 Dec','4','7','10','14 Dec'].map(d=>e('span',{},d))),legend)
}
