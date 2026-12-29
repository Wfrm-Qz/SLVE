export interface Frame {
  t: number
  end: number
  order: number
  key: boolean
  size: number
}
export interface Size {
  w: number
  h: number
}
export interface Rect extends Size {
  x: number
  y: number
}
export interface Span {
  first: number
  last: number
  encode: boolean
}
export const fonts = {
  'Yu Gothic': '游ゴシック',
  'Yu Mincho': '游明朝',
  Meiryo: 'メイリオ',
  'MS Gothic': 'ＭＳ ゴシック',
  'MS Mincho': 'ＭＳ 明朝',
  'BIZ UDGothic': 'BIZ UDゴシック',
  Arial: 'Arial',
  'Times New Roman': 'Times New Roman',
  Consolas: 'Consolas',
}
export interface Caption {
  text: string
  font: keyof typeof fonts
  followRange: boolean
  x: number
  y: number
  size: number
  color: string
  from: number
  to: number
}
export interface Info extends Size {
  frames: Frame[]
  rotation: number
  audio: null | { codec: 'pcm' } | { codec: 'aac'; rate: number; times: number[]; offsets: number[] }
}
export type Priority = 'quality' | 'balance' | 'resolution'
export interface Edit {
  first: number
  last: number
  crop: Rect
  captions: Caption[]
  volume: number
  limit: number
  priority: Priority
  full: boolean
}
export function newCaption(height: number, from: number, to: number, index = 0): Caption {
  return {
    text: '',
    font: 'Yu Gothic',
    x: 50,
    y: 80 - (index % 5) * 15,
    size: Math.max(12, Math.round(height / 12)),
    color: '#ffffff',
    from,
    to,
    followRange: true,
  }
}
export function defaults(info: Info): Edit {
  const last = info.frames.length - 1
  return {
    first: 0,
    last,
    crop: { x: 0, y: 0, w: info.w, h: info.h },
    volume: 100,
    full: false,
    captions: [newCaption(info.h, 0, last)],
    limit: Infinity,
    priority: 'balance',
  }
}
export function setRange(edit: Edit, edge: 'first' | 'last', frame: number) {
  if (edge === 'first') {
    edit.first = frame
    edit.last = Math.max(frame, edit.last)
  } else {
    edit.last = frame
    edit.first = Math.min(frame, edit.first)
  }
  for (const t of edit.captions) {
    if (!t.followRange) continue
    t.from = edit.first
    t.to = edit.last
  }
}

export function visibleCaptions(edit: Edit) {
  return edit.captions.filter((t) => t.text && t.from <= edit.last && t.to >= edit.first)
}

export const AAC_BITRATE = 128000

function planAudio(audio: Info['audio'], start: number, end: number, volume: number) {
  if (!audio) return { sound: 'none', audioBytes: 0 } as const
  if (!volume) return { sound: 'mute', audioBytes: 0 } as const
  if (audio.codec === 'pcm') return { sound: 'pcm', audioBytes: 0 } as const
  if (volume === 100) {
    const match = (t: number) => audio.times.findIndex((a) => Math.abs(a - t) < 0.5 / audio.rate)
    const from = match(start),
      to = match(end)
    if (from >= 0 && to > from)
      return { sound: 'copy', audioBytes: audio.offsets[to] - audio.offsets[from] } as const
  }
  return { sound: 'gain', audioBytes: 0 } as const
}

export function plan(info: Info, e: Edit) {
  const { frames: f, audio } = info
  const { first, last, crop, volume } = e
  const captions = visibleCaptions(e)
  const start = f[first].t,
    end = f[last].end
  const { sound, audioBytes } = planAudio(audio, start, end, volume)
  const cropped = crop.w !== info.w || crop.h !== info.h
  const spans: Span[] = []
  function push(a: number, b: number, encode: boolean) {
    if (a > b) return
    const prev = spans.at(-1)
    if (prev && prev.encode === encode) prev.last = b
    else spans.push({ first: a, last: b, encode })
  }
  // Only a contiguous decode-order prefix of a closed GOP can be copied.
  for (let a = first; a <= last;) {
    let b = a
    while (b < last && !f[b + 1].key) b++
    let until = b
    if (e.full || cropped || !f[a].key) until = a - 1
    else {
      for (const t of captions) {
        if (t.to >= a && t.from <= until) until = Math.max(a - 1, t.from - 1)
      }
    }
    let safe = a - 1,
      max = a - 1
    for (let i = a; i <= until; i++) {
      max = Math.max(max, f[i].order)
      if (max === i) safe = i
    }
    push(a, safe, false)
    push(safe + 1, b, true)
    a = b + 1
  }
  const count = last - first + 1
  const encoded = spans.reduce((n, s) => n + (s.encode ? s.last - s.first + 1 : 0), 0)
  const mode = !encoded ? '無劣化コピー' : encoded < count ? 'Smart Cut' : '全体再エンコード'
  const reason = e.full
    ? '容量上限または接続条件に合わせて全体を圧縮します。'
    : cropped
      ? '切り抜きで全画面の画素が変わります。'
      : encoded
        ? captions.length
          ? '文字の表示と参照フレームに合わせて処理します。'
          : '指定した端のフレームに選択外の参照が必要です。'
        : '独立して復号できる範囲です。'
  return {
    start,
    end,
    duration: end - start,
    spans,
    sound,
    audioBytes,
    encoded,
    count,
    mode,
    reason,
  } as const
}
export type Plan = ReturnType<typeof plan>
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

export function cropLength(value: number, limit: number) {
  return 2 * clamp(Math.round(value / 2), 1, Math.floor(limit / 2))
}

export function resizeCrop(r: Rect, bounds: Size, corner: string, dx: number, dy: number): Rect {
  const left = corner.endsWith('w')
  const top = corner.startsWith('n')
  // Round the moving edges before deriving the origin so the opposite corner stays fixed.
  const right = r.x + r.w
  const bottom = r.y + r.h
  const w = cropLength(left ? r.w - dx : r.w + dx, left ? right : bounds.w - r.x)
  const h = cropLength(top ? r.h - dy : r.h + dy, top ? bottom : bounds.h - r.y)
  return { x: left ? right - w : r.x, y: top ? bottom - h : r.y, w, h }
}
