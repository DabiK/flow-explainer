// Mesure approchée du texte (sans DOM) : la mise en page, les tests Node et le rendu partagent la même
// estimation, donc le même découpage en lignes et les mêmes boîtes. Calée sur une sans-serif système en gras.

const NARROW = new Set([...'iljI!|.,:;\'’`ı'])
const SEMI = new Set([...'ftr()[]/-–\\ ‘'])
const WIDE = new Set([...'mwMW@%&…'])
const CAPS = /[A-Z]/
const DIGIT = /[0-9]/

/** Largeur d'un caractère, en em (gras). */
function charEm(ch: string): number {
  if (ch === ' ') return 0.27
  if (NARROW.has(ch)) return 0.28
  if (SEMI.has(ch)) return 0.37
  if (WIDE.has(ch)) return 0.9
  if (ch === '«' || ch === '»') return 0.52
  if (CAPS.test(ch)) return 0.7
  if (DIGIT.test(ch)) return 0.6
  return 0.58
}

/** Largeur estimée d'un texte en px de scène. `weight` < 700 : un peu plus étroit. */
export function isoTextWidth(text: string, fontSize: number, weight = 800): number {
  const base = text.normalize('NFD').replace(/[̀-ͯ]/g, '')
  let em = 0
  for (const ch of base) em += charEm(ch)
  const k = weight >= 700 ? 1 : 0.94
  return em * fontSize * k
}

/** Mots insécables : une ponctuation isolée (« : », « ? », « » ») reste collée au mot précédent, « « » au suivant. */
function tokens(text: string): string[] {
  const raw = text.trim().split(/\s+/).filter(Boolean)
  const out: string[] = []
  let pendingOpen = ''
  for (const w of raw) {
    if (/^[«(]$/.test(w)) {
      pendingOpen += `${w} `
      continue
    }
    if (/^[:;!?»)–—-]+$/.test(w) && out.length) {
      out[out.length - 1] += ` ${w}`
      continue
    }
    out.push(pendingOpen + w)
    pendingOpen = ''
  }
  if (pendingOpen) out.push(pendingOpen.trim())
  return out
}

/** Découpe un texte en lignes de largeur ≤ maxWidth (un mot trop long reste seul sur sa ligne), au plus maxLines
 *  (la dernière ligne garde le reste). Sur deux ou trois lignes, les coupures sont équilibrées (la plus longue ligne
 *  est la plus courte possible) : pas de mot orphelin, pastilles plus étroites. */
export function isoWrap(text: string, fontSize: number, maxWidth: number, maxLines = 3, weight = 800): string[] {
  const words = tokens(text)
  if (!words.length) return ['']
  const lines: string[] = []
  let cur = ''
  let overflow = false
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (!cur || isoTextWidth(next, fontSize, weight) <= maxWidth) cur = next
    else if (lines.length === maxLines - 1) {
      cur = next
      overflow = true
    } else {
      lines.push(cur)
      cur = w
    }
  }
  if (cur) lines.push(cur)
  if (overflow || lines.length < 2 || lines.length > 3) return lines
  // Équilibrage : même nombre de lignes, plus longue ligne minimale.
  const width = (from: number, to: number) => isoTextWidth(words.slice(from, to).join(' '), fontSize, weight)
  const n = words.length
  let best: { cuts: number[]; score: number } | null = null
  const consider = (cuts: number[]) => {
    const bounds = [0, ...cuts, n]
    let worst = 0
    for (let i = 1; i < bounds.length; i++) {
      const w = width(bounds[i - 1]!, bounds[i]!)
      if (w > maxWidth && bounds[i]! - bounds[i - 1]! > 1) return
      worst = Math.max(worst, w)
    }
    if (!best || worst < best.score - 0.01) best = { cuts, score: worst }
  }
  if (lines.length === 2) for (let a = 1; a < n; a++) consider([a])
  else for (let a = 1; a < n - 1; a++) for (let b = a + 1; b < n; b++) consider([a, b])
  if (!best) return lines
  const bounds = [0, ...(best as { cuts: number[] }).cuts, n]
  const out: string[] = []
  for (let i = 1; i < bounds.length; i++) out.push(words.slice(bounds[i - 1]!, bounds[i]!).join(' '))
  return out
}
