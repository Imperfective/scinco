// Entry point. All configuration is env (the bridge is a standalone dev service, not hermes).
//
//   BRIDGE_TOKEN       required. Bearer token the plugin sends.
//   BRIDGE_HOST/PORT   default 127.0.0.1:8787. Loopback only.
//   BRIDGE_SOCKET      listen on this unix socket instead (mode 660), for a reverse proxy in a container
//   BRIDGE_STATIC_DIR  serve the built plugin (plugin/dist) on non-API GETs, for sideloading
//   BRIDGE_STT_PYTHON  python with faster-whisper for voice replies (BRIDGE_STT_MODEL, default small;
//                      BRIDGE_STT_MODEL_DIR model cache). Unset = no voice.
//   BRIDGE_DOWNLOAD_DIR  token-free one-off downloads at /dl/<path> (e.g. a packed .ehpk)
//   BRIDGE_ADAPTER     fake | orca | hermes | claude-code | codex (default fake) | demo (deploy/demo/: made-up
//                      English content for store reviewers, with DEMO_CODE and DEMO_UNTIL; src/demo.ts)
//   AGENT_CWD          claude-code / codex: the default bot's project folder (default: cwd); other bots
//                      get a folder under AGENT_BOTS_DIR (default ~/scinco-bots/<id>)
//   AGENT_MODEL / AGENT_EFFORT  claude-code / codex: initial model and effort
//   CLAUDE_BIN / CLAUDE_PERMISSION_MODE (default acceptEdits)   CODEX_BIN / CODEX_APPROVAL_POLICY
//                      (default untrusted) / CODEX_SANDBOX (default workspace-write)
//   BRIDGE_ALLOWLIST   comma list of command prefixes auto-approved instead of the read-only default (what still
//                      always asks: src/policy.ts); "none" to ask for everything
//   BRIDGE_APPROVAL_TIMEOUT_S  deny unanswered approvals after N seconds (default 600, 0 = never)
//   BRIDGE_WORKDIR     optional git dir; summary reads changed files + diff lines from it
//   FAKE_STEP_MS       fake adapter pacing
//   FAKE_WORKERS=0     fake adapter: no demo worker sessions (empty list)
//   ORCA_TARGET        bot:<name> | session:<orca_session_id> | home:<dir>   ORCA_BIN (default orca)
//   ORCA_SESSION_FILE  home: remembers its chat session here   ORCA_AGENT (default claude)
//   ORCA_WATCH_S       poll the chat for messages outside turns (worker reports) every N s (0 = off)
//   HERMES_URL         default http://127.0.0.1:8642   HERMES_API_KEY   HERMES_SESSION_ID
//   BRIDGE_STATE_DIR   bots.json and the other bots' turns/sessions (default: next to BRIDGE_STATE_FILE,
//                      else ~/.config/orca-glass)
//   ORCA_BOTS_DIR      where "+ 새 봇" makes home folders (default: <Glass home>/../bots)
//   GLASS_PURPOSE      the default bot's one-line purpose on the bot list
//   GLASS_COORDINATOR_NAMES  names for coordinators elsewhere on the bot list (0.7.2), e.g.
//                      "홍길동의 MacBook Pro=Even2 (Mac)" (several: separated by ;). Unnamed: the machine name
//   FAKE_OTHERS=0      fake adapter: no demo groups of other sessions
//   BOT_NAME           the default bot's name (default Glass)   BOT_RULES_TEMPLATE  rules template file
//                      for new bots ({{BOT_NAME}} ...; public edition) instead of copying Glass's CLAUDE.md
//   BRIDGE_LANG        ko | en: what the bridge writes into bots' chats (default ko)
//   OWNER_NAME         optional, the owner's name in new bots' rules (private edition)
//   Public edition (BRIDGE_PUBLIC=1):
//   (Windows: BRIDGE_SOCKET and BRIDGE_ADMIN_SOCKET are named pipes, \\.\pipe\<name>.)
//   BRIDGE_ADMIN_SOCKET  unix socket (0600) for the PC's own terminal (`orca-glass pair`); the only
//                      place the master token works. The TCP port (what the tunnel reaches) is never local.
//   TUNNEL_METRICS / TUNNEL_LOG  cloudflared metrics address / log (finds the quick-tunnel URL)
//   BRIDGE_PUBLIC_URL  a fixed URL instead (own named tunnel, LAN)
//   BRIDGE_SHARED_ORCA=1  this Orca also runs another Scinco bridge (e.g. a test install next to the
//                      owner's): the default bot owns only Runs tagged [bot:<BOT_RUN_TAG>] (default scinco-main),
//                      new bots' ids start with "sc", and no "other sessions" groups are listed
//   RELAY_URL          relay origin the plugin talks to (registered with this bridge's id + secret)
//   BRIDGE_NOTIFY=0    no glasses notifications and no Widget (default: on when there is a relay)
//   BRIDGE_TRASH_DIR   where "봇 삭제" moves a bot's folder for 7 days (default ~/.local/share/orca-glass/trash)
//   (devices.json in the state dir: paired devices, their tokens hashed)
//   BRIDGE_PC_LIMITS_DIR  where paired PCs' limit reports arrive (default ~/.config/scinco/pc-limits, where
//                      add-pc's job writes them over SSH)
//   BRIDGE_CONTINUITY=1  Continuity (docs/design/continuity.md): after `scinco memory connect` (config in
//                      <state dir>/continuity), sync bots and sessions to the user's encrypted memory repo, and
//                      send restored bots their first message once after `scinco restore`. Off by default.
//   SCINCO_GITHUB_CLIENT_ID  the GitHub App used for the memory repo (device-flow user token)

