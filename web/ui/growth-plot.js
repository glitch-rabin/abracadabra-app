// One geometry for the live plot and the exported print. Every ordinate
// represents a daily count. Interpolation never overshoots its two samples.
export function domain(model) {
  if (model.latest) return 100
  const maximum = Math.max(1,...(model.mode==='rank'?model.lines.map(l=>l.total):model.totals))
  const power = 10**Math.floor(Math.log10(maximum))
  const tick = [1,1.2,1.5,1.8,2,2.4,3,3.6,4,5,6,7,8,9,10].find(n=>n*power>=maximum)
  return Math.ceil((tick || 10)*power)
}
export function fraction(model,i) {
  const length = model.mode==='rank'?model.lines.length:model.dates.length
  return model.mode==='area'?i/(length-1):(i+.5)/length
}

function wave(path,points,first) {
  const slopes=points.slice(1).map((p,i)=>p[1]-points[i][1])
  const tangent=i=>{
    if (!i || i===slopes.length) return slopes[i?i-1:0]
    const a=slopes[i-1], b=slopes[i]
    return a*b>0?2*a*b/(a+b):0
  }
  if (first) path.moveTo(...points[0])
  else path.lineTo(...points[0])
  for (let i=1;i<points.length;i++) {
    const [x0,y0]=points[i-1], [x,y]=points[i], size=(x-x0)/3
    path.bezierCurveTo(x0+size,y0+tangent(i-1)/3,x-size,y-tangent(i)/3,x,y)
  }
}

export function paintPlot(c,box,model,dark=true,highlight=-1) {
  const {x,y,width,height} = box
  const {mode,lines} = model
  const peak=domain(model)
  const rank=mode==='rank'
  const count=rank?lines.length:model.dates.length
  const dx = i=>x+fraction(model,i)*width
  const dy = n=>y+height*(1-n/peak)
  const gap = Math.max(.8,height/235)
  c.save()
  c.beginPath()
  c.rect(x,y,width,height)
  c.clip()
  // Etched guide lines remain visible only where there is no fill.
  c.lineWidth=1
  c.strokeStyle=dark?'rgba(255,255,255,.115)':'rgba(38,36,31,.14)'
  c.setLineDash([2,4])
  const ticks=peak%4===0?4:peak%2===0?2:1
  for (let i=0;i<ticks;i++) {
    c.beginPath()
    c.moveTo(x,y+height*i/ticks+.5)
    c.lineTo(x+width,y+height*i/ticks+.5)
    c.stroke()
  }
  c.setLineDash([])
  const base = Array(count).fill(0)
  for (let k=lines.length-1;k>=0;k--) {
    const line = lines[k]
    const values = rank ? base.map((_,i)=>i===k?line.total:0) : line.values
    const top = values.map((v,i)=>v+base[i])
    const path = new Path2D()
    if (mode==='area') {
      // Build each band independently of the others. Its lower edge is
      // identical to the preceding upper edge.
      wave(path,top.map((v,i)=>[dx(i),dy(v)]),true)
      wave(path,base.map((v,i)=>[dx(i),dy(v)]).reverse(),false)
      path.closePath()
    } else {
      const widthPer = width/count
      const bar = Math.min(widthPer*(rank ? .64 : .78),height*.64)
      values.forEach((v,i)=>{
        if (!v) return
        const h = Math.max(.9,dy(base[i])-dy(top[i])-gap*.55)
        const radius = Math.min(bar*.18,height*.025,h/2)
        path.roundRect(dx(i)-bar/2,dy(top[i]),bar,h,[radius,radius,0,0])
      })
    }
    const fill = c.createLinearGradient(0,dy(Math.max(...top)),0,dy(Math.min(...base)))
    fill.addColorStop(0,line.color)
    fill.addColorStop(1,line.color+'CE')
    c.save()
    c.globalAlpha = highlight===-1 || k===highlight ? 1:.22
    c.fillStyle = fill
    c.fill(path)
    if (mode==='area') {
      c.strokeStyle=dark?'#211E21':'#F7F6F4'
      c.lineWidth=gap
      c.stroke(path)
      c.clip(path)
      // Fine vertical ridges run across the ink like the lines of a print.
      c.beginPath()
      const pitch = Math.max(3,width/310)
      for (let n=x+1;n<x+width;n+=pitch) {
        c.moveTo(n,y)
        c.lineTo(n,y+height)
      }
      c.lineWidth=pitch*.27
      c.strokeStyle=dark?'rgba(30,16,42,.17)':'rgba(255,255,255,.26)'
      c.stroke()
    }
    c.restore()
    if (!rank) base.splice(0,base.length,...top)
  }
  c.restore()
}
