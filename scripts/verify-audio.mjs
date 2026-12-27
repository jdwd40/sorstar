/**
 * Renders the engine offline in a headless browser and measures it: peak level,
 * clicks, loop repetition, how the flight's stages differ and how loud passing
 * ships are beside the engine. Not part of `npm run verify`, as it needs a
 * Chromium: `CHROMIUM=/path/to/headless_shell node scripts/verify-audio.mjs`.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), '.cache/ms-playwright')
  if (!existsSync(cache)) return null
  for (const dir of readdirSync(cache).filter((name) => name.startsWith('chromium_headless_shell-')).sort().reverse()) {
    for (const sub of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) {
      if (existsSync(join(cache, dir, sub))) return join(cache, dir, sub)
    }
  }
  return null
}

const page = `
import { createEngine } from './src/utils/soundEngine'
import { advanceFlight, createFlight, planFlight, readFlight } from './src/flight'

const RATE = 22050

async function render(seconds, script) {
  const ac = new OfflineAudioContext(2, Math.ceil(RATE * seconds), RATE)
  script(ac, createEngine(ac, 0))
  return (await ac.startRendering()).getChannelData(0)
}

const stats = (x, from = 0, to = x.length / RATE) => {
  let peak = 0, step = 0, sum = 0, diff = 0
  const a = Math.max(1, Math.floor(from * RATE)), b = Math.min(x.length, Math.floor(to * RATE))
  for (let i = a; i < b; i++) {
    const d = x[i] - x[i - 1]
    peak = Math.max(peak, Math.abs(x[i])); step = Math.max(step, Math.abs(d))
    sum += x[i] * x[i]; diff += d * d
  }
  return { peak, step, rms: Math.sqrt(sum / (b - a)), bright: Math.sqrt(diff / sum) }
}

/** The strongest repeat in the loudness of x, over lags of 1 to 55 seconds. */
const repetition = (x) => {
  // Loudness every 100 ms, over tapered 200 ms windows: hard-edged ones that
  // cut the low tones mid-cycle show a repeat that is not in the sound.
  const hop = RATE / 10
  const env = []
  for (let i = 0; i + 2 * hop <= x.length; i += hop) {
    let sum = 0, weight = 0
    for (let j = 0; j < 2 * hop; j++) {
      const w = Math.sin((Math.PI * (j + 0.5)) / (2 * hop)) ** 2
      sum += w * x[i + j] * x[i + j]
      weight += w
    }
    env.push(Math.sqrt(sum / weight))
  }
  const mean = env.reduce((a, b) => a + b, 0) / env.length
  const c = env.map((v) => v - mean)
  const power = c.reduce((a, v) => a + v * v, 0) / c.length
  let best = 0, lag = 0
  for (let k = 10; k <= 550; k++) {
    let s = 0
    for (let i = k; i < c.length; i++) s += c[i] * c[i - k]
    const r = s / (c.length - k) / power
    if (r > best) { best = r; lag = k / 10 }
  }
  return { best, lag, depth: Math.sqrt(power) / mean }
}

const near = (t) => Array.from({ length: 5 }, (_, i) => ({ id: 'n' + i, ahead: 5 + i * 3, across: i % 2 ? 30 : -30, closingSpeed: 240 }))

