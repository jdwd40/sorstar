/**
 * Balance checks (issue #58). The suite runs a short version; run alone to print
 * the full tables of docs/chill-balance.md: `npx tsx scripts/verify-balance.ts`.
 */
import { pathToFileURL } from 'node:url'
import { MAX_STEP, capacityAt, costToStep, engineSpecAt } from '../src/services/shipService'
import { cheapestWayOut, tankOf } from '../src/services/fuelService'
import { careerMinutes } from './career'
import {
  PAIRS, PILOT_OUT, PILOT_ROUND, TODAY, chill, runTrip, sample,
  type Rules, type Run,
} from './balance-runner'

const CHILL = chill('chill, starter ship, autopilot')
const BASE: readonly Run[] = [PILOT_OUT, PILOT_ROUND, ...PAIRS.flat()]
export function verifyBalance(check: (cond: boolean, label: string) => void): void {
  for (const rules of [TODAY, CHILL]) {
    const first = runTrip(rules, PILOT_OUT, 1)
    check(first.profit > 0, `balance (${rules.name}): the first food run from Eden to Ironreach pays`)
    check(JSON.stringify(runTrip(rules, PILOT_OUT, 1)) === JSON.stringify(first), `balance (${rules.name}): the same run on the same day gives the same result`)
    for (const [short, long] of PAIRS) {
      check(sample(rules, short).perMinute > sample(rules, long).perMinute, `balance (${rules.name}): ${short.name} earns more a minute than ${long.name}`)
    }
  }

  // The first step, bought out of the first run, with the fuel to leave still in hand.
  const after = chillAfterFirstRun()
  const first = costToStep('cargo', 1)
  check(first <= 100 && costToStep('engine', 1) <= 100, `balance: the first steps cost about 100 cr at most (${first} and ${costToStep('engine', 1)})`)
  check(after.profit >= first && after.cash - first >= after.wayOut, 'balance: the first food run buys a hold step and leaves the fuel to go on')

  let sensible = true
  for (const part of ['cargo', 'engine'] as const)
    for (let step = 1; step <= MAX_STEP; step++) {
      const price = costToStep(part, step) - costToStep(part, step - 1)
      if (price <= 0) sensible = false
      if (part === 'cargo' && capacityAt(step) < capacityAt(step - 1)) sensible = false
      if (part === 'engine' && engineSpecAt(step).fuelPerLy > engineSpecAt(step - 1).fuelPerLy) sensible = false
    }
  check(sensible, `balance: all ${MAX_STEP} steps cost something and never make a ship worse`)

  const fast = sample(chill('fast', { pace: 1.25 }), PAIRS[0][1])
  const calm = sample(CHILL, PAIRS[0][1])
  check(fast.seconds < calm.seconds && fast.fuel > calm.fuel, 'balance: flying fast saves time and costs fuel')

  const career = careerMinutes(false, 5_000)
  check(Number.isFinite(career.minutes), `balance: a calm career with no speeding or insurance gets going (5,000 cr in ${Math.round(career.minutes)} min)`)
}

function chillAfterFirstRun() {
  const start = CHILL.start(1, 'eden')
  const trip = runTrip(CHILL, PILOT_OUT, 1)
  return { profit: trip.profit, cash: trip.cashAfter, wayOut: cheapestWayOut('ironreach', start.ship, tankOf(start.ship)) }
}

// --- The full tables, by hand -------------------------------------------------

const row = (rules: Rules, run: Run): string => {
  try {
    const s = sample(rules, run)
    return `| ${run.name} | ${(s.seconds / 60).toFixed(1)} | ${s.profit} (${s.lowest}..${s.highest}) | ${s.perMinute.toFixed(1)} | ${s.fuel} |`
  } catch (e) {
    return `| ${run.name} | - | ${(e as Error).message} | - | - |`
  }
}

function print(): void {
  const table = (rules: Rules, runs: readonly Run[] = BASE) => {
    console.log(`\n### ${rules.name}\n\n| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |\n| --- | ---: | ---: | ---: | ---: |`)
    for (const run of runs) console.log(row(rules, run))
  }
  table(TODAY)
  table(CHILL)
  table(chill('chill, starter ship, manual at 300 m/s', { pace: 1.25 }))
  table(chill('chill, by gate where there is one', { gates: true }), [PAIRS[1][1]])
  table(chill('chill, step 25', { step: 25, cash: 20_000 }))

  console.log('\n### Careers to 100,000 cr, flying minutes\n\n| Career | Min | Legs | By gate |\n| --- | ---: | ---: | ---: |')
  for (const [name, gates, pace] of [['calm autopilot', false, 1], ['calm, gates open', true, 1], ['manual at 300 m/s', false, 1.25]] as const) {
    const c = careerMinutes(gates, 100_000, undefined, pace)
    console.log(`| ${name} | ${c.minutes.toFixed(0)} | ${c.legs} | ${c.gateLegs} |`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  print()
  let failures = 0
  console.log()
  verifyBalance((cond, label) => {
    console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
