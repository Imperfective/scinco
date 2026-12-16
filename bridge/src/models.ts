// Model names with versions for the glasses ("Opus 5.5", not "Opus").
//
// Orca's chat options name models by alias (`opus`), while `orca agent models --agent claude`
// lists the full ids it resolves them to (`claude-opus-5-5`, label "Opus 5.5"). The label comes
// from the full id whenever one is known, so a newer version shows correctly; the table below is
// only the fallback when Orca reports nothing.

/** Fallback when Orca reports no full id for an alias (Dec 2026 line-up). */
export const MODEL_TABLE: Record<string, { id: string; label: string }> = {
  fable: { id: 'claude-fable-5-2', label: 'Fable 5.2' },
  opus: { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  sonnet: { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  haiku: { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * "Opus 5.5" from a full model id: `claude-opus-5-5`, `claude-haiku-4-5-20251001`,
 * `claude-opus-5-5[1m]`, `claude-sonnet-5`. Null when the id is not of that shape.
 */
export function labelFromId(id: string): string | null {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/i.exec(id.trim())
  if (!m) return null
  const ctx = /\[1m\]$/i.test(id) ? ' (1M)' : ''
  return `${cap(m[1].toLowerCase())} ${m[2]}${m[3] ? '.' + m[3] : ''}${ctx}`
}

/** The family of a model id or alias: `opus` for `opus`, `claude-opus-5-5`, `Opus 5.5`. */
export function familyOf(id: string): string {
  const m = /^claude-([a-z]+)-\d/i.exec(id) ?? /^([a-z]+)/i.exec(id)
  return (m?.[1] ?? id).toLowerCase()
}

/** One entry of `orca agent models`: the full id and Orca's own label. */
export interface CatalogModel {
  id: string
  label?: string
  /** Its effort levels (`orca agent models` lists them per model; empty = none, e.g. Haiku). */
  efforts?: string[]
}

/**
 * The versioned label for a model id or alias. Full id: derived from it. Alias: the catalog's
 * full id of that family (newest first, as Orca lists the default first), else the table, else
 * the given label (or the id).
 */
export function modelLabel(id: string, catalog: readonly CatalogModel[] = [], given?: string): string {
  const direct = labelFromId(id)
  if (direct) return direct
  const fam = familyOf(id)
  // Not a Claude id or alias (Codex `gpt-5.6-luna`, …): that exact id's own label, never a sibling's.
  if (fam !== 'claude' && !MODEL_TABLE[fam] && !/^claude-/i.test(id)) return catalog.find((m) => m.id === id && m.label)?.label ?? given ?? id
  const hit = catalog.find((m) => familyOf(m.id) === fam && labelFromId(m.id))
  if (hit) return labelFromId(hit.id)!
  const byLabel = catalog.find((m) => m.label && familyOf(m.label) === fam && /\d/.test(m.label))
  if (byLabel?.label) return byLabel.label
  return MODEL_TABLE[fam]?.label ?? given ?? id
}