async function run() {
  const out = {}
  // The longest trip there is, flown by the model, with a ship going by every
  // twelve seconds and five at once every minute and a half.
  const plan = planFlight('nextera', 'telos')
  if (!plan.ok) throw new Error(plan.reason)
  const route = plan.route
  const longest = 602
  const flight = await render(longest, (ac, engine) => {
    let state = createFlight(route)
    for (let t = 0; t < 600; t += 0.1) {
      const ships = t % 90 < 4 ? near(t) : t % 12 < 4
        ? [{ id: 'p' + Math.floor(t / 12), ahead: 180 - (t % 12) * 90, across: 30, closingSpeed: 90 }] : []
      engine.update(readFlight(route, state), ships, 1, t)
      state = advanceFlight(route, state, 100).state
    }
    engine.stop(600.5)
  })
  out.flight = { seconds: route.scheduledMs / 1000, ...stats(flight), start: Math.abs(flight[0]), tail: stats(flight, 601, 602).peak }

  // Each stage held still long enough to settle, and the joins between them.
  const at = (speed, phase) => ({ speed, phase })
  const stages = await render(50, (ac, engine) => {
    for (let t = 0; t < 49; t += 0.1) {
      const frame = t < 8 ? at(100, 'cruise') : t < 16 ? at(100 + (t - 8) * 16, 'merge')
        : t < 28 ? at(228, 'cruise') : t < 34 ? at(228 - (t - 28) * 30, 'approach')
        : at(24, 'docking')
      engine.update(frame, [], 1, t)
    }
    engine.stop(49)
  })
  out.accelerating = stats(stages, 11, 16)
  out.cruising = stats(stages, 22, 28)
  out.braking = stats(stages, 30, 34)
  out.docking = stats(stages, 40, 48)
  out.stagesAll = stats(stages)

  const cruise = (ships) => (ac, engine) => {
    for (let t = 0; t < 180; t += 0.1) engine.update(at(240, 'cruise'), ships, 1, t)
  }
  const alone = await render(180, cruise([]))
  out.repetition = repetition(alone.subarray(RATE * 5))
  const crowded = await render(30, cruise(near(0)))
  out.engineRms = stats(alone, 5, 30).rms
  out.crowdRms = stats(crowded, 5, 30).rms
  out.crowdPeak = stats(crowded).peak

  // Cut off mid-thrust, as by pause, mute or hiding the page.
  const cut = await render(6, (ac, engine) => {
    for (let t = 0; t < 4; t += 0.1) engine.update(at(80 + t * 30, 'merge'), near(t), 1, t)
    engine.stop(4)
  })
  out.cut = { ...stats(cut, 3.9, 4.3), after: stats(cut, 4.5, 6).peak }
  return out
}

run().then((out) => fetch('/result', { method: 'POST', body: JSON.stringify(out) }))
  .catch((err) => fetch('/result', { method: 'POST', body: JSON.stringify({ error: String(err.stack || err) }) }))
`

const chromium = findChromium()
if (!chromium) {
  console.error('No Chromium found. Set CHROMIUM to a headless browser.')
  process.exit(1)
}
const bundle = await build({
  stdin: { contents: page, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true,
  write: false,
  format: 'iife',
})
let done
const result = new Promise((resolve) => (done = resolve))
const server = createServer((req, res) => {
  if (req.method === 'POST') {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      res.end()
      done(JSON.parse(body))
    })
  } else {
    res.setHeader('content-type', req.url === '/page.js' ? 'text/javascript' : 'text/html')
    res.end(req.url === '/page.js' ? bundle.outputFiles[0].text : '<!doctype html><script src="/page.js"></script>')
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const profile = mkdtempSync(join(tmpdir(), 'sorstar-audio-'))
// The page is only the bundle above, served to this machine, so the sandbox
// (unavailable where unprivileged namespaces are restricted) is left off.
const browser = spawn(
  chromium,
  ['--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${profile}`, '--remote-debugging-port=0', `http://127.0.0.1:${server.address().port}/`],
  { stdio: 'ignore' },
)
const exited = new Promise((resolve) => browser.once('exit', resolve))
browser.once('exit', (code) => done({ error: `the browser exited early (${code})` }))
const limit = setTimeout(() => done({ error: 'timed out' }), 8 * 60_000)
const out = await result
clearTimeout(limit)
browser.kill()
server.close()
await exited
rmSync(profile, { recursive: true, force: true })

console.log(JSON.stringify(out, (_, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v), 1))
if (out.error) process.exit(1)
let failed = 0
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${label}`)
  if (!ok) failed++
}
const passing = Math.sqrt(Math.max(0, out.crowdRms ** 2 - out.engineRms ** 2))
check(out.flight.peak < 0.5 && out.crowdPeak < 0.5, 'peak stays under -6 dBFS at full volume')
check(out.flight.peak > 0.05, 'the ten-minute run is audible')
check(Math.max(out.flight.step, out.cut.step, out.stagesAll.step) < 0.08, 'no sample-to-sample jump that would click')
check(out.flight.start < 0.001 && out.flight.tail < 0.001 && out.cut.after < 0.001, 'starts and ends in silence')
check(out.repetition.best < 0.5, 'no strong repeat in the loudness over 1 to 55 s')
check(passing < out.engineRms, `three ships alongside stay under the engine (${(passing / out.engineRms).toFixed(2)} of it)`)
check(out.accelerating.rms > out.cruising.rms * 1.15 && out.accelerating.bright > out.cruising.bright, 'accelerating is louder and brighter than cruise')
check(out.braking.bright > out.docking.bright && out.braking.rms > out.cruising.rms, 'braking stands out from cruise and docking')
check(out.docking.rms < out.cruising.rms * 0.95, 'docking settles below cruise')
process.exit(failed ? 1 : 0)
