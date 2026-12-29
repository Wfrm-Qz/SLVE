import './ui/dads/all.css'
import './theme.css'
import './style.css'
import { icon } from './icons.ts'
import { revealTool } from './tools.ts'
import { setupGuides } from './guide.ts'
import { byteLimit, canCompare, fits } from './quality.ts'
import { drawCaptions, open, inspect, type Media } from './media.ts'
import { clock, frameAtTime, parseTime } from './time.ts'
import {
  clamp,
  cropLength,
  defaults,
  fonts,
  newCaption,
  plan,
  resizeCrop,
  setRange,
  type Edit,
  type Info,
  type Priority,
} from './model.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const btn = (id: string) => el<HTMLButtonElement>(id)
const canvas = el<HTMLCanvasElement>('preview'),
  ctx = canvas.getContext('2d', { alpha: false })!
const still = document.createElement('canvas'),
  base = still.getContext('2d', { alpha: false })!
const player = document.createElement('video'),
  dialog = el<HTMLDialogElement>('dialog')
player.playsInline = true
player.preload = 'metadata'
for (const field of document.querySelectorAll<HTMLInputElement>('input[type=number]:not([inputmode])'))
  field.inputMode = 'numeric'
const save = el<HTMLAnchorElement>('save'),
  progress = el<HTMLProgressElement>('progress')
const audioNames = {
  none: '音声なし',
  mute: '消音（省略）',
  gain: 'AAC 再圧縮',
  pcm: 'PCM → AAC-LC に変換（非可逆圧縮）',
  copy: '無劣化コピー',
}
const captionIndex = el<HTMLSelectElement>('captionIndex')
const font = el<HTMLSelectElement>('font')
for (const [family, name] of Object.entries(fonts)) font.add(new Option(name, family))
const activeCaption = () => edit.captions[captionIndex.selectedIndex]
let media: Media | undefined,
  file: File,
  info: Info,
  edit: Edit,
  current = 0,
  epoch = 0,
  ticket = 0
let job: Worker | undefined,
  url = '',
  downloading = '',
  playing = false,
  callback = 0
const alertUser = (s = '', error = true) => {
  el('alert').textContent = s
  el('alert').hidden = !s
  el('alert').classList.toggle('error', !!s && error)
}
const unavailable = !window.isSecureContext
  ? '動画編集には HTTPS が必要です。HTTPS のページか、この端末の localhost で開いてください。'
  : typeof VideoDecoder === 'undefined'
    ? 'このブラウザは映像の読み込みに必要な WebCodecs に対応していません。別のブラウザで開いてください。'
    : ''
