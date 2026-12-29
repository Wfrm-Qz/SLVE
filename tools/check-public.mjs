// Check tracked paths (including forced additions), never print matched contents.
import { execFileSync } from 'node:child_process'
import { readFileSync, lstatSync } from 'node:fs'
const list = (...args) =>
  execFileSync('git', ['ls-files', '-z', ...args], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
const blocked = new Set(list('--cached', '--ignored', '--exclude-standard'))
const secrets = [
  /-----BEGIN (?:RSA |OPENSSH |EC |DSA |ENCRYPTED )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{25,}/,
  /\bAuthorization:\s*Bearer\s+[\w.+/=-]{12,}/i,
  /\b(?:api[_-]?key|secret|password|access[_-]?token|auth[_-]?token)\s*[:=]\s*['"]?[\w.+/=-]{12,}/i,
  /[a-z]:[\\/](?:users|work)[\\/]/i,
]
for (const path of list()) {
  if (
    /^(?:out|dist|node_modules|coverage|test-results|playwright-report|reference|prompts|\.codex|\.agents)\//i.test(
      path,
    ) ||
    (/^public\//i.test(path) &&
      !/^public\/manual\/(?:open|range|crop|volume|caption|export|save)\.png$/.test(path)) ||
    (/\.(mp4|mov|mkv|webm|m4v|m4a|aac|wav|mp3|flac|heic|jpe?g|webp)$/i.test(path) &&
      path !== 'tests/media/frames.mp4') ||
    (/(?:^|\/)(?:\.env(?:\..+)?|\.npmrc|\.netrc|[^/]+\.(?:pem|pfx|key|p12))$/i.test(path) &&
      path !== '.env.example') ||
    !lstatSync(path).isFile()
  ) {
    blocked.add(path)
    continue
  }
  if (/\.(?:png|mp4|wasm)$/i.test(path)) continue
  const text = readFileSync(path, 'utf8')
  if (secrets.some((re) => re.test(text))) blocked.add(path)
}
if (blocked.size) {
  for (const path of blocked) console.error('Review before publishing:', JSON.stringify(path))
  process.exitCode = 1
} else console.log('PASS tracked paths and sensitive text checks')
