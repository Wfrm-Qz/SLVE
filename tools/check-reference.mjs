// Replays saved VMAF outputs, without executing a codec or a Wasm module.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const sha = (data) => createHash('sha256').update(data).digest('hex')
const fixture = readFileSync(new URL('../tests/fixtures/vmaf-scores.json', import.meta.url))
assert.equal(sha(fixture), 'befa0043ed9db5b177377c1f9d2c28d9d18f8900a65e4f5b4462d46a6749266a')
const cases = JSON.parse(fixture)
assert.equal(cases.length, 84)

// Also verify the full benchmark and the extraction when the original is available.
const dir = fileURLToPath(new URL('../reference/vmaf/', import.meta.url))
if (existsSync(dir)) {
  const read = (f) => readFileSync(resolve(dir, f))
  for (const line of read('MANIFEST.sha256').toString().trim().split(/\r?\n/)) {
    const [hex, path] = line.split('  ')
    assert.equal(sha(read(path)), hex, path)
  }
  const folder = 'source/rank/results'
  const files = readdirSync(resolve(dir, folder))
    .filter((f) => f.endsWith('.json'))
    .sort()
  assert.equal(files.length, cases.length)
  files.forEach((f, index) => {
    const original = JSON.parse(read(folder + '/' + f)).rows.map((r) => ({ eh: r.eh, scores: r.full.s }))
    assert.deepEqual(cases[index], original, f)
  })
  console.log('Verified original manifest and extracted scores.')
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
const order = (xs) => [0, 1, 2].sort((a, b) => xs[b] - xs[a] || a - b).join(',')
const balanced = (xs) => xs.findIndex((x) => x >= Math.max(...xs) - 3)
for (const step of [3, 5]) {
  let matched = 0,
    selected = 0,
    retest = 0,
    corrected = 0
  for (const rows of cases) {
    assert.equal(rows.length, 3)
    assert.ok(rows[0].eh > rows[1].eh && rows[1].eh > rows[2].eh)
    const base = rows.map((r) => mean(r.scores))
    const sampled = rows.map((r) => mean(r.scores.filter((_, i) => i % step === 0)))
    const best = sampled.indexOf(Math.max(...sampled))
    const again = sampled.slice(0, best).some((x) => sampled[best] - x >= 2.5 && sampled[best] - x <= 3.5)
    matched += Number(order(base) === order(sampled))
    selected += Number(balanced(base) === balanced(sampled))
    retest += Number(again)
    corrected += Number(again || balanced(base) === balanced(sampled))
  }
  assert.deepEqual(
    [matched, selected, retest, corrected],
    step === 3 ? [84, 83, 12, 84] : [81, 81, 13, 84],
  )
  console.log({ step, total: cases.length, matched, selected, retest, corrected })
}
