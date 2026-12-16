// Approval policy: "smart mode + allowlist". Only commands that are dangerous AND not on the
// owner's allowlist reach the glasses; everything else the bridge answers itself.
//
// The backend has already decided the command needs approval (hermes smart mode, Orca permission
// prompt). The bridge adds a second, owner-controlled filter so the glasses only buzz for things
// that matter.

export type PolicyVerdict = 'auto-approve' | 'ask'

/** Patterns that always go to the glasses, even when a prefix is allowlisted. */
const DANGEROUS: RegExp[] = [
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i,
  /\bgit\s+push\b.*(--force|-f\b)/,
  /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f)/,
  /\bsudo\b/,
  /\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/,
  /\b(systemctl|service)\s+(stop|restart|disable)\b/,
  /\bdocker\s+(rm|rmi|compose\s+down|system\s+prune)\b/,
  /\bchmod\s+(-R\s+)?777\b/,
  /\bmkfs\b|\bdd\s+if=/,
  />\s*\/(etc|usr|boot)\//,
  /\bDROP\s+(TABLE|DATABASE)\b/i,
]

export const DEFAULT_ALLOWLIST = [
  'git status', 'git diff', 'git log', 'git show', 'git add', 'git commit', 'git switch', 'git checkout -b',
  'ls', 'cat', 'head', 'tail', 'grep', 'rg', 'find', 'wc', 'pwd',
  'npm test', 'npm run test', 'npm run build', 'npm run lint', 'npx tsc', 'node --test',
  'pytest', 'python -m pytest', 'scripts/run_tests.sh', 'make test', 'cargo test', 'go test',
]

export function isDangerous(command: string): boolean {
  return DANGEROUS.some((re) => re.test(command))
}

export function classify(command: string | undefined, allowlist: readonly string[]): PolicyVerdict {
  if (!command) return 'ask'
  const cmd = command.trim()
  if (isDangerous(cmd)) return 'ask'
  // Chained commands are only auto-approved when every link is allowlisted.
  const links = cmd.split(/\s*(?:&&|\|\||;|\|)\s*/).filter(Boolean)
  const allowed = links.every((link) => allowlist.some((p) => link === p || link.startsWith(p + ' ')))
  return allowed ? 'auto-approve' : 'ask'
}

export function parseAllowlist(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [...DEFAULT_ALLOWLIST]
  if (raw.trim() === 'none') return []
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
}