import { FakeAdapter } from './adapters/fake.ts'
import { EditorHub } from './integrations/editors.ts'
import { integrationAdapter, integrationBackend, isIntegration, withAgentBots } from './integrations/index.ts'
import { AgentHub } from './integrations/hub.ts'
import { HermesAdapter } from './adapters/hermes.ts'
import { OrcaAdapter, OrcaDirectory, cliRunner } from './adapters/orca.ts'
import { BotRegistry, type BotBackend, type BotSpec } from './bots.ts'
import { orcaBotBackend } from './orca-bots.ts'
import { OtherSessions, fakeGroups, orcaGroups, parseCoordinatorNames } from './others.ts'
import { itemsOn, type OwnerItems } from './items.ts'
import { Mailbox, PcHub, continuityPcs, orcaPcs } from './pcs.ts'
import { fakePcs } from './fake-pcs.ts'
import { DemoAdapter, DemoPairing, demoPcs } from './demo.ts'
import { homedir, hostname } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { gitFacts } from './gitfacts.ts'
import { isPipe } from './platform.ts'
import { parseAllowlist } from './policy.ts'
import { chmodSync, existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { createBridgeServer } from './server.ts'
import { Devices } from './devices.ts'
import { purgeTrash } from './trash.ts'
import { TurnManager } from './turns.ts'
import { ownLimit, UsageReader } from './usage.ts'
import { PcLimits } from './pc-limits.ts'
import type { Adapter } from './types.ts'
import { VoiceManager, WhisperWorker } from './voice.ts'
import { Tunnel } from './tunnel.ts'
import { Notifier } from './notify.ts'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AdminFlag } from './guard.ts'
import { fileURLToPath } from 'node:url'

const env = process.env

function need(name: string): string {
  const v = env[name]
  if (!v) {
    console.error(`${name} is required`)
    process.exit(2)
  }
  return v
}

