// age v1 (age-encryption.org/v1) on node:crypto only: X25519 and scrypt (passphrase) recipients.
// The bridge has no runtime dependencies; this file keeps it that way. Interop with the `age` CLI
// is checked in test/continuity.test.ts (when AGE_BIN is set).
//
// Spec: https://age-encryption.org/v1 . Header lines, a stanza per recipient, an HMAC over the
// header, then the payload in 64 KiB ChaCha20-Poly1305 chunks (STREAM, 11-byte counter + last flag).

import {
  createCipheriv, createDecipheriv, createHmac, createPrivateKey, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes, scryptSync, timingSafeEqual,
} from 'node:crypto'

const INTRO = 'age-encryption.org/v1'
const CHUNK = 64 * 1024
const SCRYPT_LABEL = 'age-encryption.org/v1/scrypt'
const X25519_LABEL = 'age-encryption.org/v1/X25519'

export type Recipient = { x25519: string } | { passphrase: string; logN?: number }
export type Identity = { x25519: string } | { passphrase: string; maxLogN?: number }

// ---------- encodings ----------

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/=+$/, '')
function unb64(s: string): Buffer {
  if (!/^[A-Za-z0-9+/]*$/.test(s)) throw new Error('age: bad base64')
  return Buffer.from(s, 'base64')
}

const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i]
  }
  return chk
}
const hrpExpand = (h: string) => [...[...h].map((c) => c.charCodeAt(0) >> 5), 0, ...[...h].map((c) => c.charCodeAt(0) & 31)]
function convert(data: Uint8Array | number[], from: number, to: number, pad: boolean): number[] {
  let acc = 0, bits = 0
  const out: number[] = []
  for (const v of data) {
    acc = (acc << from) | v
    bits += from
    while (bits >= to) { bits -= to; out.push((acc >> bits) & ((1 << to) - 1)) }
  }
  if (pad && bits) out.push((acc << (to - bits)) & ((1 << to) - 1))
  else if (!pad && (bits >= from || ((acc << (to - bits)) & ((1 << to) - 1)))) throw new Error('bech32: bad padding')
  return out
}
export function bech32Encode(hrp: string, data: Uint8Array): string {
  const words = convert(data, 8, 5, true)
  const mod = polymod([...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 1
  const check = [0, 1, 2, 3, 4, 5].map((i) => (mod >> (5 * (5 - i))) & 31)
  return hrp + '1' + [...words, ...check].map((w) => BECH[w]).join('')
}
export function bech32Decode(s: string): { hrp: string; data: Buffer } {
  const low = s.toLowerCase()
  if (s !== low && s !== s.toUpperCase()) throw new Error('bech32: mixed case')
  const at = low.lastIndexOf('1')
  if (at < 1) throw new Error('bech32: no separator')
  const hrp = low.slice(0, at)
  const words = [...low.slice(at + 1)].map((c) => {
    const i = BECH.indexOf(c)
    if (i < 0) throw new Error('bech32: bad character')
    return i
  })
  if (words.length < 6 || polymod([...hrpExpand(hrp), ...words]) !== 1) throw new Error('bech32: bad checksum')
  return { hrp, data: Buffer.from(convert(words.slice(0, -6), 5, 8, false)) }
}

// ---------- X25519 keys ----------

const SPKI = Buffer.from('302a300506032b656e032100', 'hex')
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex')
const pubKey = (raw: Buffer) => createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' })
const privKey = (raw: Buffer) => createPrivateKey({ key: Buffer.concat([PKCS8, raw]), format: 'der', type: 'pkcs8' })
const rawPub = (k: ReturnType<typeof createPublicKey>) => (k.export({ format: 'der', type: 'spki' }) as Buffer).subarray(SPKI.length)
const rawPriv = (k: ReturnType<typeof createPrivateKey>) => (k.export({ format: 'der', type: 'pkcs8' }) as Buffer).subarray(PKCS8.length)

/** A new identity: `AGE-SECRET-KEY-1…` (secret) and its recipient `age1…` (public). */
export function generateIdentity(): { identity: string; recipient: string } {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  return {
    identity: bech32Encode('age-secret-key-', rawPriv(privateKey)).toUpperCase(),
    recipient: bech32Encode('age', rawPub(publicKey)),
  }
}

export function recipientOf(identity: string): string {
  return bech32Encode('age', rawPub(createPublicKey(privKey(secretBytes(identity)))))
}

function secretBytes(identity: string): Buffer {
  const { hrp, data } = bech32Decode(identity.trim())
  if (hrp !== 'age-secret-key-' || data.length !== 32) throw new Error('age: not an AGE-SECRET-KEY')
  return data
}
function recipientBytes(recipient: string): Buffer {
  const { hrp, data } = bech32Decode(recipient.trim())
  if (hrp !== 'age' || data.length !== 32) throw new Error('age: not an age1 recipient')
  return data
}

// ---------- primitives ----------

function seal(key: Buffer, nonce: Buffer, data: Buffer): Buffer {
  const c = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 })
  return Buffer.concat([c.update(data), c.final(), c.getAuthTag()])
}
function open(key: Buffer, nonce: Buffer, data: Buffer): Buffer {
  if (data.length < 16) throw new Error('age: short ciphertext')
  const d = createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 })
  d.setAuthTag(data.subarray(data.length - 16))
  return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()])
}
const hkdf = (ikm: Buffer, salt: Buffer, info: string) => Buffer.from(hkdfSync('sha256', ikm, salt, info, 32))
const ZERO12 = Buffer.alloc(12)
const scrypt = (pass: string, salt: Buffer, logN: number) =>
  scryptSync(Buffer.from(pass, 'utf8'), Buffer.concat([Buffer.from(SCRYPT_LABEL), salt]), 32, { N: 2 ** logN, r: 8, p: 1, maxmem: 2 ** logN * 8 * 128 * 2 + 1024 * 1024 })

