import test from 'node:test'
import { MovieFile } from '../src/file.ts'
import assert from 'node:assert/strict'
import cases from './fixtures/vmaf-scores.json' with { type: 'json' }
import { plan, defaults, newCaption, resizeCrop, setRange } from '../src/model.ts'
import { clock, parseTime, frameAtTime } from '../src/time.ts'
import {
  rank,
  choose,
  retest,
  representatives,
  budget,
  byteLimit,
  fits,
  candidates,
  rates,
} from '../src/quality.ts'

function rows(heights, scores) {
  return heights.map((h, i) => ({ h, w: (16 * h) / 9, score: scores[i], estimate: 1 }))
}
const info = {
  w: 640,
  h: 360,
  audio: null,
  rotation: 0,
  frames: Array.from({ length: 240 }, (_, i) => ({
    t: i / 30,
    end: (i + 1) / 30,
    order: i,
    key: i % 30 === 0,
    size: 4000,
  })),
}

test('timestamp input uses actual frame boundaries, including nonzero start, gaps in cadence and rollover', () => {
  assert.equal(clock(59.9999), '01:00.000')
  assert.equal(clock(3723.456), '01:02:03.456')
  assert.equal(parseTime('１：０２．５'), 62.5)
  assert.equal(parseTime('01:02:03.456'), 3723.456)
  assert.equal(parseTime('2.4'), 2.4)
  for (const value of ['', '-1', '::', '3:60', '0:62:03', 'NaN', '2.5.1'])
    assert.equal(parseTime(value), null)
  const frames = [0, 0.1, 0.15, 0.4].map((t, i) => ({ t: t + 7, end: [7.1, 7.15, 7.4, 7.41][i] }))
  assert.equal(frameAtTime(frames, 0.145, 't'), 2)
  assert.equal(frameAtTime(frames, 0.145, 'end'), 1)
  assert.equal(frameAtTime(frames, 0.402, 't'), 3)
  assert.equal(frameAtTime(frames, 0, 'end'), 0)
  assert.equal(frameAtTime(frames, 60, 'end'), 3)
  for (const [i, f] of info.frames.entries())
    for (const edge of ['t', 'end']) {
      assert.equal(frameAtTime(info.frames, parseTime(clock(f[edge])), edge), i)
    }
})
test('overlapping captions use the earliest affected frame per GOP and keep independent intervals', () => {
  const e = defaults(info)
  e.captions.push(
    { ...newCaption(360, 65, 76), text: 'B', followRange: false },
    { ...newCaption(360, 50, 68), text: 'A', followRange: false },
    { ...newCaption(360, 52, 55), text: 'C', followRange: false },
  )
  const p = plan(info, e)
  assert.deepEqual(p.spans, [
    { first: 0, last: 49, encode: false },
    { first: 50, last: 89, encode: true },
    { first: 90, last: 239, encode: false },
  ])
  assert(representatives(info, e).some((s) => s.first <= 70 && s.last >= 70))
  setRange(e, 'first', 90)
  assert.equal(e.captions[0].from, 90)
  assert.equal(plan(info, e).encoded, 0)
  setRange(e, 'first', 0)
  assert.deepEqual(plan(info, e).spans, p.spans)
  e.captions[0].text = 'whole'
  assert.equal(plan(info, e).encoded, 240)
})
test('crop anchors survive rounding, dragging past bounds and crossing the opposite corner', () => {
  const r = { x: 81, y: 35, w: 400, h: 240 }
  for (const corner of ['nw', 'ne', 'sw', 'se']) {
    const dx = corner.endsWith('w') ? 1 : -1
    const dy = corner.startsWith('n') ? 1 : -1
    for (const distance of [-1000, -15.4, 0, 12.6, 1000]) {
      const c = resizeCrop(r, info, corner, dx * distance, dy * distance)
      assert.equal(dx > 0 ? c.x + c.w : c.x, dx > 0 ? 481 : 81)
      assert.equal(dy > 0 ? c.y + c.h : c.y, dy > 0 ? 275 : 35)
      assert(c.x >= 0 && c.y >= 0 && c.x + c.w <= info.w && c.y + c.h <= info.h)
      assert(c.w >= 2 && c.h >= 2 && c.w % 2 === 0 && c.h % 2 === 0)
      if (distance === 1000) assert.deepEqual([c.w, c.h], [2, 2])
      if (distance === 12.6) assert.deepEqual([c.w, c.h], [388, 228])
    }
  }
})
test('inclusive dependency windows and decode-order prefix', () => {
  const edit = { ...defaults(info), first: 5, last: 83 }
  assert.deepEqual(plan(info, edit).spans, [
    { first: 5, last: 29, encode: true },
    { first: 30, last: 83, encode: false },
  ])
  const b = structuredClone(info)
  b.frames[83].order = 84
  b.frames[84].order = 83
  assert.deepEqual(plan(b, edit).spans.at(-1), { first: 83, last: 83, encode: true })
  assert.equal(plan(info, { ...edit, first: 83 }).count, 1)
  const s = budget(info, plan(info, edit), 200000)
  assert(s.rate < 0)
  assert(Math.abs(s.seconds - 25 / 30) < 1e-8)
})
test('MB boundary is inclusive to the byte and rejects invalid input', () => {
  assert(fits(10000000, byteLimit('10')))
  assert(!fits(10000001, byteLimit('10')))
  assert.equal(byteLimit('0.000249'), 249)
  assert.equal(byteLimit('1.000001'), 1000001)
  for (const bad of ['-3', '1e8', '1.1234567']) assert.equal(byteLimit(bad), 0)
  assert.equal(byteLimit(''), Infinity)
})
test('resolution and score rules including exact ties and retest band', () => {
  const sample = rows([2160, 1440, 1080, 720], [78, 89, 92, 85])
  for (const [mode, h] of [
    ['quality', 1080],
    ['balance', 1440],
    ['resolution', 2160],
  ])
    assert.equal(choose(sample, mode).h, h)
  assert.equal(choose(rows([720, 1080], [91, 91]), 'quality').h, 1080)
  for (const gap of [2.4999, 2.5, 3, 3.0001, 3.5, 3.5001]) {
    const r = rows([1080, 720], [92 - gap, 92])
    assert.equal(retest(r), gap >= 2.5 && gap <= 3.5)
    assert.equal(choose(r, 'balance').h, gap <= 3 ? 1080 : 720)
  }
  assert.throws(() => candidates({ w: 640, h: 360 }), /原寸/)
})
test('three failed attempts exhaust the retry budget', () => {
  const targets = rates(1000000, 1000000, 100000)
  assert.equal(targets.next().value, 1000000)
  assert.equal(targets.next(1100000).value, 720000)
  assert.equal(targets.next(1100000).value, 518400)
  assert(targets.next(1100000).done)
  assert(rates(0, 1, 500).next().done)
})
test('audio budget uses only selected complete AAC packets', () => {
  const data = {
    ...info,
    audio: { codec: 'aac', rate: 48000, times: [0, 1, 2, 3], offsets: [0, 11, 32, 70] },
  }
  const p = plan(data, { ...defaults(info), first: 30, last: 59 })
  assert.equal(p.sound, 'copy')
  assert.equal(p.audioBytes, 21)
  assert.equal(plan(data, { ...defaults(info), first: 31, last: 59 }).sound, 'gain')
})
test('PCM always reserves AAC output bytes except when muted and leaves video copyable', () => {
  const data = { ...info, audio: { codec: 'pcm' } }
  const edit = defaults(data)
  const muted = plan(data, { ...edit, volume: 0 })
  assert.equal(muted.sound, 'mute')
  const base = budget(data, muted, 2000000)
  for (const volume of [50, 100, 150]) {
    const p = plan(data, { ...edit, volume })
    assert.equal(p.sound, 'pcm')
    assert.equal(p.encoded, 0)
    assert.equal(budget(data, p, 2000000).reserved - base.reserved, 16000 * 8 + 1024)
  }
})
test('MP4 box rewrites and out-of-order parts leave no gaps', async () => {
  const movie = new MovieFile()
  const write = (position, bytes) => movie.write({ position, data: Uint8Array.from(bytes) })
  write(4, [4, 5])
  assert.throws(() => movie.finish(), /欠落/)
  write(0, [0, 0, 0, 0])
  write(1, [1, 2, 3, 4])
  assert.deepEqual([...new Uint8Array(await movie.finish().arrayBuffer())], [0, 1, 2, 3, 4, 5])
})
test('two seconds or the entire shorter clip', () => {
  const e = defaults(info)
  assert.deepEqual(
    representatives(info, e).map((s) => [s.first, s.last]),
    [
      [0, 59],
      [90, 149],
      [180, 239],
    ],
  )
  e.last = 18
  assert.deepEqual(
    representatives(info, e).map((s) => [s.first, s.last]),
    [[0, 18]],
  )
})
test('selection functions against 84 saved cases, no new VMAF measurement', () => {
  assert.equal(cases.length, 84)
  for (const step of [3, 5]) {
    let order = 0,
      balanced = 0,
      again = 0,
      corrected = 0
    for (const input of cases) {
      const mean = (a) => a.reduce((n, x) => n + x, 0) / a.length
      const at = (k) =>
        rows(
          input.map((r) => r.eh),
          input.map((r) => mean(r.scores.filter((_, i) => i % k === 0))),
        )
      const sampled = at(step),
        full = at(1)
      const sorted = (r) =>
        rank(r)
          .map((x) => x.h)
          .join(',')
      const selected = (r) => choose(r, 'balance').h
      order += Number(sorted(sampled) === sorted(full))
      balanced += Number(selected(sampled) === selected(full))
      again += Number(retest(sampled))
      corrected += Number(selected(retest(sampled) ? full : sampled) === selected(full))
    }
    assert.deepEqual(
      [order, balanced, again, corrected],
      step === 3 ? [84, 83, 12, 84] : [81, 81, 13, 84],
    )
  }
})
