// Serve the production build. Only this loopback test server can supply a fixture
// to the real file input, since the harness has no setInputFiles action.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { preview } from 'vite'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

if (!existsSync('dads-harness/cli.mjs')) {
  throw new Error(
    '追加の画面検査には dads-harness が必要です。README の「画面の検証」を参照してください。',
  )
}

const { baseURL } = JSON.parse(await readFile('dads.config.json', 'utf8'))
const { hostname, port } = new URL(baseURL)
const index = await readFile('dist/index.html', 'utf8')
const fixture = await readFile('tests/media/frames.mp4')
const injection = '<script type="module" src="/test-input.js"></script>'
const server = await preview({
  preview: { host: hostname, port: Number(port), strictPort: true },
  plugins: [
    {
      name: 'editor-fixtures',
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/?fixture=frames' || req.url === '/?fixture=invalid') {
            res.setHeader('Content-Type', 'text/html; charset=UTF-8')
            return res.end(index.replace('</body>', injection + '</body>'))
          }
          if (req.url === '/test-input.js') {
            res.setHeader('Content-Type', 'text/javascript')
            return res.end(`
            const source = new DataTransfer()
            const data = location.search === '?fixture=frames' ? await (await fetch('/frames.mp4')).blob() : 'invalid'
            source.items.add(new File([data], 'frames.mp4', {type:'video/mp4'}))
            const input = document.querySelector('#file')
            input.files = source.files
            input.dispatchEvent(new Event('change', {bubbles:true}))
          `)
          }
          if (req.url === '/frames.mp4') {
            res.setHeader('Content-Type', 'video/mp4')
            return res.end(fixture)
          }
          next()
        })
      },
    },
  ],
})
try {
  const check = spawn(process.execPath, ['dads-harness/cli.mjs', 'check'], { stdio: 'inherit' })
  const [code] = await once(check, 'exit')
  process.exitCode = code ?? 1
} finally {
  await server.close()
}
