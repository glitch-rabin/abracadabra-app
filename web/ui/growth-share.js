// Draw a fresh, self-contained image. Never capture the window, page or sidebar.
const cream = '#f4f3ed'
const secondary = '#c4c4c5'
const quiet = '#acacb1'
const gold = '#ffda54'
const sans = '"Growth Inter", system-ui, sans-serif'
const mono = '"Growth Mono", ui-monospace, monospace'

function paint(canvas, model, plot, square, showName) {
  canvas.width = square ? 1080 : 1600
  canvas.height = square ? 1080 : 900
  const {width, height} = canvas
  const c = canvas.getContext('2d')
  const left = square ? 64 : 76
  const right = width-left
  const inner = right-left
  const lines = model.lines.slice(0,5)
  c.fillStyle = '#161618'
  c.fillRect(0,0,width,height)

  // Bound each column independently so a long project name cannot displace
  // dates, attribution, totals or other series.
  function text(value,x,y,size,max,{color=cream,weight=500,font=sans,align='left',tracking=0}={}) {
    let s = String(value ?? '').replace(/\s+/g,' ').trim()
    if (!s) return
    c.fillStyle = color
    c.textAlign = align
    c.letterSpacing = tracking+'px'
    const min = Math.round(size*.73)
    c.font = weight+' '+size+'px '+font
    while (size>min && c.measureText(s).width>max) c.font = weight+' '+(--size)+'px '+font
    if (c.measureText(s).width>max) {
      const chars = Array.from(s).slice(0,100)
      while (chars.length && c.measureText(chars.join('')+'…').width>max) chars.pop()
      s = chars.join('')+'…'
    }
    c.fillText(s,x,y)
  }
  const rule = y => {
    c.fillStyle = '#353538'
    c.fillRect(left,y,inner,1)
  }
  const marker = (x,y,color) => {
    c.fillStyle = color
    c.beginPath()
    c.arc(x+8,y-9,8,0,Math.PI*2)
    c.fill()
  }
  const top = square ? 96 : 98
  const baseline = square ? 233 : 247
  const column = inner*.59
  const info = {color:secondary,font:mono,weight:400,align:'right'}
  text(model.latest?model.title+" · Latest / 100":model.title,left,top,square ? 37 : 40,showName ? column : inner,{color:secondary,tracking:-.8})
  if (showName) text(model.name,right,top,30,inner-column-32,{color:quiet,align:'right'})
  text(model.value,left,baseline,square ? 125 : 148,column,{weight:620,tracking:-4})
  text(model.period,right,baseline-5,square ? 25 : 27,inner-column-26,info)

  const first = 936-(Math.max(1,lines.length)-1)*52
  const y = square ? 284 : 294
  const bottom = (square ? first-90 : 638) + (model.start || model.end ? 0 : 37)
  c.save()
  c.letterSpacing = '0px'
  c.textAlign = 'left'
  plot(c,{x:left,y,width:inner,height:bottom-y},true)
  c.restore()
  text(model.start,left,bottom+39,22,inner/2-10,{...info,color:quiet,align:'left'})
  text(model.end,right,bottom+39,22,inner/2-10,{...info,color:quiet})

  lines.forEach(({label,value,color},i)=>{
    if (square) {
      const line = first+i*52
      marker(left,line,color)
      text(label,left+33,line,28,inner*.62,{color:secondary})
      text(value,right,line,29,inner*.32,{align:'right',weight:580})
    } else {
      const step = (inner+20)/lines.length
      const x = left+i*step
      marker(x,733,color)
      text(label,x+31,733,26,step-51,{color:secondary})
      text(value,x+31,778,34,step-51,{weight:580,tracking:-.6})
    }
  })
  rule(height-89)
  // Same 20-unit crossing strokes used by .brand in index.html.
  c.save()
  c.translate(left,height-60)
  c.scale(1.45,1.45)
  c.lineWidth = 3
  c.lineCap = 'round'
  for (const [color,a,b] of [[gold,15.5,4.5],[cream,4.5,15.5]]) {
    c.strokeStyle = color
    c.beginPath()
    c.moveTo(3,a)
    c.lineTo(17,b)
    c.stroke()
  }
  c.restore()
  text('abracadabra',left+39,height-36,27,inner/2-40,{weight:610,tracking:-.7})
  const detail = model.partial ? ' · Partial count' : model.key==='rooms' ? ' · By last update' : ''
  text((model.source || 'Source unavailable')+detail,right,height-36,23,inner/2,{...info,color:gold})
}

