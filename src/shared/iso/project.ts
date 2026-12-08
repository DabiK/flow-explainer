// Projection isométrique 2:1 (dimétrique) et géométrie des faces. Code pur, isomorphe (Node et navigateur).
// Repère : col descend vers la droite de l'écran, row descend vers la gauche, z monte.
//   x écran = (col − row) · U        (U = demi-largeur d'une case, W = 2U)
//   y écran = (col + row) · U/2 − z · Z
export const ISO_U = 28
/** px de scène par unité de hauteur. */
export const ISO_Z = 28

export interface IsoPt {
  x: number
  y: number
}

export interface IsoRect {
  x: number
  y: number
  w: number
  h: number
}

export function isoProject(col: number, row: number, z = 0): IsoPt {
  return { x: (col - row) * ISO_U, y: ((col + row) * ISO_U) / 2 - z * ISO_Z }
}

/** Arrondi stable (2 décimales) : chemins SVG identiques d'un rendu à l'autre. */
export function r2(n: number): number {
  return Math.round(n * 100) / 100 + 0
}

export function rectOfPoints(pts: readonly IsoPt[]): IsoRect {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of pts) {
    if (p.x < x0) x0 = p.x
    if (p.y < y0) y0 = p.y
    if (p.x > x1) x1 = p.x
    if (p.y > y1) y1 = p.y
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 0, h: 0 }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function rectUnion(a: IsoRect | null, b: IsoRect): IsoRect {
  if (!a) return { ...b }
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

export function rectPad(r: IsoRect, p: number): IsoRect {
  return { x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p }
}

/** Les deux rectangles se recouvrent-ils (de plus de `tol` px dans les deux sens) ? */
export function rectsOverlap(a: IsoRect, b: IsoRect, tol = 0): boolean {
  return a.x + a.w - tol > b.x && b.x + b.w - tol > a.x && a.y + a.h - tol > b.y && b.y + b.h - tol > a.y
}

// ── Chemins SVG ──

export function polyPath(pts: readonly IsoPt[], closed = true): string {
  if (!pts.length) return ''
  const body = pts.map((p, i) => `${i ? 'L' : 'M'}${r2(p.x)},${r2(p.y)}`).join(' ')
  return closed ? `${body} Z` : body
}

/** Polygone fermé aux coins arrondis (courbes quadratiques), rayon borné par la moitié des côtés. */
export function roundedPath(pts: readonly IsoPt[], radius: number): string {
  const n = pts.length
  if (n < 3 || radius <= 0) return polyPath(pts)
  const parts: string[] = []
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!
    const cur = pts[i]!
    const next = pts[(i + 1) % n]!
    const l1 = Math.hypot(cur.x - prev.x, cur.y - prev.y)
    const l2 = Math.hypot(next.x - cur.x, next.y - cur.y)
    const r = Math.min(radius, l1 / 2, l2 / 2)
    const a = l1 > 0 ? { x: cur.x + ((prev.x - cur.x) * r) / l1, y: cur.y + ((prev.y - cur.y) * r) / l1 } : cur
    const b = l2 > 0 ? { x: cur.x + ((next.x - cur.x) * r) / l2, y: cur.y + ((next.y - cur.y) * r) / l2 } : cur
    parts.push(`${i ? 'L' : 'M'}${r2(a.x)},${r2(a.y)} Q${r2(cur.x)},${r2(cur.y)} ${r2(b.x)},${r2(b.y)}`)
  }
  return `${parts.join(' ')} Z`
}

/** Polyligne ouverte aux angles arrondis (liens au sol). */
export function roundedPolyline(pts: readonly IsoPt[], radius: number): string {
  const n = pts.length
  if (n < 2) return ''
  if (n === 2 || radius <= 0) return polyPath(pts, false)
  const parts = [`M${r2(pts[0]!.x)},${r2(pts[0]!.y)}`]
  for (let i = 1; i < n - 1; i++) {
    const prev = pts[i - 1]!
    const cur = pts[i]!
    const next = pts[i + 1]!
    const l1 = Math.hypot(cur.x - prev.x, cur.y - prev.y)
    const l2 = Math.hypot(next.x - cur.x, next.y - cur.y)
    const r = Math.min(radius, l1 / 2, l2 / 2)
    const a = l1 > 0 ? { x: cur.x + ((prev.x - cur.x) * r) / l1, y: cur.y + ((prev.y - cur.y) * r) / l1 } : cur
    const b = l2 > 0 ? { x: cur.x + ((next.x - cur.x) * r) / l2, y: cur.y + ((next.y - cur.y) * r) / l2 } : cur
    parts.push(`L${r2(a.x)},${r2(a.y)} Q${r2(cur.x)},${r2(cur.y)} ${r2(b.x)},${r2(b.y)}`)
  }
  const last = pts[n - 1]!
  parts.push(`L${r2(last.x)},${r2(last.y)}`)
  return parts.join(' ')
}