if (unavailable) {
  alertUser(unavailable)
  btn('choose').disabled = true
  btn('choose').setAttribute('aria-describedby', 'alert')
}
function ready(enabled: boolean) {
  for (const id of ['transport', 'panel']) el<HTMLFieldSetElement>(id).disabled = !enabled
  btn('export').disabled = !enabled
  el('fileActions').hidden = el('editor').hidden = !enabled
  el('welcome').hidden = enabled
  el('screen').hidden = !enabled
}
async function load(f: File) {
  if (unavailable) {
    el('alert').scrollIntoView({ block: 'center' })
    return
  }
  const generation = ++epoch
  pause()
  ticket++
  media?.input.dispose()
  media = undefined
  URL.revokeObjectURL(url)
  player.removeAttribute('src')
  player.load()
  el('name').textContent = 'プレビュー'
  el('info').textContent = 'MP4 / MOV ・ H.264'
  el('summary').textContent = '両端のフレームを含む'
  const strip = el<HTMLCanvasElement>('strip')
  strip.getContext('2d')!.clearRect(0, 0, strip.width, strip.height)
  ready(false)
  alertUser('動画を解析しています…', false)
  let m: Media | undefined
  try {
    m = await open(f)
    if (!(await m.v.canDecode())) throw Error('この端末ではこの H.264 映像を復号できません。')
    const index = await inspect(m)
    if (generation !== epoch) {
      m.input.dispose()
      return
    }
    media = m
    file = f
    info = index
    player.src = url = URL.createObjectURL(f)
    el('name').textContent = f.name
    el('info').textContent = info.w + '×' + info.h + ' ・ ' + info.frames.length + ' フレーム'
    el('duration').textContent = ' / ' + clock(info.frames.at(-1)!.end - info.frames[0].t)
    for (const id of ['position', 'seek', 'first', 'last', 'from', 'to'])
      input(id).max = String(info.frames.length - 1)
    // Only scale the two preview buffers. Editing coordinates and the export stay in source pixels.
    const scale = matchMedia('(pointer: coarse)').matches
      ? Math.min(1, 1280 / Math.max(info.w, info.h))
      : 1
    canvas.width = still.width = Math.max(1, Math.round(info.w * scale))
    canvas.height = still.height = Math.max(1, Math.round(info.h * scale))
    base.setTransform(still.width / info.w, 0, 0, still.height / info.h, 0, 0)
    el('stage').style.setProperty('--aspect', info.w + ' / ' + info.h)
    revealTool(el('timeline'))
    ready(true)
    alertUser()
    reset()
    if (!el('tools').hidden) el('editor').scrollIntoView({ block: 'start' })
    el('name').parentElement!.focus({ preventScroll: true })
    void thumbnails(m, generation)
  } catch (err) {
    m?.input.dispose()
    if (epoch === generation) {
      media = undefined
      ready(false)
      alertUser(
        '読み込めません。' +
          (err instanceof Error ? err.message : String(err)) +
          '　対応ファイルを確認し、動画を選び直してください。',
      )
      if (!el('tools').hidden) el('alert').scrollIntoView({ block: 'nearest' })
      btn('choose').focus({ preventScroll: true })
    }
  }
}
async function thumbnails(m: Media, generation: number) {
  const strip = el<HTMLCanvasElement>('strip'),
    c = strip.getContext('2d')!
  c.clearRect(0, 0, strip.width, strip.height)
  const count = el('tools').hidden ? 10 : 5
  strip.width = count * 96
  const width = strip.width / count,
    height = strip.height
  try {
    for (let i = 0; i < count && generation === epoch; i++) {
      const frame = await m.samples.getSample(
        info.frames[Math.floor((info.frames.length * (i + 0.5)) / count)].t,
      )
      if (frame) {
        try {
          if (generation !== epoch) return
          const k = Math.max(width / info.w, height / info.h)
          c.save()
          c.beginPath()
          c.rect(i * width, 0, width - 1, height)
          c.clip()
          frame.draw(
            c,
            (i + 0.5) * width - (info.w * k) / 2,
            (height - info.h * k) / 2,
            info.w * k,
            info.h * k,
          )
          c.restore()
        } finally {
          frame.close()
        }
      }
    }
  } catch {
    if (generation === epoch) alertUser('時間軸のサムネイルを取得できませんでした。')
  }
}
function pause() {
  playing = false
  player.pause()
  player.cancelVideoFrameCallback?.(callback)
  btn('play').innerHTML = icon('play')
  btn('play').setAttribute('aria-label', '再生')
  btn('play').title = '選択区間を再生（スペース）'
}
function show(i: number) {
  current = i
  input('position').value = input('seek').value = String(i)
  el('time').textContent = clock(info.frames[i].t - info.frames[0].t)
  input('seek').setAttribute('aria-valuetext', i + ' フレーム、' + el('time').textContent)
  el('head').style.left = ((i + 0.5) * 100) / info.frames.length + '%'
  draw()
}
// A quick swipe may request many positions before even one frame has decoded.
let pendingSeek: Promise<void> | undefined
async function seek(i: number) {
  if (!media) return
  pause()
  const id = ++ticket
  i = clamp(Math.round(i), 0, info.frames.length - 1)
  current = i
  if (pendingSeek) await pendingSeek
  if (id !== ticket) return
  pendingSeek = decodeStill(media, i, id)
  await pendingSeek
  pendingSeek = undefined
}
async function decodeStill(source: Media, i: number, id: number) {
  const f = info.frames[i]
  try {
    const frame = await source.samples.getSample((f.t + f.end) / 2)
    try {
      if (id !== ticket) return
      if (!frame || Math.abs(frame.timestamp - f.t) > 1e-5) throw Error('表示時刻の不一致')
      frame.draw(base, 0, 0, info.w, info.h)
      show(i)
    } finally {
      frame?.close()
    }
  } catch (err) {
    if (id === ticket) alertUser('フレームを表示できません。' + String(err))
  }
}
function play() {
  if (!media) return
  if (!player.requestVideoFrameCallback) {
    alertUser('このブラウザでは連続再生できません。フレーム送りで確認してください。')
    return
  }
  if (playing) {
    void seek(current)
    return
  }
  ticket++
  if (current < edit.first || current >= edit.last) current = edit.first
  playing = true
  btn('play').innerHTML = icon('pause')
  btn('play').setAttribute('aria-label', '一時停止')
  btn('play').title = '一時停止（スペース）'
  player.currentTime = info.frames[current].t
  function tick(_: number, v: VideoFrameCallbackMetadata) {
    if (!playing) return
    if (v.mediaTime >= info.frames[edit.last].end - 1e-6) {
      void seek(edit.last)
      return
    }
    while (current < edit.last && info.frames[current + 1].t <= v.mediaTime + 0.00001) current++
    base.drawImage(player, 0, 0, info.w, info.h)
    show(current)
    callback = player.requestVideoFrameCallback(tick)
  }
  callback = player.requestVideoFrameCallback(tick)
  player.play().catch(() => {
    if (playing) {
      pause()
      alertUser('連続再生できません。フレーム送りで確認してください。')
    }
  })
}
player.onended = () => {
  if (playing) void seek(edit.last)
}
function draw() {
  const r = edit.crop
  ctx.drawImage(still, 0, 0)
  ctx.save()
  ctx.scale(canvas.width / info.w, canvas.height / info.h)
  ctx.translate(r.x, r.y)
  ctx.beginPath()
  ctx.rect(0, 0, r.w, r.h)
  ctx.clip()
  drawCaptions(ctx, edit.captions, current, r, 1)
  ctx.restore()
  const k = Math.min(el('stage').clientWidth / info.w, el('stage').clientHeight / info.h)
  Object.assign(el('screen').style, { width: k * info.w + 'px', height: k * info.h + 'px' })
  Object.assign(el('box').style, {
    left: r.x * k + 'px',
    top: r.y * k + 'px',
    width: r.w * k + 'px',
    height: r.h * k + 'px',
  })
}
new ResizeObserver(() => {
  if (media) draw()
}).observe(el('stage'))
function captionLabel(i: number) {
  const text = Array.from(edit.captions[i].text.trim())
  const label = text.length > 32 ? text.slice(0, 32).join('') + '…' : text.join('')
  if (!label && edit.captions.length === 1) return '未入力'
  return '文字 ' + (i + 1) + (label ? '　' + label : '')
}
function selectCaption(index: number) {
  clearTimeError('from')
  clearTimeError('to')
  captionIndex.replaceChildren(...edit.captions.map((_, i) => new Option(captionLabel(i), String(i))))
  captionIndex.selectedIndex = index
  sync()
}
function syncVolume() {
  input('volume').value = String(edit.volume)
  input('volume').setAttribute('aria-valuetext', info.audio ? edit.volume + '%' : '音声なし')
  input('volume').disabled = input('level').disabled = !info.audio
  input('level').value = info.audio ? String(edit.volume) : ''
  player.muted = edit.volume === 0
  try {
    player.volume = Math.min(1, edit.volume / 100)
  } catch {
    // Some devices reserve playback volume for the system. Export gain is independent.
  }
  el('soundInfo').textContent = !info.audio
    ? '音声トラックなし'
    : edit.volume > 100
      ? '100% を超える増幅は書き出し時に適用'
      : edit.volume > 0 && Math.abs(player.volume - edit.volume / 100) > 0.001
        ? 'この端末では音量の変更は書き出し時に反映されます。'
        : info.audio.codec === 'pcm' && edit.volume > 0
          ? '書き出し時に PCM を AAC-LC に変換'
          : '0% で消音、100% で元の音量です。'
}
function sync() {
  const { first, last } = edit
  const t = activeCaption()
  const time = (i: number, edge: 't' | 'end') => clock(info.frames[i][edge] - info.frames[0].t)
  const controls = {
    first,
    last,
    ...edit.crop,
    text: t.text,
    size: t.size,
    tx: t.x,
    ty: t.y,
    color: t.color,
    from: t.from,
    to: t.to,
    firstTime: time(first, 't'),
    lastTime: time(last, 'end'),
    fromTime: time(t.from, 't'),
    toTime: time(t.to, 'end'),
  }
  for (const [id, v] of Object.entries(controls)) {
    if (input(id).getAttribute('aria-invalid') === 'true') continue
    if (input(id).value !== String(v)) input(id).value = String(v)
  }
  font.value = t.font
  btn('deleteCaption').disabled = edit.captions.length === 1 && !t.text
  btn('deleteCaption').title = btn('deleteCaption').disabled
    ? '削除する文字がありません'
    : '選択した文字を削除'
  el('captionNote').hidden = !t.text || (t.from <= last && t.to >= first)
  syncVolume()
  const duration = info.frames[last].end - info.frames[first].t
  el('summary').textContent = `${last - first + 1} フレーム ・ ${duration.toFixed(3)} 秒`
  el('selection').style.left = (first * 100) / info.frames.length + '%'
  el('selection').style.right = ((info.frames.length - last - 1) * 100) / info.frames.length + '%'
  draw()
}
function reset() {
  clearTimeError('first')
  clearTimeError('last')
  edit = defaults(info)
  input('limit').value = ''
  input('priority').value = 'balance'
  selectCaption(0)
  void seek(0)
}
function range(id: 'first' | 'last' | 'from' | 'to', n: number) {
  clearTimeError(id)
  if (id === 'first' || id === 'last') setRange(edit, id, n)
  else {
    const t = activeCaption()
    t[id] = n
    if (id === 'from') t.to = Math.max(t.to, n)
    else t.from = Math.min(t.from, n)
    t.followRange = false
  }
  sync()
  void seek(n)
}
for (const id of ['position', 'seek']) {
  input(id).addEventListener(id === 'seek' ? 'input' : 'change', () => void seek(Number(input(id).value)))
}
function clearTimeError(id: string) {
  input(id + 'Time').removeAttribute('aria-invalid')
  el(id + 'Error').hidden = true
  el(id + 'Error').textContent = ''
}
for (const id of ['first', 'last', 'from', 'to'] as const) {
  const frame = input(id)
  const time = input(id + 'Time')
  const edge = id === 'first' || id === 'from' ? 't' : 'end'
  time.title =
    (edge === 't' ? '最初のフレームの開始' : '最後のフレームの終了') + '時刻（秒、分:秒、時:分:秒）'
  frame.onchange = () => {
    if (!frame.value) return sync()
    range(id, clamp(Math.round(frame.valueAsNumber), 0, info.frames.length - 1))
  }
  time.oninput = () => clearTimeError(id)
  time.onchange = () => {
    const seconds = parseTime(time.value)
    if (seconds === null) {
      time.setAttribute('aria-invalid', 'true')
      const error = el(id + 'Error')
      error.hidden = false
      error.textContent = '時刻を秒数または分:秒で入力してください。例 00:02.500'
      return
    }
    range(id, frameAtTime(info.frames, seconds, edge))
  }
  time.onkeydown = (event) => {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      clearTimeError(id)
      sync()
    }
    if (event.key === 'Enter' || event.key === 'Escape') {
      time.blur()
      if (time.hasAttribute('aria-invalid')) time.focus()
    }
  }
}
function crop(x: number, y: number, w: number, h: number) {
  w = cropLength(w, info.w)
  h = cropLength(h, info.h)
  edit.crop = { w, h, x: clamp(Math.round(x), 0, info.w - w), y: clamp(Math.round(y), 0, info.h - h) }
  sync()
}
for (const id of ['w', 'h', 'x', 'y'])
  input(id).onchange = () =>
    crop(...(['x', 'y', 'w', 'h'].map((k) => Number(input(k).value)) as [number, number, number, number]))