const token = need('BRIDGE_TOKEN')
const kind = env.BRIDGE_ADAPTER ?? 'fake'
const demo = kind === 'demo'
if (!['fake', 'orca', 'hermes', 'demo'].includes(kind) && !isIntegration(kind)) {
  console.error('BRIDGE_ADAPTER must be one of fake, orca, hermes, claude-code, codex, demo')
  process.exit(2)
}
const workdir = env.BRIDGE_WORKDIR
// Glass keeps its files (turns.json, dismissed.json, glass-session); other bots get <name>-<id>.json.
const stateDir = env.BRIDGE_STATE_DIR ?? (env.BRIDGE_STATE_FILE ? dirname(env.BRIDGE_STATE_FILE) : join(homedir(), '.config', 'orca-glass'))
mkdirSync(stateDir, { recursive: true, mode: 0o700 })
const glassHome = /^home:(.+)$/.exec(env.ORCA_TARGET ?? '')?.[1]
const run = cliRunner(env.ORCA_BIN ?? 'orca')
// One Orca directory for every bot: agents / workers / Runs are read once, not once per bot.
const directory = new OrcaDirectory(run)
let registry: BotRegistry
const shared = env.BRIDGE_SHARED_ORCA === '1'
const runTag = env.BOT_RUN_TAG || 'scinco-main'

// "+ 새 세션" with agents and the folder picker (integrations/hub.ts). AGENT_ROOTS: folders the
// glasses may browse (default: home). BRIDGE_AGENTS=0 turns it off.
const agents = env.BRIDGE_AGENTS !== '0' && !demo // the demo runs no agent and shows no folder
  ? new AgentHub({ recentFile: join(stateDir, 'recent-folders.json'), roots: env.AGENT_ROOTS?.split(delimiter).filter(Boolean), allowlist: parseAllowlist(env.BRIDGE_ALLOWLIST) })
  : undefined

function adapterFor(bot: BotSpec): Adapter {
  const inner = baseAdapterFor(bot)
  return agents ? agents.wrap(bot.id, inner) : inner
}

function baseAdapterFor(bot: BotSpec): Adapter {
  // A bot made with an agent runs on it, whatever the bridge's backend.
  if (demo) return new DemoAdapter({ stepMs: Number(env.FAKE_STEP_MS ?? 700), workers: !!bot.isDefault, botName: bot.name })
  if (bot.provider && isIntegration(bot.provider)) return integrationAdapter(bot.provider, bot, env, join(stateDir, `session-${bot.id}`))
  if (kind === 'fake') {
    return new FakeAdapter({ stepMs: Number(env.FAKE_STEP_MS ?? 600), workers: !!bot.isDefault && env.FAKE_WORKERS !== '0', botName: bot.name })
  }
  if (isIntegration(kind)) return integrationAdapter(kind, bot, env, join(stateDir, `session-${bot.id}`))
  if (kind === 'hermes') {
    return new HermesAdapter({ baseUrl: env.HERMES_URL ?? 'http://127.0.0.1:8642', apiKey: need('HERMES_API_KEY'), sessionId: env.HERMES_SESSION_ID })
  }
  return new OrcaAdapter({
    target: bot.isDefault ? need('ORCA_TARGET') : `home:${bot.home}`,
    run,
    directory,
    sessionFile: bot.isDefault ? env.ORCA_SESSION_FILE : join(stateDir, `session-${bot.id}`),
    agent: env.ORCA_AGENT,
    watchMs: Number(env.ORCA_WATCH_S ?? 15) * 1000,
    owner: shared
      ? { bot: bot.isDefault ? runTag : bot.id, isDefault: false, known: () => registry.known() }
      : { bot: bot.id, isDefault: !!bot.isDefault, known: () => registry.known() },
  })
}

const publicEdition = env.BRIDGE_PUBLIC === '1'
const template = env.BOT_RULES_TEMPLATE ? readFileSync(env.BOT_RULES_TEMPLATE, 'utf8') : undefined
const baseBackend: BotBackend = kind === 'orca'
  ? orcaBotBackend({ botsDir: env.ORCA_BOTS_DIR ?? (glassHome ? join(dirname(glassHome), 'bots') : join(homedir(), 'orca-glass-bots')), glassHome, run, template })
  : isIntegration(kind)
    ? integrationBackend(kind, env)
    : kind === 'fake'
    ? { name: 'fake', prepare: async (b) => b, firstMessage: (b) => `새 봇 ${b.name} 시작: ${b.purpose}` }
    : demo
    ? { name: 'demo', prepare: async (b) => b, firstMessage: (b) => `New bot ${b.name}: ${b.purpose}` }
    : { name: kind }
const backend: BotBackend = agents ? withAgentBots(baseBackend, env) : baseBackend

