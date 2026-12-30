/**
 * The tables in docs/chill-balance.md for trading as a trucker (#183): `npx tsx scripts/trade-tables.ts`.
 * About two minutes. Everything is simulated; see `trade-runner` for how.
 */
import { COMMODITIES, PLANETS, PLANET_MAP, distanceBetween } from '../src/data/gameData'
import { planetTrade } from '../src/services/marketService'
import { LATE, MID, STARTER, career, median, repeated, roads, type Load, type Road } from './trade-runner'

const name = (id: string) => PLANET_MAP[id].name
const loadText = (load: Load) => Object.entries(load).map(([g, n]) => `${n} ${g}`).join(', ') || 'nothing'
const row = (r: Road) => `| ${name(r.from)} to ${name(r.to)} | ${r.ly} | ${r.minutes.toFixed(1)} | ${Math.round(r.profit)} | ${Math.round(r.perMinute)} | ${loadText(r.load)} |`

console.log('### What each world makes and wants\n')
console.log('| World | Makes | Wants | ' + COMMODITIES.map((c) => c.name).join(' | ') + ' |')
console.log('| --- | --- | --- | ' + COMMODITIES.map(() => '---:').join(' | ') + ' |')
for (const p of PLANETS) {
  const t = planetTrade(p)
  console.log(`| ${p.name} | ${t.makes.join(', ')} | ${t.wants.join(', ')} | ${COMMODITIES.map((c) => p.priceMods[c.id].toFixed(2)).join(' | ')} |`)
}

for (const rig of [STARTER, MID, LATE]) {
  const all = roads(rig)
  const short = all.filter((r) => r.ly <= 3)
  const middle = all.filter((r) => r.ly > 3 && r.ly < 8)
  const long = all.filter((r) => r.ly >= 8)
  console.log(`\n### ${rig.name}\n`)
  console.log(`Best road ${Math.round(all[0].perMinute)} cr a minute, the road in the middle ${Math.round(median(all.map((r) => r.perMinute)))}, so ${(all[0].perMinute / median(all.map((r) => r.perMinute))).toFixed(1)} times. Best of 8 light years and more against best of 3 and less: ${(long[0].perMinute / short[0].perMinute).toFixed(2)}.\n`)
  console.log('| Roads | Count | Best a minute | Middle a minute |')
  console.log('| --- | ---: | ---: | ---: |')
  for (const [label, list] of [['3 ly and less', short], ['4 to 7 ly', middle], ['8 ly and more', long]] as const) {
    console.log(`| ${label} | ${list.length} | ${Math.round(list[0].perMinute)} | ${Math.round(median(list.map((r) => r.perMinute)))} |`)
  }
  console.log('\n| Road | ly | Minutes | Profit | A minute | Load |')
  console.log('| --- | ---: | ---: | ---: | ---: | --- |')
  for (const r of [...all.slice(0, 5), ...long.slice(0, 3).filter((r) => !all.slice(0, 5).includes(r))]) console.log(row(r))
}

console.log('\n### The same hop again and again, there and back (cr a round trip)\n')
console.log('| Truck | Road | Round trips 1 to 8 |')
console.log('| --- | --- | --- |')
for (const rig of [MID, LATE]) {
  const hop = roads(rig).filter((r) => r.ly <= 2)[0]
  console.log(`| ${rig.name.split(':')[0]} | ${name(hop.from)} and ${name(hop.to)} (${hop.ly} ly) | ${repeated(rig, hop.from, hop.to, 8).map((v) => Math.round(v)).join(', ')} |`)
  console.log(`| ${rig.name.split(':')[0]} | Nextera and Telos (9 ly) | ${repeated(rig, 'nextera', 'telos', 8).map((v) => Math.round(v)).join(', ')} |`)
}

console.log('\n### Careers from a new game, flying minutes (starts on days 1, 6, 11, 16, 21; median)\n')
console.log('| Trader | First upgrade | Long trailer | Kite | Double | To 100,000 cr | Worth at 10 / 20 / 30 / 45 / 60 / 90 min | Legs | Legs of 6 ly and more |')
console.log('| --- | ---: | ---: | ---: | ---: | --- | --- | ---: | ---: |')
for (const [label, saving] of [['Saves for the trailer (steps under 350 cr only until it has one)', 40], ['Buys steps first (up to 560 cr each)', 25]] as const) {
  const runs = [1, 6, 11, 16, 21].map((day) => career(day, { saving }))
  const at = (key: string) => median(runs.map((r) => r.firsts[key] ?? Infinity))
  const far = (r: (typeof runs)[number]) => Object.entries(r.roads).reduce((n, [road, count]) => { const [a, b] = road.split('>'); return n + (distanceBetween(PLANET_MAP[a], PLANET_MAP[b]) >= 6 ? count : 0) }, 0)
  console.log(`| ${label} | ${at('cargo step 1').toFixed(1)} | ${at('trailer long').toFixed(0)} | ${at('cab kite').toFixed(0)} | ${at('trailer double').toFixed(0)} | ${median(runs.map((r) => r.minutes)).toFixed(0)} (${Math.min(...runs.map((r) => r.minutes)).toFixed(0)} to ${Math.max(...runs.map((r) => r.minutes)).toFixed(0)}) | ${[10, 20, 30, 45, 60, 90].map((t) => Math.round(median(runs.map((r) => r.worth[t] ?? 100_000)))).join(' / ')} | ${median(runs.map((r) => r.legs))} | ${median(runs.map(far))} |`)
}
