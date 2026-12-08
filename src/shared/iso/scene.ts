// Géométrie d'une scène isométrique mise en page, à l'écran (unités du viewBox) : dessins, étiquettes, ordre de
// tracé, pose des pastilles de liens selon l'état affiché, détection des collisions et cadrage. Utilisé par la mise
// en page, les tests (Node) et le rendu. Code pur, isomorphe, déterministe (parcours par ids triés).
import type { IsoLinkPlaced, IsoNodePlaced, IsoScene } from '../types.ts'
import { convexOverlap, rectOfPoints, rectPoints, rectUnion, type IsoPt, type IsoRect } from './project.ts'
import { isoNodeDrawing, type IsoDrawing } from './shapes.ts'
import {
  isoLinkLabelAt,
  isoLinkLabelBlock,
  isoLinkLabelCandidates,
  isoLinkPoints,
  isoLinkRect,
  isoNodeLabel,
  type IsoLabelLayout,
  type IsoLinkLabelBlock,
  type IsoLinkLabelLayout,
} from './labels.ts'

/** Marge (px de scène) exigée entre deux formes à l'écran : en deçà, elles « se touchent ». */
export const ISO_COLLISION_MARGIN = 3

export interface IsoNodeGeom {
  node: IsoNodePlaced
  drawing: IsoDrawing
  label: IsoLabelLayout
  /** Volume + étiquette. */
  box: IsoRect
}

export interface IsoLinkGeom {
  link: IsoLinkPlaced
  pts: IsoPt[]
  /** Texte de la pastille (null : lien sans libellé). */
  block: IsoLinkLabelBlock | null
  /** Places possibles de la pastille, dans l'ordre d'essai. */
  candidates: IsoPt[]
  /** Tracé + pointes (sans la pastille, posée selon l'état affiché). */
  box: IsoRect
}