el('box').onpointerdown = (ev) => {
  if (!ev.isPrimary || ev.button !== 0) return
  const box = el('box')
  const corner = (ev.target as HTMLElement).dataset.corner
  const r = edit.crop
  const screen = el('screen').getBoundingClientRect()
  box.setPointerCapture(ev.pointerId)
  box.onpointermove = (v) => {
    if (v.pointerId !== ev.pointerId) return
    const dx = ((v.clientX - ev.clientX) * info.w) / screen.width
    const dy = ((v.clientY - ev.clientY) * info.h) / screen.height
    if (!corner) return crop(r.x + dx, r.y + dy, r.w, r.h)
    edit.crop = resizeCrop(r, info, corner, dx, dy)
    sync()
  }
  box.onlostpointercapture = () => (box.onpointermove = null)
}
input('volume').oninput = () => {
  edit.volume = input('volume').valueAsNumber
  syncVolume()
}
const level = input('level')
level.oninput = () => {
  if (!level.value || !level.validity.valid) return
  edit.volume = level.valueAsNumber
  syncVolume()
}
level.onblur = () => {
  if (level.value) edit.volume = clamp(Math.round(level.valueAsNumber), 0, 200)
  syncVolume()
}
level.onkeydown = (event) => {
  if (event.key === 'Enter') level.blur()
}
captionIndex.onchange = () => {
  clearTimeError('from')
  clearTimeError('to')
  const t = activeCaption()
  sync()
  if (current < t.from || current > t.to) void seek(t.from)
}
btn('addCaption').onclick = () => {
  edit.captions.push(newCaption(info.h, edit.first, edit.last, edit.captions.length))
  selectCaption(edit.captions.length - 1)
  input('text').focus()
}
btn('deleteCaption').onclick = () => {
  const index = captionIndex.selectedIndex
  edit.captions.splice(index, 1)
  if (!edit.captions.length) edit.captions.push(newCaption(info.h, edit.first, edit.last))
  selectCaption(Math.min(index, edit.captions.length - 1))
  captionIndex.focus()
}
font.onchange = () => {
  activeCaption().font = font.value as keyof typeof fonts
  draw()
}
for (const id of ['text', 'color', 'size', 'tx', 'ty']) {
  input(id).addEventListener(['text', 'color'].includes(id) ? 'input' : 'change', () => {
    const value = input(id).value,
      n = Math.round(Number(value)),
      t = activeCaption()
    if (id === 'text') {
      t.text = value
      captionIndex.options[captionIndex.selectedIndex].text = captionLabel(captionIndex.selectedIndex)
    }
    if (id === 'color') t.color = value
    if (id === 'size') t.size = clamp(n, 1, info.h)
    if (id === 'tx') t.x = clamp(n, 0, 100)
    if (id === 'ty') t.y = clamp(n, 0, 100)
    sync()
  })
}
btn('setFirst').onclick = () => range('first', current)
btn('setLast').onclick = () => range('last', current)
btn('reset').onclick = reset
btn('back').onclick = () => seek(current - 1)
btn('next').onclick = () => seek(current + 1)
btn('play').onclick = play
setupGuides(pause)
const modalOpen = () => !!document.querySelector('dialog[open]')
document.onkeydown = (ev) => {
  if (
    !media ||
    modalOpen() ||
    ev.target instanceof HTMLInputElement ||
    ev.target instanceof HTMLSelectElement
  )
    return
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    ev.preventDefault()
    void seek(current + (ev.key === 'ArrowLeft' ? -1 : 1))
  }
  if (ev.code === 'Space' && !(ev.target instanceof HTMLButtonElement)) {
    ev.preventDefault()
    play()
  }
}
btn('choose').onclick = btn('change').onclick = () => input('file').click()
input('file').onchange = () => {
  const f = input('file').files?.[0]
  if (f) void load(f)
  input('file').value = ''
}
document.ondragover = (e) => {
  e.preventDefault()
  if (!modalOpen()) document.body.classList.add('drag')
}
document.ondragleave = () => document.body.classList.remove('drag')
document.ondrop = (e) => {
  e.preventDefault()
  document.body.classList.remove('drag')
  const f = e.dataTransfer?.files[0]
  if (!modalOpen() && f) void load(f)
}

