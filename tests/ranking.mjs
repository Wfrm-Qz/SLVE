import { chromium } from 'playwright'
import { createServer } from 'vite'
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import '../tools/media-path.mjs'
import assert from 'node:assert/strict'
const server = await createServer({ server: { host: '127.0.0.1', port: 5319, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  await page.goto(server.resolvedUrls.local[0])
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'raw'
    input.hidden = true
    document.body.append(input)
  })
  await page.setInputFiles('#raw', 'out/large.mp4')
  // Exercise the lower-resolution render path irrespective of which resolution wins.
  const data = await page.evaluate(
    () =>
      new Promise((yes, no) => {
        const worker = new Worker('/tests/ranking-worker.js', { type: 'module' })
        const timer = setTimeout(() => no(Error('render timeout')), 30000)
        worker.onmessage = async ({ data }) => {
          clearTimeout(timer)
          worker.terminate()
          if (data.error) no(Error(data.error))
          else yes(Array.from(new Uint8Array(await data.blob.arrayBuffer())))
        }
        worker.onerror = (e) => no(Error(e.message))
        worker.postMessage(document.querySelector('#raw').files[0])
      }),
  )
  writeFileSync('out/candidate.mp4', Buffer.from(data))
  execFileSync('python', ['tests/scaled.py'], { stdio: 'inherit' })
  await page.setInputFiles('#raw', 'out/hd.mp4')
  const { results, error } = await page.evaluate(
    () =>
      new Promise((yes, no) => {
        const worker = new Worker('/tests/ranking-worker.js', { type: 'module' })
        const timer = setTimeout(() => {
          worker.terminate()
          no(Error('scoring timeout'))
        }, 150000)
        worker.onmessage = ({ data }) => {
          clearTimeout(timer)
          yes(data)
          worker.terminate()
        }
        worker.onerror = (e) => no(Error(e.message))
        worker.postMessage(document.querySelector('#raw').files[0])
      }),
  )
  assert(!error, error)
  writeFileSync('out/ranking.json', JSON.stringify(results, null, 2))
  for (const { rate, model, scores } of results) {
    console.log(
      rate,
      model,
      scores.map(({ step, order, balance, ms }) => ({ step, order, balance, ms })),
    )
    assert(scores.every((s) => s.rows.length === 3 && s.rows.every((r) => Number.isFinite(r.score))))
  }
} finally {
  await browser?.close()
  await server.close()
}
