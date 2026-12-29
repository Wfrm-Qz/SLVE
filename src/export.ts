import { StreamTarget, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny'
import { MovieFile } from './file.ts'
import { video, rateFor } from './video.ts'
import { attachAudio } from './audio.ts'
import { budget, rates, fits } from './quality.ts'
import { compare } from './vmaf.ts'
import { open, inspect, type Media } from './media.ts'
import { plan, type Edit, type Info, type Size } from './model.ts'

export type Progress = (message: string, percent: number) => void
export async function mux(m: Media, info: Info, e: Edit, size: Size, rate: number, report: Progress) {
  const p = plan(info, e)
  const movie = new MovieFile()
  const target = new StreamTarget(new WritableStream({ write: (chunk) => movie.write(chunk) }), {
    chunked: true,
    chunkSize: 2 ** 21,
  })
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
  const source = new EncodedVideoPacketSource('avc')
  output.addVideoTrack(source, { rotation: p.encoded ? 0 : await m.v.getRotation() })
  const audio = attachAudio(output, m.a, p, e.volume)
  await output.start()
  try {
    const writeVideo = async () => {
      let n = 0
      for await (const { packet, config } of video(m, info, e, p, size, rate)) {
        await source.add(
          packet.clone({ timestamp: packet.timestamp - p.start }),
          n ? undefined : { decoderConfig: config },
        )
        if (++n % 10 === 0) report(p.mode, (100 * n) / p.count)
      }
      if (n !== p.count) throw Error('映像のフレーム数が一致しません。')
      source.close()
    }
    await Promise.all([writeVideo(), audio()])
    await output.finalize()
    return movie.finish()
  } catch (err) {
    await output.cancel().catch(() => {})
    throw err
  }
}
export class MoreCompression extends Error {}
export async function render(file: File, e: Edit, report: Progress) {
  const m = await open(file)
  const comparisons: Awaited<ReturnType<typeof compare>>[] = []
  const measured: number[] = []
  try {
    const info = await inspect(m),
      p = plan(info, e)
    const initial = rateFor(e.crop, p.count / p.duration)
    async function attempt(size: Size, rate: number) {
      const blob = await mux(m, info, e, size, rate, report)
      measured.push(blob.size)
      if (fits(blob.size, e.limit))
        return { blob, detail: { w: size.w, h: size.h, measured, comparisons } }
    }
    // Explicit escalation after a measured overflow can skip repeating the same ordinary attempt.
    if (!e.full || !Number.isFinite(e.limit)) {
      const ordinary = await attempt(e.crop, initial)
      if (ordinary) return ordinary
    }
    const { rate, reserved, seconds } = budget(info, p, e.limit)
    const targets = rates(Math.min(initial, rate), e.limit, reserved)
    const full = p.count === p.encoded
    let next = targets.next()
    while (!next.done) {
      const target = next.value
      let size: Size = e.crop
      if (full && e.priority !== 'resolution') {
        const result = await compare(m, info, e, target, seconds, reserved, report)
        comparisons.push(result)
        if (!result.picked) {
          const min = Math.min(...result.rows.map((r) => r.estimate))
          next = targets.next(min)
          continue
        }
        size = result.picked
        report(
          '選択　' +
            size.w +
            ' × ' +
            size.h +
            '　推定 ' +
            result.picked.estimate.toLocaleString() +
            ' バイト',
          0,
        )
      }
      const done = await attempt(size, target)
      if (done) return done
      const actual = measured.at(-1)!
      next = targets.next(actual)
    }
    if (!full)
      throw new MoreCompression(
        '上限超過（実測 ' + measured.at(-1)!.toLocaleString() + ' バイト）。全体再エンコードが必要です。',
      )
    throw Error(
      '音声と管理情報を含めると上限に収まりません。上限を増やす' +
        (e.priority === 'resolution'
          ? 'か、縮小を許可する優先度を選んでください。'
          : 'など設定を変更してください。'),
    )
  } finally {
    m.input.dispose()
  }
}
