import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ALLOWLIST, classify, parseAllowlist, readsDifferently, unwrapShell, windowsSecret } from '../src/policy.ts'
import { clip, displayWidth, parseTestCounts } from '../src/summary.ts'

const D = DEFAULT_ALLOWLIST
const asks = (cmds: string[], list: readonly string[] = D) => {
  for (const c of cmds) assert.equal(classify(c, list), 'ask', `must ask: ${JSON.stringify(c)}`)
}
const WIN = process.platform === 'win32'
const runs = (cmds: string[], list: readonly string[] = D) => {
  // Windows asks for text that PowerShell or cmd.exe would split (own test below).
  for (const c of cmds) if (!WIN || !readsDifferently(c)) assert.equal(classify(c, list), 'auto-approve', `must stay automatic: ${JSON.stringify(c)}`)
}

test('plain read-only commands stay automatic', () => {
  runs([
    'ls', 'ls -la src', 'ls *.ts', 'pwd', 'cat README.md', 'cat src/*.ts', 'cat "my file.txt"', 'cat a.txt 2>/dev/null', 'cat .env.example',
    'cat src/token.ts', 'head -n 20 a.ts', 'head -20 a.ts', 'tail -f log.txt', 'wc -l src/*', 'wc -l a 2>&1',
    'git status', 'git status --short -b', 'git status --porcelain=v2', 'git --no-pager diff --stat', 'git status && git diff --stat',
    'git diff HEAD~1 -- src/a.ts', 'git diff -U5 --cached', 'git diff main...HEAD --name-only', 'git log --oneline -5', 'git log -n 3 --format="%h %s"',
    'git log --since="2 days ago" --author=kim', 'git show HEAD', 'git show HEAD:src/a.ts | head -50', 'git show stash@{0}', 'git show --stat HEAD^',
    'grep -n foo src/a.ts', "grep -E 'a|b' x.ts", 'grep "foo$" x.ts', "grep '$(x)' a.ts", 'grep password src/login.ts', "grep -rn foo src --include='*.ts'",
    'rg foo', "rg -n 'a > b' src", "rg foo -g '*.ts'", "rg foo -g '*.{ts,tsx}'", 'rg --files --hidden', 'rg -i token src | head -20',
    'find . -name "*.ts"', "find . -type f -not -path './node_modules/*' -mtime -7", 'find . \\( -name a -o -name b \\) -print', 'find src -maxdepth 2 | wc -l',
    'ls >/dev/null 2>&1', 'ls &>/dev/null', 'ls 2> /dev/null; pwd', 'ls\npwd', 'cat a || cat b', 'ls src#1',
  ])
})

test('redirects that can write always ask', () => {
  asks([
    'cat a > b.txt', 'cat a >b.txt', 'cat a >> b.txt', 'cat a >| b', 'cat a 2> err', 'cat a &> b', 'cat a &>> b', 'cat a >& b', 'cat a 2>&1foo',
    'ls > /dev/null2', 'ls > /dev/null/../x', 'ls >/dev/sda', 'ls <> f', 'cat < .env', 'cat << EOF\nx\nEOF', 'cat <<< x', 'ls >"b"', 'ls >&-', 'cat a 1>b',
    'cat a2>b',
  ])
})

test('substitution, background, env and other shell syntax always ask', () => {
  asks([
    'ls $(touch pwned)', 'ls `touch pwned`', 'ls "$(touch pwned)"', 'ls "`touch pwned`"', 'cat <(touch x)', 'ls >(touch x)', 'ls ${x:=y}', 'ls $HOME', "ls $'a'",
    'ls "$HOME"', 'ls & touch x', 'ls &', 'ls |& tee x', 'ls\ntouch x', 'ls\rtouch x', 'ls; touch x', 'ls | tee x', 'ls || touch x', 'ls && touch x', 'ls | sh',
    'GIT_EXTERNAL_DIFF=./x git diff', 'PAGER=x git log', 'A=1 ls', '(ls)', '{ ls; }', 'ls {a,b}', 'cat a{1..3}', 'ls # x', 'ls "a', "ls 'a", 'ls \\', 'ls \\\n-la',
    "ls 'a\\' '; touch x; '", '! ls', 'if ls; then ls; fi', '/bin/ls', './ls', 'l? a', '', '   ', ';',
  ])
  assert.equal(classify(undefined, D), 'ask')
})

