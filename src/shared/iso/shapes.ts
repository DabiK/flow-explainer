// Volumes 2,5D par sorte de nœud (IsoKind) : primitives SVG (chemins + rôle de remplissage) et boîtes à l'écran.
// Partagé par la mise en page (contrôle des chevauchements, cadrage) et le rendu (<IsoStage>) : mêmes formes,
// mêmes boîtes. Code pur, isomorphe.
import type { IsoIcon, IsoKind, IsoNodePlaced } from '../types.ts'
import {
  ISO_U,
  ISO_Z,
  convexHull,
  isoBoxFaces,
  isoCylinder,
  isoEllipse,
  isoFloorMatrix,
  isoFrontArc,
  isoPrism,
  isoProject,
  polyPath,
  r2,
  rectOfPoints,
  rectUnion,
  roundedPath,
  type IsoBox,
  type IsoPt,
  type IsoRect,
} from './project.ts'

/** Rôle de remplissage, résolu par le rendu en dégradés de la teinte du nœud. */
export type IsoFill = 'top' | 'left' | 'right' | 'cyl' | 'decal' | 'ink' | 'paper' | 'screen' | 'white' | 'none'

export interface IsoPart {
  d: string
  fill: IsoFill
  opacity?: number
  stroke?: 'ink' | 'rim' | 'shade' | 'decal'
  width?: number
}

export interface IsoEllipseSpec {
  cx: number
  cy: number
  rx: number
  ry: number
}

export interface IsoDrawing {
  /** Ombre de contact au sol (flou appliqué par le rendu). */
  shadow: string
  parts: IsoPart[]
  /** Contour encre de la silhouette. */
  outline: string
  /** Pictogramme posé à plat sur une face (transform SVG pour un pictogramme 24 × 24). */
  decal?: { icon: IsoIcon; transform: string }
  /** Pictogramme debout, centré sur la face du dessus (gros volumes). */
  icon?: { icon: IsoIcon; x: number; y: number; size: number }
  /** Halo au sol (agent). */
  halo?: IsoEllipseSpec
  /** Anneau de surlignage au sol. */
  ring: IsoEllipseSpec
  /** Boîte du volume à l'écran (sans l'étiquette). */
  bounds: IsoRect
  /** Enveloppe convexe du volume à l'écran (contrôle fin des chevauchements). */
  hull: IsoPt[]
  /** Centre de la face du dessus. */
  top: IsoPt
  /** Plus haut point du volume (y écran). */
  peak: number
  /** Distance verticale entre le centre du dessus et le bas de la face avant (place pour le texte). */
  frontDepth: number
}

export interface IsoKindSpec {
  /** Emprise par défaut (cases). */
  w: number
  d: number
  /** Hauteur par défaut (unités de hauteur). */
  h: number
  /** Étiquette imprimée sur l'avant du volume, ou pastille flottante au-dessus. */
  label: 'front' | 'pill'
  /** Pictogramme posé à plat par défaut. */
  decal?: IsoIcon
}

export const ISO_KIND_SPECS: Record<IsoKind, IsoKindSpec> = {
  block: { w: 2, d: 2, h: 1.6, label: 'front' },
  agent: { w: 2, d: 2, h: 1.7, label: 'front' },
  service: { w: 2, d: 2, h: 1.5, label: 'front' },
  store: { w: 2, d: 2, h: 1.6, label: 'front' },
  client: { w: 2, d: 2, h: 0.25, label: 'pill' },
  tool: { w: 2, d: 2, h: 1.0, label: 'pill', decal: 'wrench' },
  queue: { w: 2, d: 2, h: 0.55, label: 'pill' },
  cache: { w: 2, d: 2, h: 0.45, label: 'pill', decal: 'bolt' },
  person: { w: 2, d: 2, h: 0.3, label: 'pill', decal: 'user' },
  document: { w: 2, d: 2, h: 0.1, label: 'pill' },
  gate: { w: 2, d: 2, h: 1.35, label: 'pill' },
  slab: { w: 3, d: 3, h: 0.3, label: 'pill' },
}

const RADIUS = 6
const ICON_SIZE = 24

type NodeGeom = Pick<IsoNodePlaced, 'kind' | 'col' | 'row' | 'w' | 'd' | 'h' | 'icon'>

function shadowOf(pts: IsoPt[], dy = 7): string {
  return roundedPath(
    pts.map((p) => ({ x: p.x, y: p.y + dy })),
    RADIUS + 2,
  )
}