// ── Volumes ──

/** Pavé au sol : [col, col+w] × [row, row+d] × [z, z+h]. */
export interface IsoBox {
  col: number
  row: number
  w: number
  d: number
  z: number
  h: number
}

export interface IsoBoxFaces {
  top: IsoPt[] // arrière, droite, avant, gauche
  /** Face row = row+d (tournée vers le bas gauche de l'écran). */
  left: IsoPt[]
  /** Face col = col+w (tournée vers le bas droit de l'écran). */
  right: IsoPt[]
  /** Silhouette (hexagone). */
  outline: IsoPt[]
  /** Arêtes avant du dessus et arête verticale avant (reflets). */
  rim: IsoPt[]
  front: { top: IsoPt; bottom: IsoPt }
}

export function isoBoxFaces(b: IsoBox): IsoBoxFaces {
  const c0 = b.col
  const c1 = b.col + b.w
  const r0 = b.row
  const r1 = b.row + b.d
  const z0 = b.z
  const z1 = b.z + b.h
  const P = isoProject
  const top = [P(c0, r0, z1), P(c1, r0, z1), P(c1, r1, z1), P(c0, r1, z1)]
  const left = [P(c0, r1, z1), P(c1, r1, z1), P(c1, r1, z0), P(c0, r1, z0)]
  const right = [P(c1, r0, z1), P(c1, r1, z1), P(c1, r1, z0), P(c1, r0, z0)]
  const outline = [P(c0, r0, z1), P(c1, r0, z1), P(c1, r0, z0), P(c1, r1, z0), P(c0, r1, z0), P(c0, r1, z1)]
  const rim = [P(c0, r1, z1), P(c1, r1, z1), P(c1, r0, z1)]
  return { top, left, right, outline, rim, front: { top: P(c1, r1, z1), bottom: P(c1, r1, z0) } }
}

/** Ellipse projetée d'un cercle au sol de rayon `radius` (en cases), centré en (col, row), à la hauteur z. */
export function isoEllipse(col: number, row: number, radius: number, z = 0): { cx: number; cy: number; rx: number; ry: number } {
  const c = isoProject(col, row, z)
  const rx = Math.SQRT2 * radius * ISO_U
  return { cx: c.x, cy: c.y, rx, ry: rx / 2 }
}

export interface IsoCylinder {
  top: { cx: number; cy: number; rx: number; ry: number }
  bottom: { cx: number; cy: number; rx: number; ry: number }
  /** Côté visible + demi-ellipse basse (silhouette sans le dessus). */
  side: string
  /** Silhouette complète. */
  outline: string
  bounds: IsoRect
}

export function isoCylinder(col: number, row: number, radius: number, z: number, h: number): IsoCylinder {
  const top = isoEllipse(col, row, radius, z + h)
  const bottom = isoEllipse(col, row, radius, z)
  const { rx, ry } = top
  const side =
    `M${r2(top.cx - rx)},${r2(top.cy)} L${r2(bottom.cx - rx)},${r2(bottom.cy)} ` +
    `A${r2(rx)},${r2(ry)} 0 0 0 ${r2(bottom.cx + rx)},${r2(bottom.cy)} L${r2(top.cx + rx)},${r2(top.cy)} ` +
    `A${r2(rx)},${r2(ry)} 0 0 1 ${r2(top.cx - rx)},${r2(top.cy)} Z`
  const outline =
    `M${r2(top.cx - rx)},${r2(top.cy)} A${r2(rx)},${r2(ry)} 0 0 1 ${r2(top.cx + rx)},${r2(top.cy)} ` +
    `L${r2(bottom.cx + rx)},${r2(bottom.cy)} A${r2(rx)},${r2(ry)} 0 0 1 ${r2(bottom.cx - rx)},${r2(bottom.cy)} Z`
  return { top, bottom, side, outline, bounds: { x: top.cx - rx, y: top.cy - ry, w: 2 * rx, h: bottom.cy + ry - (top.cy - ry) } }
}

/** Demi-ellipse avant (arc visible) à la hauteur z : séparation entre disques empilés. */
export function isoFrontArc(col: number, row: number, radius: number, z: number): string {
  const e = isoEllipse(col, row, radius, z)
  return `M${r2(e.cx - e.rx)},${r2(e.cy)} A${r2(e.rx)},${r2(e.ry)} 0 0 0 ${r2(e.cx + e.rx)},${r2(e.cy)}`
}

