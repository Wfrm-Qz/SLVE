import { encode, type Chunk } from './video.ts'
import { paint, pictures, type Media } from './media.ts'
import { candidates, choose, retest, representatives, type Candidate } from './quality.ts'
import type { Edit, Info, Size, Span } from './model.ts'
import type { Progress } from './export.ts'

interface Metric {
  HEAPU8: Uint8Array
  _open_test(w: number, h: number, ew: number, eh: number, step: number): number
  _reserve_pair(): number
  _plane_ptr(k: number, p: number): number
  _send_pair(): number
  _finish_test(): number
  _read_score(i: number): number
  _release_test(): number
}
function check(code: number) {
  if (code !== 0) throw Error('VMAF 採点エラー ' + code + '。解像度優先を選択できます。')
}
// Explicit Rec.709 limited range conversion. Both members of each pair go
// through the same sRGB canvas and 2x2 box chroma downsampling.
function put(m: Metric, k: number, ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) {
  const pixels = ctx.getImageData(0, 0, w, h).data
  const heap = new Uint16Array(m.HEAPU8.buffer)
  const y = m._plane_ptr(k, 0) / 2,
    u = m._plane_ptr(k, 1) / 2,
    v = m._plane_ptr(k, 2) / 2
  if (!y || u !== y + w * h || v !== u + (w * h) / 4 || v + (w * h) / 4 > heap.length)
    throw Error('VMAF の平面配置が不正です。')
  let j = 0
  for (let row = 0; row < h; row += 2) {
    for (let col = 0; col < w; col += 2) {
      let red = 0,
        blue = 0,
        luma = 0
      for (let b = 0; b < 4; b++) {
        const i = (row + (b >> 1)) * w + col + (b & 1)
        const r = pixels[i * 4],
          g = pixels[i * 4 + 1],
          bl = pixels[i * 4 + 2]
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * bl
        heap[y + i] = Math.round(64 + (l * 876) / 255)
        red += r
        blue += bl
        luma += l
      }
      heap[u + j] = Math.round(512 + ((blue - luma) * 896) / (4 * 255 * 1.8556))
      heap[v + j] = Math.round(512 + ((red - luma) * 896) / (4 * 255 * 1.5748))
      j++
    }
  }
}
interface Trial {
  span: Span
  chunks: Chunk[]
}
interface Run {
  size: Size
  trials: Trial[]
  estimate: number
}

async function score(metric: Metric, media: Media, info: Info, e: Edit, r: Run, step: number) {
  const { w, h } = e.crop
  const make = () =>
    new OffscreenCanvas(w, h).getContext('2d', { alpha: false, willReadFrequently: true })!
  const ref = make(),
    dist = make()
  dist.imageSmoothingQuality = 'high'
  let sum = 0,
    n = 0
  for (const { span, chunks } of r.trials) {
    const frames: VideoFrame[] = []
    let failed: Error | undefined
    const decoder = new VideoDecoder({
      output: (f) => frames.push(f),
      error: (err) => {
        failed = err
      },
    })
    try {
      check(metric._open_test(w, h, r.size.w, r.size.h, step))
      const software = { ...chunks[0].config, hardwareAcceleration: 'prefer-software' as const }
      decoder.configure(
        (await VideoDecoder.isConfigSupported(software)).supported ? software : chunks[0].config,
      )
      let j = 0
      for await (const { sample, i } of pictures(media, info, span.first, span.last)) {
        // Flush only at IDR boundaries or the very end, never drop a pair.
        if (!frames.length) {
          while (j < chunks.length && !failed) {
            decoder.decode(chunks[j++].packet.toEncodedVideoChunk())
            if (decoder.decodeQueueSize > 4)
              await new Promise<void>((resolve) =>
                decoder.addEventListener('dequeue', () => resolve(), { once: true }),
              )
            if (frames.length || chunks[j]?.packet.type === 'key') break
          }
          if (!frames.length) await decoder.flush()
        }
        if (failed) throw failed
        const frame = frames.shift()
        if (!frame) throw Error('試験圧縮の復号に失敗しました。')
        try {
          const source = chunks[i - span.first].packet
          if (source.timestamp !== info.frames[i].t || frame.timestamp !== source.microsecondTimestamp)
            throw Error('採点時刻が一致しません。')
          paint(ref, sample, e, i, e.crop)
          dist.drawImage(frame, 0, 0, w, h)
          check(metric._reserve_pair())
          put(metric, 0, ref, w, h)
          put(metric, 1, dist, w, h)
          check(metric._send_pair())
        } finally {
          frame.close()
        }
      }
      check(metric._finish_test())
      for (let i = 0; i < chunks.length; i += step) {
        const value = metric._read_score(i)
        if (!Number.isFinite(value)) throw Error('VMAF が無効な値を返しました。')
        sum += value
        n++
      }
    } finally {
      if (decoder.state !== 'closed') decoder.close()
      frames.forEach((f) => f.close())
      metric._release_test()
    }
  }
  return sum / n
}

export async function prepareTrials(
  media: Media,
  info: Info,
  e: Edit,
  rate: number,
  seconds: number,
  reserved: number,
  report: Progress,
) {
  const sizes = candidates(e.crop),
    spans = representatives(info, e)
  const url = new URL('/metric.js', self.location.href).href
  const loader = await import(/* @vite-ignore */ url)
  const metric: Metric = await loader.default({ locateFile: (file: string) => new URL(file, url).href })
  const runs: Run[] = []
  const model = e.crop.h === 2160 ? 'vmaf_v1.0.16_1d5h_2160' : 'vmaf_v1.0.16_3d0h'
  for (const size of sizes) {
    report('試験圧縮　' + size.w + ' × ' + size.h, 5 + runs.length * 10)
    const trials: Trial[] = []
    let bytes = 0,
      time = 0
    for (const span of spans) {
      const chunks: Chunk[] = []
      for await (const chunk of encode(media, info, e, span, size, rate)) {
        chunks.push(chunk)
        bytes += chunk.packet.byteLength
        time += chunk.packet.duration
      }
      trials.push({ span, chunks })
    }
    runs.push({ size, trials, estimate: Math.ceil((bytes * seconds) / time) + reserved })
  }
  async function evaluate(step: number) {
    const rows: Candidate[] = []
    for (const run of runs) {
      report(
        'VMAF v1.0.16　' +
          run.size.w +
          ' × ' +
          run.size.h +
          '（' +
          (step === 1 ? '全フレームを再評価' : step + ' フレームに1回') +
          '）',
        35 + rows.length * 20,
      )
      rows.push({
        ...run.size,
        estimate: run.estimate,
        score: await score(metric, media, info, e, run, step),
      })
    }
    return rows
  }
  return { evaluate, model, spans, metric }
}

export async function compare(
  media: Media,
  info: Info,
  e: Edit,
  rate: number,
  seconds: number,
  reserved: number,
  report: Progress,
  initialStep: 3 | 5 = 3,
) {
  const { evaluate, model, spans, metric } = await prepareTrials(
    media,
    info,
    e,
    rate,
    seconds,
    reserved,
    report,
  )
  let rows = await evaluate(initialStep)
  const again = e.priority === 'balance' && retest(rows)
  const sampled = rows
  if (again) rows = await evaluate(1)
  const viable = rows.filter((r) => r.estimate <= e.limit)
  const picked = viable.length ? choose(viable, e.priority) : null
  return {
    model,
    step: initialStep,
    spans,
    rate,
    sampled,
    again,
    rows,
    picked,
    heap: metric.HEAPU8.byteLength,
  }
}
