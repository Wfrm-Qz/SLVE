import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compare, checkRulesets } from '../tools/rulesets.mjs'

const rules = (branch) => JSON.parse(readFileSync('.github/rulesets/protect-' + branch + '.json', 'utf8'))
for (const branch of ['main', 'develop']) {
  test('Protection for ' + branch, () => {
    const spec = rules(branch)
    assert.equal(spec.enforcement, 'active')
    assert.deepEqual(spec.conditions.ref_name, { include: ['refs/heads/' + branch], exclude: [] })
    assert.deepEqual(spec.bypass_actors, [
      { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'pull_request' },
    ])
    const byType = Object.fromEntries(spec.rules.map(({ type, parameters }) => [type, parameters]))
    for (const type of ['update', 'deletion', 'non_fast_forward']) assert.ok(type in byType)
    const pr = byType.pull_request
    assert.equal(pr.required_approving_review_count, 1)
    for (const key of [
      'require_code_owner_review',
      'require_last_push_approval',
      'dismiss_stale_reviews_on_push',
      'required_review_thread_resolution',
      'require_extra_approval_for_unattributed_changes',
    ])
      assert.equal(pr[key], true)
    const checks = byType.required_status_checks
    assert.equal(checks.strict_required_status_checks_policy, branch === 'main')
    const jobs = ['build', 'e2e', 'lint', 'public-ready', 'test']
    if (branch === 'main') jobs.push('main-source')
    assert.deepEqual(checks.required_status_checks.map((c) => c.context).sort(), jobs.sort())
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
    for (const job of jobs) assert.match(ci, new RegExp('^  ' + job + ':$', 'm'))
  })
}

test('GitHub defaults and order are harmless, permission differences are not', () => {
  const spec = rules('main')
  const actual = structuredClone(spec)
  actual.rules.reverse()
  actual.rules.find((r) => r.type === 'pull_request').parameters.required_reviewers = []
  const checks = actual.rules.find((r) => r.type === 'required_status_checks').parameters
    .required_status_checks
  checks.reverse()
  checks[0].integration_id = null
  assert.deepEqual(compare(spec, actual), { diff: [], hidden: false })
  checks[0].integration_id = 1
  assert.deepEqual(compare(spec, actual).diff, ['rules'])
  delete checks[0].integration_id
  delete actual.bypass_actors
  assert.deepEqual(compare(spec, actual, true), { diff: [], hidden: true })
  assert.deepEqual(compare(spec, actual).diff, ['bypass_actors'])
  actual.bypass_actors = []
  assert.deepEqual(compare(spec, actual, true).diff, ['bypass_actors'])
})

test('Audit is read only and fails when rules are missing', () => {
  assert.throws(
    () =>
      checkRulesets('--audit', (path, body) => {
        assert.equal(body, undefined)
        assert.match(path, /^\/rulesets\?/)
        return []
      }),
    /Missing rulesets/,
  )
})
