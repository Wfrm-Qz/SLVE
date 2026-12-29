import {
  AAC_BITRATE,
  visibleCaptions,
  type Edit,
  type Info,
  type Priority,
  type Size,
  type Plan,
  type Span,
} from './model.ts'

export interface Candidate extends Size {
  score: number
  estimate: number
}
export function rank(rows: Candidate[]) {
  return rows.slice().sort((a, b) => b.score - a.score || b.w * b.h - a.w * a.h)
}
export function retest(rows: Candidate[]) {
  const best = rank(rows)[0]
  return rows.some(
    (r) => r.w * r.h > best.w * best.h && best.score - r.score >= 2.5 && best.score - r.score <= 3.5,
  )
}
export function choose(rows: Candidate[], priority: Priority) {
  const best = rank(rows)[0]
  if (!best) throw Error('容量内に収まる候補がありません。')
  if (priority === 'quality') return best
  return rows
    .filter((r) => priority === 'resolution' || best.score - r.score <= 3)
    .sort((a, b) => b.w * b.h - a.w * a.h)[0]
}
export function byteLimit(s: string) {
  if (!s.trim()) return Infinity
  if (!/^\d*\.?\d{0,6}$/.test(s) || s === '.') return 0
  const [whole, part = ''] = s.split('.')
  const n = Number(whole) * 1e6 + Number(part.padEnd(6, '0'))
  return Number.isSafeInteger(n) ? n : 0
}
export const fits = (n: number, limit: number) => n > 0 && n <= limit
export const attempts = 3
export function* rates(
  initial: number,
  limit: number,
  reserved: number,
): Generator<number, void, number> {
  let rate = initial
  for (let i = 0; i < attempts && rate >= 10000; i++) {
    const bytes = yield rate
    rate = Math.floor(((rate * (limit - reserved)) / Math.max(1, bytes - reserved)) * 0.8)
  }
}
export function budget(info: Info, p: Plan, limit: number) {
  const frames = info.frames
  let seconds = 0,
    copied = 0
  for (const s of p.spans) {
    if (s.encode) seconds += frames[s.last].end - frames[s.first].t
    else for (let i = s.first; i <= s.last; i++) copied += frames[i].size
  }
  const sound =
    p.sound === 'gain' || p.sound === 'pcm'
      ? Math.ceil((AAC_BITRATE / 8) * p.duration) + 1024
      : p.audioBytes
  const overhead = 2048 + p.count * 16 + Math.ceil(p.duration * 400)
  const reserved = copied + sound + overhead
  const rate = seconds > 0 ? Math.floor(((limit * 0.94 - reserved) * 8) / seconds) : 0
  return { rate, reserved, seconds }
}
export function representatives(info: Info, e: Edit) {
  const f = info.frames,
    start = f[e.first].t,
    end = f[e.last].end
  const duration = end - start,
    offsets = [start]
  if (duration > 2) offsets.push(end - 2)
  if (duration > 6) offsets.push((start + end) / 2 - 1)
  if (duration > 2) {
    for (const title of visibleCaptions(e)) {
      const textTime = (f[Math.max(title.from, e.first)].t + f[Math.min(title.to, e.last)].end) / 2
      if (!offsets.some((t) => t <= textTime && textTime < t + 2))
        offsets.push(Math.max(start, Math.min(textTime - 1, end - 2)))
    }
  }
  const result: Span[] = []
  for (const t of offsets.sort((a, b) => a - b)) {
    let a = e.first,
      b = e.last
    while (a < e.last && f[a].end <= t + 1e-7) a++
    while (b > a && f[b].t >= t + 2 - 1e-7) b--
    if (!result.some((s) => s.first === a && s.last === b))
      result.push({ first: a, last: b, encode: true })
  }
  return result
}
export function canCompare({ w, h }: Size) {
  return ['1280x720', '1920x1080', '3840x2160'].includes(w + 'x' + h)
}
export function candidates({ w, h }: Size) {
  if (!canCompare({ w, h }))
    throw Error(
      'この寸法の原寸 VMAF 評価は未対応です。寸法を保つ「解像度優先」を選ぶか上限を増やしてください。',
    )
  return [h, ...(h === 2160 ? [1440, 1080] : h === 1080 ? [720, 540] : [540, 360])].map((h) => ({
    w: (h * 16) / 9,
    h,
  }))
}