export interface IsoSceneGeom {
  nodes: Map<string, IsoNodeGeom>
  links: Map<string, IsoLinkGeom>
  /** Ids des nœuds, de l'arrière vers l'avant (ordre de tracé). */
  order: string[]
  /** Toute la scène (volumes, étiquettes de nœuds, tracés). */
  bounds: IsoRect
  /** Sous-titres des nœuds affichés (false : étiquettes sans sous-titre, niveau de détail réduit). */
  subs: boolean
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Géométrie à l'écran d'une scène mise en page. `subs: false` : étiquettes des nœuds sans sous-titre (le nœud,
 *  lui, garde son `sub`). */
export function isoSceneGeometry(scene: Pick<IsoScene, 'nodes' | 'links'>, opts: { subs?: boolean } = {}): IsoSceneGeom {
  const subs = opts.subs !== false
  const nodes = new Map<string, IsoNodeGeom>()
  let bounds: IsoRect | null = null
  for (const node of scene.nodes) {
    const drawing = isoNodeDrawing(node)
    const label = isoNodeLabel(subs ? node : { ...node, sub: undefined }, drawing)
    const box = rectUnion(drawing.bounds, label.box)
    nodes.set(node.id, { node, drawing, label, box })
    bounds = rectUnion(bounds, box)
  }
  const links = new Map<string, IsoLinkGeom>()
  for (const link of scene.links) {
    const pts = isoLinkPoints(link)
    const block = isoLinkLabelBlock(link.label)
    const candidates = block ? isoLinkLabelCandidates(pts, block) : []
    const box = isoLinkRect(link)
    links.set(link.id, { link, pts, block, candidates, box })
    bounds = rectUnion(bounds, box)
  }
  const order = [...scene.nodes]
    .sort((a, b) => a.col + a.w / 2 + a.row + a.d / 2 - (b.col + b.w / 2 + b.row + b.d / 2) || a.col - b.col || byId(a.id, b.id))
    .map((n) => n.id)
  return { nodes, links, order, bounds: bounds ?? { x: 0, y: 0, w: 0, h: 0 }, subs }
}

// ───────────────────────── Formes à l'écran ─────────────────────────

/** Une forme convexe à l'écran, avec sa boîte (pré-test rapide). */
interface Shape {
  pts: IsoPt[]
  box: IsoRect
}

const shapeOf = (pts: IsoPt[]): Shape => ({ pts, box: rectOfPoints(pts) })
const rectShape = (r: IsoRect): Shape => ({ pts: rectPoints(r), box: r })

function touches(a: Shape, b: Shape, margin: number): boolean {
  if (a.box.x > b.box.x + b.box.w + margin || b.box.x > a.box.x + a.box.w + margin) return false
  if (a.box.y > b.box.y + b.box.h + margin || b.box.y > a.box.y + a.box.h + margin) return false
  return convexOverlap(a.pts, b.pts, -margin)
}

/** Formes d'un nœud : enveloppe du volume projeté, boîte de l'étiquette (titre + sous-titre). */
export function isoNodeShapes(n: IsoNodeGeom): { volume: IsoPt[]; label: IsoRect } {
  return { volume: n.drawing.hull, label: n.label.box }
}

const nodeShapes = (n: IsoNodeGeom): Shape[] => [shapeOf(n.drawing.hull), rectShape(n.label.box)]

/** Le segment [p, q] coupe-t-il le rectangle r ? */
function segmentHitsRect(p: IsoPt, q: IsoPt, r: IsoRect): boolean {
  let t0 = 0
  let t1 = 1
  const dx = q.x - p.x
  const dy = q.y - p.y
  const clip = (den: number, num: number) => {
    if (Math.abs(den) < 1e-12) return num >= 0
    const t = num / den
    if (den < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
    return true
  }
  return clip(-dx, p.x - r.x) && clip(dx, r.x + r.w - p.x) && clip(-dy, p.y - r.y) && clip(dy, r.y + r.h - p.y) && t0 <= t1
}

// ───────────────────────── Affichage ─────────────────────────

export interface IsoDisplayState {
  /** Items visibles (null : toute la scène). */
  visible: readonly string[] | null
  highlighted?: readonly string[]
  flows?: readonly { from: string; to: string }[]
  /** Pastilles des liens (défaut true). false : aucune (niveau de détail réduit) ; un tableau : seulement celles-là. */
  pills?: boolean | readonly string[]
}

export interface IsoDisplay {
  /** Nœuds affichés (ids triés). */
  nodes: string[]
  /** Liens affichés : visibles et dont les deux bouts le sont (ids triés). */
  links: string[]
  /** Pastilles posées. */
  labels: Map<string, IsoLinkLabelLayout>
  /** Liens affichés dont la pastille n'a trouvé aucune place libre : masquée, jamais superposée. */
  hidden: string[]
}

/** Lien qui porte un paquet : même sens, sinon sens inverse. */
function flowLinks(g: IsoSceneGeom, flows: readonly { from: string; to: string }[], shown: Set<string>): Set<string> {
  const out = new Set<string>()
  const list = [...shown].sort(byId)
  for (const f of flows) {
    const fwd = list.find((id) => g.links.get(id)!.link.from === f.from && g.links.get(id)!.link.to === f.to)
    const back = fwd ? undefined : list.find((id) => g.links.get(id)!.link.from === f.to && g.links.get(id)!.link.to === f.from)
    if (fwd ?? back) out.add((fwd ?? back)!)
  }
  return out
}

/**
 * Ce qui est affiché pour un état (visible, surlignés, paquets), et la place de chaque pastille de lien :
 * liens surlignés ou porteurs d'un paquet d'abord, puis les autres, chacun dans l'ordre des ids. Pour chaque
 * pastille, première place candidate qui ne touche ni un volume, ni une étiquette de nœud, ni une pastille déjà
 * posée (en évitant d'abord de recouvrir le tracé d'un autre lien) ; sans place libre, la pastille est masquée.
 */
export function isoDisplay(g: IsoSceneGeom, state: IsoDisplayState, margin = ISO_COLLISION_MARGIN): IsoDisplay {
  const vis = state.visible ? new Set(state.visible) : null
  const nodes = [...g.nodes.keys()].filter((id) => !vis || vis.has(id)).sort(byId)
  const nodeSet = new Set(nodes)
  const links = [...g.links.values()]
    .filter((l) => (!vis || vis.has(l.link.id)) && nodeSet.has(l.link.from) && nodeSet.has(l.link.to))
    .map((l) => l.link.id)
    .sort(byId)
  const linkSet = new Set(links)

  const hard: Shape[] = []
  for (const id of nodes) hard.push(...nodeShapes(g.nodes.get(id)!))

  const hl = new Set(state.highlighted ?? [])
  const carried = flowLinks(g, state.flows ?? [], linkSet)
  const first = links.filter((id) => hl.has(id) || carried.has(id))
  const rest = links.filter((id) => !hl.has(id) && !carried.has(id))

  const labels = new Map<string, IsoLinkLabelLayout>()
  const hidden: string[] = []
  const allowed = state.pills === false ? new Set<string>() : Array.isArray(state.pills) ? new Set(state.pills) : null
  for (const id of [...first, ...rest]) {
    const lg = g.links.get(id)!
    if (!lg.block || (allowed && !allowed.has(id))) continue
    const crossesOther = (r: IsoRect) => {
      for (const other of links) {
        if (other === id) continue
        const pts = g.links.get(other)!.pts
        for (let i = 1; i < pts.length; i++) if (segmentHitsRect(pts[i - 1]!, pts[i]!, r)) return true
      }
      return false
    }
    const free = (r: IsoRect) => {
      const s = rectShape(r)
      return !hard.some((h) => touches(s, h, margin))
    }
    let chosen: IsoLinkLabelLayout | null = null
    let fallback: IsoLinkLabelLayout | null = null
    for (const c of lg.candidates) {
      const lay = isoLinkLabelAt(lg.block, c)
      if (!free(lay.box)) continue
      if (!crossesOther(lay.box)) {
        chosen = lay
        break
      }
      fallback ??= lay
    }
    chosen ??= fallback
    if (!chosen) {
      hidden.push(id)
      continue
    }
    labels.set(id, chosen)
    hard.push(rectShape(chosen.box))
  }
  hidden.sort(byId)
  return { nodes, links, labels, hidden }
}

// ───────────────────────── Détection ─────────────────────────

export interface IsoCollision {
  a: string
  b: string
  /** nodes : volumes ou étiquettes de deux nœuds ; link-label : pastille d'un lien sur un nœud ou une autre pastille. */
  kind: 'nodes' | 'link-label'
}

/**
 * Collisions à l'écran entre les formes affichées : enveloppe projetée de chaque volume, boîte de chaque étiquette
 * de nœud, pastille de chaque lien à sa place. Deux formes se touchent si elles sont à moins de `margin` px.
 * Sans `display` : toute la scène, pastilles posées comme si tout était visible. Ordre fixe (ids triés).
 */
export function isoCollisions(g: IsoSceneGeom, display?: IsoDisplay, margin = ISO_COLLISION_MARGIN): IsoCollision[] {
  const d = display ?? isoDisplay(g, { visible: null }, margin)
  const out: IsoCollision[] = []
  const shapes = d.nodes.map((id) => nodeShapes(g.nodes.get(id)!))
  for (let i = 0; i < d.nodes.length; i++)
    for (let j = i + 1; j < d.nodes.length; j++)
      if (shapes[i]!.some((x) => shapes[j]!.some((y) => touches(x, y, margin)))) out.push({ a: d.nodes[i]!, b: d.nodes[j]!, kind: 'nodes' })
  const placed = [...d.labels.keys()].sort(byId)
  const boxes = placed.map((id) => rectShape(d.labels.get(id)!.box))
  for (let i = 0; i < placed.length; i++) {
    d.nodes.forEach((nid, k) => {
      if (shapes[k]!.some((s) => touches(boxes[i]!, s, margin))) out.push({ a: placed[i]!, b: nid, kind: 'link-label' })
    })
    for (let j = i + 1; j < placed.length; j++)
      if (touches(boxes[i]!, boxes[j]!, margin)) out.push({ a: placed[i]!, b: placed[j]!, kind: 'link-label' })
  }
  return out
}

/** Pastilles posées sur le tracé d'un autre lien affiché (gênant, pas interdit). */
export function isoLabelsOnLines(g: IsoSceneGeom, d: IsoDisplay): { label: string; line: string }[] {
  const out: { label: string; line: string }[] = []
  for (const id of [...d.labels.keys()].sort(byId)) {
    const r = d.labels.get(id)!.box
    for (const other of d.links) {
      if (other === id) continue
      const pts = g.links.get(other)!.pts
      for (let i = 1; i < pts.length; i++)
        if (segmentHitsRect(pts[i - 1]!, pts[i]!, r)) {
          out.push({ label: id, line: other })
          break
        }
    }
  }
  return out
}

// ───────────────────────── Cadrage ─────────────────────────

/** Boîtes écran (unités du viewBox) d'un élément affiché. */
export interface IsoElementBox {
  kind: 'node' | 'link'
  /** Tout l'élément : ce qu'une caméra cadre. */
  box: IsoRect
  /** Nœud : boîte de l'enveloppe projetée du volume (celle de la détection) ; lien : tracé et pointes. */
  body: IsoRect
  /** Nœud : étiquette (titre + sous-titre) ; lien : pastille à sa place, null si masquée ou sans libellé. */
  label: IsoRect | null
}

/**
 * Boîtes écran des éléments affichés, par id (nœuds puis liens, ids triés) : les formes de la détection de
 * collisions (volumes, étiquettes, pastilles posées), plus le tracé des liens. Pour la caméra (fitCamera, useCamera).
 * Sans `display` : toute la scène, pastilles posées comme si tout était visible.
 */
export function isoElementBoxes(g: IsoSceneGeom, display?: IsoDisplay): Map<string, IsoElementBox> {
  const d = display ?? isoDisplay(g, { visible: null })
  const out = new Map<string, IsoElementBox>()
  for (const id of d.nodes) {
    const n = g.nodes.get(id)!
    const body = rectOfPoints(n.drawing.hull)
    out.set(id, { kind: 'node', box: rectUnion(n.box, body), body, label: n.label.box })
  }
  for (const id of d.links) {
    const l = g.links.get(id)!
    const label = d.labels.get(id)?.box ?? null
    out.set(id, { kind: 'link', box: label ? rectUnion(l.box, label) : l.box, body: l.box, label })
  }
  return out
}

/** Boîte englobant des items (nœuds : volume + étiquette ; liens : tracé + pastille posée). `null` : tout l'affiché. */
export function isoItemsBounds(g: IsoSceneGeom, ids: readonly string[] | null, display?: IsoDisplay): IsoRect | null {
  const list = ids ?? (display ? [...display.nodes, ...display.links] : [...g.nodes.keys(), ...g.links.keys()])
  let r: IsoRect | null = null
  for (const id of list) {
    const n = g.nodes.get(id)
    if (n) r = rectUnion(r, n.box)
    const l = g.links.get(id)
    if (l) {
      r = rectUnion(r, l.box)
      const lab = display?.labels.get(id)
      if (lab) r = rectUnion(r, lab.box)
    }
  }
  return r
}

/** Compatibilité : collisions entre nœuds seulement (ancien contrôle), ou avec les pastilles (`links`). */
export function isoOverlaps(g: IsoSceneGeom, opts?: { links?: boolean }): IsoCollision[] {
  const all = isoCollisions(g)
  return opts?.links ? all : all.filter((c) => c.kind === 'nodes')
}
