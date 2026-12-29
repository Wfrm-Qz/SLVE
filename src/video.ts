import { EncodedPacket } from 'mediabunny'
import { description, accessUnit, merged } from './avc.ts'
import { paint, pictures, type Media } from './media.ts'
import type { Info, Edit, Size, Span, Plan } from './model.ts'

export function rateFor(size: Size, fps: number) {
  return Math.round(Math.min(60000000, Math.max(500000, size.w * size.h * fps * 0.36)))
}
export interface Chunk {
  packet: EncodedPacket
  config: VideoDecoderConfig
}
export async function* encode(
  m: Media,
  info: Info,
  e: Edit,
  span: Span,
  size: Size,
  rate: number,
  smart = false,
): AsyncGenerator<Chunk> {
  const { w, h } = size,
    { first, last } = span,
    f = info.frames
  if ((w | h) & 1) throw Error('圧縮には幅と高さが偶数の切り抜き枠が必要です。')
  const fps = (last - first + 1) / (f[last].end - f[first].t)
  const config: VideoEncoderConfig = {
    codec: smart ? m.config.codec : 'avc1.640034',
    width: w,
    height: h,
    framerate: fps,
    bitrate: rate,
    hardwareAcceleration: 'prefer-software',
    latencyMode: 'quality',
    avc: { format: 'avc' },
  }
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    !(await m.v.canDecode())
  )
    throw Error('このブラウザでは映像を再圧縮できません。映像をコピーできる範囲を選んでください。')
  if (!(await VideoEncoder.isConfigSupported(config)).supported) {
    // Some devices expose only a hardware encoder. Keep Smart Cut on the original profile.
    config.hardwareAcceleration = 'no-preference'
    config.latencyMode = 'realtime'
    if (!(await VideoEncoder.isConfigSupported(config)).supported) {
      if (
        smart ||
        !(await VideoEncoder.isConfigSupported({ ...config, codec: m.config.codec })).supported
      )
        throw Error('この端末ではこの寸法・設定の H.264 圧縮を利用できません。')
      config.codec = m.config.codec
    }
  }
  const surface = new OffscreenCanvas(w, h),
    c = surface.getContext('2d', { alpha: false })!
  c.imageSmoothingQuality = 'high'
  let failed: Error | undefined, dc: VideoDecoderConfig | undefined
  const queue: EncodedVideoChunk[] = []
  const maxPending = config.latencyMode === 'realtime' ? 3 : 15
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const d = meta?.decoderConfig
      if (d) {
        if (dc && String(description(dc)) !== String(description(d)))
          failed = Error('圧縮中に復号設定が変化しました。')
        dc = d
      }
      queue.push(chunk)
    },
    error(err) {
      failed = err
    },
  })
  let next = first,
    keyAt = -Infinity
  try {
    encoder.configure(config)
    for await (const { sample, i } of pictures(m, info, first, last)) {
      if (failed) throw failed
      paint(c, sample, e, i, size)
      const frame = new VideoFrame(surface, {
        timestamp: Math.round(f[i].t * 1e6),
        duration: Math.round((f[i].end - f[i].t) * 1e6),
      })
      try {
        const keyFrame = f[i].t - keyAt >= 2
        if (keyFrame) keyAt = f[i].t
        encoder.encode(frame, { keyFrame })
      } finally {
        frame.close()
      }
      if (i === last || i - next >= maxPending) await encoder.flush()
      if (failed) throw failed
      for (const chunk of queue.splice(0)) {
        const v = f[next]
        if (
          !dc ||
          next > last ||
          chunk.timestamp !== Math.round(v.t * 1e6) ||
          (next === first && chunk.type !== 'key')
        )
          throw Error('圧縮時にフレームの欠落または並べ替えを検出しました。')
        const data = new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        yield { packet: new EncodedPacket(data, chunk.type, v.t, v.end - v.t), config: dc }
        next++
      }
    }
    if (next !== last + 1) throw Error('圧縮フレーム数が一致しません。')
  } finally {
    if (encoder.state !== 'closed') encoder.close()
    surface.width = surface.height = 1
  }
}

async function* copy(m: Media, info: Info, s: Span) {
  const f = info.frames
  const key = await m.packets.getKeyPacket(f[s.first].t)
  if (!key || key.timestamp !== f[s.first].t) throw Error('区間先頭のキーフレームを確認できません。')
  const len = (description(m.config)[4] & 3) + 1
  const order = f.slice(s.first, s.last + 1).sort((a, b) => a.order - b.order)
  let j = 0
  for await (const packet of m.packets.packets(key)) {
    const v = order[j++]
    if (v.t !== packet.timestamp) throw Error('コピーの復号順が一致しません。')
    accessUnit(packet.data, v.key, false, len)
    yield packet.clone({ duration: v.end - v.t })
    if (j === order.length) return
  }
  throw Error('コピー元の映像が不足しています。')
}

export async function* video(
  m: Media,
  info: Info,
  e: Edit,
  p: Plan,
  size: Size,
  rate: number,
): AsyncGenerator<Chunk> {
  const smart = p.encoded > 0 && p.encoded < p.count
  if (smart && info.rotation)
    throw Error('回転した映像の Smart Cut は未対応です。全体再エンコードを選択できます。')
  const first = p.spans.find((s) => s.encode)
  // Prime the encoder once so a leading copy span also sees the final avcC.
  const stream = first && encode(m, info, e, first, size, rate, smart)
  let config = m.config
  try {
    const head = await stream?.next()
    if (head && !head.done) config = smart ? merged(m.config, head.value.config) : head.value.config
    for (const span of p.spans) {
      if (!span.encode) {
        for await (const packet of copy(m, info, span)) yield { packet, config }
        continue
      }
      async function* encoded() {
        if (span === first && head && !head.done) {
          yield head.value
          yield* stream!
        } else yield* encode(m, info, e, span, size, rate, smart)
      }
      for await (const { packet, config: d } of encoded()) {
        if (smart) {
          if (String(description(merged(m.config, d))) !== String(description(config)))
            throw Error('境界ごとに復号設定が異なります。')
          const data = accessUnit(packet.data, packet.type === 'key', true)
          yield {
            packet: new EncodedPacket(data, packet.type, packet.timestamp, packet.duration),
            config,
          }
        } else yield { packet, config }
      }
    }
  } finally {
    await stream?.return(undefined)
  }
}
