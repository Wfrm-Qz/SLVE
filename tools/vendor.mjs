// Deliberately omit the experimental worker, input server, reports and test data.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const sha = (b) => createHash('sha256').update(b).digest('hex')
const vendor = 'vendor/vmaf/'
const js = readFileSync(vendor + 'metric.js'),
  wasm = readFileSync(vendor + 'metric.wasm')
const notices = readFileSync(vendor + 'NOTICES.txt')
assert.equal(sha(notices), 'a72b169d10b588fea244ea4494ad1e6f383329ef9c74759619fecf3b07c0eaaa')
assert.equal(sha(js), '4ae0e5a713317f55d616983ab55a696270125c71fe997332e8f728729c9173ff')
assert.equal(sha(wasm), '680e519555831417794e4f2a9bdf84fcc2354e1ff094225777d54fff3752cae5')
const models = {
  hd: 'e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e',
  uhd: '634d36e0502cb797384726cdd1a106a2c207827595a9e4958d3dae1bd517b139',
}
for (const [name, hash] of Object.entries(models)) {
  const start = wasm.indexOf('{', wasm.lastIndexOf('/' + name + '.json'))
  assert.equal(sha(wasm.subarray(start, wasm.indexOf('\n}', start) + 2)), hash)
}
mkdirSync('public', { recursive: true })
writeFileSync('public/metric.js', js + '\nexport default InitMetric;\n')
writeFileSync('public/metric.wasm', wasm)
writeFileSync(
  'public/notices.txt',
  [
    `SLVE ${version} / Application license`,
    readFileSync('LICENSE', 'utf8').trimEnd(),
    `SLVE ${version} / Third-party notices`,
    readFileSync('src/ui/dads/NOTICE.md', 'utf8'),
    readFileSync('src/ui/dads/LICENSE', 'utf8'),
    'Mediabunny 1.66.8 (MPL 2.0), unmodified source available at',
    'https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz',
    readFileSync('node_modules/mediabunny/LICENSE', 'utf8'),
    'libvmaf 3.2.1 / VMAF v1.0.16. Bundled metric.wasm and metric.js from the supplied benchmark.',
    'Only change to the generated loader: added ES module export. Original notices follow.',
    notices.toString('utf8'),
  ].join('\n\n'),
)
