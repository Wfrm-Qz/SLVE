import assert from 'node:assert/strict'

// Load the saved MP4 independently of the editor, including backward seeks.
export async function playback(page, name, first, last) {
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'checker'
    input.hidden = true
    document.body.append(input)
  })
  await page.setInputFiles('#checker', 'out/' + name + '.mp4')
  const result = await page.evaluate(
    async ({ first, last }) => {
      const input = document.querySelector('#checker')
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      const url = URL.createObjectURL(input.files[0])
      const c = document.createElement('canvas')
      c.width = 640
      c.height = 360
      const ctx = c.getContext('2d', { willReadFrequently: true })
      function id() {
        ctx.drawImage(video, 0, 0)
        const data = ctx.getImageData(30, 30, 256, 1).data
        let n = 0
        for (let j = 0; j < 8; j++) n = n * 2 + (data[j * 128] > 128 ? 1 : 0)
        return n
      }
      function once(event) {
        return new Promise((yes, no) => {
          const timer = setTimeout(() => no(Error(event + ' timeout')), 12000)
          video.addEventListener(
            event,
            () => {
              clearTimeout(timer)
              yes()
            },
            { once: true },
          )
          video.onerror = () => no(Error(video.error?.message))
        })
      }
      try {
        const ready = once('loadeddata')
        video.src = url
        await ready
        const seek = []
        for (const i of [last, 30, 29, 31, first]) {
          const done = once('seeked')
          video.currentTime = (i - first + 0.25) / 30
          await done
          seek.push(id())
        }
        const seen = []
        function step(t, meta) {
          seen.push([meta.mediaTime, id()])
          video.requestVideoFrameCallback(step)
        }
        video.requestVideoFrameCallback(step)
        const ended = once('ended')
        await video.play()
        await ended
        return { seek, seen, quality: video.getVideoPlaybackQuality().droppedVideoFrames }
      } finally {
        video.removeAttribute('src')
        video.load()
        input.remove()
        URL.revokeObjectURL(url)
      }
    },
    { first, last },
  )
  assert.deepEqual(result.seek, [last, 30, 29, 31, first])
  const ids = result.seen.map((s) => s[1])
  for (const [t, id] of result.seen) assert.equal(id, first + Math.round(t * 30))
  assert(ids.includes(29) && ids.includes(30))
  console.log(name, 'Chrome seek', result.seek, 'presented', ids.length, 'dropped', result.quality)
  return result
}
