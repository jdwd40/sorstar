/** When a slow 3D view is made smaller, or given up for the road view. */
import {
  drawsInSoftware,
  judgeFrame,
  newFrameWatch,
  newStrain,
  paceAction,
  softerPixelRatio,
  strained,
  type Pace,
} from '../src/components/flight/viewChoice'

/** Plays frames with these gaps, and lists every verdict with the time it came. */
function play(gaps: Iterable<number>): { pace: Pace; at: number }[] {
  let [watch] = judgeFrame(newFrameWatch(), 1000)
  let at = 1000
  const verdicts: { pace: Pace; at: number }[] = []
  for (const gap of gaps) {
    at += gap
    const [next, pace] = judgeFrame(watch, at)
    watch = next
    if (pace) verdicts.push({ pace, at: at - 1000 })
  }
  return verdicts
}

const steady = (gap: number, ms: number): number[] => Array.from({ length: Math.ceil(ms / gap) }, () => gap)

export function verifyView(check: (cond: boolean, label: string) => void): void {
  const all = (gaps: number[], pace: Pace) => {
    const verdicts = play(gaps)
    return verdicts.length > 0 && verdicts.every((v) => v.pace === pace)
  }
  check(
    [1000 / 120, 1000 / 60, 1000 / 30, 50].every((gap) => all(steady(gap, 60_000), 'fine')),
    'view: 120, 60, 30 and 20 frames a second are all fine',
  )
  check(all(steady(100, 60_000), 'slow'), 'view: 10 frames a second is slow')
  check(all(steady(417, 60_000), 'hopeless'), 'view: software drawing at 417 ms a frame is hopeless')
  check(all(steady(2000, 60_000), 'hopeless'), 'view: a picture every two seconds is not taken for stalls')

  const first = play(steady(417, 60_000))[0]
  check(first.at > 7000 && first.at < 11_000, 'view: it takes several seconds of slow frames, and not many more')
  check(play(steady(417, 7000)).length === 0, 'view: no verdict before several seconds have been seen')

  check(all([...steady(500, 3000), ...steady(16, 30_000)], 'fine'), 'view: slow first pictures do not count')
  check(
    [300, 5000, 20_000].every((stall) =>
      [3000, 3016, 5000, 7900, 8000].every((when) =>
        all([...steady(16, when), stall, ...steady(16, 20_000)], 'fine'),
      ),
    ),
    'view: a single stall does not count, whenever it comes and however long it is',
  )
  check(
    all([...steady(16, 4000), ...steady(200, 1500), ...steady(16, 20_000)], 'fine'),
    'view: a second or two of slow frames is let go',
  )
  const late = play([...steady(16, 20_000), ...steady(417, 20_000)])
  check(
    late[0].pace === 'fine' && late.some((v) => v.pace === 'hopeless' && v.at < 32_000),
    'view: a device that slows down later is noticed too',
  )

  const fresh = { softened: false, asked: false }
  check(paceAction('fine', fresh) === 'keep', 'view: fine frames change nothing')
  check(
    paceAction('slow', fresh) === 'soften' && paceAction('slow', { ...fresh, softened: true }) === 'fall-back',
    'view: a slow picture is made smaller first, then given up',
  )
  check(paceAction('hopeless', fresh) === 'fall-back', 'view: a hopeless one is given up at once')
  check(
    (['fine', 'slow', 'hopeless'] as const).every((pace) =>
      [true, false].every((softened) => paceAction(pace, { softened, asked: true }) !== 'fall-back'),
    ),
    'view: a player who asked for 3D is never taken off it',
  )
  check(
    softerPixelRatio(3) === 1 && softerPixelRatio(1.5) === 1 && softerPixelRatio(1) < 1,
    'view: the smaller picture has fewer pixels on any screen',
  )

  check(
    [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)',
      'Apple Software Renderer',
    ].every(drawsInSoftware),
    'view: software renderers are known by name',
  )
  check(
    ![
      'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)',
      'Adreno (TM) 610',
      'Mali-G57 MC2',
      'Apple GPU',
      'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Direct3D11 vs_5_0 ps_5_0)',
      'WebKit WebGL',
    ].some(drawsInSoftware),
    'view: graphics chips are not taken for software',
  )

  // Before any of that, the 3D view sheds its own extras.
  const shedsAt = (gaps: number[]): number | null => {
    const seen = newStrain()
    let at = 1000
    strained(seen, at)
    for (const gap of gaps) if (strained(seen, (at += gap))) return at - 1000
    return null
  }
  check(
    [1000 / 120, 1000 / 60, 1000 / 30, 35].every((gap) => shedsAt(steady(gap, 60_000)) === null),
    'view: a steady 30 frames a second or better keeps all of its detail',
  )
  const mixed = Array.from({ length: 2000 }, (_, i) => (i % 2 ? 16 : 50))
  check(shedsAt(mixed) === null && shedsAt([...steady(16, 8000), 900, 4000, ...steady(16, 20_000)]) === null, 'view: nor do uneven frames, a stall or a hidden tab cost it any')
  check(
    [42, 60, 100, 417].every((gap) => (shedsAt(steady(gap, 60_000)) ?? Infinity) <= (play(steady(gap, 60_000)).find((v) => v.pace !== 'fine')?.at ?? 60_000) + 5000),
    'view: a slow device loses distant detail about when, or long before, its picture is made softer',
  )
}
