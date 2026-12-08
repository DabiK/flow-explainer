// Étiquettes du schéma isométrique : texte imprimé sur l'avant des gros volumes (s'il tient en deux lignes), sinon
// pastille flottante ; pastilles des liens. Boîtes calculées sans DOM (estimation de shared/iso/text.ts), donc
// identiques pour la mise en page (Node), les tests et le rendu. Code pur, isomorphe.
import type { IsoIcon, IsoLinkPlaced, IsoNodePlaced } from '../types.ts'
import { ISO_Z, isoProject, rectOfPoints, type IsoPt, type IsoRect } from './project.ts'
import { ISO_KIND_SPECS, type IsoDrawing } from './shapes.ts'
import { isoTextWidth, isoWrap } from './text.ts'

export const ISO_LABEL_FONT = 16.5
const LABEL_LH = 18
export const ISO_SUB_FONT = 13
const SUB_LH = 15.5
export const ISO_PILL_FONT = 15
const PILL_LH = 17.5
const PILL_SUB_FONT = 13
const PILL_SUB_LH = 14.5
const PILL_PAD_X = 10
/** Largeurs de texte essayées pour une pastille de nœud : ~15 caractères par ligne (pastille étroite, schéma plus
 *  serré), sinon ~18 si une ligne ne tient pas dans la plus étroite. */
const PILL_WIDTHS = [124, 158]
export const ISO_LINK_FONT = 13
const LINK_LH = 15
const LINK_PAD_X = 7
/** ~18 caractères par ligne, deux lignes au plus. */
const LINK_MAX_W = 124
/** Plus petite police du schéma (px de scène) : la caméra ne la laisse pas passer sous ~11 px à l'écran. */
export const ISO_MIN_FONT = 13
/** Écart entre le haut d'une icône debout et le texte qui la suit. */
const ICON_GAP = 15

export interface IsoTextLine {
  text: string
  x: number
  y: number // ligne de base
  size: number
  weight: number
  role: 'label' | 'sub'
}

export interface IsoLabelLayout {
  style: 'front' | 'pill'
  lines: IsoTextLine[]
  /** Boîte du texte (front) ou de la pastille. */
  box: IsoRect
  pill?: { x: number; y: number; w: number; h: number }
  /** Petite pointe de la pastille vers le volume. */
  tail?: IsoPt[]
  /** Pictogramme dans la pastille. */
  icon?: { icon: IsoIcon; x: number; y: number; size: number }
}

type LabelNode = Pick<IsoNodePlaced, 'kind' | 'label' | 'sub' | 'icon' | 'w' | 'd' | 'h'>

function frontMaxWidth(n: LabelNode, drawing: IsoDrawing): number {
  return Math.max(84, drawing.bounds.w - 8)
}

/** Texte sur la face avant (gros volumes) s'il y tient : titre en deux lignes au plus, trois lignes en tout avec le
 *  sous-titre, chaque ligne dans la largeur du volume (un mot trop long ne se coupe pas) ; sinon pastille au-dessus
 *  du volume (le texte ne déborde jamais du volume). */
export function isoLabelStyle(n: LabelNode, drawing: IsoDrawing): 'front' | 'pill' {
  if ((ISO_KIND_SPECS[n.kind] ?? ISO_KIND_SPECS.block).label !== 'front') return 'pill'
  const maxW = frontMaxWidth(n, drawing)
  const lines = isoWrap(n.label, ISO_LABEL_FONT, maxW, 3)
  const subs = n.sub ? isoWrap(n.sub, ISO_SUB_FONT, maxW + 6, 3, 600) : []
  const fits = lines.every((t) => isoTextWidth(t, ISO_LABEL_FONT) <= maxW) && subs.every((t) => isoTextWidth(t, ISO_SUB_FONT, 600) <= maxW + 6)
  return fits && lines.length <= 2 && lines.length + subs.length <= 3 ? 'front' : 'pill'
}