function insetBox(n: NodeGeom, inset: number, h: number, z = 0): IsoBox {
  const i = Math.min(inset, n.w / 2 - 0.1, n.d / 2 - 0.1)
  return { col: n.col + i, row: n.row + i, w: n.w - 2 * i, d: n.d - 2 * i, z, h }
}

/** Pavé arrondi façon « jouet » : silhouette teinte gauche, face droite plus sombre, dessus clair, reflets. */
function boxParts(b: IsoBox, opts?: { gloss?: boolean; radius?: number }): { parts: IsoPart[]; outline: string; faces: ReturnType<typeof isoBoxFaces> } {
  const f = isoBoxFaces(b)
  const rad = opts?.radius ?? RADIUS
  const parts: IsoPart[] = [
    { d: roundedPath(f.outline, rad), fill: 'left' },
    { d: roundedPath(f.right, rad * 0.8), fill: 'right' },
    { d: roundedPath(f.top, rad), fill: 'top' },
  ]
  if (opts?.gloss !== false && b.w * b.d >= 1) {
    const c = isoProject(b.col + b.w / 2, b.row + b.d / 2, b.z + b.h)
    const k = 0.72
    parts.push({ d: roundedPath(f.top.map((p) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k - 2 })), rad), fill: 'white', opacity: 0.28 })
  }
  // Reflet sur les arêtes avant du dessus, et ombre douce juste dessous.
  const rimDown = (dy: number) => polyPath(f.rim.map((p) => ({ x: p.x, y: p.y + dy })), false)
  parts.push({ d: rimDown(1.4), fill: 'none', stroke: 'rim', width: 1.6 })
  parts.push({ d: rimDown(3.4), fill: 'none', stroke: 'shade', width: 2.2 })
  // Arête verticale avant, discrète.
  parts.push({ d: polyPath([f.front.top, f.front.bottom], false), fill: 'none', stroke: 'shade', width: 1.2 })
  return { parts, outline: roundedPath(f.outline, rad), faces: f }
}

function ringFor(n: NodeGeom): IsoEllipseSpec {
  const e = isoEllipse(n.col + n.w / 2, n.row + n.d / 2, Math.max(n.w, n.d) * 0.72)
  return { cx: r2(e.cx), cy: r2(e.cy), rx: r2(e.rx), ry: r2(e.ry) }
}

function flatDecal(icon: IsoIcon, col: number, row: number, z: number, sizeCells: number): { icon: IsoIcon; transform: string } {
  // Le pictogramme (24 × 24) est centré en (col, row) et posé à plat : u → +col, v → +row.
  const s = sizeCells / ICON_SIZE
  return { icon, transform: isoFloorMatrix(col - sizeCells / 2, row - sizeCells / 2, z, s) }
}

