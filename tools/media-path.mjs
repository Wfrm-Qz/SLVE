// Only test tools use these optional local search paths. The app never loads them.
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, resolve } from 'node:path'

const local = new URL('../media-tools.local.json', import.meta.url)
if (existsSync(local)) {
  const directories = JSON.parse(readFileSync(local, 'utf8'))
  process.env.PATH = [...directories.map((dir) => resolve(dir)), process.env.PATH].join(delimiter)
}