export function openShare(ctx, model, renderPlot) {
  const {el:e,icon} = ctx
  const canvas = e('canvas',{role:'img','aria-label':[model.title,model.value,model.period,model.source].join(' · ')})
  const dimensions = e('small',{class:'gs-size'})
  const feedback = e('span',{class:'gs-feedback',role:'status'})
  const name = e('input',{type:'checkbox',onchange:render})
  const format = (id,label,checked) => e('label',{},
    e('input',{type:'radio',name:'growth-share-size',value:id,checked,onchange:render}),
    e('span',{},label))
  const sizes = e('div',{class:'gs-sizes',role:'radiogroup','aria-label':'Image format'},
    format('landscape','Landscape',true),format('square','Square',false))
  const canCopy = navigator.clipboard?.write && typeof ClipboardItem !== 'undefined' &&
    (!ClipboardItem.supports || ClipboardItem.supports('image/png'))
  const copy = canCopy && e('button',{type:'button',class:'gr-btn gs-copy',onclick:copyPNG},icon('copy',15),'Copy image')
  const save = e('button',{type:'button',class:'gr-btn gr-cta gs-save',onclick:savePNG},'Save PNG')
  const dialog = ctx.modal('Export chart',
    e('div',{class:'gs-stage'},canvas),
    e('div',{class:'gs-options'},sizes,dimensions),
    e('div',{class:'gs-actions'},
      model.name && e('label',{class:'gs-name'},name,'Include project name'),
      e('div',{class:'gs-buttons'},copy,save)),
    feedback)
  dialog.classList.add('gr-dialog','gs-dialog')
  let generation = 0
  let png
  function render() {
    const version = ++generation
    const square = sizes.querySelector('input:checked').value==='square'
    png = null
    save.disabled = true
    if (copy) copy.disabled = true
    feedback.textContent = ''
    try {
      paint(canvas,model,renderPlot,square,name.checked)
      dimensions.textContent = canvas.width+' × '+canvas.height+' px'
      // Encode the exact preview ahead of time. A stale callback must never
      // re-enable an image containing a name the user has just hidden.
      canvas.toBlob(blob=>{
        if (version!==generation || !dialog.open) return
        if (!blob) { feedback.textContent = 'Couldn’t create the PNG. Reopen the export to try again.'; return }
        png = blob
        save.disabled = false
        if (copy) copy.disabled = false
      },'image/png')
    } catch {
      feedback.textContent = 'Couldn’t render this chart. Reopen the export to try again.'
    }
  }
  async function copyPNG() {
    if (!png) return
    const version = generation
    try {
      await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
      if (generation===version) feedback.textContent = 'Image copied.'
    } catch {
      if (generation===version) feedback.textContent = 'Clipboard unavailable. Use Save PNG instead.'
    }
  }
  function savePNG() {
    if (!png) return
    const url = URL.createObjectURL(png)
    const anchor = e('a',{href:url,download:'abracadabra-growth-'+canvas.width+'x'+canvas.height+'.png'})
    anchor.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
  render()
  if (document.fonts) {
    Promise.allSettled([document.fonts.load('600 38px "Growth Inter"'),document.fonts.load('400 24px "Growth Mono"')])
      .then(()=>{ if (dialog.open) render() })
  }
  return dialog
}