const trashDir = env.BRIDGE_TRASH_DIR ?? join(homedir(), '.local', 'share', 'orca-glass', 'trash')
const purge = () => {
  try {
    const gone = purgeTrash(trashDir)
    if (gone.length) console.log(`trash: removed ${gone.join(', ')} (older than 7 days)`)
  } catch (err) {
    console.warn(`trash purge failed: ${err}`)
  }
}
purge()
setInterval(purge, 6 * 3600_000).unref()

// 0.7.2: workers no bot on the list started (a coordinator elsewhere, e.g. the owner's Mac-side bot)
// as group cards. Fake backend: demo groups unless FAKE_OTHERS=0 (or FAKE_WORKERS=0).
// The other PCs (docs/design/multi-pc.md). Never on a shared Orca: what it is paired with belongs to
// more than one person. BRIDGE_PCS=0 turns it off.
const herePcName = () => env.BRIDGE_PC_NAME || (continuityName ??= pcNameFromConfig()) || hostname().replace(/\.local$/, '')
let continuityName: string | undefined
function pcNameFromConfig(): string {
  try {
    return String(JSON.parse(readFileSync(join(stateDir, 'continuity', 'config.json'), 'utf8')).pcName ?? '')
  } catch {
    return ''
  }
}
const pcManager = (ref: string, name: string, adapter: Adapter, items?: OwnerItems) => new TurnManager({
  adapter, botName: name, items,
  allowlist: parseAllowlist(env.BRIDGE_ALLOWLIST),
  approvalTimeoutMs: Number(env.BRIDGE_APPROVAL_TIMEOUT_S ?? 600) * 1000,
  stateFile: join(stateDir, `turns-${ref}.json`),
  dismissedFile: join(stateDir, `dismissed-${ref}.json`),
})
// What the paired PCs send of their limits (add-pc's job writes here over SSH: scripts/add-pc.*), and the owner's switch
// for each. Reports of a PC switched off are cleared every half minute.
const pcLimits = !shared && env.BRIDGE_PCS !== '0' && kind === 'orca' ? new PcLimits(env.BRIDGE_PC_LIMITS_DIR || join(homedir(), '.config', 'scinco', 'pc-limits')) : undefined
if (pcLimits) setInterval(() => pcLimits.sweep(), 30_000).unref()
const pcs = shared || env.BRIDGE_PCS === '0' ? undefined : kind === 'orca'
  ? new PcHub({
      source: orcaPcs({ run, directory, mailbox: new Mailbox({ run, dir: glassHome ?? homedir(), file: join(stateDir, 'pc-mail.json') }) }),
      file: join(stateDir, 'pcs.json'), dismissedFile: join(stateDir, 'pcs-dismissed.json'), make: pcManager,
      saved: () => continuityPcs(stateDir, herePcName),
      limits: (id: string) => pcLimits!.read(id),
    })
  : kind === 'fake' && env.FAKE_PCS === '1' ? new PcHub({ source: fakePcs(), make: pcManager })
  : demo ? new PcHub({ source: demoPcs(Number(env.FAKE_STEP_MS ?? 700)), make: pcManager }) : undefined

const others = shared ? undefined : kind === 'orca'
  ? new OtherSessions(orcaGroups({
      directory, run, reach: pcs ? (name) => pcs.reach(name) : undefined, names: parseCoordinatorNames(env.GLASS_COORDINATOR_NAMES),
      bots: () => ({ on: new Set(registry.list().map((b) => b.id)), known: registry.known() }),
    }), join(stateDir, 'others-dismissed.json'))
  : kind === 'fake' && env.FAKE_OTHERS !== '0' && env.FAKE_WORKERS !== '0'
    ? new OtherSessions(fakeGroups())
    : undefined

// The default bot's own Orca Items, when it is a bot of this Orca (the chats Scinco opens itself are not).
const orcaBot = kind === 'orca' && !shared ? /^bot:(.+)$/.exec(env.ORCA_TARGET ?? '')?.[1] : undefined
const hereItems = orcaBot ? itemsOn(run)(orcaBot) : undefined

