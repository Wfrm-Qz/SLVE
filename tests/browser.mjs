import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { playback } from './playback.mjs'
import { checkMobile } from './mobile.mjs'
import { checkGuides } from './guides.mjs'
import { checkVolume, dragCrop } from './controls.mjs'
import assert from 'node:assert/strict'
import '../tools/media-path.mjs'
mkdirSync('out', { recursive: true })
execFileSync('python', ['tests/fixtures.py'], { stdio: 'inherit' })
const server = await preview({ preview: { host: '127.0.0.1', port: 4318 } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  console.log('Chrome', browser.version())
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  const external = [],
    errors = []
  const downloads = []
  let expectedDownloads = 0
  page.on('download', (download) => downloads.push(download))
  function checkDownloadCount() {
    assert.equal(downloads.length, expectedDownloads, 'Unexpected number of MP4 downloads')
  }
  async function takeDownload() {
    // Chrome can emit the download before or just after the completion UI is visible.
    if (downloads.length === expectedDownloads) await page.waitForEvent('download', { timeout: 5000 })
    expectedDownloads++
    checkDownloadCount()
    return downloads.at(-1)
  }
  const origin = server.resolvedUrls.local[0]
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(m.text())
  })
  await page.route('**/*', (r) => {
    const u = r.request().url()
    if (u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:')) return r.continue()
    external.push(u)
    return r.abort()
  })
  await page.goto(origin)
  const click = (id) => page.click('#' + id)
  async function set(id, v) {
    await page.fill('#' + id, String(v))
    await page.locator('#' + id).blur()
  }
  async function load(path) {
    await page.setInputFiles('#file', path)
    await page.waitForFunction(
      () =>
        !document.querySelector('#export').disabled ||
        document.querySelector('#alert').textContent.startsWith('読み込めません'),
    )
    if (await page.isDisabled('#export')) throw Error(path + ' ' + (await page.innerText('#alert')))
  }
  async function range(a, b) {
    await set('first', a)
    await set('last', b)
    await page.waitForFunction((b) => Number(document.querySelector('#position').value) === b, b)
  }
  const waitResult = () =>
    page.waitForFunction(
      () =>
        !document.querySelector('#save').hidden ||
        document.querySelector('#status').classList.contains('error'),
      undefined,
      { timeout: 120000 },
    )
  async function write(name, limit, priority = 'balance', escalate = false) {
    await click('export')
    assert.match(await page.innerText('#status'), /自動でダウンロード/)
    if (limit) {
      await set('limit', limit)
      await page.selectOption('#priority', priority)
    }
    if (escalate) {
      await click('run')
      await waitResult()
      assert.match(await page.innerText('#status'), /上限超過/)
      assert(await page.isHidden('#save'))
      assert.match(await page.innerText('#run'), /全体再エンコード/)
    }
    const description = await page.innerText('#plan')
    assert.match(description, /再圧縮\s+\d+ \/ \d+ フレーム/)
    console.log(name, description)
    if (name.startsWith('pcm-') && name !== 'pcm-mute')
      assert.match(description, /音声　PCM.*AAC-LC.*非可逆/)
    if (name === 'pcm-mute') assert.match(description, /音声　消音/)
    if (name === 'pcm-smart') assert.match(description, /音量 50%/)
    checkDownloadCount()
    await click('run')
    const start = Date.now()
    await waitResult()
    if (!(await page.isVisible('#save'))) throw Error(await page.innerText('#status'))
    const report = JSON.parse(await page.getAttribute('#status', 'data-report'))
    if (report.comparisons.length) assert.match(await page.innerText('#status'), /フレーム/)
    report.elapsedMs = Date.now() - start
    writeFileSync('out/' + name + '.json', JSON.stringify(report, null, 2))
    const path = 'out/' + name + '.mp4'
    const saved = await takeDownload()
    const inputName = await page.innerText('#name')
    assert.equal(saved.suggestedFilename(), inputName.slice(0, -4) + '-edit.mp4')
    await saved.saveAs(path)
    assert.equal(statSync(path).size, report.measured.at(-1))
    if (name === 'copy') {
      await page.locator('#dialog').screenshot({ path: 'out/download-complete.png' })
      checkDownloadCount()
      await page.getByRole('link', { name: 'MP4 を再ダウンロード' }).click()
      const retry = await takeDownload()
      assert.equal(retry.url(), saved.url())
      assert.equal(retry.suggestedFilename(), saved.suggestedFilename())
      assert(readFileSync(await retry.path()).equals(readFileSync(path)))
      console.log('PASS re-download used the same URL, filename and bytes')
    }
    await click('close')
    checkDownloadCount()
    console.log(path, statSync(path).size, report.elapsedMs + 'ms')
    if (limit) assert(statSync(path).size <= limit * 1000000)
    return path
  }
  assert.equal(await page.title(), 'SLVE | Simple Local Video Editor')
  assert.equal(await page.getAttribute('meta[name="application-name"]', 'content'), 'SLVE')
  await page.screenshot({ path: 'out/welcome.png' })
  assert(await page.isHidden('#editor'))
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('choose')])
  await picker.setFiles('tests/media/frames.mp4')
  await page.waitForSelector('#editor')
  assert(await page.isHidden('#welcome'))
  assert.match(await page.innerText('#info'), /240 フレーム/)
  assert.match(await page.innerText('#summary'), /240 フレーム/)
  for (const id of ['position', 'first', 'last', 'from', 'to']) {
    assert.match(
      await page.locator('#' + id).evaluate((input) => input.labels[0].textContent),
      /フレーム/,
    )
  }
  await page.getByRole('button', { name: '1フレーム送る' }).click()
  await page.waitForFunction(() => document.querySelector('#position').value === '1')
  await page.getByRole('button', { name: '1フレーム戻す' }).click()
  await page.waitForFunction(() => document.querySelector('#position').value === '0')
  await page.fill('#firstTime', '00:72')
  await page.press('#firstTime', 'Enter')
  assert(await page.isVisible('#firstError'))
  await click('export')
  assert(await page.isHidden('#dialog'))
  assert(await page.locator('#firstTime:focus').isVisible())
  await page.keyboard.press('Escape')
  assert.equal(await page.inputValue('#firstTime'), '00:00.000')
  assert(await page.isHidden('#firstError'))
  assert(await page.isDisabled('#deleteCaption'))
  await set('text', '青')
  await checkGuides(page)
  assert(await page.isEnabled('#deleteCaption'))
  await page.fill('#color', '#0017c1')
  assert(
    await page.locator('#preview').evaluate((canvas) => {
      const { data } = canvas.getContext('2d').getImageData(280, 252, 80, 76)
      return data.some((v, i) => i % 4 === 0 && v === 0 && data[i + 1] === 23 && data[i + 2] === 193)
    }),
  )
  await click('deleteCaption')
  assert(await page.locator('#captionIndex:focus').isVisible())
  assert(await page.isDisabled('#deleteCaption'))
  console.log('PASS file chooser, time validation and recovery, caption color, delete state and focus')
  for (const [name, a, b, ...args] of [
    ['copy', 30, 59, '--copy', 30, 59],
    ['smart', 5, 83, '--copy', 30, 59, '--partial'],
    ['trim', 100, 199],
    ['one', 100, 100],
  ]) {
    await range(a, b)
    if (name === 'smart') await page.screenshot({ path: 'out/editor.png' })
    const path = await write(name)
    execFileSync('python', ['tools/frame_check.py', path, a, b, ...args], { stdio: 'inherit' })
  }
  await playback(page, 'smart', 5, 83)
  await range(30, 59)
  const bytes = statSync('out/copy.mp4').size
  const equal = await write('equal', bytes / 1e6)
  assert.equal(statSync(equal).size, bytes)
  await click('export')
  await set('limit', ((bytes - 1) / 1e6).toFixed(6))
  await click('run')
  await waitResult()
  assert.match(await page.innerText('#status'), /上限超過/)
  assert(await page.isHidden('#save'))
  await click('close')
  checkDownloadCount()
  console.log('PASS real MP4 at cap and one byte over')
  assert(await page.isDisabled('#volume'))
  assert(await page.isDisabled('#level'))
  await load('out/audio.mp4')
  await checkVolume(page)
  const volume = async (v) =>
    page.locator('#volume').evaluate((e, v) => {
      e.value = v
      e.dispatchEvent(new Event('input', { bubbles: true }))
    }, v)
  await set('level', 50)
  assert.equal(await page.inputValue('#volume'), '50')
  await write('half')
  await volume(100)
  await range(5, 205)
  await write('sync')
  await volume(0)
  await write('silent')
  await volume(50)
  await dragCrop(page)
  await set('text', 'TEST')
  await set('from', 20)
  await set('to', 45)
  await set('ty', 50)
  await set('size', 48)
  await write('edited')
  await click('reset')
  await set('firstTime', '1')
  await set('lastTime', '00:05.000')
  assert.equal(await page.inputValue('#first'), '30')
  assert.equal(await page.inputValue('#last'), '149')
  assert.equal(await page.inputValue('#toTime'), '00:05.000')
  await set('text', '春の訪れ')
  await set('ty', 35)
  await set('size', 38)
  await set('fromTime', '1.50')
  await set('toTime', '0:02.500')
  assert.equal(await page.inputValue('#from'), '45')
  assert.equal(await page.inputValue('#to'), '74')
  await click('addCaption')
  await set('text', 'A new season')
  await set('ty', 70)
  await set('from', 60)
  await set('to', 104)
  assert.equal(await page.inputValue('#fromTime'), '00:02.000')
  assert.equal(await page.inputValue('#toTime'), '00:03.500')
  await click('addCaption')
  await set('text', '仮'.repeat(200))
  assert(await page.locator('#captions').evaluate((node) => node.scrollWidth <= node.clientWidth))
  await click('deleteCaption')
  assert.equal(await page.locator('#captionIndex option').count(), 2)
  assert.equal(await page.inputValue('#text'), 'A new season')
  await set('position', 65)
  await page.waitForFunction(() => document.querySelector('#time').textContent === '00:02.167')
  async function captureText(name) {
    const data = await page.locator('#preview').evaluate((c) => c.toDataURL().split(',')[1])
    writeFileSync('out/' + name + '.png', Buffer.from(data, 'base64'))
  }
  await captureText('multi-default')
  await page.selectOption('#font', 'Times New Roman')
  await page.selectOption('#captionIndex', '0')
  assert.equal(await page.inputValue('#text'), '春の訪れ')
  assert.equal(await page.inputValue('#font'), 'Yu Gothic')
  await page.selectOption('#font', 'Yu Mincho')
  await page.selectOption('#captionIndex', '1')
  assert.equal(await page.inputValue('#font'), 'Times New Roman')
  await captureText('multi-selected')
  await page.screenshot({ path: 'out/multi-editor.png', fullPage: true })
  const multi = await write('multi')
  execFileSync('python', ['tools/frame_check.py', multi, '30', '149', '--copy', '120', '149'], {
    stdio: 'inherit',
  })
  await click('reset')
  assert.equal(await page.locator('#captionIndex option').count(), 1)
  assert.equal(await page.inputValue('#text'), '')
  assert.equal(await page.inputValue('#font'), 'Yu Gothic')
  console.log('PASS frame/time entry, switching fonts, overlapping captions, remove and reset')
  assert.match(await page.getAttribute('#file', 'accept'), /\.mov/)
  await load('out/mov-source.MOV')
  assert(await page.isEnabled('#volume'))
  await page.waitForFunction(() => document.querySelector('#position').value === '0')
  await click('play')
  assert.equal(await page.getAttribute('#play', 'aria-label'), '一時停止')
  await page.waitForFunction(() => Number(document.querySelector('#position').value) >= 3)
  await click('play')
  assert.equal(await page.getAttribute('#play', 'aria-label'), '再生')
  assert(await page.isHidden('#alert'))
  await write('mov-copy')
  await range(5, 205)
  await volume(50)
  const movCut = await write('mov-smart')
  execFileSync(
    'python',
    ['tools/frame_check.py', movCut, '5', '205', '--copy', '30', '205', '--partial'],
    {
      stdio: 'inherit',
    },
  )
  await load('out/mov-pcm.mov')
  assert.match(await page.innerText('#soundInfo'), /PCM.*AAC-LC/)
  await page.waitForFunction(() => document.querySelector('#position').value === '0')
  await click('play')
  await page.waitForFunction(() => Number(document.querySelector('#position').value) >= 15)
  await click('play')
  assert(await page.isHidden('#alert'))
  await write('pcm-full', 1.2, 'resolution')
  await range(5, 205)
  await volume(50)
  const pcmCut = await write('pcm-smart')
  execFileSync(
    'python',
    ['tools/frame_check.py', pcmCut, '5', '205', '--copy', '30', '205', '--partial'],
    {
      stdio: 'inherit',
    },
  )
  await range(30, 59)
  await volume(0)
  await write('pcm-mute')
  await load('out/mov-be.mov')
  await write('pcm-be')
  for (const kind of ['pcm24', 'silent', 'other']) {
    await page.setInputFiles('#file', 'out/mov-' + kind + '.mov')
    await page.waitForFunction(() =>
      document.querySelector('#alert').textContent.startsWith('読み込めません'),
    )
    assert.match(await page.innerText('#alert'), /MOV .*H\.264.*AAC-LC/)
    assert(await page.isDisabled('#export'))
  }
  await page.setInputFiles('#file', 'out/mp4-pcm.mp4')
  await page.waitForFunction(() =>
    document.querySelector('#alert').textContent.startsWith('読み込めません'),
  )
  assert.match(await page.innerText('#alert'), /AAC-LC.*MP4/)
  assert(await page.isDisabled('#export'))
  await page.setInputFiles('#file', {
    name: 'renamed.mov',
    mimeType: 'video/quicktime',
    buffer: readFileSync('out/mp4-pcm.mp4'),
  })
  await page.waitForFunction(() =>
    document.querySelector('#alert').textContent.startsWith('読み込めません'),
  )
  assert.match(await page.innerText('#alert'), /MOV .*16 bit/)
  assert(await page.isDisabled('#export'))
  // Simulate an older MOV with no file type box, preserving all media offsets.
  const unbranded = readFileSync('out/mov-pcm.mov')
  assert.equal(unbranded.toString('ascii', 4, 8), 'ftyp')
  unbranded.write('free', 4, 'ascii')
  await load({ name: 'unbranded.MOV', mimeType: 'video/quicktime', buffer: unbranded })
  assert.match(await page.innerText('#soundInfo'), /PCM.*AAC-LC/)
  console.log(
    'PASS MOV preview and naming, legacy MOV, rejected PCM24, silent, non-AVC MOV and PCM in MP4',
  )
  await load('out/rotate.mp4')
  await set('w', 320)
  await set('h', 480)
  await range(30, 39)
  await write('portrait')
  await load('out/vfr.mp4')
  await set('firstTime', '00:03.000')
  await set('lastTime', '6')
  assert.equal(await page.inputValue('#first'), '90')
  assert.equal(await page.inputValue('#last'), '139')
  await write('variable')
  await load('out/bframes.mp4')
  await range(5, 83)
  await write('bcut')
  await range(5, 82)
  await write('btail')
  execFileSync('python', ['tools/frame_check.py', 'out/btail.mp4', '5', '82'], { stdio: 'inherit' })
  await load('tests/media/frames.mp4')
  await set('text', '日本語')
  await set('from', 65)
  await set('to', 75)
  await write('caption')
  await load('out/hd.mp4')
  await write('vmaf', 0.12, 'balance', true)
  await load('out/large.mp4')
  await set('w', 1280)
  await set('h', 720)
  await set('x', 32)
  await set('y', 18)
  await set('text', 'TEST')
  await set('size', 84)
  await set('ty', 50)
  await set('from', 8)
  await set('to', 49)
  await write('scaled', 0.15, 'quality')
  await load('out/audio.mp4')
  await write('limited', 0.65, 'resolution', true)
  await load('tests/media/frames.mp4')
  await write('fits', 10)
  execFileSync('python', ['tools/frame_check.py', 'out/bcut.mp4', '5', '83'], { stdio: 'inherit' })
  execFileSync('python', ['tools/frame_check.py', 'out/caption.mp4', '0', '239', '--copy', '90', '239'], {
    stdio: 'inherit',
  })
  await checkMobile(browser, origin)
  execFileSync('python', ['tests/verify.py'], { stdio: 'inherit' })
  await load('out/incompatible.mp4')
  await range(5, 83)
  await click('export')
  await click('run')
  await waitResult()
  assert.match(await page.innerText('#status'), /復号設定|接続/)
  assert(await page.isHidden('#save'))
  await click('close')
  await page.setInputFiles('#file', 'out/unsupported.mp4')
  await page.waitForFunction(() =>
    document.querySelector('#alert').textContent.startsWith('読み込めません'),
  )
  assert(await page.isDisabled('#export'))
  await load('tests/media/frames.mp4')
  await click('export')
  await set('limit', '0.000001')
  await click('run')
  await waitResult()
  assert(await page.isHidden('#save'))
  await click('run')
  await waitResult()
  assert.match(await page.innerText('#status'), /上限に収まりません/)
  assert(await page.isHidden('#save'))
  await click('close')
  checkDownloadCount()
  console.log('PASS incompatible AVC, unsupported codec, impossible cap')
  const cdp = await browser.newBrowserCDPSession()
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const readings = []
  let monitor
  if (process.platform === 'win32') {
    monitor = spawn(
      'powershell.exe',
      ['-NoProfile', '-File', 'tests/working-set.ps1', processInfo.map((p) => p.id).join(',')],
      { windowsHide: true },
    )
    monitor.stdout.on('data', (chunk) =>
      readings.push(...chunk.toString().trim().split(/\s+/).map(Number).filter(Boolean)),
    )
    monitor.stderr.on('data', (msg) => console.log(String(msg)))
  }
  try {
    if (monitor)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Memory monitor did not start')), 10000)
        monitor.stdout.once('data', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    await load('out/long.mp4')
    await set('w', 480)
    for (const action of ['cancel', 'close']) {
      await click('export')
      const worker = page.waitForEvent('worker')
      await click('run')
      const stopped = (await worker).waitForEvent('close')
      await page.waitForFunction(() => document.querySelector('#progress').value > 35)
      await click(action)
      await stopped
      assert(await page.isHidden('#save'))
      if (action === 'cancel') await click('close')
      checkDownloadCount()
    }
    await click('reset')
    await write('long-copy')
    assert.equal(hashCount('out/long-copy.mp4'), 7200)
    console.log('PASS canceled worker closed, 7200-frame re-export')
  } finally {
    monitor?.kill()
    if (readings.length) {
      console.log('Chrome process working sets (bytes)', {
        samples: readings.length,
        first: readings[0],
        peak: Math.max(...readings),
      })
      writeFileSync('out/memory.json', JSON.stringify(readings))
    }
  }
  function hashCount(path) {
    return Number(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v',
        '-show_entries',
        'stream=nb_frames',
        '-of',
        'csv=p=0',
        path,
      ]),
    )
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  checkDownloadCount()
  console.log(
    'PASS one automatic download per successful export, one manual retry, total',
    downloads.length,
  )
  console.log('PASS browser, no external requests')
} finally {
  await browser?.close()
  await server.close()
}
