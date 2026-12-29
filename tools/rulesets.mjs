// Repository administrators apply new rules locally. CI only reads public metadata.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'

const ownerRepo = 'Wfrm-Qz/SLVE'
const names = ['protect-main', 'protect-develop']
const json = (value) => JSON.stringify(value)
function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical).sort((a, b) => json(a).localeCompare(json(b)))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    )
  }
  return value
}

export function compare(expected, actual, partial = false) {
  const fields = ['name', 'target', 'enforcement', 'conditions', 'rules', 'bypass_actors']
  function clean(key, value) {
    if (key === 'rules' && Array.isArray(value)) {
      value = value.map(({ type, parameters }) => {
        if (!parameters) return { type }
        const params = { ...parameters }
        if (Array.isArray(params.required_reviewers) && !params.required_reviewers.length)
          delete params.required_reviewers
        if (Array.isArray(params.required_status_checks)) {
          params.required_status_checks = params.required_status_checks.map(
            ({ integration_id, context }) =>
              integration_id == null ? { context } : { integration_id, context },
          )
        }
        return { type, parameters: params }
      })
    }
    return canonical(value)
  }
  const hidden = partial && !Object.hasOwn(actual, 'bypass_actors')
  const diff = fields.filter(
    (key) =>
      !(hidden && key === 'bypass_actors') &&
      !isDeepStrictEqual(clean(key, expected[key]), clean(key, actual[key])),
  )
  return { diff, hidden }
}

function api(path, body) {
  const args = ['api', '--hostname', 'github.com', 'repos/' + ownerRepo + path]
  if (body) args.push('--method', 'POST', '--input', '-')
  return JSON.parse(execFileSync('gh', args, { input: json(body), encoding: 'utf8' }))
}

export function checkRulesets(mode, request = api) {
  if (!['--check', '--audit', '--apply'].includes(mode)) throw Error('Use --check, --audit or --apply')
  const apply = mode === '--apply'
  const audit = mode === '--audit'
  const expected = names.map((name) =>
    JSON.parse(readFileSync(new URL('../.github/rulesets/' + name + '.json', import.meta.url), 'utf8')),
  )
  if (apply) {
    if (process.env.GITHUB_ACTIONS) throw Error('Run --apply locally as a repository administrator.')
    const repo = request('')
    if (repo.full_name !== ownerRepo || !repo.permissions?.admin || repo.default_branch !== 'main')
      throw Error('Expected admin access to ' + ownerRepo + ' with default branch main.')
    for (const ref of ['main', 'develop']) request('/branches/' + ref)
  }
  const summaries = request('/rulesets?includes_parents=false&per_page=100')
  const missing = []
  function verify(spec, remote) {
    const { diff, hidden } = compare(spec, remote, audit)
    if (diff.length) throw Error(spec.name + ' differs: ' + diff.join(', '))
    if (hidden)
      console.warn(
        '::warning::' +
          spec.name +
          ' bypass_actors unavailable. Verify locally with npm run rulesets:check.',
      )
    console.log(spec.name, hidden ? 'visible settings match' : 'all settings match')
  }
  for (const spec of expected) {
    const matches = summaries.filter((s) => s.name === spec.name)
    if (matches.length > 1) throw Error('Duplicate ruleset: ' + spec.name)
    if (!matches.length) missing.push(spec)
    else verify(spec, request('/rulesets/' + matches[0].id))
  }
  if (missing.length && !apply)
    throw Error('Missing rulesets: ' + missing.map((spec) => spec.name).join(', '))
  if (!apply) return
  if (summaries.some((s) => !names.includes(s.name)))
    throw Error('Inspect unexpected rulesets before applying changes.')
  for (const spec of missing) {
    const created = request('/rulesets', spec)
    verify(spec, request('/rulesets/' + created.id))
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    checkRulesets(process.argv[2] ?? '--check')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