registry = new BotRegistry({
  backend,
  others,
  ...(shared ? { idPrefix: 'sc' } : {}),
  defaultBot: { id: 'glass', name: env.BOT_NAME || 'Glass', purpose: env.BOT_PURPOSE ?? env.GLASS_PURPOSE ?? '기본 봇 · 코딩 요청과 워커 세션 관리', ...(glassHome ? { home: glassHome } : {}) },
  file: join(stateDir, 'bots.json'),
  trashDir,
  stateFiles: (bot) => ['turns', 'dismissed'].map((k) => join(stateDir, `${k}-${bot.id}.json`)).concat(join(stateDir, `session-${bot.id}`)),
  make: (bot) => new TurnManager({
    adapter: adapterFor(bot),
    botName: bot.name,
    ...(bot.isDefault && hereItems ? { items: hereItems } : {}),
    allowlist: parseAllowlist(env.BRIDGE_ALLOWLIST),
    approvalTimeoutMs: Number(env.BRIDGE_APPROVAL_TIMEOUT_S ?? 600) * 1000,
    facts: workdir ? () => gitFacts(workdir) : undefined,
    // Finished turns survive a restart (the bot's row would otherwise open empty: "아직 답이 없어요").
    stateFile: bot.isDefault ? env.BRIDGE_STATE_FILE : join(stateDir, `turns-${bot.id}.json`),
    dismissedFile: bot.isDefault ? undefined : join(stateDir, `dismissed-${bot.id}.json`),
  }),
})
registry.startAll()
if (env.BRIDGE_CONTINUITY === '1' && !demo) void startContinuity()
// Speech-to-text for voice replies: a Python with faster-whisper (see stt/stt_worker.py).
const stt = env.BRIDGE_STT_PYTHON
  ? new WhisperWorker(env.BRIDGE_STT_PYTHON, fileURLToPath(new URL('../stt/stt_worker.py', import.meta.url)), {
      STT_MODEL: env.BRIDGE_STT_MODEL ?? 'small',
      ...(env.BRIDGE_STT_MODEL_DIR ? { STT_MODEL_DIR: env.BRIDGE_STT_MODEL_DIR } : {}),
    })
  : null
stt?.warm()
const voice = new VoiceManager(stt)
// Paired devices (0.7.1): their own tokens, stored hashed. The master token keeps working
// (public edition: only on the admin socket).
const devices = new Devices({ master: token, file: join(stateDir, 'devices.json'), legacy: !publicEdition })

/** A random value kept in the state dir (bridge id, relay secret). */
function kept(name: string, make: () => string): string {
  const f = join(stateDir, name)
  if (existsSync(f)) {
    const v = readFileSync(f, 'utf8').trim()
    if (v) return v
  }
  const v = make()
  writeFileSync(f, v + '\n', { mode: 0o600 })
  return v
}
// The bridge id: 60 random bits as 12 base32 letters in three groups ("k7m2-q9xp-4tcz"). The phone
// types it once (with the pairing code); it addresses this bridge at the relay and lets the plugin
// check it reached the same bridge before it sends its token.
const B32 = 'abcdefghjkmnpqrstuvwxyz23456789'
const bridgeId = publicEdition
  ? kept('bridge-id', () => Array.from(randomBytes(12), (b) => B32[b % B32.length]).join('').replace(/(.{4})(?=.)/g, '$1-'))
  : undefined
