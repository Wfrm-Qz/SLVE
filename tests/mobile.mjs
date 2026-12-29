import assert from 'node:assert/strict'
import { statSync } from 'node:fs'

// Chromium mobile viewport and genuine touch events. This does not emulate a phone's codecs.
export async function checkMobile(browser, origin) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  })
  const cdp = await page.context().newCDPSession(page)
  const errors = [],
    downloads = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('download', (item) => downloads.push(item))
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:'))
      return route.continue()
    errors.push(url)
    return route.abort()
  })
  const tap = (id) => page.tap('#' + id)
  const value = (id) => page.inputValue('#' + id)
  const shot = (name) => page.screenshot({ path: 'out/mobile-' + name + '.png', scale: 'css' })
  const bounds = (selector) => page.locator(selector).boundingBox()
  async function set(id, n) {
    await page.fill('#' + id, String(n))
    await page.locator('#' + id).blur()
  }
  async function load(name) {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      tap((await page.isVisible('#choose')) ? 'choose' : 'change'),
    ])
    await chooser.setFiles('out/' + name)
    await page.waitForFunction(
      (name) =>
        document.querySelector('#name').textContent === name && !document.querySelector('#editor').hidden,
      name,
    )
  }
  async function swipe(x, y, dx, dy) {
    const touch = (type, t) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: t === null ? [] : [{ x: x + t * dx, y: y + t * dy }],
      })
    await touch('touchStart', 0)
    for (let i = 1; i <= 6; i++) await touch('touchMove', i / 6)
    await touch('touchEnd', null)
  }
  async function write(name) {
    await tap('export')
    await page.waitForSelector('#dialog[open]')
    assert.equal(await page.getAttribute('#limit', 'inputmode'), 'decimal')
    await set('limit', 2)
    await shot(name + '-dialog')
    await tap('run')
    await page.waitForSelector('#save:not([hidden]), #status.error')
    assert(await page.isVisible('#save'), await page.innerText('#status'))
    if (downloads.length === 0) await page.waitForEvent('download', { timeout: 5000 })
    assert.equal(downloads.length, 1)
    const download = downloads.pop()
    const path = 'out/mobile-' + name + '.mp4'
    await download.saveAs(path)
    const bytes = statSync(path).size
    assert(bytes > 0 && bytes <= 2000000)
    console.log('PASS', path, bytes, 'bytes')
    await tap('close')
  }
  try {
    await page.goto(origin)
    await shot('start')
    await load('rotate.mp4')
    await set('firstTime', '1')
    await set('lastTime', '2')
    await page.waitForFunction(() => document.querySelector('#position').value === '59')
    for (const [width, height] of [
      [320, 568],
      [360, 800],
      [375, 667],
      [390, 844],
      [430, 932],
      [568, 320],
      [640, 360],
      [667, 375],
      [844, 390],
      [915, 412],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height })
      await tap('cropTab')
      const screen = await bounds('#screen')
      assert(Math.abs(screen.width / screen.height - 360 / 640) < 0.01)
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'overflow ' + width,
      )
      const actions = await bounds('#fileActions')
      const play = await bounds('#play')
      assert(play.y >= 0 && play.y + play.height <= actions.y, 'play obscured ' + width)
      assert.equal(await value('first'), '30')
      assert.equal(await value('last'), '59')
      if ([320, 390, 844].includes(width)) await shot('rotate-' + width)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await tap('trimTab')
    await page.keyboard.press('End')
    assert(await page.isVisible('#captionIndex'))
    await page.keyboard.press('ArrowLeft')
    assert(await page.isVisible('#soundInfo'))
    await page.keyboard.press('Home')
    assert(await page.isVisible('#seek'))
    await write('copy')
    await load('mov-source.MOV')
    await tap('play')
    await page.waitForFunction(() => document.querySelector('#position').valueAsNumber > 1)
    await tap('play')
    assert.equal(await page.getAttribute('#play', 'aria-label'), '再生')
    const seek = await bounds('#seek')
    await swipe(seek.x + 12, seek.y + seek.height / 2, seek.width * 0.6, 0)
    await page.waitForFunction(() => document.querySelector('#position').valueAsNumber > 110)
    await set('firstTime', '00:72')
    await tap('captionTab')
    await tap('export')
    assert(await page.isHidden('#dialog'))
    assert(await page.isVisible('#firstTime:focus'))
    await set('firstTime', '0')
    await set('lastTime', '1')
    assert.equal(await value('last'), '29')
    await tap('volumeTab')
    const volume = await bounds('#volume')
    await swipe(volume.x + volume.width / 2, volume.y + volume.height / 2, volume.width / 2 - 1, 0)
    assert.equal(await value('level'), '200')
    await set('level', '50')
    assert.equal(await value('volume'), '50')
    await tap('cropTab')
    const screen = await bounds('#screen')
    for (const [corner, dx, dy] of [
      ['nw', 40, 20],
      ['ne', -40, 20],
      ['sw', 40, -20],
      ['se', -40, -20],
      ['', 10, 10],
    ]) {
      const b = await bounds(corner ? '[data-corner="' + corner + '"]' : '#box')
      await swipe(
        b.x + b.width / 2,
        b.y + b.height / 2,
        (dx * screen.width) / 640,
        (dy * screen.height) / 360,
      )
    }
    const crop = () => Promise.all(['x', 'y', 'w', 'h'].map(value))
    assert.deepEqual(await crop(), ['90', '50', '480', '280'])
    await shot('crop')
    await tap('captionTab')
    await set('text', 'SLVE')
    await set('fromTime', '0.5')
    await set('toTime', '0.8')
    await tap('openManual')
    await page.selectOption('#topic', 'crop')
    await page.locator('#manualShot').evaluate((img) => img.decode())
    await tap('nextPage')
    assert.equal(await value('topic'), 'volume')
    await page.tap('#manual .dads-modal-dialog__close')
    await tap('openHistory')
    assert(await page.isVisible('#historyContent'))
    assert.equal(await page.innerText('#history .dads-modal-dialog__scroll-area'), '作成')
    await page.tap('#history .dads-modal-dialog__close')
    assert(await page.isVisible('#text'))
    assert.deepEqual(await crop(), ['90', '50', '480', '280'])
    assert.equal(await value('level'), '50')
    await page.setViewportSize({ width: 844, height: 390 })
    await tap('captionTab')
    assert.equal(await value('text'), 'SLVE')
    await shot('caption')
    await page.setViewportSize({ width: 390, height: 844 })
    await tap('trimTab')
    const box = await bounds('#box')
    const before = await page.evaluate(() => {
      const start = scrollY
      document.addEventListener('scrollend', function settled() {
        if (scrollY > start) {
          window.swipeFinished = true
          document.removeEventListener('scrollend', settled)
        }
      })
      return start
    })
    await swipe(box.x + box.width / 2, box.y + box.height / 2, 0, -90)
    // Let the flick settle. A tap during momentum scrolling only stops the scroll.
    await page.waitForFunction((y) => window.swipeFinished && scrollY > y, before)
    assert.deepEqual(await crop(), ['90', '50', '480', '280'])
    await write('edit')
    await load('large.mp4')
    assert.equal(await page.locator('#preview').evaluate((c) => c.width), 1280)
    assert.equal(await value('w'), '1344')
    await page.addInitScript(() => delete window.VideoDecoder)
    await page.reload()
    await page.waitForSelector('#choose:disabled')
    assert.match(await page.innerText('#alert'), /WebCodecs/)
    assert.deepEqual(errors, [])
    assert.equal(downloads.length, 0)
    console.log(
      'PASS mobile rotation, touch controls, scrolling, input recovery, downloads, no external requests',
    )
  } finally {
    await page.close()
  }
}
