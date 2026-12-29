import {
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  canEncodeAudio,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  type EncodedPacket,
  type InputAudioTrack,
  Output,
  NullTarget,
  Mp4OutputFormat,
} from 'mediabunny'
import { AAC_BITRATE, type Plan } from './model.ts'

export function attachAudio(out: Output, a: InputAudioTrack | undefined, p: Plan, volume: number) {
  if (!a || !volume) return async () => {}
  if (p.sound === 'copy') {
    const source = new EncodedAudioPacketSource('aac')
    out.addAudioTrack(source)
    return async () => {
      const config = await a.getDecoderConfig()
      if (config?.codec !== 'mp4a.40.2') throw Error('AAC-LC 音声のみコピーできます。')
      const sink = new EncodedPacketSink(a)
      const eps = 0.5 / config.sampleRate
      const start = await sink.getPacket(p.start + eps)
      if (!start || Math.abs(start.timestamp - p.start) > eps)
        throw Error('AAC の開始位置が一致しません。')
      let count = 0
      for await (const packet of sink.packets(start)) {
        if (packet.timestamp >= p.end - eps) break
        await source.add(
          packet.clone({ timestamp: Math.max(0, packet.timestamp - p.start) }),
          count++ ? undefined : { decoderConfig: config },
        )
      }
      if (!count) throw Error('範囲内に音声がありません。')
      source.close()
    }
  }
  const track = new EncodedAudioPacketSource('aac')
  out.addAudioTrack(track)
  return async () => {
    const rate = await a.getSampleRate()
    if (!(await a.canDecode()))
      throw Error('この端末では音声を復号できません。音声が不要な場合は音量を 0% にしてください。')
    if (
      !(await canEncodeAudio('aac', {
        sampleRate: rate,
        numberOfChannels: await a.getNumberOfChannels(),
        bitrate: AAC_BITRATE,
      }))
    )
      throw Error(
        'この端末ではこの音声を AAC-LC に変換できません。音声が不要な場合は音量を 0% にしてください。',
      )
    // Retain Mediabunny's measured priming correction, trim the duration of
    // the final packet to exclude encoder padding from the MP4 timeline.
    const queue: { packet: EncodedPacket; meta?: EncodedAudioChunkMetadata }[] = []
    const encoder = new Output({ format: new Mp4OutputFormat(), target: new NullTarget() })
    const source = new AudioSampleSource({
      codec: 'aac',
      bitrate: AAC_BITRATE,
      onEncodedPacket: (packet, meta) => queue.push({ packet, meta }),
    })
    encoder.addAudioTrack(source)
    await encoder.start()
    const drain = async () => {
      for (const { packet, meta } of queue.splice(0)) {
        const duration = Math.min(packet.duration, p.duration - packet.timestamp)
        if (duration > 0.5 / rate) await track.add(packet.clone({ duration }), meta)
      }
    }
    try {
      const start = Math.round(p.start * rate),
        end = Math.round(p.end * rate)
      let count = 0
      // Decode ahead of the cut for AAC overlap. Trim in integer PCM frames.
      for await (const s of new AudioSampleSink(a).samples(p.start - 0.1, p.end)) {
        try {
          const origin = Math.round(s.timestamp * rate)
          const from = Math.max(start, origin),
            to = Math.min(end, origin + s.numberOfFrames)
          if (to <= from) continue
          if (rate !== s.sampleRate) throw Error('途中で音声の周波数が変化しました。')
          const data = new Float32Array((to - from) * s.numberOfChannels)
          s.copyTo(data, {
            format: 'f32',
            planeIndex: 0,
            frameOffset: from - origin,
            frameCount: to - from,
          })
          for (let i = 0; i < data.length; i++)
            data[i] = Math.max(-1, Math.min(1, (data[i] * volume) / 100))
          const sample = new AudioSample({
            format: 'f32',
            data,
            numberOfChannels: s.numberOfChannels,
            sampleRate: rate,
            timestamp: (from - start) / rate,
          })
          try {
            await source.add(sample)
            await drain()
            count += to - from
          } finally {
            sample.close()
          }
        } finally {
          s.close()
        }
      }
      if (!count) throw Error('範囲内に音声がありません。音声を省くには消音を選択してください。')
      source.close()
      await encoder.finalize()
      await drain()
      track.close()
    } catch (err) {
      await encoder.cancel().catch(() => {})
      throw err
    }
  }
}