interface Stanza { type: string; args: string[]; body: Buffer }

function wrapLines(s: string): string {
  const lines: string[] = []
  for (let i = 0; i < s.length; i += 64) lines.push(s.slice(i, i + 64))
  if (s.length % 64 === 0) lines.push('') // the last line is always shorter than 64 columns
  return lines.join('\n')
}

// ---------- encrypt / decrypt ----------

export function encrypt(plain: Uint8Array | string, recipients: Recipient[]): Buffer {
  if (!recipients.length) throw new Error('age: no recipients')
  if (recipients.some((r) => 'passphrase' in r) && recipients.length > 1) throw new Error('age: a passphrase must be the only recipient')
  const fileKey = randomBytes(16)
  const stanzas: Stanza[] = recipients.map((r) => {
    if ('passphrase' in r) {
      const salt = randomBytes(16), logN = r.logN ?? 18
      return { type: 'scrypt', args: [b64(salt), String(logN)], body: seal(scrypt(r.passphrase, salt, logN), ZERO12, fileKey) }
    }
    const them = recipientBytes(r.x25519)
    const eph = generateKeyPairSync('x25519')
    const share = rawPub(eph.publicKey)
    const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: pubKey(them) })
    const key = hkdf(shared, Buffer.concat([share, them]), X25519_LABEL)
    return { type: 'X25519', args: [b64(share)], body: seal(key, ZERO12, fileKey) }
  })
  let header = INTRO + '\n'
  for (const s of stanzas) header += `-> ${[s.type, ...s.args].join(' ')}\n${wrapLines(b64(s.body))}\n`
  header += '---'
  const mac = createHmac('sha256', hkdf(fileKey, Buffer.alloc(0), 'header')).update(header).digest()
  const nonce = randomBytes(16)
  const key = hkdf(fileKey, nonce, 'payload')
  const data = Buffer.from(typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain)
  const parts: Buffer[] = [Buffer.from(`${header} ${b64(mac)}\n`), nonce]
  const n = Math.max(1, Math.ceil(data.length / CHUNK))
  for (let i = 0; i < n; i++) parts.push(seal(key, chunkNonce(i, i === n - 1), data.subarray(i * CHUNK, (i + 1) * CHUNK)))
  return Buffer.concat(parts)
}

