// Cross-platform check of the distribution. Full editing tests still run via test:e2e.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'
import '../tools/media-path.mjs'

const output = mkdtempSync(join(tmpdir(), 'slve-browser-'))
const server = await preview({ preview: { host: '127.0.0.1' } })
let browser
try {
  const executablePath = process.env.SLVE_CHROME
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
  const page = await browser.newPage()
  page.setDefaultTimeout(30000)
  const origin = server.resolvedUrls.local[0]
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(origin) || /^(data|blob):/.test(url)) return route.continue()
    errors.push('External request')
    return route.abort()
  })
  await page.goto(origin)
  await page.evaluate(async () => {
    await WebAssembly.compileStreaming(fetch('/metric.wasm'))
  })
  await page.click('#openManual')
  for (const id of ['open', 'range', 'crop', 'volume', 'caption', 'export', 'save']) {
    assert.equal(await page.inputValue('#topic'), id)
    await page.locator('#manualShot').evaluate((img) => img.decode())
    await page.click('#nextPage')
  }
  await page.setInputFiles('#file', 'tests/media/frames.mp4')
  await page.waitForSelector('#export:enabled')
  for (const [id, value] of [
    ['first', '30'],
    ['last', '59'],
  ]) {
    const field = page.locator('#' + id)
    await field.fill(value)
    await field.blur()
  }
  await page.click('#export')
  assert.match(await page.innerText('#plan'), /再圧縮\s+0 \/ 30 フレーム/)
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#run')])
  const movie = join(output, 'copy.mp4')
  await download.saveAs(movie)
  execFileSync(
    process.platform === 'win32' ? 'python' : 'python3',
    ['tools/frame_check.py', movie, '30', '59', '--copy', '30', '59'],
    { stdio: 'inherit' },
  )
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
  rmSync(output, { recursive: true, force: true })
}