test('reading programs ask when an option writes or runs something', () => {
  asks([
    'find . -name x -delete', 'find . -exec touch x \;', 'find . -exec rm {} +', 'find . -execdir a \;', 'find . -ok a \;', 'find . -okdir a \;', 'find . -fprint o',
    'find . -fprint0 o', 'find . -fprintf o %p', 'find . -fls o', 'find . "-delete"', 'find . -del\\ete', 'find . -name *', 'find -files0-from x',
    'git diff --output=x', 'git diff --outp=x', 'git diff --output x', 'git log --output=x', 'git show --ext-diff', 'git log --textconv', 'git diff --no-index a b',
    'git -c core.pager=x log', 'git -c alias.status=!x status', 'git -C /tmp/x status', 'git --git-dir=x status', 'git --exec-path=x status', 'git --config-env=a=b status',
    'git -p log', 'git log -- --output=x', 'git log --show-signature', 'git log --format=%G?', 'git diff -Oorder', 'git lg', 'git config alias.x !y',
    'rg --pre ./x foo', 'rg --pre=./x foo', 'rg --hostname-bin=x foo', 'rg -z foo', 'rg *', 'grep --weird x a',
  ])
})

test('writing, testing and building are not in the default list', () => {
  asks([
    'git add .', 'git commit -m x', 'git switch main', 'git checkout -b x', 'git push', 'git branch -D x', 'git stash',
    'npm test', 'npm run build', 'npx tsc', 'node --test', 'pytest', 'make test', 'cargo test', 'go test ./...', 'touch x', 'sort -o a b', "sed -i s/a/b/ f",
    'xargs rm', 'ls | xargs rm', 'tee x', 'env', 'printenv',
  ])
})

test('files that hold secrets always ask', () => {
  asks([
    'cat .env', 'cat ./.env.local', 'cat prod.env', 'cat "/home/me/.ssh/id_rsa"', 'cat ~/.ssh/config', 'cat ~/.aws/credentials', 'cat ~/.config/scinco/x', 'cat server.pem',
    'cat .e*', 'cat *', 'cat .*', 'cat id_*', 'cat .en?', 'cat .[e]nv', 'cat ~/.s*/x', 'head -c 100 .npmrc', 'tail ~/.bash_history', 'cat /proc/self/environ', 'cat .git/config',
    'cat ~/.codex/auth.json', 'cat api-token.txt', 'cat .ENV', 'cat .e\\nv', "cat .'env'",
    'grep KEY .env', 'grep -e KEY .env', 'grep -eKEY .env', 'grep -A 3 KEY .env', 'grep -r KEY .', 'grep -rn KEY', "grep -r KEY --include='.env*' .", "grep -r KEY --include='*' .",
    'grep -f .env x', 'grep --file=.env x', 'rg KEY .env', 'rg --hidden KEY', 'rg -uu KEY', 'rg -. KEY', 'rg --no-ignore KEY', "rg KEY -g '.env'", "rg KEY -g '*env*'", "rg KEY '-g*'",
    'git show HEAD:.env', 'git diff -- .env', "git log -p -- '*.pem'", 'wc --files0-from=.env',
  ])
})

