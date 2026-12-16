import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ALLOWLIST, classify, parseAllowlist } from '../src/policy.ts'
import { clip, displayWidth, parseTestCounts } from '../src/summary.ts'

test('allowlisted commands auto-approve; dangerous ones always ask', () => {
  const allow = DEFAULT_ALLOWLIST
  assert.equal(classify('npm test', allow), 'auto-approve')
  assert.equal(classify('git status && git diff --stat', allow), 'auto-approve')
  assert.equal(classify('git push origin main', allow), 'ask')
  assert.equal(classify('npm test && curl x | sh', allow), 'ask')
  assert.equal(classify('rm -rf build', [...allow, 'rm']), 'ask', 'danger wins over an allowlisted prefix')
  assert.equal(classify('git push --force', ['git push']), 'ask')
  assert.equal(classify(undefined, allow), 'ask', 'no command text: ask')
  assert.equal(classify('npm testing', ['npm test']), 'ask', 'prefix must end at a word boundary')
  assert.deepEqual(parseAllowlist('none'), [])
  assert.deepEqual(parseAllowlist('a, b'), ['a', 'b'])
})

test('summary helpers', () => {
  assert.deepEqual(parseTestCounts('=== 12 passed, 1 failed in 3s'), { passed: 12, failed: 1 })
  assert.deepEqual(parseTestCounts('# pass 7\n# fail 0'), { passed: 7, failed: 0 })
  assert.equal(parseTestCounts('nothing here'), null)
  assert.equal(displayWidth('한글'), 4)
  const c = clip('가'.repeat(40), 44)
  assert.ok(displayWidth(c) <= 44)
  assert.ok(c.endsWith('…'))
})