function status(s: string, error = false) {
  el('status').textContent = s
  el('status').classList.toggle('error', error)
  if (error) el('status').focus()
}
function clearOutput() {
  URL.revokeObjectURL(downloading)
  downloading = ''
  save.hidden = true
  save.removeAttribute('href')
  delete el('status').dataset.report
}
function stop() {
  job?.terminate()
  job = undefined
  el<HTMLFieldSetElement>('settings').disabled = false
  el('cancel').hidden = progress.hidden = true
  el('run').hidden = false
}
function describe() {
  clearOutput()
  status('書き出しが完了すると、MP4 を自動でダウンロードします。')
  el('run').hidden = false
  edit.full = input('full').checked
  edit.priority = input('priority').value as Priority
  edit.limit = byteLimit(input('limit').value)
  const limited = Number.isFinite(edit.limit) && edit.limit > 0 && input('limit').validity.valid
  input('priority').disabled = !limited
  el('priorityHint').hidden = limited
  const p = plan(info, edit),
    full = p.count === p.encoded
  el('unsupported').hidden = !limited || !full || edit.priority === 'resolution' || canCompare(edit.crop)
  el('plan').textContent =
    '映像　' +
    p.mode +
    '　' +
    edit.crop.w +
    ' × ' +
    edit.crop.h +
    '\n再圧縮　' +
    p.encoded +
    ' / ' +
    p.count +
    ' フレーム（' +
    ((100 * p.encoded) / p.count).toFixed(1) +
    '%）\n' +
    p.reason +
    '\n音声　' +
    audioNames[p.sound] +
    ((p.sound === 'gain' || p.sound === 'pcm') && edit.volume !== 100
      ? '　音量 ' + edit.volume + '%'
      : p.sound === 'gain'
        ? '（同期のため）'
        : '')
  btn('run').textContent = full ? '全体再エンコードで書き出す' : '書き出し開始'
}
function resetConsent() {
  input('full').checked = false
  el('consent').hidden = true
  input('limit').removeAttribute('aria-invalid')
  el('limitError').hidden = true
  el('limitError').textContent = ''
}
btn('export').onclick = () => {
  const invalid = document.querySelector<HTMLInputElement>('#editor [aria-invalid="true"]')
  if (invalid) {
    revealTool(invalid)
    invalid.focus()
    invalid.scrollIntoView({ block: 'center' })
    return
  }
  pause()
  resetConsent()
  describe()
  dialog.showModal()
  dialog.querySelector('.dads-modal-dialog__body')!.scrollTop = 0
  dialog.querySelector('.dads-modal-dialog__dialog')!.scrollTop = 0
}
el('settings').oninput = (ev) => {
  if (ev.target === input('limit')) resetConsent()
  describe()
}
btn('cancel').onclick = () => {
  stop()
  status('書き出しを中止しました。')
  btn('run').focus()
}
btn('close').onclick = () => dialog.close()
dialog.onclose = () => {
  stop()
  clearOutput()
}
btn('run').onclick = () => {
  if (job || !dialog.open) return
  if (!input('limit').checkValidity() || edit.limit <= 0) {
    input('limit').setAttribute('aria-invalid', 'true')
    el('limitError').hidden = false
    el('limitError').textContent = '上限は0より大きい数で、小数点以下6桁以内にしてください。'
    status('')
    input('limit').focus()
    return
  }
  clearOutput()
  const w = (job = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }))
  el<HTMLFieldSetElement>('settings').disabled = true
  btn('run').hidden = true
  el('cancel').hidden = progress.hidden = false
  btn('cancel').focus({ preventScroll: true })
  progress.value = 0
  status('準備中…')
  el('progress').scrollIntoView({ block: 'nearest' })
  w.onerror = (err) => {
    if (w !== job || !dialog.open) return
    stop()
    status('処理を続行できません。' + err.message, true)
  }
  w.onmessage = ({ data }) => {
    if (w !== job || !dialog.open) return
    if (data.error) {
      stop()
      if (data.escalate || plan(info, edit).mode === 'Smart Cut') el('consent').hidden = false
      if (data.escalate) {
        input('full').checked = true
        describe()
      }
      status(data.error, true)
      return
    }
    if (data.message) {
      status(data.message)
      progress.value = data.percent
      return
    }
    stop()
    const blob: Blob = data.blob
    if (!fits(blob.size, edit.limit)) {
      status('完成サイズが上限を超えています。', true)
      return
    }
    save.href = downloading = URL.createObjectURL(blob)
    save.download = file.name.replace(/\.(mp4|mov)$/i, '') + '-edit.mp4'
    const { w: width, h: height, comparisons } = data.detail
    const last = comparisons.at(-1)
    const detail = last
      ? '\n' +
        last.model +
        '　' +
        (last.again ? '全フレームを再評価' : last.step + ' フレームに1回') +
        '　推定 ' +
        last.picked.estimate.toLocaleString() +
        ' バイト'
      : ''
    el('status').dataset.report = JSON.stringify(data.detail)
    save.hidden = false
    btn('run').hidden = true
    status(
      `書き出し完了　${width} × ${height}　${blob.size.toLocaleString('ja-JP')} バイト${detail}\n` +
        'ダウンロードが始まらない場合は、下のリンクから保存できます。',
    )
    save.click()
    el('status').focus()
  }
  w.postMessage({ file, edit })
}
