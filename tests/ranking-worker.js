import { inspect, open } from '../src/media.ts'
import { defaults, plan } from '../src/model.ts'
import { rank, choose } from '../src/quality.ts'
import { prepareTrials } from '../src/vmaf.ts'
import { mux } from '../src/export.ts'
import { candidates } from '../src/quality.ts'
self.onmessage = async ({ data }) => {
  const m = await open(data)
  try {
    const info = await inspect(m),
      e = defaults(info),
      p = plan(info, e)
    if (info.w === 1344) {
      e.crop = { x: 32, y: 18, w: 1280, h: 720 }
      Object.assign(e.captions[0], { text: 'TEST', size: 84, y: 50, from: 8, to: 49 })
      const size = candidates(e.crop).at(-1)
      const blob = await mux(m, info, e, size, 548768, () => {})
      self.postMessage({ blob })
      return
    }
    const results = []
    for (const rate of [600000, 1764992]) {
      const t0 = performance.now()
      const { evaluate, model, spans, metric } = await prepareTrials(
        m,
        info,
        e,
        rate,
        p.duration,
        0,
        () => {},
      )
      const setup = performance.now() - t0
      const scores = []
      for (const step of [3, 5, 1]) {
        const t = performance.now()
        const rows = await evaluate(step)
        scores.push({
          step,
          rows,
          order: rank(rows).map((r) => r.h),
          balance: choose(rows, 'balance').h,
          ms: performance.now() - t,
        })
      }
      results.push({ rate, model, spans, setup, scores, heap: metric.HEAPU8.byteLength })
    }
    self.postMessage({ results })
  } catch (err) {
    self.postMessage({ error: String(err) })
  } finally {
    m.input.dispose()
  }
}
