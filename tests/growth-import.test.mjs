import test from 'node:test'
import assert from 'node:assert/strict'
import { readReport, importPanel } from '../web/ui/growth-import.js'

const header = 'direction,adId,spend,leads,qualified'
const record = 'A,MP-4,480.50,24,12'
const row = { direction:'A', adId:'MP-4', spend:480.5, leads:24, qualified:12 }
const parse = (...lines) => readReport([header, ...lines].join('\n'))

test('normalizes the exported columns and discards unrelated data', () => {
  const source = '\uFEFF\r\nAd ID\tLeads\tVariant\tQualified leads\tSpend GBP\tOther\r\nMP-4\t24\ta\t12\t£480.50\tPrivate\r\n'
  assert.deepEqual(readReport(source), { rows:[row], duplicates:0 })
})

test('parses quoted commas, escaped quotes, multiline fields and old Mac line breaks', () => {
  const source = header + ',note\rA,"Launch, ""June""",480.50,24,12,"Line\rbreak"\r'
  assert.deepEqual(readReport(source).rows, [{...row,adId:'Launch, "June"'}])
  assert.throws(() => parse('', 'A,"Campaign,1,3,2'), /Row 3.*closing quote/)
  assert.throws(() => parse('A,Code"1",1,3,2'), /Row 2.*quotes/)
  assert.throws(() => parse('A,"Code"1,1,3,2'), /Row 2.*closing quote/)
})

test('missing qualification is unknown while a literal zero remains measurable', () => {
  const noColumn = 'direction,adid,cost,leads\nA,MP-4,480.50,24'
  assert.deepEqual(readReport(noColumn).rows, [{...row,qualified:null}])
  const { rows } = parse('A,MP-4,480.50,24,', 'B,MP-5,100,24,0', record.replace('MP-4','MP-6'))
  assert.deepEqual(rows.map(r=>r.qualified), [null,0,12])
})

test('rejects empty, ambiguous or malformed column names and uneven rows', () => {
  assert.throws(() => readReport(''), /Missing columns/)
  assert.throws(() => readReport('direction,spend,leads'), /adId/)
  assert.throws(() => readReport(header + ',ad_id'), /duplicate column/)
  assert.throws(() => readReport(header + ',variant'), /one direction/)
  assert.throws(() => readReport(header + ',qualified leads'), /one qualified/)
  assert.throws(() => readReport(header + ','), /column a name/)
  assert.throws(() => readReport(header), /at least one/)
  assert.throws(() => parse(record,'B,MP-5,45,20'), /Row 3.*5 columns/)
  assert.throws(() => parse('A,MP-4,480.50,24,12,unknown'), /Row 2.*5 columns/)
})

test('identical repeats count once and conflicting repeats report the source line', () => {
  assert.deepEqual(parse(record, '', 'a, MP-4,£480.5,24,12'), { rows:[row], duplicates:1 })
  assert.throws(() => parse(record,'',record.replace('24','25')), /Row 4.*conflicting.*MP-4/)
  assert.throws(() => parse(record, record.replace('A','B')), /Row 3.*conflicting/)
})

test('enforces the same money, count and ID limits as the local server', () => {
  for (const invalid of ['A,,10,2,1', 'D,MP-4,10,2,1', 'A,'+'z'.repeat(101)+',10,1,1',
    'A,X,,2,1','A,X,2.123,2,1','A,X,-1,2,1','A,X,1e2,2,1','A,X,1000000001,2,1',
    'B,X,10,,1','B,X,10,1000000001,1','B,X,10,2.2,1','B,X,10,2,3','C,X,10,2,-1'])
    assert.throws(() => parse(invalid), /Row 2/, invalid)
  assert.equal(parse('C,X,0,0,0').rows[0].spend,0)
  assert.throws(() => parse('A,X\0Y,2,3,2'), /UTF-8/)
})

test('the byte cap includes multibyte characters and the row cap excludes the header', () => {
  const rows = Array.from({length:500}, (_,i)=>'B,ID-'+i+',21,3,1')
  assert.equal(parse(...rows).rows.length,500)
  assert.throws(() => parse(...rows,record),/500 rows/)
  const base = header + ',note\n' + record + ','
  const maximum = base.padEnd(150000,'a')
  assert.equal(readReport(maximum).rows.length,1)
  assert.throws(() => readReport(maximum + 'x'),/150 KB/)
  assert.throws(() => readReport(maximum.slice(0,-1) + '£'),/150 KB/)
})

// Exercise asynchronous races without a browser, provider or filesystem input.
function dialog(confirm) {
  const controls = new Map()
  const el = (tag, attrs, ...children) => {
    const node = { ...attrs, setAttribute(key, value) { this[key] = value }, value:'', children, replaceChildren(...args) { this.children=args }, append(...args) { this.children.push(...args) } }
    controls.set(tag === 'button' ? children[0] : tag, node)
    return node
  }
  importPanel({el, work:{}}, () => {}, confirm)
  return name => controls.get(name)
}

test('a delayed file cannot supersede a subsequent paste or import twice', async () => {
  const fileText = Promise.withResolvers()
  const saved = Promise.withResolvers()
  const calls = []
  const control = dialog(rows => { calls.push(rows); return saved.promise })
  const file = control('input')
  const paste = control('textarea')
  const apply = control('Import results')
  file.files = [{size:140, text:()=>fileText.promise}]
  const read = file.onchange()
  assert.ok(apply.disabled)
  paste.value = header + '\n' + record
  paste.oninput()
  fileText.resolve(header + '\nB,Old,1,2,1')
  await read
  assert.equal(apply.disabled,false)
  const request = apply.onclick()
  assert.ok(apply.disabled)
  await apply.onclick()
  assert.deepEqual(calls,[[row]])
  saved.resolve(false)
  await request
  assert.equal(apply.disabled,false)
  paste.value = 'bad,data'
  paste.oninput()
  assert.ok(apply.disabled)
  assert.equal(paste['aria-invalid'],'true')
})
