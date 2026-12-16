// 0.8.0: one product. The rules a new bot gets name the app and the default bot from the configuration
// (BRIDGE_APP_NAME, BOT_NAME), never a fixed product or bot name.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { botRules } from '../src/orca-bots.ts'

test('botRules names the app and the default bot from the environment', () => {
  const keep = { app: process.env.BRIDGE_APP_NAME, bot: process.env.BOT_NAME }
  try {
    delete process.env.BRIDGE_APP_NAME
    delete process.env.BOT_NAME
    const plain = botRules(null, { id: 'bot-1', name: 'Docs', purpose: '문서 정리' })
    assert.match(plain, /부리는 Scinco 봇 중 하나로/)
    assert.doesNotMatch(plain, /Orca Glass 봇/)
    process.env.BRIDGE_APP_NAME = 'MyGlasses'
    process.env.BOT_NAME = 'Main'
    const named = botRules(null, { id: 'bot-1', name: 'Docs', purpose: '문서 정리' })
    assert.match(named, /부리는 MyGlasses 봇 중 하나로/)
    assert.match(named, /기본 봇 Main 와/)
  } finally {
    if (keep.app === undefined) delete process.env.BRIDGE_APP_NAME; else process.env.BRIDGE_APP_NAME = keep.app
    if (keep.bot === undefined) delete process.env.BOT_NAME; else process.env.BOT_NAME = keep.bot
  }
})
