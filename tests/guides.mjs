import assert from 'node:assert/strict'

export async function checkGuides(page) {
  const manual = page.locator('#manual')
  await page.click('#play')
  await page.waitForFunction(() => document.querySelector('#position').valueAsNumber > 1)
  await page.click('#openManual')
  assert.equal(await page.getAttribute('#play', 'aria-label'), '再生')
  const position = await page.inputValue('#position')
  const ids = ['open', 'range', 'crop', 'volume', 'caption', 'export', 'save']
  for (const [index, id] of ids.entries()) {
    assert.equal(await page.inputValue('#topic'), id)
    assert.equal(await page.innerText('#pageNumber'), index + 1 + ' / ' + ids.length)
    const file = await page.locator('#manualShot').evaluate(async (img) => {
      await img.decode()
      return img.naturalWidth > 0 && img.alt && img.src
    })
    assert.equal(file, new URL('./manual/' + id + '.png', page.url()).href)
    assert.equal(file, await page.locator('#enlarge').evaluate((a) => a.href))
    if (id === 'crop') {
      const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('#enlarge')])
      await popup.waitForURL(file)
      await popup.close()
      assert(await manual.isVisible())
    }
    await page.click('#nextPage')
  }
  assert(await manual.isHidden())
  await page.click('#openHistory')
  assert.equal(await page.innerText('#history .dads-modal-dialog__scroll-area'), '作成')
  await page.keyboard.press('ArrowRight')
  // Dropping a file on the help window must not replace the current project.
  await page.locator('#history').evaluate((el) => {
    const files = new DataTransfer()
    files.items.add(new File(['invalid'], 'other.mp4'))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
  })
  await page.keyboard.press('Escape')
  assert(await page.isVisible('#openHistory:focus'))
  assert(await page.isVisible('#editor'))
  assert.equal(await page.inputValue('#position'), position)
  assert.equal(await page.inputValue('#text'), '青')
  console.log('PASS all 7 manual screenshots, enlargement, history, pause, focus and edit preservation')
}
