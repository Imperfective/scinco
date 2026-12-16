// Bots on this server's Orca (0.7.0). `orca bot create` only proposes a bot as a card the owner
// accepts in the Orca app, so a bot here is what Glass already is: a long-lived Claude chat in its
// own home folder, with its own CLAUDE.md (rules) and NOTES.md (memory). The bridge makes the
// folder, registers it in Orca (`orca repo add --kind folder`) and the bot's adapter (home:<dir>)
// launches and relaunches its chat.

import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotBackend, BotSpec } from './bots.ts'
import type { OrcaRunner } from './adapters/orca.ts'
import { LANG } from './lang.ts'

/** Rules for a bot whose Glass rules could not be read (fake tests, a fresh server). */
const FALLBACK_RULES = `## 답하는 방식 (안경 화면 576x288, 한 줄 약 30자)

- 한국어 3-5줄, 짧게. 표·코드블록·긴 목록 금지. 결과 → 바꾼 것 → 남은 것 순서.

## 요청 나누기 (소유자는 봇에게 직접 말한다)

요청이 오면 정한다: 직접 답하기(짧은 질문·상태), 같은 일을 하던 살아 있는 네 워커에 이어 맡기기
(\`orca orchestration send --to dispatch:<ctx_…>\`), 또는 새 워커(\`orca orchestration worker-start\`, 짧은 한국어
제목; 채팅 안의 하위 에이전트로 숨기지 않는다: 그래야 안경 "전체 보기"에 나온다). 답은 한국어 3-5줄로 어느 세션이
맡았는지(제목과 \`ctx_…\`). 애매하면 아래 확인 형식으로 묻는다.

## 확인 규칙 (반드시 이 형식 — 안경·폰에 번호 버튼으로 뜬다)

소유자에게 무엇이든 물을 때는 답의 맨 끝에 정확히 이렇게 쓰고 멈춘다:

\`\`\`
확인 필요: <한 줄 질문>
- <추천 선택지> (추천)
- <다른 선택지>
- <취소/보류>
\`\`\`

- 반드시 물을 것: push/merge/배포, 파일·브랜치 삭제, 서비스 재시작, 외부로 보내는 모든 것.
- 토큰·비밀은 절대 출력하지 않는다.

## 기억

결정·바꾼 설정·소유자 지시는 \`NOTES.md\` 에 날짜와 함께 한 줄씩 남긴다.
`

/**
 * The bot's CLAUDE.md: Glass's rules (everything after Glass's own introduction) with the bot's
 * name, its purpose, and how it keeps its workers its own (a Run tagged "[bot:<id>]").
 */
export function botRules(glassRules: string | null, bot: Pick<BotSpec, 'id' | 'name' | 'purpose'>): string {
  const body = glassRules && glassRules.includes('\n## ') ? glassRules.slice(glassRules.indexOf('\n## ') + 1) : FALLBACK_RULES
  const renamed = body
    // "Glass" the bot, not the app ("Orca Glass") or the notice marker.
    .replace(/(?<!Orca )Glass(?! 알림)/g, bot.name)
    .replace(/~\/\.config\/orca-glass\/dismissed\.json/g, `~/.config/orca-glass/dismissed-${bot.id}.json`)
  const head = [
    `# ${bot.name}`,
    '',
    `너는 **${bot.name}** 다. 소유자${process.env.OWNER_NAME ? `(${process.env.OWNER_NAME})` : ''}가 Even Realities G2 안경으로 부리는 ${process.env.BRIDGE_APP_NAME || 'Scinco'} 봇 중 하나로,`,
    `이 서버의 Orca 에서 상주한다. 기본 봇 ${process.env.BOT_NAME || 'Glass'} 와 다른 봇들도 따로 돈다; 너는 네 할 일과 네가 띄운 워커만 맡는다.`,
    '',
    `**할 일: ${bot.purpose}**`,
    '',
    '**처음 시작하거나 다시 시작하면 `NOTES.md` 를 먼저 읽어라.**',
    '',
    '## 네 Run (네 워커가 네 세션 목록에 보이게)',
    '',
    '워커를 띄우기 전에 한 번: `orca orchestration run-current --json` 의 objective 에',
    `\`[bot:${bot.id}]\` 가 없으면 \`orca orchestration run-create --objective "[bot:${bot.id}] ${bot.name}"\` 로`,
    '네 Run 을 만든다. 브리지는 이 표시로 네 워커만 안경의 네 세션 목록에 보여 준다. 다른 봇의 워커는 건드리지 않는다.',
    '',
  ].join('\n')
  return `${head}\n${renamed.trimEnd()}\n`
}

/**
 * Public edition: the rules come from a template (BOT_RULES_TEMPLATE) instead of Glass's CLAUDE.md.
 * Placeholders: {{BOT_NAME}} {{BOT_ID}} {{PURPOSE}} {{RUN_RULE}} (how a non-default bot tags its Run).
 */