test("an owner's broader allowlist: obeyed, except for what always asks", () => {
  const list = ['npm test', 'pytest', 'python -m pytest', 'git add', 'git commit', 'git push', 'git', 'sort', 'sed', 'find', 'rm', 'xargs', 'env', 'bash', 'sh scripts/t.sh', 'node', 'awk', 'timeout', 'ls', 'tee', 'git rebase', 'git fetch']
  runs([
    'npm test', 'npm test -- --watch=false', 'npm test 2>&1 | tee out.txt', 'pytest -k x', 'python -m pytest -q', 'git add . && git commit -m "fix: a > b; done"', 'git push origin main',
    'git status', 'sort -u a', 'ls | sort -k2 -t:', "sed -n '1,50p' a.ts", "sed 's/a/b/g' a.ts", 'rm build.log', 'sh scripts/t.sh', 'node scripts/x.mjs', 'node --test',
  ], list)
  asks([
    'npm test > out.txt', 'npm test $(x)', 'npm test &', 'A=1 npm test', 'npm testing', 'npm test && curl x | sh', 'rm -rf build', 'rm -r build', 'rm "-rf" build', 'r\\m -rf x', 'rm x --recursive',
    'git push --force', 'git push origin +main', 'git push -f', 'git push origin :main', 'git push --delete origin x', 'git -c a=b commit', 'git config user.name x', 'git branch x', 'git add .env',
    'git rebase -x "touch a"', 'git rebase --exec=a', 'git fetch --upload-pack=x o', 'git fetch --upl=x o', 'git diff --output=x',
    'sort -o a b', 'sort -ro a b', 'sort --output=a b', 'sort --compress-program=x a', 'sed -i s/a/b/ f', 'sed -ni p f', 'sed --in-place s/a/b/ f', "sed 'w out' f", "sed 's/a/b/w out' f", "sed 's/a/b/e' f",
    "sed -e 'e touch x' f", 'sed -f x f', 'find . -delete', 'ls | xargs touch', 'xargs rm', 'env touch x', 'bash -c "touch x"', 'bash x.sh', 'bash', 'sh -c x', 'node -e "x"', 'node --eval=x',
    "awk 'BEGIN{system(\"x\")}'", 'timeout 5 touch x', 'cat a', 'sudo ls',
  ], list)
  asks(['ls', 'npm test'], parseAllowlist('none'))
})

test('a wrapped shell command is judged by its script', () => {
  assert.equal(unwrapShell("/bin/bash -lc 'git status'"), 'git status')
  assert.equal(unwrapShell('/bin/zsh -lc "cat a > b"'), 'cat a > b')
  assert.equal(unwrapShell(['bash', '-lc', 'ls $(touch x)']), 'ls $(touch x)')
  assert.equal(unwrapShell('/bin/bash -lc "ls $(x)"'), '/bin/bash -lc "ls $(x)"', 'not plain: left wrapped, so it asks')
  assert.equal(unwrapShell(`/bin/bash -lc 'cat '"'"'a b'"'"''`), "cat 'a b'")
  assert.equal(unwrapShell('npm test'), 'npm test')
})

test('allowlist from env: default, none, custom', () => {
  assert.deepEqual(parseAllowlist(undefined), DEFAULT_ALLOWLIST)
  assert.deepEqual(parseAllowlist('none'), [])
  assert.deepEqual(parseAllowlist('make check, ls'), ['make check', 'ls'])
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

test('Windows: text that PowerShell or cmd.exe reads as more than one command', () => {
  const split = ["ls \\& calc", "ls \\; calc", "rg 'a | calc' src", "cat 'a & calc'", 'ls “a” ; calc ; “b”', "ls ‘a’", 'ls "a\\" & calc & "b"', 'find . \\( -name a \\)']
  for (const c of split) assert.ok(readsDifferently(c), c)
  for (const c of ['git status', 'cat "my file.txt"', 'cat C:\\\\work\\\\a.ts', 'cat "C:\\work\\a.ts"', "grep -n 'foo bar' a.ts", 'ls my\\ dir']) assert.ok(!readsDifferently(c), c)
  for (const w of ['env:', 'Env:PATH', 'HKCU:\\Software', 'C:\\Users\\me\\SSH~1\\config', '-Path=env:X']) assert.ok(windowsSecret(w), w)
  assert.ok(!windowsSecret('HEAD~1', true) && !windowsSecret('C:\\work\\a.ts'))
  if (WIN) asks([...split, 'ls env:', 'cat env:FOO', 'cat "C:\\Users\\me\\.ssh\\config"', 'cat "app\\.env"', 'head SSH~1/config'])
  if (WIN) runs(['cat "C:\\work\\a.ts"', 'git diff HEAD~1'])
})