function frontBlock(n: LabelNode, drawing: IsoDrawing) {
  const maxW = frontMaxWidth(n, drawing)
  const lines = isoWrap(n.label, ISO_LABEL_FONT, maxW, 2)
  const subs = n.sub ? isoWrap(n.sub, ISO_SUB_FONT, maxW + 6, 2, 600) : []
  const height = lines.length * LABEL_LH + (subs.length ? 2 + subs.length * SUB_LH : 0)
  const top = drawing.icon ? ICON_GAP : 3
  return { lines, subs, height, top }
}

/** Hauteur minimale (unités) d'un gros volume pour que son texte tienne sur la face avant. */
export function isoMinFrontHeight(n: LabelNode, drawing: IsoDrawing): number {
  if (isoLabelStyle(n, drawing) !== 'front') return 0
  const b = frontBlock(n, drawing)
  return (b.top + b.height + 7 - drawing.frontDepth) / ISO_Z
}

export function isoNodeLabel(n: LabelNode, drawing: IsoDrawing): IsoLabelLayout {
  const x = drawing.top.x
  if (isoLabelStyle(n, drawing) === 'front') {
    const b = frontBlock(n, drawing)
    const lines: IsoTextLine[] = []
    let y = drawing.top.y + b.top
    let w = 0
    for (const t of b.lines) {
      lines.push({ text: t, x, y: y + ISO_LABEL_FONT * 0.8, size: ISO_LABEL_FONT, weight: 800, role: 'label' })
      w = Math.max(w, isoTextWidth(t, ISO_LABEL_FONT))
      y += LABEL_LH
    }
    if (b.subs.length) y += 2
    for (const t of b.subs) {
      lines.push({ text: t, x, y: y + ISO_SUB_FONT * 0.8, size: ISO_SUB_FONT, weight: 600, role: 'sub' })
      w = Math.max(w, isoTextWidth(t, ISO_SUB_FONT, 600))
      y += SUB_LH
    }
    const box = { x: x - w / 2, y: drawing.top.y + b.top, w, h: b.height }
    return { style: 'front', lines, box }
  }

  // Pastille flottante au-dessus du volume.
  const used = drawing.decal?.icon === n.icon || drawing.icon?.icon === n.icon
  const icon = n.icon && !used ? n.icon : undefined
  const iconW = icon ? 16 + 5 : 0
  let lines: string[] = []
  let subs: string[] = []
  for (const maxW of PILL_WIDTHS) {
    lines = isoWrap(n.label, ISO_PILL_FONT, maxW - iconW, 2)
    subs = n.sub ? isoWrap(n.sub, PILL_SUB_FONT, maxW, 2, 600) : []
    const fits =
      lines.every((t) => isoTextWidth(t, ISO_PILL_FONT) <= maxW - iconW || !t.includes(' ')) &&
      subs.every((t) => isoTextWidth(t, PILL_SUB_FONT, 600) <= maxW || !t.includes(' '))
    if (fits) break
  }
  let textW = 0
  for (const t of lines) textW = Math.max(textW, isoTextWidth(t, ISO_PILL_FONT))
  for (const t of subs) textW = Math.max(textW, isoTextWidth(t, PILL_SUB_FONT, 600) - iconW)
  const pw = Math.ceil(textW + iconW + 2 * PILL_PAD_X)
  const ph = Math.ceil(9 + lines.length * PILL_LH + subs.length * PILL_SUB_LH)
  const bottom = drawing.peak - 10
  const py = bottom - ph
  const px = x - pw / 2
  const tx = px + PILL_PAD_X + iconW + textW / 2
  const out: IsoTextLine[] = []
  let y = py + 5
  for (const t of lines) {
    out.push({ text: t, x: tx, y: y + ISO_PILL_FONT * 0.8, size: ISO_PILL_FONT, weight: 800, role: 'label' })
    y += PILL_LH
  }
  // Sous-titre sous le label s'il tient dans la colonne de texte ; plus long, centré sur toute la pastille (sa largeur
  // y est comptée icône comprise, cf. textW) : centré à côté de l'icône, il débordait à droite (flow-explainer).
  const sx = subs.every((t) => isoTextWidth(t, PILL_SUB_FONT, 600) <= textW) ? tx : px + pw / 2
  for (const t of subs) {
    out.push({ text: t, x: sx, y: y + PILL_SUB_FONT * 0.8, size: PILL_SUB_FONT, weight: 600, role: 'sub' })
    y += PILL_SUB_LH
  }
  const pill = { x: px, y: py, w: pw, h: ph }
  return {
    style: 'pill',
    lines: out,
    box: { ...pill, h: ph + 6 },
    pill,
    tail: [
      { x: x - 5, y: bottom - 0.5 },
      { x: x + 5, y: bottom - 0.5 },
      { x, y: bottom + 6 },
    ],
    icon: icon ? { icon, x: px + PILL_PAD_X + 8, y: py + 5 + PILL_LH / 2, size: 16 } : undefined,
  }
}

