// Approval policy: which commands the bridge answers itself, and which reach the glasses.
//
// The backend has already decided that the command needs approval (hermes smart mode, Orca or agent
// permission prompt). The bridge answers "once" only for a command that is certainly read-only, or
// that the owner listed in BRIDGE_ALLOWLIST. Whatever it cannot read with certainty is asked.
//
// Always asked, also when BRIDGE_ALLOWLIST has a matching prefix:
//   - shell text that is more than plain commands joined by && || ; | or a newline: $, backticks,
//     <( ), ( ), { , }, here-documents, &, comments, NAME=value in front of a command, and every
//     redirect except to /dev/null or between stdout and stderr (2>&1);
//   - DANGEROUS below (rm -rf, force push, sudo, ...);
//   - files that usually hold secrets (.env, keys, ~/.ssh, credentials, ...);
//   - ls cat head tail grep rg find wc pwd sort sed and git status/diff/log/show with an option that
//     is not known to only read (find -delete, sort -o, sed -i, git --output, rg --pre, ...);
//   - programs that run another command or inline code (xargs, env, timeout, bash -c, awk, node -e);
//     `bash` and other shells count only when the entry names the script (`bash scripts/test.sh`);
//   - git with options before the subcommand (-c, -C, ...), with options that name a program or an
//     output file, and the subcommands that run commands or change config. A bare `git` entry covers
//     only the reading subcommands.
// Anything else the owner lists is trusted as listed: `npm test` runs whatever the project defines.

// On Windows the command may be read by PowerShell or cmd.exe instead of a POSIX shell, and the bridge
// is not told which. Text those read differently is asked too (readsDifferently), \ separates folders in
// secret paths, and PowerShell's drives (env:) count as secrets.

export type PolicyVerdict = 'auto-approve' | 'ask'

/** Patterns that always go to the glasses, even when a prefix is allowlisted. */
const DANGEROUS: RegExp[] = [
  /\brm\s+(\S+\s+)*(-[a-z]*[rf]|--(r|f|no-p))/i,
  /\bgit\s+push\b.*\s(--(force|delete|mirror|prune)|-[a-z]*[fd]|[+:]\S)/,
  /\bgit\s+(reset\s+.*--h|clean\s+.*-([a-z]*f|-f))/,
  /\bsudo\b/,
  /\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/,
  /\b(systemctl|service)\s+(stop|restart|disable)\b/,
  /\bdocker\s+(rm|rmi|compose\s+down|system\s+prune)\b/,
  /\bchmod\s+(-R\s+)?777\b/,
  /\bmkfs\b|\bdd\s+if=/,
  />\s*\/(etc|usr|boot)\//,
  /\bDROP\s+(TABLE|DATABASE)\b/i,
]

/** Only commands that read. Tests, builds and git add / commit run project code or write: asked. */
export const DEFAULT_ALLOWLIST = [
  'git status', 'git diff', 'git log', 'git show',
  'ls', 'cat', 'head', 'tail', 'grep', 'rg', 'find', 'wc', 'pwd',
]

const WIN = process.platform === 'win32'

/**
 * Text that is one command here but may be two in PowerShell or cmd.exe: \ escapes nothing there, ' is
 * no quote in cmd.exe, and PowerShell takes typographic quotes for real ones.
 */
export function readsDifferently(src: string): boolean {
  if (/[\u2018-\u201f]/.test(src)) return true
  if (/\\[^\w\\./~ *?-]/.test(src)) return true
  return [...src.matchAll(/'([^']*)'/g)].some((m) => /[&|<>"\n]/.test(m[1]))
}

/** Windows spellings of a secret path: PowerShell drives and short names (SSH~1; for git, HEAD~1 is a commit). */
export const windowsSecret = (word: string, git = false) =>
  /(^|[=,])(env|variable|function|hk(lm|cu)|cert|wsman|registry|microsoft\.[\w.]+):/i.test(word) || (git ? /~\d+[\\/]/ : /~\d/).test(word)

export function isDangerous(command: string): boolean {
  return DANGEROUS.some((re) => re.test(command))
}

// --- Shell text -> words -------------------------------------------------------------------------

interface Word {
  text: string
  /** Has an unquoted * ? [ : the shell replaces it with file names. */
  glob: boolean
  /** ... and starts with it, so a file name could become an option. */
  globFirst: boolean
}