export interface IsoPrismFace {
  pts: IsoPt[]
  /** -1 : tournée vers la gauche ; 0 : face avant ; 1 : vers la droite. */
  side: number
}

/** Prisme à base polygonale régulière (n côtés), centré au sol en (col, row). */
export function isoPrism(
  col: number,
  row: number,
  radius: number,
  z: number,
  h: number,
  sides = 6,
  startDeg = 15,
): { top: IsoPt[]; faces: IsoPrismFace[]; outline: IsoPt[] } {
  const base: [number, number][] = []
  for (let k = 0; k < sides; k++) {
    const a = ((startDeg + (k * 360) / sides) * Math.PI) / 180
    base.push([col + radius * Math.cos(a), row + radius * Math.sin(a)])
  }
  const top = base.map(([c, r]) => isoProject(c, r, z + h))
  const faces: IsoPrismFace[] = []
  for (let k = 0; k < sides; k++) {
    const [ca, ra] = base[k]!
    const [cb, rb] = base[(k + 1) % sides]!
    // Normale sortante (au sol) ; visible si elle regarde vers l'avant de l'écran (+col +row).
    const nc = rb - ra
    const nr = -(cb - ca)
    const len = Math.hypot(nc, nr) || 1
    const facing = (nc + nr) / len
    if (facing <= 0.05) continue
    const lr = (nc - nr) / len // > 0 : vers +col (droite de l'écran)
    faces.push({
      pts: [isoProject(ca, ra, z + h), isoProject(cb, rb, z + h), isoProject(cb, rb, z), isoProject(ca, ra, z)],
      side: lr > 0.35 ? 1 : lr < -0.35 ? -1 : 0,
    })
  }
  // Silhouette : enveloppe convexe des sommets haut et bas.
  const all = [...top, ...base.map(([c, r]) => isoProject(c, r, z))]
  return { top, faces, outline: convexHull(all) }
}

/** Enveloppe convexe (Andrew), sens horaire à l'écran. */
export function convexHull(points: readonly IsoPt[]): IsoPt[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (pts.length < 3) return pts
  const cross = (o: IsoPt, a: IsoPt, b: IsoPt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: IsoPt[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: IsoPt[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop()
    upper.push(p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/** Matrice SVG qui pose un repère 2D (u vers +col, v vers +row, unité = 1 case) à plat sur le plan z. */
export function isoFloorMatrix(col: number, row: number, z: number, scale = 1): string {
  const o = isoProject(col, row, z)
  const a = ISO_U * scale
  const b = (ISO_U / 2) * scale
  const c = -ISO_U * scale
  const d = (ISO_U / 2) * scale
  return `matrix(${r2(a)} ${r2(b)} ${r2(c)} ${r2(d)} ${r2(o.x)} ${r2(o.y)})`
}

/** Longueur d'une polyligne. */
export function polylineLength(pts: readonly IsoPt[]): number {
  let L = 0
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y)
  return L
}

/** Point à la distance `t` (0 à longueur) le long d'une polyligne, avec la direction du segment. */
export function pointAlong(pts: readonly IsoPt[], t: number): IsoPt & { dx: number; dy: number } {
  if (!pts.length) return { x: 0, y: 0, dx: 1, dy: 0 }
  let rest = Math.max(0, t)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    const l = Math.hypot(b.x - a.x, b.y - a.y)
    if (rest <= l || i === pts.length - 1) {
      const k = l > 0 ? Math.min(1, rest / l) : 0
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, dx: l ? (b.x - a.x) / l : 1, dy: l ? (b.y - a.y) / l : 0 }
    }
    rest -= l
  }
  const p = pts[0]!
  return { x: p.x, y: p.y, dx: 1, dy: 0 }
}

/** Deux polygones convexes se recouvrent-ils (axes séparateurs) ? `tol` : recouvrement minimal en px. */
export function convexOverlap(a: readonly IsoPt[], b: readonly IsoPt[], tol = 0): boolean {
  if (a.length < 2 || b.length < 2) return false
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!
      const q = poly[(i + 1) % poly.length]!
      const nx = q.y - p.y
      const ny = p.x - q.x
      const len = Math.hypot(nx, ny)
      if (len < 1e-9) continue
      let amin = Infinity
      let amax = -Infinity
      let bmin = Infinity
      let bmax = -Infinity
      for (const v of a) {
        const d = (v.x * nx + v.y * ny) / len
        if (d < amin) amin = d
        if (d > amax) amax = d
      }
      for (const v of b) {
        const d = (v.x * nx + v.y * ny) / len
        if (d < bmin) bmin = d
        if (d > bmax) bmax = d
      }
      if (amax - tol <= bmin || bmax - tol <= amin) return false
    }
  }
  return true
}

export function rectPoints(r: IsoRect): IsoPt[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ]
}