const relayKey = publicEdition && env.RELAY_URL ? kept('relay-key', () => randomBytes(24).toString('base64url')) : undefined
let tunnel: Tunnel | undefined
if (publicEdition) {
  tunnel = new Tunnel({
    metrics: env.TUNNEL_METRICS,
    log: env.TUNNEL_LOG,
    fixedUrl: env.BRIDGE_PUBLIC_URL || undefined,
    stateFile: join(stateDir, 'tunnel.json'),
    relay: env.RELAY_URL ? { base: env.RELAY_URL.replace(/\/+$/, ''), id: bridgeId!, secret: kept('relay-secret', () => randomBytes(32).toString('base64url')), key: relayKey! } : undefined,
  })
  tunnel.start()
}
// Glasses notifications and the Widget (docs/design/notifications.md): the Even app asks the relay, the
// relay asks this bridge, so without a relay there are none.
const notifier = publicEdition && env.RELAY_URL && env.BRIDGE_NOTIFY !== '0'
  ? new Notifier({
      sources: async () => (await Promise.all([registry.notifySources(), pcs?.notifySources() ?? []])).flat(),
      device: (id) => devices.has(id), bridgeId, pcName: herePcName, file: join(stateDir, 'notify.json'),
      // What is left of this PC's AI accounts: the lowest of those in use, by any agent of Orca here or any bot
      // of this bridge. Idle ones are left out, so an unused account's number does not stand in (usage.ts ownLimit).
      limit: async () => {
        if (!usage) return undefined
        return ownLimit({
          usage,
          agents: kind === 'orca' || isIntegration(kind) ? () => directory.agents() : async () => [],
          bots: registry.list().map((b) => {
            const m = registry.manager(b.id)
            return { main: m.mainSession(), settings: () => m.agentSettings() }
          }),
        })
      },
      // 1.0.7: the PCs this Orca reaches, each from the limits it sent itself (pc-limits.ts).
      ...(pcs ? { limits: () => pcs.widgetLimits() } : {}),
    })
  : undefined
notifier?.prune()
// The demo ends by itself: nothing is served after DEMO_UNTIL, also after a container restart.
const demoUntil = demo ? Date.parse(need('DEMO_UNTIL')) : 0
if (demo && !(demoUntil > Date.now())) {
  console.error('the demo is over (DEMO_UNTIL)')
  await new Promise(() => setInterval(() => {}, 3600_000))
}
// What is left of the AI accounts, next to the model name. Read once now, so the first screen has it.
const usage = kind === 'orca' || isIntegration(kind) ? new UsageReader({ run }) : undefined
void usage?.refresh()
const server = createBridgeServer({
  registry, token, corsOrigin: env.BRIDGE_CORS_ORIGIN,
  ...(demo ? { pairing: new DemoPairing(need('DEMO_CODE'), demoUntil) } : {}),
  devices,
  adminSocketOnly: publicEdition,
  bridgeId,
  relayKey,
  staticDir: env.BRIDGE_STATIC_DIR ? resolve(env.BRIDGE_STATIC_DIR) : undefined,
  downloadDir: env.BRIDGE_DOWNLOAD_DIR ? resolve(env.BRIDGE_DOWNLOAD_DIR) : undefined,
  voice,
  ...(pcs ? { pcs } : {}),
  ...(pcLimits ? { pcLimits } : {}),
  ...(notifier ? { notify: { hub: notifier, relay: () => (tunnel?.state.relay?.registered ? tunnel.state.relay.base : null) } } : {}),
  pcName: herePcName,
  ...(usage ? { usage } : {}),
  // VS Code-family editors (vscode/ extension) register here; BRIDGE_EDITORS=0 turns it off.
  ...(env.BRIDGE_EDITORS !== '0' && !demo ? { editors: new EditorHub() } : {}),
  ...(agents ? { agents } : {}),
  ...(env.BRIDGE_CONTINUITY === '1' ? { memory: () => memorySnapshot() } : {}),
})
const socket = env.BRIDGE_SOCKET
if (socket) {
  if (!isPipe(socket) && existsSync(socket)) unlinkSync(socket) // stale socket from a previous run
  server.listen(socket, () => {
    if (!isPipe(socket)) chmodSync(socket, 0o660)
    console.log(`g2 bridge (${kind}) on unix:${socket}`)
  })
} else {
  const host = env.BRIDGE_HOST ?? '127.0.0.1'
  const port = Number(env.BRIDGE_PORT ?? 8787)
  server.listen(port, host, () => console.log(`g2 bridge (${kind}) on http://${host}:${port}`))
}
// Public edition: the PC user's own terminal (`orca-glass pair`, status) talks to this socket.
const adminSocket = env.BRIDGE_ADMIN_SOCKET
let admin: ReturnType<typeof createServer> | undefined
if (adminSocket) {
  if (!isPipe(adminSocket) && existsSync(adminSocket)) unlinkSync(adminSocket)
  admin = createServer((req, res) => {
    ;(req as AdminFlag).orcaGlassAdmin = true
    server.emit('request', req, res)
  })
  admin.listen(adminSocket, () => {
    if (!isPipe(adminSocket)) chmodSync(adminSocket, 0o600)
    console.log(`admin socket unix:${adminSocket}`)
  })
}
// The demo starts fresh every day (exit 0, the container restarts it) and at its end.
if (demo) setTimeout(() => process.exit(0), Math.min(24 * 3600_000, demoUntil - Date.now()))
// Open SSE streams would hold server.close() forever; drop them and let the unix socket unlink.
const shutdown = () => {
  devices.dispose()
  tunnel?.stop()
  admin?.close()
  admin?.closeAllConnections()
  server.close(() => process.exit(0))
  server.closeAllConnections()
}
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, shutdown)
// Windows has no SIGTERM: the service runner (cli/windows.mjs) says "stop", or is gone.
if (process.env.SCINCO_SUPERVISED === '1' && process.send) {
  process.on('message', (m) => m === 'stop' && shutdown())
  process.on('disconnect', shutdown)
}

