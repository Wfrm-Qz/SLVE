import {
  BlobSource,
  EncodedPacketSink,
  Input,
  MP4,
  QTFF,
  UnsupportedInputFormatError,
  VideoSampleSink,
  type VideoSample,
} from 'mediabunny'
import type { Frame, Info, Edit, Size, Caption } from './model.ts'

export async function open(file: Blob) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF] })
  try {
    // Older QuickTime files without an ftyp box can be detected as generic MP4.
    const qtff = (await input.getFormat()) === QTFF
    const mov = qtff || (file instanceof File && /\.mov$/i.test(file.name))
    const videos = await input.getVideoTracks(),
      audios = await input.getAudioTracks()
    const v = videos[0],
      a = audios[0]
    const codec = await a?.getCodec()
    // With just a .mov name, also require a QuickTime PCM sample entry.
    const pcm =
      mov &&
      (codec === 'pcm-s16' || codec === 'pcm-s16be') &&
      (qtff || ['sowt', 'twos', 'lpcm'].includes(String(await a.getInternalCodecId())))
    if (
      videos.length !== 1 ||
      (await v.getCodec()) !== 'avc' ||
      (mov ? audios.length !== 1 : audios.length > 1) ||
      (a && codec !== 'aac' && !pcm)
    )
      throw Error(
        mov
          ? 'MOV は H.264 映像1本と音声1本（AAC-LC または 16 bit リニア PCM）に対応しています。'
          : 'H.264 映像1本と AAC-LC 音声（任意・1本）の MP4 を選んでください。',
      )
    const config = await v.getDecoderConfig()
    const aspect = await v.getPixelAspectRatio()
    if (
      !config?.description ||
      !config.codec.startsWith('avc1.') ||
      (await v.hasHighDynamicRange()) ||
      (await v.getFlip()) ||
      aspect.num !== aspect.den
    )
      throw Error('正方画素の SDR・AVC1 映像のみ対応しています。反転や HDR は未対応です。')
    if (a && !pcm && (await a.getDecoderConfig())?.codec !== 'mp4a.40.2')
      throw Error('AAC 音声は AAC-LC にのみ対応しています。')
    // The worker can copy packets without decoders. Check decode support where samples are needed.
    return {
      input,
      v,
      a,
      pcm,
      config,
      packets: new EncodedPacketSink(v),
      samples: new VideoSampleSink(v),
    }
  } catch (err) {
    input.dispose()
    if (err instanceof UnsupportedInputFormatError) throw Error('MP4 または MOV を選んでください。')
    throw err
  }
}
export type Media = Awaited<ReturnType<typeof open>>

async function inspectAudio(m: Media): Promise<Info['audio']> {
  if (!m.a) return null
  const sink = new EncodedPacketSink(m.a)
  if (m.pcm) {
    // PCM is always encoded on export. Only AAC needs an index of copyable packets.
    if (!(await sink.getFirstPacket({ metadataOnly: true }))) throw Error('音声トラックが空です。')
    return { codec: 'pcm' }
  }
  const times: number[] = []
  const offsets = [0]
  let end = 0
  for await (const p of sink.packets(undefined, undefined, { metadataOnly: true })) {
    times.push(p.timestamp)
    offsets.push(offsets.at(-1)! + p.byteLength)
    end = p.timestamp + p.duration
  }
  if (!times.length) throw Error('音声トラックが空です。')
  times.push(end)
  return { codec: 'aac', rate: await m.a.getSampleRate(), times, offsets }
}

export async function inspect(m: Media): Promise<Info> {
  const frames: Frame[] = []
  for await (const p of m.packets.packets(undefined, undefined, { metadataOnly: true })) {
    frames.push({
      t: p.timestamp,
      end: p.timestamp + p.duration,
      order: frames.length,
      key: p.type === 'key',
      size: p.byteLength,
    })
  }
  frames.sort((a, b) => a.t - b.t)
  if (!frames[0]?.key || frames[0].t < 0) throw Error('先頭が独立したフレームではありません。')
  let max = -1,
    group = 0
  frames.forEach((v, i) => {
    if (v.key) {
      if (v.order !== i || max >= i) throw Error('参照が GOP をまたぐ映像には対応していません。')
      group = i
    }
    if (v.order < group) throw Error('復号順が不正です。')
    max = Math.max(max, v.order)
    if (i < frames.length - 1) v.end = frames[i + 1].t
    if (!(v.end - v.t >= 0.00002)) throw Error('表示時刻が重複または不明です。')
  })
  return {
    frames,
    audio: await inspectAudio(m),
    rotation: await m.v.getRotation(),
    w: await m.v.getDisplayWidth(),
    h: await m.v.getDisplayHeight(),
  }
}
export type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export function drawCaptions(c: Painter, captions: Caption[], i: number, size: Size, scale: number) {
  c.save()
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.strokeStyle = 'rgba(0,0,0,.8)'
  c.lineJoin = 'round'
  for (const t of captions) {
    if (!t.text || i < t.from || i > t.to) continue
    c.font = `bold ${t.size * scale}px "${t.font}", "Yu Gothic", Meiryo, sans-serif`
    c.fillStyle = t.color
    c.lineWidth = Math.max(1, (t.size * scale) / 12)
    const x = (t.x * size.w) / 100,
      y = (t.y * size.h) / 100
    c.strokeText(t.text, x, y)
    c.fillText(t.text, x, y)
  }
  c.restore()
}
export function paint(c: Painter, s: VideoSample, e: Edit, i: number, size: Size) {
  const { x, y, w, h } = e.crop
  s.draw(c, x, y, w, h, 0, 0, size.w, size.h)
  drawCaptions(c, e.captions, i, size, size.w / w)
}
export async function* pictures(m: Media, info: Info, first: number, last: number) {
  let i = first
  const f = info.frames
  for await (const sample of m.samples.samples(f[first].t, f[last].end - 0.000002)) {
    try {
      if (i > last || Math.abs(sample.timestamp - f[i].t) > 0.00001)
        throw Error('復号した映像の表示時刻が一致しません。')
      yield { sample, i }
      i++
    } finally {
      sample.close()
    }
  }
  if (i !== last + 1) throw Error('復号フレーム数が不足しています。')
}
