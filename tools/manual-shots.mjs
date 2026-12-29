import { chromium } from 'playwright'
import { createServer } from 'vite'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import './media-path.mjs'
import assert from 'node:assert/strict'

// Development only. Render the landscape layer of SLVE's own illustration as a video fixture.
// No user files or test flags are needed in the application.
const dir = 'public/manual'
const path = (name) => dir + '/' + name + '.png'
const source = 'out/湖畔.mp4'
await mkdir(dir, { recursive: true })
await mkdir('out', { recursive: true })
const server = await createServer({ server: { host: '127.0.0.1', hmr: false, open: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 2 })
  const svg = await readFile('src/film.svg', 'utf8')
  const defs = svg.match(/<defs>[\s\S]*?<\/defs>/)[0]
  const scene = svg.slice(svg.indexOf('<path fill="url(#sky)"'), svg.lastIndexOf('</g>'))
  assert(scene.startsWith('<path') && scene.includes('#lake'))
  await page.setContent(
    `<style>body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="62 34 196 104" preserveAspectRatio="xMidYMid slice">${defs}${scene}</svg>`,
  )
  await page.screenshot({ path: 'out/manual-source.png' })
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-loop',
    '1',
    '-framerate',
    '30',
    '-i',
    'out/manual-source.png',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-t',
    '6',
    '-vf',
    'scale=640:360',
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'libx264',
    '-bf',
    '0',
    '-g',
    '30',
    '-c:a',
    'aac',
    source,
  ])

  const capture = async (name, selector) => {
    await page.mouse.move(0, 0)
    await page.locator(selector).screenshot({ path: path(name) })
  }
  async function set(id, value) {
    const field = page.locator('#' + id)
    await field.fill(String(value))
    await field.blur()
  }
  await page.setViewportSize({ width: 504, height: 900 })
  await page.goto(server.resolvedUrls.local[0])
  await capture('open', '.drop')
  await page.setViewportSize({ width: 1180, height: 1050 })
  await page.setInputFiles('#file', source)
  await page.waitForSelector('#timeline')
  await set('firstTime', 1)
  await set('lastTime', 4)
  await page.waitForFunction(() => document.querySelector('#position').value === '119')
  await page.waitForFunction(() => {
    const strip = document.querySelector('#strip')
    return strip.getContext('2d').getImageData(strip.width - 12, 10, 1, 1).data[3] > 0
  })
  await capture('range', '#timeline')

  await page.setViewportSize({ width: 430, height: 900 })
  await page.click('#cropTab')
  for (const [id, value] of Object.entries({ w: 512, h: 288, x: 64, y: 36 })) await set(id, value)
  await set('position', 60)
  await page.waitForFunction(() => document.querySelector('#time').textContent === '00:02.000')
  await page.mouse.move(0, 0)
  const top = await page.locator('#stage').boundingBox()
  const tabs = await page.locator('#tools').boundingBox()
  const y = top.y + (await page.evaluate(() => scrollY))
  await page.screenshot({
    path: path('crop'),
    clip: { x: top.x, y, width: top.width, height: tabs.y + tabs.height - top.y },
    fullPage: true,
  })
  await page.setViewportSize({ width: 1280, height: 1100 })
  await page.waitForSelector('#level')
  await set('level', 50)
  await capture('volume', '#volumePanel')
  await set('text', '湖畔の朝')
  await capture('caption', '#captions')
  await page.click('#export')
  await set('limit', '2')
  await page.selectOption('#priority', 'resolution')
  await page.locator('#priority').blur()
  assert(await page.isHidden('#unsupported'))
  await capture('export', '#dialog .dads-modal-dialog__dialog')
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#run')])
  await download.saveAs('out/manual-result.mp4')
  assert.equal(download.suggestedFilename(), '湖畔-edit.mp4')
  await page.waitForSelector('#save')
  const box = await page.locator('#dialog .dads-modal-dialog__dialog').boundingBox()
  const status = await page.locator('#status').boundingBox()
  await page.screenshot({
    path: path('save'),
    clip: {
      x: box.x + 1,
      y: status.y - 12,
      width: box.width - 2,
      height: box.y + box.height - status.y + 11,
    },
  })
  console.log('Saved 7 SLVE screenshots and out/manual-result.mp4')
} finally {
  await browser?.close()
  await server.close()
}
