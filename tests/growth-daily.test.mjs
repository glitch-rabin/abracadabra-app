import test from 'node:test'
import assert from 'node:assert/strict'
import { readDaily } from '../web/ui/growth-daily.js'

const csv = (...rows) => ['date,channel,sessions',...rows].join('\n')
const sample = csv('2026-12-01,Direct,0','2026-12-02,Direct,23')

test('sorts dates and aligns every metric to first-seen channels, preserving actual zeroes', () => {
  const result = readDaily([
    'channel,date,sessions,spend GBP,qualified leads',
    '"PAID SOCIAL",2024-03-01,5,£0.01,1',
    'SEO,2024-02-29,10,0,2',
    'paid_social,2024-02-29,0,10.80,0',
    'organic search,2024-03-01,20,1.2,3',
  ].join('\r\n'))
  assert.deepEqual(result, {
    dates:['2024-02-29','2024-03-01'],
    channels:['Paid social','Organic search'],
    metrics:{sessions:[[0,5],[10,20]],spend:[[10.8,0.01],[0,1.2]],qualified:[[0,1],[2,3]]}
  })
})

test('handles exported TSV, all metrics, optional columns and year boundaries', () => {
  const result = readDaily([
    '\uFEFFDate\tchannel\timpressions\tclicks\tsessions\tleads\tqualified\tconversions\tspend\trevenue (£)',
    '2026-12-31\tAI referrals\t10\t9\t8\t7\t6\t5\t£4.50\t3',
    '2027-01-01\tAI-referral\t11\t10\t9\t8\t7\t6\t5\t0.10'
  ].join('\r'))
  assert.deepEqual(result.channels,['AI referrals'])
  assert.deepEqual(result.metrics, {
    impressions:[[10,11]],clicks:[[9,10]],sessions:[[8,9]],leads:[[7,8]],qualified:[[6,7]],
    conversions:[[5,6]],spend:[[4.5,5]],revenue:[[3,0.1]]
  })
  assert.deepEqual(readDaily(sample).metrics,{sessions:[[0,23]]})
})

test('rejects missing fields, malformed rows and ambiguous columns', () => {
  for (const source of ['', 'date,sessions', 'channel,sessions']) assert.throws(()=>readDaily(source),/date and channel/)
  assert.throws(()=>readDaily('date,channel'),/at least one metric/)
  assert.throws(()=>readDaily('date,channel,qualified,Qualified leads'),/duplicate column/)
  assert.throws(()=>readDaily(sample.replace(',23',',')),/Row 3.*Fill in sessions/)
  assert.throws(()=>readDaily(sample.replace(',23','')),/Row 3.*number of columns/)
  assert.throws(()=>readDaily(sample.replace('Direct','"Direct')),/Row 2.*closing quote/)
})

test('neither duplicate reports nor absent records can masquerade as measured values', () => {
  for (const extra of ['2026-12-01,Direct,0','2026-12-01,direct,100']) {
    assert.throws(()=>readDaily(sample+'\n'+extra),/Row 4.*Duplicate/)
  }
  assert.throws(()=>readDaily(csv('2026-01-01,Email,8','2026-01-01,E-mail,3')),/Duplicate/)
  assert.throws(()=>readDaily(sample.replace('12-02','12-03')),/Missing day/)
  assert.throws(()=>readDaily(sample+'\n2026-12-02,Email,12'),/every channel on every day/)
  assert.throws(()=>readDaily(csv('2026-01-01,Direct,1')),/2–90/)
  for (const invalid of ['2025-02-29','2026-04-31','2026-01-32','2026-13-01','2026-1-1','20260101','']) {
    assert.throws(()=>readDaily(sample.replace('2026-12-01',invalid)),/Row 2.*YYYY-MM-DD/)
  }
})

test('accepts a full 90-day five-channel report and rejects either excess', () => {
  function file(days, channels) {
    const labels = ['Direct','Email','Display','Paid search','Affiliates','Other'].slice(0,channels)
    const dates = Array.from({length:days},(_,i)=>new Date(Date.UTC(2026,2,i+1)).toISOString().slice(0,10))
    return csv(...dates.flatMap((date,i)=>labels.map(label=>[date,label,i].join(','))))
  }
  const result = readDaily(file(90,5))
  assert.equal(result.dates.length,90)
  assert.equal(result.channels.length,5)
  assert.equal(result.metrics.sessions[4].at(-1),89)
  assert.throws(()=>readDaily(file(91,5)),/2–90/)
  assert.throws(()=>readDaily(file(2,6)),/5 channels/)
})

test('validates counts and GBP separately and rejects invalid encodings and oversize input', () => {
  for (const invalid of ['-1','1e2','Infinity','9007199254740992','2.5','£2']) {
    assert.throws(()=>readDaily(sample.replace('23',invalid)),/Row 3.*whole number/)
  }
  for (const invalid of ['-1','0.001','1.','1e3','$9','€10','£','9007199254740993.00']) {
    assert.throws(()=>readDaily(sample.replace('sessions','revenue').replace('23',invalid)),/Row 3.*GBP|pennies/)
  }
  assert.throws(()=>readDaily(sample+'\0'),/UTF-8/)
  const max = sample.padEnd(150000)
  assert.deepEqual(readDaily(max),readDaily(sample))
  assert.throws(()=>readDaily(max.slice(0,-1)+'£'),/150 KB/)
})

test('error messages do not echo imported headers, channels, dates or values', () => {
  for (const field of ['sessions','2026-12-01','Direct','23']) {
    for (const secret of ['person@example.com','__proto__','constructor','<img src=x>']) {
      assert.throws(()=>readDaily(sample.replace(field,secret)),error=>!error.message.includes(secret))
    }
  }
})
