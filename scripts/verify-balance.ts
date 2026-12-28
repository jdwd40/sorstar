/**
 * Trade-run benchmark checks (issue #58). Run alone to print the results table:
 * `npx tsx scripts/verify-balance.ts`.
 */
import { pathToFileURL } from 'node:url'
import { CARGO_UPGRADES, ENGINE_UPGRADES, STARTING_CREDITS } from '../src/data/gameData'
import { DAYS, PAIRS, PILOT_OUT, PILOT_ROUND, TODAY, median, runTrip, sample, type Rules, type Sample } from './balance-runner'

export function verifyBalance(check: (cond: boolean, label: string) => void, rules: Rules = TODAY): void {
  const first = runTrip(rules, PILOT_OUT, 1)
  check(first.profit > 0, 'balance: the first food run from Eden to Ironreach pays')
  check(first.cashAfter === STARTING_CREDITS + first.profit, 'balance: cash after the first run is the start plus its profit')
  check(JSON.stringify(runTrip(rules, PILOT_OUT, 1)) === JSON.stringify(first), 'balance: the same run on the same day gives the same result')

  const round = sample(rules, PILOT_ROUND)
  check(round.trips.every((t) => t.profit > 0), 'balance: food out and metals back pays on all 30 days')

  for (const [short, long] of PAIRS) {
    const [a, b] = [sample(rules, short), sample(rules, long)]
    check(a.seconds < b.seconds, `balance: ${short.name} is the shorter flight`)
    check(a.perMinute > b.perMinute, `balance: ${short.name} earns more a minute than ${long.name}`)
  }
}

const row = (s: Sample): string =>
  `| ${s.run.name} | ${(s.seconds / 60).toFixed(1)} | ${s.profit} (${s.lowest}..${s.highest}) | ${s.perMinute.toFixed(1)} | ${s.fuel} |`

export function balanceTable(rules: Rules = TODAY): string {
  const head = '| Run | Flight min | Profit per trip, median (range) | Profit per min, median | Fuel cr |\n| --- | ---: | ---: | ---: | ---: |'
  const pilot = [sample(rules, PILOT_OUT), sample(rules, PILOT_ROUND)]
  const out = pilot[0].trips[0]
  const back = pilot[1].trips[0]
  const lines = [
    `## Rules: ${rules.name}`,
    '',
    `Departure days ${DAYS[0]} to ${DAYS[DAYS.length - 1]}, new trader with ${STARTING_CREDITS} cr, full hold.`,
    '',
    head,
    ...pilot.map(row),
    ...PAIRS.flatMap(([a, b]) => [row(sample(rules, a)), row(sample(rules, b))]),
    '',
    `Cash on day 1: ${out.cashAfter} cr after the food run (+${out.profit}), ${back.cashAfter} cr after the metals return (+${back.profit}).`,
    `Cash after the first run, median of 30 days: ${median(pilot[0].trips.map((t) => t.cashAfter))} cr.`,
    `Cheapest upgrades today: hold ${CARGO_UPGRADES[1].cost} cr, engine ${ENGINE_UPGRADES[1].cost} cr.`,
  ]
  return lines.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(balanceTable())
  let failures = 0
  console.log()
  verifyBalance((cond, label) => {
    console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