/** Dessin du volume d'un nœud placé. */
export function isoNodeDrawing(n: NodeGeom): IsoDrawing {
  const kind = n.kind
  const spec = ISO_KIND_SPECS[kind] ?? ISO_KIND_SPECS.block
  const cc = n.col + n.w / 2
  const rc = n.row + n.d / 2
  const ring = ringFor(n)
  const decalIcon = n.icon ?? spec.decal
  let parts: IsoPart[] = []
  let outline = ''
  let shadow = ''
  let bounds: IsoRect
  let top: IsoPt
  let frontDepth: number
  let decal: IsoDrawing['decal']
  let icon: IsoDrawing['icon']
  let halo: IsoEllipseSpec | undefined
  let hullPts: IsoPt[] = []

  switch (kind) {
    case 'store': {
      const radius = Math.min(n.w, n.d) * 0.47
      const cyl = isoCylinder(cc, rc, radius, 0, n.h)
      shadow = cyl.outline.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x, y) => `${x},${r2(Number(y) + 7)}`)
      parts = [{ d: cyl.side, fill: 'cyl' }]
      // Trois disques empilés : séparations (reflet clair + trait d'ombre).
      for (const k of [1, 2]) {
        const z = (n.h * k) / 3
        parts.push({ d: isoFrontArc(cc, rc, radius, z), fill: 'none', stroke: 'shade', width: 2.4 })
        parts.push({ d: isoFrontArc(cc, rc, radius, z - 0.06), fill: 'none', stroke: 'rim', width: 1.4 })
      }
      const t = cyl.top
      parts.push({ d: ellipsePath(t), fill: 'top' })
      parts.push({ d: ellipsePath({ cx: t.cx, cy: t.cy - 1.5, rx: t.rx * 0.7, ry: t.ry * 0.62 }), fill: 'white', opacity: 0.3 })
      parts.push({ d: isoFrontArc(cc, rc, radius, n.h - 0.05), fill: 'none', stroke: 'rim', width: 1.6 })
      outline = cyl.outline
      bounds = cyl.bounds
      hullPts = [...ellipsePts(cyl.top), ...ellipsePts(cyl.bottom)]
      top = { x: t.cx, y: t.cy }
      frontDepth = t.ry
      break
    }
    case 'service': {
      const radius = Math.min(n.w, n.d) * 0.5
      const pr = isoPrism(cc, rc, radius, 0, n.h, 6, 15)
      shadow = shadowOf(pr.outline)
      parts = [{ d: roundedPath(pr.outline, RADIUS), fill: 'left' }]
      for (const f of pr.faces) {
        if (f.side === 1) parts.push({ d: roundedPath(f.pts, RADIUS * 0.6), fill: 'right' })
        else if (f.side === 0) parts.push({ d: roundedPath(f.pts, RADIUS * 0.6), fill: 'right', opacity: 0.45 })
      }
      parts.push({ d: roundedPath(pr.top, RADIUS), fill: 'top' })
      const tc = isoProject(cc, rc, n.h)
      parts.push({ d: roundedPath(pr.top.map((p) => ({ x: tc.x + (p.x - tc.x) * 0.7, y: tc.y + (p.y - tc.y) * 0.7 - 2 })), RADIUS), fill: 'white', opacity: 0.28 })
      // Arêtes verticales visibles, discrètes.
      for (const f of pr.faces) parts.push({ d: polyPath([f.pts[0]!, f.pts[3]!], false), fill: 'none', stroke: 'shade', width: 1.2 })
      const frontTop = pr.faces.flatMap((f) => [f.pts[0]!, f.pts[1]!])
      parts.push({ d: polyPath(dedupe(frontTop).sort((a, b) => a.x - b.x).map((p) => ({ x: p.x, y: p.y + 1.4 })), false), fill: 'none', stroke: 'rim', width: 1.6 })
      outline = roundedPath(pr.outline, RADIUS)
      bounds = rectOfPoints(pr.outline)
      hullPts = pr.outline
      top = tc
      frontDepth = Math.max(...pr.top.map((p) => p.y)) - tc.y
      break
    }
    case 'client': {
      const slab = insetBox(n, 0.05, n.h)
      const s = boxParts(slab)
      parts = [...s.parts]
      outline = s.outline
      shadow = shadowOf(s.faces.outline)
      // Portable : socle fin et écran debout (tourné vers l'avant gauche).
      const bw = Math.min(1.3, n.w * 0.62)
      const bd = Math.min(1.0, n.d * 0.5)
      const base: IsoBox = { col: cc - bw / 2, row: rc - bd / 2 + 0.12, w: bw, d: bd, z: n.h, h: 0.07 }
      const b = boxParts(base, { gloss: false, radius: 3 })
      parts.push(...b.parts, { d: b.outline, fill: 'none', stroke: 'ink', width: 1.6 })
      // Touches (décor à plat).
      for (let i = 0; i < 3; i++) {
        const r0 = base.row + 0.18 + i * 0.2
        const p = [isoProject(base.col + 0.15, r0, n.h + 0.07), isoProject(base.col + bw - 0.15, r0, n.h + 0.07)]
        parts.push({ d: polyPath(p, false), fill: 'none', stroke: 'shade', width: 1.6 })
      }
      const sr = base.row // écran sur l'arête arrière du socle
      const sh = 0.95
      const tilt = 0.18
      const scr = [
        isoProject(base.col, sr - tilt, n.h + 0.07 + sh),
        isoProject(base.col + bw, sr - tilt, n.h + 0.07 + sh),
        isoProject(base.col + bw, sr, n.h + 0.07),
        isoProject(base.col, sr, n.h + 0.07),
      ]
      parts.push({ d: roundedPath(scr, 3), fill: 'ink' })
      const inner = insetQuad(scr, 0.1)
      parts.push({ d: roundedPath(inner, 2), fill: 'screen' })
      parts.push({ d: roundedPath(scr, 3), fill: 'none', stroke: 'ink', width: 1.6 })
      bounds = rectUnion(rectOfPoints(s.faces.outline), rectOfPoints(scr))
      hullPts = [...s.faces.outline, ...scr]
      top = isoProject(cc, rc, n.h)
      frontDepth = 0
      break
    }
    case 'queue': {
      shadow = ''
      const sw = 0.42
      const sd = Math.min(1.3, n.d * 0.65)
      const gap = (n.w - 3 * sw) / 4
      const outlines: IsoPt[] = []
      for (let i = 0; i < 3; i++) {
        const bx: IsoBox = { col: n.col + gap + i * (sw + gap), row: rc - sd / 2, w: sw, d: sd, z: 0, h: n.h }
        const b = boxParts(bx, { gloss: false, radius: 3 })
        shadow += `${shadowOf(b.faces.outline, 5)} `
        parts.push(...b.parts, { d: b.outline, fill: 'none', stroke: 'ink', width: 1.7 })
        outlines.push(...b.faces.outline)
      }
      shadow = shadow.trim()
      bounds = rectOfPoints(outlines)
      hullPts = outlines
      top = isoProject(cc, rc, n.h)
      frontDepth = 0
      outline = ''
      break
    }
    case 'person': {
      const radius = Math.min(n.w, n.d) * 0.3
      const cyl = isoCylinder(cc, rc, radius, 0, n.h)
      shadow = ellipsePath({ cx: cyl.bottom.cx, cy: cyl.bottom.cy + 4, rx: cyl.bottom.rx * 1.05, ry: cyl.bottom.ry * 1.05 })
      parts = [{ d: cyl.side, fill: 'cyl' }, { d: ellipsePath(cyl.top), fill: 'top' }]
      parts.push({ d: isoFrontArc(cc, rc, radius, n.h - 0.04), fill: 'none', stroke: 'rim', width: 1.5 })
      outline = cyl.outline
      bounds = cyl.bounds
      hullPts = [...ellipsePts(cyl.top), ...ellipsePts(cyl.bottom)]
      top = { x: cyl.top.cx, y: cyl.top.cy }
      frontDepth = 0
      decal = flatDecal(decalIcon ?? 'user', cc, rc, n.h, radius * 1.35)
      break
    }
    case 'document': {
      const z0 = 0.32
      const dw = Math.min(1.15, n.w * 0.6)
      const dd = Math.min(1.45, n.d * 0.74)
      const c0 = cc - dw / 2
      const c1 = cc + dw / 2
      const r0 = rc - dd / 2
      const r1 = rc + dd / 2
      const fold = 0.32
      const zt = z0 + n.h
      const P = isoProject
      const topPts = [P(c0, r0, zt), P(c1 - fold, r0, zt), P(c1, r0 + fold, zt), P(c1, r1, zt), P(c0, r1, zt)]
      const left = [P(c0, r1, zt), P(c1, r1, zt), P(c1, r1, z0), P(c0, r1, z0)]
      const right = [P(c1, r0 + fold, zt), P(c1, r1, zt), P(c1, r1, z0), P(c1, r0 + fold, z0)]
      const sil = [P(c0, r0, zt), P(c1 - fold, r0, zt), P(c1, r0 + fold, zt), P(c1, r0 + fold, z0), P(c1, r1, z0), P(c0, r1, z0), P(c0, r1, zt)]
      // Ombre portée au sol (la feuille flotte un peu).
      shadow = roundedPath([P(c0 + 0.08, r0 + 0.1, 0), P(c1 + 0.08, r0 + 0.1, 0), P(c1 + 0.08, r1 + 0.1, 0), P(c0 + 0.08, r1 + 0.1, 0)], 3)
      parts = [
        { d: roundedPath(left, 2), fill: 'left' },
        { d: roundedPath(right, 2), fill: 'right' },
        { d: roundedPath(topPts, 2), fill: 'paper' },
        { d: polyPath([P(c1 - fold, r0, zt), P(c1 - fold, r0 + fold, zt), P(c1, r0 + fold, zt)]), fill: 'top', stroke: 'ink', width: 1.4 },
      ]
      // Lignes de texte imprimées.
      for (let i = 0; i < 4; i++) {
        const rr = r0 + 0.32 + i * 0.24
        const end = i === 3 ? c0 + dw * 0.55 : c1 - 0.18
        parts.push({ d: polyPath([P(c0 + 0.16, rr, zt), P(end, rr, zt)], false), fill: 'none', stroke: 'decal', width: 2 })
      }
      outline = roundedPath(sil, 2)
      bounds = rectUnion(rectOfPoints(sil), rectOfPoints([P(c0, r0, 0), P(c1, r1, 0)]))
      hullPts = [...sil, P(c0, r0, 0), P(c1, r0, 0), P(c1, r1, 0), P(c0, r1, 0)]
      top = P(cc, rc, zt)
      frontDepth = 0
      if (n.icon) decal = flatDecal(n.icon, c0 + 0.3, r0 + 0.3, zt, 0.42)
      break
    }
    case 'gate': {
      const wd = Math.min(0.42, n.d * 0.22)
      const bx: IsoBox = { col: n.col + 0.1, row: rc - wd / 2, w: n.w - 0.2, d: wd, z: 0, h: n.h }
      const b = boxParts(bx, { gloss: false, radius: 4 })
      shadow = shadowOf(b.faces.outline, 6)
      parts = [...b.parts]
      // Bandes de barrière sur la grande face (gauche).
      const bands = 5
      for (let i = 0; i < bands; i += 2) {
        const u0 = bx.col + (bx.w * i) / bands
        const u1 = bx.col + (bx.w * (i + 1)) / bands
        const r1 = bx.row + bx.d
        const q = [isoProject(u0, r1, bx.h * 0.86), isoProject(u1, r1, bx.h * 0.86), isoProject(u1, r1, bx.h * 0.14), isoProject(u0, r1, bx.h * 0.14)]
        parts.push({ d: polyPath(q), fill: 'decal', opacity: 0.55 })
      }
      outline = b.outline
      bounds = rectOfPoints(b.faces.outline)
      hullPts = b.faces.outline
      top = isoProject(cc, rc, n.h)
      frontDepth = 0
      break
    }
    default: {
      // block, agent, tool, cache, slab
      const inset = kind === 'tool' ? 0.35 : kind === 'cache' ? 0.15 : kind === 'agent' ? 0.04 : 0
      const bx = insetBox(n, inset, n.h)
      const b = boxParts(bx)
      parts = b.parts
      outline = b.outline
      shadow = shadowOf(b.faces.outline)
      bounds = rectOfPoints(b.faces.outline)
      hullPts = b.faces.outline
      top = isoProject(cc, rc, n.h)
      frontDepth = ((bx.w + bx.d) * ISO_U) / 4
      if (kind === 'agent') {
        const e = isoEllipse(cc, rc, Math.max(n.w, n.d) * 0.86)
        halo = { cx: r2(e.cx), cy: r2(e.cy), rx: r2(e.rx), ry: r2(e.ry) }
        bounds = rectUnion(bounds, { x: e.cx - e.rx, y: e.cy - e.ry, w: 2 * e.rx, h: 2 * e.ry })
        hullPts = [...hullPts, ...ellipsePts(e)]
      }
      if (kind === 'tool' || kind === 'cache') {
        const size = Math.min(bx.w, bx.d) * 0.72
        decal = flatDecal(decalIcon ?? (kind === 'tool' ? 'wrench' : 'bolt'), cc, rc, n.h, size)
      } else if (kind === 'slab') {
        if (n.icon) decal = flatDecal(n.icon, n.col + 0.75, n.row + 0.75, n.h, 0.9)
      } else if (n.icon) {
        icon = { icon: n.icon, x: top.x, y: top.y, size: ICON_SIZE }
      }
    }
  }

  const peak = bounds.y
  const hull = convexHull(hullPts.map((p) => ({ x: r2(p.x), y: r2(p.y) })))
  return { shadow, parts, outline, decal, icon, halo, ring, bounds, hull, top: { x: r2(top.x), y: r2(top.y) }, peak, frontDepth }
}