/** The plain commands in `src` (split at && || ; | newline), or null when it is anything more. */
function parse(src: string): Word[][] | null {
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(src)) return null
  const links: Word[][] = []
  let link: Word[] = []
  let w: Word | null = null
  const word = () => (w ??= { text: '', glob: false, globFirst: false })
  const endWord = () => {
    if (w) link.push(w)
    w = null
  }
  const endLink = () => {
    endWord()
    if (link.length) links.push(link)
    link = []
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    const rest = src.slice(i)
    if (c === ' ' || c === '\t') endWord()
    else if (c === '\n' || c === ';') endLink()
    else if (c === "'") {
      const end = src.indexOf("'", i + 1)
      // A backslash before the closing quote means something else in fish.
      if (end < 0 || src[end - 1] === '\\') return null
      word().text += src.slice(i + 1, end)
      i = end
    } else if (c === '"') {
      word()
      for (i++; ; i++) {
        const d = src[i]
        if (d === undefined || d === '`') return null
        if (d === '"') break
        if (d === '$' && !/[" |)]/.test(src[i + 1] ?? 'x')) return null
        if (d === '\\') {
          const e = src[i + 1]
          if (e === undefined || e === '\n') return null
          word().text += /["\\$`]/.test(e) ? e : d + e
          i++
        } else word().text += d
      }
    } else if (c === '\\') {
      const e = src[++i]
      if (e === undefined || e === '\n') return null
      word().text += e
    } else if (c === '|') {
      if (src[i + 1] === '&') return null
      if (src[i + 1] === '|') i++
      endLink()
    } else if (c === '&' || c === '>' || /^\d+[<>]/.test(rest)) {
      if (c === '&' && src[i + 1] === '&') {
        endLink()
        i++
        continue
      }
      // Harmless redirects only: >/dev/null, 2>>/dev/null, &>/dev/null, 2>&1, >&2. The number must be
      // a word of its own (`a2>&1` has none).
      const m = /^(?:(?:\d|&)?>>?[ \t]*\/dev\/null|\d?>&[12])(?=$|[\s;|&])/.exec(rest)
      if (!m) return null
      if (c !== '>' && w) return null
      endWord()
      i += m[0].length - 1
    } else if ('$`<(){}#'.includes(c)) {
      // stash@{0}, HEAD@{1.day} and find's {} are literal; {a,b} and {1..3} are not. # inside a word is.
      const brace = c === '{' ? /^\{[\w.-]*\}/.exec(rest)?.[0] : undefined
      if (brace && !brace.includes('..')) {
        word().text += brace
        i += brace.length - 1
      } else if (c === '#' && w) word().text += c
      else return null
    } else {
      const started: boolean = w !== null
      const x = word()
      if (c === '*' || c === '?' || c === '[') {
        x.glob = true
        if (!started) x.globFirst = true
      }
      x.text += c
    }
  }
  endLink()
  return links.length ? links : null
}

/** `bash -lc '<script>'` as the script itself, for agents that report the wrapped command. */
export function unwrapShell(command: string | readonly string[]): string {
  const argv = typeof command === 'string' ? parse(command) : null
  const words = typeof command === 'string' ? (argv?.length === 1 ? argv[0].map((x) => x.text) : []) : command
  if (words.length === 3 && /^(\/(usr\/)?bin\/)?(ba|z|da)?sh$/.test(words[0]) && /^-l?c$/.test(words[1])) return words[2]
  return typeof command === 'string' ? command : command.join(' ')
}

// --- Secrets -------------------------------------------------------------------------------------

const SECRET_DIR = /^(\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.gcloud|\.config|\.password-store|\.?secrets?)$/
const SECRET_FILE = new RegExp([
  '^\\.env(rc)?$', '^\\.env[._-](?!(example|sample|template|dist|defaults)$)', '\\.env$',
  '^[._]netrc$', '^\\.(npmrc|pypirc|pgpass|git-credentials|htpasswd|my\\.cnf)$', '^(g?shadow|sudoers|auth\\.json)$',
  '^id_(rsa|dsa|ecdsa|ed25519)[^.]*$', '\\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|gpg|asc|tfstate|tfvars)$', '_history$',
  '^(secrets?|credentials?|passwords?)(\\.[a-z]+)?$',
].join('|'))
const SECRET_WORD = /(^|[._-])(secrets?|credentials?|passwords?|passwd|tokens?|api[_-]?keys?|private[_-]?keys?)([._-]|$)/
const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|rb|php|c|h|cc|cpp|cs|swift|css|scss|html|mdx?|vue|svelte|sh)$/
/** Names a wildcard must not be able to reach. */
const SECRET_SAMPLES = [
  '.env', '.env.local', 'prod.env', 'id_rsa', 'id_ed25519', 'server.pem', 'server.key', 'credentials', 'credentials.json', 'secrets',
  'secrets.yaml', 'auth.json', 'token', '.npmrc', '.netrc', '.git-credentials', '.bash_history', '.ssh', '.aws', '.config',
]

const secretName = (n: string) => SECRET_DIR.test(n) || SECRET_FILE.test(n) || (SECRET_WORD.test(n) && !SOURCE_FILE.test(n))

function globReachesSecret(part: string, dotfiles: boolean): boolean {
  let re = ''
  for (const c of part) re += c === '*' ? '.*' : c === '?' || c === '[' || c === ']' ? '.*' : c === '{' ? '(' : c === '}' ? ')' : c === ',' ? '|' : c.replace(/[\\^$.+()|]/g, '\\$&')
  try {
    const r = new RegExp(`^${re}$`)
    return SECRET_SAMPLES.some((s) => r.test(s) && (dotfiles || part[0] === '.' || s[0] !== '.'))
  } catch {
    return true
  }
}

/** True when a word may name a secret file. `toolGlobs`: the program itself expands wildcards. */
function namesSecret(word: Word, toolGlobs = false): boolean {
  const t = word.text.toLowerCase()
  // --file=x, -fx, HEAD:x and !x carry a name too.
  const names = new Set([t, t.replace(/^!/, ''), ...t.split(/[=:]/).map((x) => x.replace(/^!/, ''))])
  if (/^-[^-]/.test(t)) names.add(t.slice(2).replace(/^!/, ''))
  for (const n of names) {
    if (/^\/+(dev|proc)\//.test(n) && n !== '/dev/null') return true
    const parts = n.split(WIN ? /[\\/]/ : '/').filter(Boolean)
    if (parts.some(secretName)) return true
    if (parts.at(-1) === 'config' && parts.at(-2) === '.git') return true
    if ((word.glob || toolGlobs) && parts.some((p) => /[*?[]/.test(p) && globReachesSecret(p, toolGlobs))) return true
  }
  return false
}

// --- Commands that only read, with the options known to keep it that way -------------------------

const longOpts = (names: string) => new RegExp(`^--(${names.trim().split(/\s+/).join('|')})(=.*)?$`, 's')

const GREP_LONG = longOpts(`regexp file ignore-case no-ignore-case word-regexp line-regexp line-number files-with-matches files-without-match
  count only-matching no-filename with-filename invert-match context after-context before-context max-count color colour extended-regexp
  fixed-strings perl-regexp basic-regexp quiet silent no-messages null text binary-files recursive dereference-recursive include exclude
  exclude-dir line-buffered byte-offset help version`)
const RG_LONG = longOpts(`regexp file ignore-case smart-case case-sensitive word-regexp line-regexp line-number no-line-number files
  files-with-matches files-without-match count count-matches only-matching no-filename with-filename heading no-heading invert-match context
  after-context before-context max-count max-columns max-columns-preview max-depth max-filesize color colors fixed-strings pcre2 multiline
  multiline-dotall glob iglob type type-not type-list sort sortr json stats trim vimgrep column no-column quiet null replace text
  no-messages byte-offset no-config threads help version`)
const FIND_OPT = new RegExp(`^-(${`name iname path ipath wholename iwholename regex iregex regextype type xtype maxdepth mindepth mtime mmin atime
  amin ctime cmin newer newer[aBcm][aBcmt] size empty user group uid gid nouser nogroup perm links inum samefile readable writable executable
  print print0 printf ls prune quit not a and o or true false follow mount xdev depth daystart noleaf fstype lname ilname L H P E
  [0-9]+[a-zA-Z]?`.split(/\s+/).join('|')})$`)
const GIT_STATUS = new RegExp(`^-([sbvz]+|u(no|normal|all)?)$|${longOpts(`short branch porcelain long verbose untracked-files ignored show-stash
  ahead-behind no-ahead-behind column no-column renames no-renames find-renames ignore-submodules null`).source}`)
const GIT_DIFF = new RegExp(`^-([puswbaqRWzcmD]+|[UMCBSGl].*)$|${longOpts(`stat stat-width stat-count shortstat numstat dirstat summary name-only
  name-status cached staged color no-color color-words color-moved word-diff word-diff-regex patch no-patch unified ignore-all-space
  ignore-space-change ignore-space-at-eol ignore-blank-lines ignore-cr-at-eol ignore-submodules find-renames find-copies
  find-copies-harder diff-filter pickaxe-all pickaxe-regex raw minimal patience histogram diff-algorithm abbrev no-abbrev full-index binary
  check exit-code quiet relative no-relative text no-ext-diff no-textconv no-prefix src-prefix dst-prefix inter-hunk-context
  function-context merge-base submodule no-renames compact-summary patch-with-stat patch-with-raw cc diff-merges`).source}`, 's')
const GIT_LOG = new RegExp(`^-([0-9]+|n[0-9]*|[iEFPg]|L.*)$|${longOpts(`oneline graph all branches tags remotes decorate no-decorate decorate-refs
  decorate-refs-exclude pretty format max-count skip since until after before author committer grep regexp-ignore-case extended-regexp
  fixed-strings perl-regexp invert-grep all-match merges no-merges min-parents max-parents first-parent reverse follow date relative-date
  topo-order date-order author-date-order left-right left-only right-only cherry cherry-pick cherry-mark boundary ancestry-path
  simplify-by-decoration simplify-merges full-history no-walk notes no-notes parents children source mailmap no-mailmap use-mailmap
  walk-reflogs reflog abbrev-commit no-abbrev-commit not exclude root`).source}`, 's')

const isOpt = (w: Word) => w.text.startsWith('-') && w.text !== '-' && w.text !== '--'
/** Every option is in `known`. Words after `--` count too: an option could have taken the `--`. */
const onlyOpts = (args: Word[], ...known: RegExp[]) => args.filter(isOpt).every((o) => known.some((re) => re.test(o.text)))
const noGlobOptions = (args: Word[]) => !args.some((a) => a.globFirst)

/** grep / rg: the words that may be files, i.e. all but the search pattern. */
function searchFiles(args: Word[]): Word[] {
  const patternInOption = args.some((a) => /^-[^-]*[ef]|^--(regexp|file)/.test(a.text))
  const first = patternInOption ? -1 : args.findIndex((a) => !isOpt(a) && a.text !== '--')
  return args.filter((_, i) => i !== first)
}

/** Returns whether the command only reads, or undefined when it is not one of these programs. */
function readsOnly(words: Word[]): boolean | undefined {
  const args = words.slice(1)
  const noSecrets = (list = args, toolGlobs = false) => !list.some((a) => namesSecret(a, toolGlobs))
  switch (words[0].text) {
    case 'pwd':
    case 'ls':
      return true // names only, no option writes
    case 'wc':
      return !args.some((a) => /^--f/.test(a.text) || /^\/(dev|proc)\//.test(a.text)) // --files0-from prints the file in its errors
    case 'cat':
    case 'head':
    case 'tail':
      return noSecrets()
    case 'find':
      return noGlobOptions(args) && onlyOpts(args, FIND_OPT)
    case 'grep': {
      if (!onlyOpts(args, /^-[A-Za-z0-9]/, GREP_LONG)) return false
      const files = searchFiles(args)
      // A folder search also prints matches from .env and key files, unless --include says which files.
      const folder = args.some((a) => /^-[^-]*[rRd]|^--(recursive|dereference)/.test(a.text))
      const include = args.filter((a) => a.text.startsWith('--include='))
      if (folder && !include.length) return false
      return noSecrets(files) && noSecrets(include, true)
    }
    case 'rg': {
      // rg skips hidden and ignored files by itself; -u, -., --hidden and --no-ignore turn that off.
      const listing = args.some((a) => a.text === '--files')
      if (!noGlobOptions(args) || !onlyOpts(args, /^-[A-Za-tv-y0-9][^uz.]*$/, RG_LONG, ...(listing ? [/^--hidden$/] : []))) return false
      return listing || noSecrets(searchFiles(args), true)
    }
    case 'git': {
      const sub = words[1]?.text
      const rest = words.slice(2)
      if (!['status', 'diff', 'log', 'show'].includes(sub)) return undefined
      if (!noGlobOptions(rest) || !noSecrets(rest, true)) return false
      if (rest.some((a) => a.text.includes('%G'))) return false // runs the signature checker
      if (sub === 'status') return onlyOpts(rest, GIT_STATUS)
      return onlyOpts(rest, GIT_DIFF, ...(sub === 'diff' ? [] : [GIT_LOG]))
    }
    // Not in the default list; here so that an owner's `sort` or `sed` entry does not cover writing.
    case 'sort':
      return noGlobOptions(args) && noSecrets() && onlyOpts(args, /^-[bdfghiMnRrVcCmsuz]+([kt].*)?$/, /^-[kt]/, longOpts('reverse numeric-sort unique key field-separator ignore-case human-numeric-sort version-sort stable check'))
    case 'sed': {
      const script = args.find((a) => !isOpt(a))?.text ?? ''
      const addr = '(\\d+|\\$|/[^/\\\\]*/)'
      const prints = new RegExp(`^${addr}?(,(\\d+|\\$|\\+\\d+|/[^/\\\\]*/))?[pdq]$`)
      const replaces = /^s([/|#,])((?!\1)[^\\\n]|\\[^\n])*\1((?!\1)[^\\\n]|\\[^\n])*\1[gpIi0-9]*$/
      return noGlobOptions(args) && noSecrets(args.filter((a) => a.text !== script)) && onlyOpts(args, /^-[nEr]+$/) && (prints.test(script) || replaces.test(script))
    }
  }
  return undefined
}

// --- Commands the owner listed -------------------------------------------------------------------

/** Run another command given as arguments (or a script with system()). */
const RUNNERS = /^(xargs|env|sudo|doas|su|command|builtin|exec|eval|source|\.|nohup|nice|ionice|time|timeout|watch|parallel|setsid|stdbuf|strace|ltrace|ssh|script|chroot|unshare|flock|[gmn]?awk|busybox)$/
const SHELLS = /^((ba|z|da|k|c|tc|fi)?sh|pwsh)$/
const INLINE_CODE: Array<[RegExp, RegExp]> = [
  [/^python[\d.]*$/, /^-[A-Za-z]*c/],
  [/^(node|bun|deno)$/, /^(-[A-Za-z]*[epr]|--(eval|print|require|import|loader|experimental-loader))/],
  [/^(perl|ruby|php)$/, /^-[A-Za-z]*[eEr]/],
]
const GIT_RUNS = /^(config|submodule|bisect|filter-branch|difftool|mergetool|hook|credential.*)$/
/** Git accepts shortened long options, so `--outp` counts as `--output`. */
const GIT_RISKY = ['output', 'output-directory', 'ext-diff', 'exec', 'upload-pack', 'receive-pack', 'open-files-in-pager', 'template', 'extcmd', 'config', 'strategy']

function trustedAsListed(words: Word[], entryLength: number): boolean {
  const name = words[0].text.split('/').at(-1)!
  const args = words.slice(1)
  if (RUNNERS.test(name) || args.some((a) => namesSecret(a))) return false
  if (SHELLS.test(name)) return entryLength >= 2 && !args[0].text.startsWith('-')
  for (const [program, flag] of INLINE_CODE) if (program.test(name) && args.some((a) => flag.test(a.text))) return false
  if (name === 'git') {
    if (entryLength < 2 || args[0].text.startsWith('-') || GIT_RUNS.test(args[0].text)) return false
    return !args.some((a) => {
      const long = /^--([a-z-]+)/.exec(a.text)?.[1]
      return long ? GIT_RISKY.some((r) => r.startsWith(long)) : /^-[xO]/.test(a.text)
    })
  }
  return true
}

function linkAllowed(words: Word[], entries: string[][]): boolean {
  // --no-pager changes nothing; every other option before the git subcommand can run something.
  if (words[0].text === 'git' && words[1]?.text === '--no-pager') words = [words[0], ...words.slice(2)]
  if (words[0].glob) return false
  if (WIN && words.some((w) => windowsSecret(w.text, words[0].text === 'git'))) return false
  const matched = entries.filter((e) => e.length <= words.length && e.every((p, i) => words[i].text === p))
  if (!matched.length) return false
  return readsOnly(words) ?? trustedAsListed(words, Math.max(...matched.map((e) => e.length)))
}

export function classify(command: string | undefined, allowlist: readonly string[]): PolicyVerdict {
  if (!command || isDangerous(command)) return 'ask'
  if (WIN && readsDifferently(command)) return 'ask'
  const links = parse(command)
  if (!links) return 'ask'
  // Again without the quotes and backslashes: r\m "-rf" is rm -rf.
  if (links.some((l) => isDangerous(l.map((w) => w.text).join(' ')))) return 'ask'
  const entries = allowlist.map((p) => p.split(/\s+/).filter(Boolean)).filter((e) => e.length)
  // Chained commands are only auto-approved when every link is allowed.
  return links.every((l) => linkAllowed(l, entries)) ? 'auto-approve' : 'ask'
}

export function parseAllowlist(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [...DEFAULT_ALLOWLIST]
  if (raw.trim() === 'none') return []
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
}
