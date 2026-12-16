// `scinco add-pc` on a hub: the line to paste on another PC, for each OS (docs/design/multi-pc.md).
import { networkInterfaces } from 'node:os'

export const SITE = 'https://scinco.dev'

/** The lines to paste, or null when `hub` is not a plain user@host: it ends up in a shell. No secret is in them. */
export function addPcLines(hub, name = '', sshPort = 22) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$/.test(hub)) return null
  // PowerShell also takes typographic quotes for quotes; cmd.exe replaces %NAME%.
  const label = name.replace(/['"\\`$%\r\n\u2018-\u201f]/g, '').trim().slice(0, 60)
  const rest = `${hub}${label ? ` '${label}'` : ''}${sshPort === 22 ? '' : ` --ssh-port ${sshPort}`}`
  return {
    posix: `curl -fsSL ${SITE}/add-pc.sh | bash -s -- ${rest}`,
    // The same line works in PowerShell 5.1 and 7, cmd.exe and Git Bash.
    windows: `powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm ${SITE}/add-pc.ps1))) ${rest}"`,
  }
}

/** How another PC may reach this one: the address this SSH login used, else Tailscale, else the local network. */
export function ownAddress(env = process.env, nets = networkInterfaces()) {
  const [, , at, port] = (env.SSH_CONNECTION ?? '').split(' ')
  if (at && !at.includes(':') && !at.startsWith('127.')) return { host: at, port: Number(port) || 22 }
  const ips = Object.entries(nets).filter(([n]) => !/^(docker|br-|veth|virbr)/.test(n))
    .flatMap(([, a]) => a ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
  const rank = (ip) => (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) ? 0 : /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(ip) ? 1 : 2)
  return { host: ips.sort((a, b) => rank(a) - rank(b))[0] ?? null, port: 22 }
}