/** Continuity: only when turned on and connected; failures are logged, never fatal. */
async function startContinuity(): Promise<void> {
  try {
    const { loadConfig, paths, tokenSource } = await import('./continuity/config.ts')
    const config = loadConfig(stateDir)
    if (!config) return console.warn('continuity: on, but not connected (scinco memory connect)')
    const { takePrimes } = await import('./continuity/restore.ts')
    for (const p of takePrimes(stateDir)) {
      const id = p.botId === 'default' ? registry.defaultId : p.botId
      await registry.adopt(id, p.message).catch((err) => console.warn(`continuity: could not start restored bot ${id}: ${err}`))
    }
    const { GitStore } = await import('./continuity/store.ts')
    const { ContinuityWriter, deviceNames } = await import('./continuity/writer.ts')
    const { currentToken } = await import('./continuity/github.ts')
    const clientId = env.SCINCO_GITHUB_CLIENT_ID
    const token = (config.tokenFrom ?? 'file') === 'file' && clientId ? () => currentToken(stateDir, clientId) : tokenSource(stateDir, config.tokenFrom)
    const writer = new ContinuityWriter({
      stateDir, config, lang: env.BRIDGE_LANG,
      store: new GitStore({ dir: paths(stateDir).repo, remote: config.remote, token, helperDir: paths(stateDir).root, conflictTag: config.pcId }),
      bots: () => registry.all().map((b) => ({ ...b, turnsFile: turnsFileOf(b) })),
      devices: () => deviceNames(stateDir),
      defaultAgent: kind,
      workers: workersOf,
      paired: () => pcs?.snapshot() ?? [],
      log: (l) => console.log(l),
    })
    writer.start()
    console.log(`continuity: syncing to ${config.repo} as ${config.pcName}`)
  } catch (err) {
    console.warn(`continuity: not started: ${err}`)
  }
}

const turnsFileOf = (b: BotSpec) => (b.isDefault ? env.BRIDGE_STATE_FILE ?? join(stateDir, 'turns.json') : join(stateDir, `turns-${b.id}.json`))

/** A bot's worker sessions (not its main conversation, not the button test). */
async function workersOf(botId: string) {
  const bot = registry.all().find((b) => b.id === botId)
  if (!bot || bot.off) return []
  const rows = await registry.manager(botId).sessions().catch(() => [])
  return rows.filter((s) => !s.main && !s.test && !s.item).map((s) => ({ id: s.id, name: s.name, state: s.state, summary: s.summary, text: s.text, updatedAt: s.updatedAt }))
}

async function memorySnapshot(): Promise<unknown> {
  const { buildSnapshot } = await import('./continuity/snapshot.ts')
  return buildSnapshot({ stateDir, bots: registry.all().map((b) => ({ ...b, turnsFile: turnsFileOf(b) })), workers: workersOf })
}