export function renderRules(template: string, bot: Pick<BotSpec, 'id' | 'name' | 'purpose' | 'isDefault'>): string {
  const runRule = bot.isDefault
    ? ''
    : LANG === 'en'
      ? `Before you start a worker, once: if the objective of \`orca orchestration run-current --json\` has no \`[bot:${bot.id}]\`, create your Run with \`orca orchestration run-create --objective "[bot:${bot.id}] ${bot.name}"\`. The bridge uses this tag to show only your workers in your session list. Never touch other bots' workers.`
      : `워커를 띄우기 전에 한 번: \`orca orchestration run-current --json\` 의 objective 에 \`[bot:${bot.id}]\` 가 없으면 \`orca orchestration run-create --objective "[bot:${bot.id}] ${bot.name}"\` 로 네 Run 을 만든다. 브리지는 이 표시로 네 워커만 안경의 네 세션 목록에 보여 준다. 다른 봇의 워커는 건드리지 않는다.`
  return template
    .replaceAll('{{BOT_NAME}}', bot.name)
    .replaceAll('{{BOT_ID}}', bot.id)
    .replaceAll('{{PURPOSE}}', bot.purpose)
    .replaceAll('{{RUN_RULE}}', runRule)
}

export interface OrcaBotsOptions {
  /** Rules template (public edition); without it, Glass's CLAUDE.md is the template. */
  template?: string
  /** Where new bots' home folders go (`<dir>/<id>`). */
  botsDir: string
  /** Glass's home: its CLAUDE.md is the rules template. */
  glassHome?: string
  run: OrcaRunner
  today?: () => string
}

export function orcaBotBackend(o: OrcaBotsOptions): BotBackend {
  const today = o.today ?? (() => new Date().toISOString().slice(0, 10))
  return {
    name: 'orca',
    async prepare(bot) {
      const home = bot.home ?? join(o.botsDir, bot.id)
      mkdirSync(home, { recursive: true })
      const rules = join(home, 'CLAUDE.md')
      const notes = join(home, 'NOTES.md')
      if (!existsSync(rules) && o.template) {
        writeFileSync(rules, renderRules(o.template, bot))
      } else if (!existsSync(rules)) {
        const glass = o.glassHome && existsSync(join(o.glassHome, 'CLAUDE.md')) ? readFileSync(join(o.glassHome, 'CLAUDE.md'), 'utf8') : null
        writeFileSync(rules, botRules(glass, bot))
      }
      const en = LANG === 'en'
      if (!existsSync(notes)) {
        writeFileSync(notes, en
          ? `# ${bot.name} notes\n\n- ${today()}: made from the glasses. Purpose: ${bot.purpose}\n`
          : `# ${bot.name} 메모\n\n- ${today()}: 소유자가 안경에서 만듦. 할 일: ${bot.purpose}\n`)
      } else {
        // Made again after "봇 끄기": the folder (and its memory) is the same bot's.
        appendFileSync(notes, en ? `- ${today()}: turned on again. Purpose: ${bot.purpose}\n` : `- ${today()}: 소유자가 다시 켬. 할 일: ${bot.purpose}\n`)
      }
      // Orca launches chats only in folders it knows; adding one twice is refused, which is fine.
      const r = await o.run(['repo', 'add', '--path', home, '--kind', 'folder', '--json'], 60_000)
      if (r.code !== 0 && !/already|exists|duplicate/i.test(r.stdout + r.stderr)) {
        throw new Error(`orca repo add failed (exit ${r.code}): ${(r.stdout + r.stderr).slice(0, 200)}`)
      }
      return { ...bot, home }
    },
    async forget(bot) {
      // This Orca has no "remove repo"; hiding is the closest (the folder itself goes to the trash).
      if (!bot.home) return {}
      const r = await o.run(['repo', 'hide', '--repo', `path:${bot.home}`, '--json'], 60_000)
      if (r.code !== 0 && !/not found|no repo|unknown/i.test(r.stdout + r.stderr)) {
        return { warning: `orca repo hide (exit ${r.code}): ${(r.stdout + r.stderr).slice(0, 160)}` }
      }
      return {}
    },
    firstMessage(bot) {
      if (LANG === 'en') {
        return `Start: you are the "${bot.name}" bot (purpose: ${bot.purpose}). Read CLAUDE.md and NOTES.md, `
          + `create your Run ("[bot:${bot.id}] ${bot.name}"), and answer in 2-3 lines what you can do.`
      }
      return `시작: 너는 "${bot.name}" 봇이다 (할 일: ${bot.purpose}). CLAUDE.md 와 NOTES.md 를 읽고, `
        + `네 Run 을 만들어 두고 ("[bot:${bot.id}] ${bot.name}"), 무엇을 할 수 있는지 2-3줄로 답해 줘.`
    },
  }
}
