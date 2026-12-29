import type { Frame } from './model.ts'

export function clock(seconds: number) {
  const ms = Math.round(seconds * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(ms / 3600000)
  return (
    (hours ? pad(hours) + ':' : '') +
    pad(Math.floor(ms / 60000) % 60) +
    ':' +
    pad(Math.floor(ms / 1000) % 60) +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}

export function parseTime(input: string) {
  const text = input.normalize('NFKC').trim()
  if (!/^(?:\d+:){0,2}\d+(?:\.\d{1,6})?$/.test(text)) return null
  const parts = text.split(':').map(Number)
  if (parts.slice(1).some((n) => n >= 60)) return null
  const seconds = parts.reduce((total, n) => total * 60 + n, 0)
  return Number.isFinite(seconds) ? seconds : null
}

// Frame numbers are inclusive. An end time refers to the end of that frame.
export function frameAtTime(frames: Frame[], seconds: number, edge: 't' | 'end') {
  const target = frames[0].t + seconds
  let lo = 0
  let hi = frames.length - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (frames[mid][edge] < target) lo = mid + 1
    else hi = mid
  }
  if (lo && target - frames[lo - 1][edge] < frames[lo][edge] - target) return lo - 1
  return lo
}
