import { records } from './growth-import.js'

const day = 86_400_000
const fields = ['sessions','leads','qualified','conversions','spend','revenue','impressions','clicks']
const channels = ['Direct','Organic search','Paid search','Organic social','Paid social','Referral',
  'AI referrals','Email','Display','Affiliates','Other']
const key = value => value.toLowerCase().replace(/[ _-]+/g,'')
const headers = new Map([
  ...['date','channel',...fields].map(name=>[name,name]),
  ['day','date'], ['qualifiedleads','qualified'], ['spendgbp','spend'], ['revenuegbp','revenue'],
  ['spend(£)','spend'], ['revenue(£)','revenue'], ['spend(gbp)','spend'], ['revenue(gbp)','revenue']
])
// These are the only text labels that can reach the chart. Do not forward raw
// source names, unrecognized column names, or cell contents to the interface.
const labels = new Map([
  ...channels.map(name=>[key(name),name]),
  ['seo','Organic search'], ['ppc','Paid search'], ['referrals','Referral'],
  ['aireferral','AI referrals'], ['affiliate','Affiliates']
])

function parseMetric(name, value, fail) {
  if (!value) fail('Fill in ' + name + ' or remove its column. Enter 0 only for a measured zero.')
  if (name === 'spend' || name === 'revenue') {
    const amount = value.replace(/^£\s*/, '')
    if (!/^\d+(\.\d{1,2})?$/.test(amount)) fail('Enter ' + name + ' as non-negative GBP, e.g. 35.50.')
    const [pounds, pence=''] = amount.split('.')
    const pennies = Number(pounds) * 100 + Number(pence.padEnd(2,'0'))
    if (!Number.isSafeInteger(pennies) || Math.round(pennies / 100 * 100) !== pennies)
      fail('Use a smaller ' + name + ' amount that can be represented in pennies.')
    return pennies / 100
  }
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    fail('Enter ' + name + ' as a non-negative whole number.')
  return Number(value)
}

export function readDaily(text) {
  if (text.length > 150_000 || new TextEncoder().encode(text).length > 150_000)
    throw Error('Use a CSV or TSV up to 150 KB.')
  if (text.includes('\0')) throw Error('Export the daily report as a UTF-8 CSV or TSV.')
  const rows = records(text)
  const columns = (rows.shift()?.cells || []).map(value=>headers.get(key(value)))
  if (columns.includes(undefined))
    throw Error('Keep only date, channel and supported metrics (' + fields.join(', ') + ').')
  if (new Set(columns).size !== columns.length) throw Error('Remove duplicate column names in the first row.')
  const dateIndex = columns.indexOf('date')
  const channelIndex = columns.indexOf('channel')
  if (dateIndex < 0 || channelIndex < 0) throw Error('Include date and channel columns in the first row.')
  const metrics = columns.filter(name=>fields.includes(name))
  if (!metrics.length) throw Error('Include at least one metric, e.g. sessions or leads.')

  const dates = new Set()
  const series = new Map()
  for (const {cells,line} of rows) {
    const fail = message => { throw Error('Row ' + line + ' · ' + message) }
    if (cells.length !== columns.length) fail('Match the number of columns in the first row.')
    const date = cells[dateIndex]
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10) !== date) fail('Enter a valid date in YYYY-MM-DD format.')
    dates.add(date)
    if (dates.size > 90) fail('Choose a period of 2–90 consecutive days.')
    const channel = labels.get(key(cells[channelIndex]))
    if (!channel) fail('Use a channel from this list · ' + channels.join(', ') + '.')
    if (!series.has(channel)) series.set(channel,new Map())
    if (series.size > 5) fail('Compare up to 5 channels at a time.')
    const daily = series.get(channel)
    if (daily.has(date)) fail('Duplicate day and channel. Keep exactly one row per channel per day.')
    daily.set(date, metrics.map(name=>parseMetric(name,cells[columns.indexOf(name)],fail)))
  }

  const ordered = [...dates].sort()
  if (ordered.length < 2) throw Error('Include 2–90 consecutive days for every channel.')
  // ISO date-only strings parse as UTC. A local DST boundary is still one day.
  if (Date.parse(ordered.at(-1)) - Date.parse(ordered[0]) !== (ordered.length - 1) * day)
    throw Error('Missing day. Include consecutive dates with no gaps.')
  for (const daily of series.values()) {
    if (daily.size !== ordered.length) throw Error('Missing channel data. Include every channel on every day.')
  }
  return {
    dates:ordered,
    channels:[...series.keys()],
    metrics:Object.fromEntries(metrics.map((name,i)=>[name,
      [...series.values()].map(daily=>ordered.map(date=>daily.get(date)[i]))
    ]))
  }
}