// ── Liens ──

export interface IsoLinkLabelLayout {
  lines: IsoTextLine[]
  pill: { x: number; y: number; w: number; h: number }
  box: IsoRect
}

/** Texte d'une pastille de lien, découpé (~18 caractères par ligne, deux lignes), et taille de la pastille. */
export interface IsoLinkLabelBlock {
  lines: string[]
  w: number
  h: number
}

/** Points du lien à l'écran (au sol). */
export function isoLinkPoints(link: Pick<IsoLinkPlaced, 'path'>): IsoPt[] {
  return link.path.map(([c, r]) => isoProject(c, r, 0))
}

/** Largeurs essayées pour une pastille de lien, de la plus étroite à la plus large : une pastille étroite (deux
 *  lignes courtes) tient sur un segment plus court, donc la grille reste plus serrée. */
const LINK_WIDTHS = [84, 100, LINK_MAX_W]

export function isoLinkLabelBlock(label: string | undefined): IsoLinkLabelBlock | null {
  const text = label?.trim()
  if (!text) return null
  let lines: string[] = []
  for (const maxW of LINK_WIDTHS) {
    lines = isoWrap(text, ISO_LINK_FONT, maxW, 2, 600)
    if (lines.every((t) => isoTextWidth(t, ISO_LINK_FONT, 600) <= maxW || !t.includes(' '))) break
  }
  let w = 0
  for (const t of lines) w = Math.max(w, isoTextWidth(t, ISO_LINK_FONT, 600))
  return { lines, w: Math.ceil(w + 2 * LINK_PAD_X), h: Math.ceil(6 + lines.length * LINK_LH) }
}

/** Places possibles du centre de la pastille, dans l'ordre d'essai : milieu du plus long segment, milieux des
 *  autres segments (du plus long au plus court), puis positions glissées le long des segments assez longs. */
export function isoLinkLabelCandidates(pts: readonly IsoPt[], block: IsoLinkLabelBlock): IsoPt[] {
  if (pts.length < 2) return []
  const segs: { i: number; len: number }[] = []
  for (let i = 1; i < pts.length; i++) segs.push({ i, len: Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y) })
  segs.sort((a, b) => b.len - a.len || a.i - b.i)
  const out: IsoPt[] = []
  const at = (s: { i: number }, k: number) => {
    const a = pts[s.i - 1]!
    const b = pts[s.i]!
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
  }
  for (const s of segs) out.push(at(s, 0.5))
  const reach = block.w * 0.9 + 24
  for (const k of [0.36, 0.64, 0.24, 0.76]) for (const s of segs) if (s.len >= reach) out.push(at(s, k))
  return out
}

/** Pastille centrée en `c`. */
export function isoLinkLabelAt(block: IsoLinkLabelBlock, c: IsoPt): IsoLinkLabelLayout {
  const pill = { x: c.x - block.w / 2, y: c.y - block.h / 2, w: block.w, h: block.h }
  const out: IsoTextLine[] = []
  let y = pill.y + 3
  for (const t of block.lines) {
    out.push({ text: t, x: c.x, y: y + ISO_LINK_FONT * 0.82, size: ISO_LINK_FONT, weight: 600, role: 'label' })
    y += LINK_LH
  }
  return { lines: out, pill, box: pill }
}

/** Boîte d'un lien (tracé + pointes, sans pastille). */
export function isoLinkRect(link: Pick<IsoLinkPlaced, 'path'>): IsoRect {
  const r = rectOfPoints(isoLinkPoints(link))
  return { x: r.x - 6, y: r.y - 6, w: r.w + 12, h: r.h + 12 }
}