function chunkNonce(i: number, last: boolean): Buffer {
  const n = Buffer.alloc(12)
  n.writeUIntBE(i, 5, 6) // 11-byte big-endian counter (we never need more than 48 bits)
  n[11] = last ? 1 : 0
  return n
}

export function decrypt(file: Uint8Array, identities: Identity[]): Buffer {
  const buf = Buffer.from(file)
  let pos = 0
  const line = () => {
    const end = buf.indexOf(0x0a, pos)
    if (end < 0) throw new Error('age: truncated header')
    const s = buf.subarray(pos, end).toString('latin1')
    pos = end + 1
    return s
  }
  if (line() !== INTRO) throw new Error('age: not an age v1 file')
  const stanzas: Stanza[] = []
  let macLine = ''
  for (;;) {
    const l = line()
    if (l.startsWith('--- ')) { macLine = l; break }
    if (!l.startsWith('-> ')) throw new Error('age: bad header line')
    const [type, ...args] = l.slice(3).split(' ')
    let body = ''
    for (;;) {
      const b = line()
      body += b
      if (b.length < 64) break
    }
    stanzas.push({ type, args, body: unb64(body) })
  }
  const headerEnd = pos - macLine.length - 1 + 3 // through "---"
  const header = buf.subarray(0, headerEnd)
  const mac = unb64(macLine.slice(4))
  let fileKey: Buffer | null = null
  if (stanzas.some((s) => s.type === 'scrypt') && stanzas.length > 1) throw new Error('age: scrypt stanza must be alone')
  for (const id of identities) {
    for (const s of stanzas) {
      try {
        if ('passphrase' in id && s.type === 'scrypt') {
          const logN = Number(s.args[1])
          if (!/^[1-9][0-9]?$/.test(s.args[1]) || logN > (id.maxLogN ?? 22)) throw new Error('age: scrypt work factor too high')
          fileKey = open(scrypt(id.passphrase, unb64(s.args[0]), logN), ZERO12, s.body)
        } else if ('x25519' in id && s.type === 'X25519') {
          const share = unb64(s.args[0])
          const secret = secretBytes(id.x25519)
          const mine = rawPub(createPublicKey(privKey(secret)))
          const shared = diffieHellman({ privateKey: privKey(secret), publicKey: pubKey(share) })
          if (shared.every((b) => b === 0)) throw new Error('age: low-order point')
          fileKey = open(hkdf(shared, Buffer.concat([share, mine]), X25519_LABEL), ZERO12, s.body)
        }
      } catch (err) {
        if (String(err).includes('work factor')) throw err
      }
      if (fileKey) break
    }
    if (fileKey) break
  }
  if (!fileKey) throw new Error('age: no identity matched (wrong passphrase or key)')
  const want = createHmac('sha256', hkdf(fileKey, Buffer.alloc(0), 'header')).update(header).digest()
  if (want.length !== mac.length || !timingSafeEqual(want, mac)) throw new Error('age: header MAC mismatch')
  const nonce = buf.subarray(pos, pos + 16)
  if (nonce.length !== 16) throw new Error('age: truncated payload')
  const key = hkdf(fileKey, nonce, 'payload')
  const body = buf.subarray(pos + 16)
  const out: Buffer[] = []
  const step = CHUNK + 16
  const n = Math.max(1, Math.ceil(body.length / step))
  for (let i = 0; i < n; i++) {
    const chunk = body.subarray(i * step, (i + 1) * step)
    const last = i === n - 1
    const plain = open(key, chunkNonce(i, last), chunk)
    if (last && plain.length === 0 && i > 0) throw new Error('age: empty last chunk')
    out.push(plain)
  }
  return Buffer.concat(out)
}

export const isAge = (b: Uint8Array) => Buffer.from(b.subarray(0, INTRO.length)).toString('latin1') === INTRO