function dedupe(pts: IsoPt[]): IsoPt[] {
  const seen = new Set<string>()
  return pts.filter((p) => {
    const k = `${r2(p.x)},${r2(p.y)}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function insetQuad(q: IsoPt[], k: number): IsoPt[] {
  const cx = q.reduce((s, p) => s + p.x, 0) / q.length
  const cy = q.reduce((s, p) => s + p.y, 0) / q.length
  return q.map((p) => ({ x: p.x + (cx - p.x) * k * 1.6, y: p.y + (cy - p.y) * k * 2.2 }))
}

function ellipsePts(e: IsoEllipseSpec, n = 16): IsoPt[] {
  const out: IsoPt[] = []
  for (let k = 0; k < n; k++) {
    const a = (k * 2 * Math.PI) / n
    out.push({ x: e.cx + e.rx * Math.cos(a), y: e.cy + e.ry * Math.sin(a) })
  }
  return out
}

export function ellipsePath(e: IsoEllipseSpec): string {
  const { cx, cy, rx, ry } = e
  return `M${r2(cx - rx)},${r2(cy)} A${r2(rx)},${r2(ry)} 0 1 0 ${r2(cx + rx)},${r2(cy)} A${r2(rx)},${r2(ry)} 0 1 0 ${r2(cx - rx)},${r2(cy)} Z`
}

/** Hauteur d'unité → px (pour le calcul de la place du texte sur l'avant). */
export const ISO_Z_PX = ISO_Z
