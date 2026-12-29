import assert from 'node:assert/strict'

export async function checkVolume(page) {
  const volume = page.locator('#volume')
  const track = await volume.boundingBox()
  const y = track.y + track.height / 2
  // Range inputs in Chrome paint the track beyond any horizontal padding.
  const inset = await volume.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
  })
  assert.deepEqual(inset, ['0px', '0px', '0px', '0px'])
  await page.mouse.move(track.x + track.width / 2, y)
  for (const [value, x] of [
    [0, track.x + 1],
    [200, track.x + track.width - 1],
  ]) {
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 5 })
    await page.mouse.up()
    assert.equal(await volume.inputValue(), String(value))
    assert.equal(await page.inputValue('#level'), String(value))
    await volume.locator('..').screenshot({ path: 'out/volume-' + value + '.png' })
  }
  await volume.press('Home')
  assert.equal(await volume.inputValue(), '0')
  await volume.press('End')
  assert.equal(await volume.inputValue(), '200')
  const level = page.locator('#level')
  for (const [n, expected] of [
    ['134', '134'],
    ['201', '200'],
    ['-1', '0'],
    ['75', '75'],
    ['', '75'],
  ]) {
    await level.fill(n)
    await level.press('Enter')
    assert.equal(await volume.inputValue(), expected)
    assert.equal(await level.inputValue(), expected)
  }
  await page.click('#reset')
  assert.equal(await volume.inputValue(), '100')
  assert.equal(await level.inputValue(), '100')
  console.log('PASS volume endpoints, direct entry, keyboard and reset')
}

// The output of these drags is used for the edited.mp4 pixel comparison.
export async function dragCrop(page) {
  const screen = await page.locator('#screen').boundingBox()
  const box = page.locator('#box')
  async function drag(corner, dx, dy, expected) {
    const target = corner ? box.locator('[data-corner="' + corner + '"]') : box
    const bounds = await target.boundingBox()
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + (dx * screen.width) / 640, y + (dy * screen.height) / 360, { steps: 6 })
    await page.mouse.up()
    const rect = await page.evaluate(() =>
      ['x', 'y', 'w', 'h'].map((id) => document.getElementById(id).valueAsNumber),
    )
    assert.deepEqual(rect, expected, corner || 'move')
  }
  await drag('nw', 40, 20, [40, 20, 600, 340])
  await drag('ne', -60, 44, [40, 64, 540, 296])
  await drag('sw', 40, -10, [80, 64, 500, 286])
  await drag('se', -20, -16, [80, 64, 480, 270])
  await drag('nw', -12, -8, [68, 56, 492, 278])
  await drag('se', -12, -8, [68, 56, 480, 270])
  await drag(null, 12, 8, [80, 64, 480, 270])
  await page.locator('#screen').screenshot({ path: 'out/crop-corners.png' })
  console.log('PASS resizing from all four corners and moving the crop')
}
