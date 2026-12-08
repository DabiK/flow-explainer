// Mise en page isométrique d'une scène du cours : nœuds placés sur la grille au sol, liens routés en équerre.
// Pur et déterministe (même entrée → JSON identique), sans DOM : appelé par npm run slides:build (Node) et par
// la page /iso-preview (navigateur). Le placement se calcule une fois par scène, avec tous ses nœuds, puis une fois
// par étape du cours avec les seuls nœuds que l'étape montre (layoutIsoLesson, IsoScene.steps) : aucun bloc ne
// bouge d'une puce à l'autre ni d'un beat à l'autre de la même étape ; le schéma peut changer d'une étape à l'autre.
//
// 1. Rangs : avec la scène Excalidraw construite (ELK), les centres des nœuds sont regroupés en colonnes et en
//    lignes (rangs denses, sans colonne ni rangée vide) ; sinon, couches en largeur (BFS) dans le sens du graphe.
// 2. Une chaîne très longue est repliée en serpentin (cadre écran proche de 16:10 à 2:1).
// 3. Rang → case : grille compacte (une case libre entre deux blocs), élargie d'office là où passe un lien direct
//    dont la pastille doit tenir. `GraphNode.iso` impose la case.
// 4. Contrôle à l'écran (shared/iso/scene.ts, isoCollisions) : tant qu'un volume ou une étiquette de nœud en touche
//    un autre, on insère une colonne ou une rangée entre les deux (tout ce qui est au-delà glisse de +1), sur l'axe
//    qui les sépare le plus à l'écran. Puis les liens sont routés ; tant qu'une pastille de lien ne trouve aucune
//    place libre, on allonge le segment qui doit la porter. Itérations bornées.
// 5. Liens : plus court chemin en équerre sur une grille d'une demi-case (A*), qui contourne les autres nœuds,
//    pénalise les coudes, les tronçons déjà pris, les cases cachées derrière un volume et celles sous une pastille.
import type { ExcalidrawScene, GraphEdge, GraphNode, GraphSpec, IsoLinkPlaced, IsoNodePlaced, IsoScene, IsoStepLayout, Lesson, SceneDef } from '../types.ts'
import { isoColorOf, isoKindOf } from './palette.ts'
import { ISO_KIND_SPECS, isoNodeDrawing } from './shapes.ts'
import { isoLinkLabelBlock, isoMinFrontHeight } from './labels.ts'
import { ISO_U, isoProject, type IsoPt, type IsoRect } from './project.ts'
import { isoCollisions, isoDisplay, isoSceneGeometry, type IsoSceneGeom } from './scene.ts'
import { isoDetailFit, ISO_REFERENCE_VIEWPORT, type IsoViewport } from './camera.ts'
import { isoReplay, type IsoReplayState } from './replay.ts'

/** Cases libres autour du schéma (les liens peuvent le contourner). */
const MARGIN = 2
/** Cases libres entre deux rangs voisins, au départ. */
const MIN_GAP = 1
/** Pas maximal entre deux rangs (cases). */
const MAX_SPACING = 14
/** Au-delà, une chaîne est repliée. */
const FOLD_MIN = 7
const MAX_HEIGHT = 2.6
/** Allongements d'un même lien pour loger sa pastille. */
const MAX_LINK_BUMPS = 5
const MAX_ROUNDS = 90

export function hasIsoVersion(def: { graph: GraphSpec }): boolean {
  return !!def?.graph?.nodes?.some((n) => typeof n.kind === 'string' && n.kind.length > 0)
}

interface RankedNode {
  node: GraphNode
  index: number
  xr: number
  yr: number
  /** Coordonnées d'origine (départage déterministe). */
  ox: number
  oy: number
  fixed: { col: number; row: number } | null
}

const round2 = (n: number) => Math.round(n * 100) / 100 + 0

// ───────────────────────── Rangs ─────────────────────────

function median(values: number[]): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** Regroupe des valeurs triées : nouveau groupe quand l'écart dépasse `gap`. Renvoie le rang de chaque valeur. */
function clusterRanks(values: number[], gap: number): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i)
  const ranks = new Array<number>(values.length).fill(0)
  let rank = 0
  let prev: number | null = null
  for (const { v, i } of order) {
    if (prev !== null && v - prev > gap) rank++
    ranks[i] = rank
    prev = v
  }
  return ranks
}

function ranksFromExcalidraw(nodes: GraphNode[], scene: ExcalidrawScene | null | undefined): RankedNode[] | null {
  if (!scene?.elements?.length) return null
  const boxes: { x: number; y: number; w: number; h: number }[] = []
  for (const n of nodes) {
    const el = scene.elements.find((e) => e.id === n.id && e.type !== 'text' && e.type !== 'arrow' && !(e as { isDeleted?: boolean }).isDeleted)
    if (!el || ![el.x, el.y, el.width, el.height].every((v) => Number.isFinite(v))) return null
    boxes.push({ x: el.x + el.width / 2, y: el.y + el.height / 2, w: Math.abs(el.width), h: Math.abs(el.height) })
  }
  const gapX = Math.min(140, Math.max(40, median(boxes.map((b) => b.w)) / 2))
  const gapY = Math.min(80, Math.max(24, median(boxes.map((b) => b.h)) / 2))
  const xr = clusterRanks(boxes.map((b) => b.x), gapX)
  const yr = clusterRanks(boxes.map((b) => b.y), gapY)
  return nodes.map((node, index) => ({ node, index, xr: xr[index]!, yr: yr[index]!, ox: boxes[index]!.x, oy: boxes[index]!.y, fixed: null }))
}

/** Couches en largeur depuis les sources (sans arête entrante), puis ordre barycentrique dans chaque couche. */
function ranksFallback(nodes: GraphNode[], edges: GraphEdge[], direction: 'LR' | 'TB'): RankedNode[] {
  const idx = new Map(nodes.map((n, i) => [n.id, i]))
  const out: number[][] = nodes.map(() => [])
  const inc: number[][] = nodes.map(() => [])
  for (const e of edges) {
    const a = idx.get(e.from)
    const b = idx.get(e.to)
    if (a === undefined || b === undefined || a === b) continue
    out[a]!.push(b)
    inc[b]!.push(a)
  }
  const layer = new Array<number>(nodes.length).fill(-1)
  const bfs = (starts: number[], base: number) => {
    const queue = [...starts]
    for (const s of starts) layer[s] = base
    while (queue.length) {
      const u = queue.shift()!
      for (const v of out[u]!) {
        if (layer[v] !== -1) continue
        layer[v] = layer[u]! + 1
        queue.push(v)
      }
    }
  }
  const sources = nodes.map((_, i) => i).filter((i) => inc[i]!.length === 0)
  bfs(sources.length ? sources : [0], 0)
  for (let i = 0; i < nodes.length; i++) {
    if (layer[i] !== -1) continue
    const known = inc[i]!.filter((p) => layer[p]! >= 0).map((p) => layer[p]!)
    bfs([i], known.length ? Math.max(...known) + 1 : 0)
  }
  const layers: number[][] = []
  for (let i = 0; i < nodes.length; i++) (layers[layer[i]!] ??= []).push(i)
  const pos = new Array<number>(nodes.length).fill(0)
  const maxSize = Math.max(...layers.map((l) => l?.length ?? 0), 1)
  layers.forEach((members, L) => {
    if (!members) return
    const bary = (i: number) => {
      const ps = inc[i]!.filter((p) => layer[p]! < L)
      return ps.length ? ps.reduce((s, p) => s + pos[p]!, 0) / ps.length : Number.POSITIVE_INFINITY
    }
    const sorted = [...members].sort((a, b) => {
      const ba = bary(a)
      const bb = bary(b)
      if (ba !== bb) return ba < bb ? -1 : 1
      return a - b
    })
    const shift = Math.floor((maxSize - sorted.length) / 2)
    sorted.forEach((i, k) => (pos[i] = k + shift))
  })
  return nodes.map((node, index) => {
    const L = layer[index]!
    const p = pos[index]!
    return direction === 'TB'
      ? { node, index, xr: p, yr: L, ox: p, oy: L, fixed: null }
      : { node, index, xr: L, yr: p, ox: L, oy: p, fixed: null }
  })
}

function denseRank(values: number[]): number[] {
  const distinct = [...new Set(values)].sort((a, b) => a - b)
  const map = new Map(distinct.map((v, i) => [v, i]))
  return values.map((v) => map.get(v)!)
}

/** Deux nœuds dans la même case de rangs : on insère des lignes (ordre d'origine), jamais de superposition. */
function splitCollisions(ranked: RankedNode[]) {
  for (let guard = 0; guard < 8; guard++) {
    const groups = new Map<string, RankedNode[]>()
    for (const r of ranked) {
      const k = `${r.xr}|${r.yr}`
      const g = groups.get(k)
      if (g) g.push(r)
      else groups.set(k, [r])
    }
    let any = false
    const ys = ranked.map((r) => r.yr)
    for (const g of groups.values()) {
      if (g.length < 2) continue
      any = true
      g.sort((a, b) => a.oy - b.oy || a.ox - b.ox || a.index - b.index)
      g.forEach((r, k) => (ys[ranked.indexOf(r)] = r.yr + k / g.length))
    }
    if (!any) return
    const dense = denseRank(ys)
    ranked.forEach((r, i) => (r.yr = dense[i]!))
  }
}

/** Placement serré : deux rangs voisins fusionnent s'ils n'ont aucun nœud sur le même rang de l'autre axe et aucun
 *  lien direct entre eux (le sens de lecture des liens est gardé). Nœuds imposés exclus. */
function mergeRanks(ranked: RankedNode[], edges: GraphEdge[]) {
  if (ranked.some((r) => r.fixed)) return
  const byId = new Map(ranked.map((r) => [r.node.id, r]))
  for (const axis of ['xr', 'yr'] as const) {
    const other = axis === 'xr' ? 'yr' : 'xr'
    for (let k = 0; ; ) {
      const max = Math.max(...ranked.map((r) => r[axis]))
      if (k >= max) break
      const a = ranked.filter((r) => r[axis] === k)
      const b = ranked.filter((r) => r[axis] === k + 1)
      const taken = new Set(a.map((r) => r[other]))
      const linked = edges.some((e) => {
        const p = byId.get(e.from)
        const q = byId.get(e.to)
        return !!p && !!q && ((p[axis] === k && q[axis] === k + 1) || (p[axis] === k + 1 && q[axis] === k))
      })
      if (!linked && b.every((r) => !taken.has(r[other]))) {
        for (const r of ranked) if (r[axis] > k) r[axis]--
      } else k++
    }
  }
}

/** Chaîne trop longue : repli en serpentin (bandes successives dans l'autre axe). */
function fold(ranked: RankedNode[]) {
  const free = ranked.filter((r) => !r.fixed)
  if (!free.length) return
  const C = Math.max(...free.map((r) => r.xr)) + 1
  const R = Math.max(...free.map((r) => r.yr)) + 1
  const alongX = C >= R
  const long = alongX ? C : R
  const short = alongX ? R : C
  if (long < FOLD_MIN) return
  let bands = 1
  while (bands < 4 && Math.ceil(long / bands) > 2 * short * bands) bands++
  if (bands === 1) return
  const L = Math.ceil(long / bands)
  for (const r of free) {
    const a = alongX ? r.xr : r.yr
    const b = Math.floor(a / L)
    const inBand = a - b * L
    const along = b % 2 ? L - 1 - inBand : inBand
    if (alongX) {
      r.xr = along
      r.yr = r.yr + b * short
    } else {
      r.yr = along
      r.xr = r.xr + b * short
    }
  }
}

// ───────────────────────── Placement ─────────────────────────

interface Placed {
  r: RankedNode
  placed: IsoNodePlaced
}

function nodeBase(n: GraphNode): Omit<IsoNodePlaced, 'col' | 'row' | 'w' | 'd' | 'h'> {
  const base: Record<string, unknown> = { id: n.id, label: n.label ?? n.id }
  if (n.shape) base.shape = n.shape
  if (n.tone) base.tone = n.tone
  base.detail = typeof n.detail === 'string' ? n.detail : ''
  if (n.sub) base.sub = n.sub
  if (n.icon) base.icon = n.icon
  base.kind = isoKindOf(n)
  base.color = isoColorOf(n)
  return base as unknown as Omit<IsoNodePlaced, 'col' | 'row' | 'w' | 'd' | 'h'>
}

function withSize(base: Omit<IsoNodePlaced, 'col' | 'row' | 'w' | 'd' | 'h'>, col: number, row: number): IsoNodePlaced {
  const spec = ISO_KIND_SPECS[base.kind]
  const n: IsoNodePlaced = { ...base, col, row, w: spec.w, d: spec.d, h: spec.h }
  const need = isoMinFrontHeight(n, isoNodeDrawing(n))
  if (need > n.h) n.h = Math.min(MAX_HEIGHT, Math.ceil(need * 20) / 20)
  return n
}

function overlapsBox(a: { col: number; row: number; w: number; d: number }, b: { col: number; row: number; w: number; d: number }, pad: number) {
  return a.col - pad < b.col + b.w && b.col - pad < a.col + a.w && a.row - pad < b.row + b.d && b.row - pad < a.row + a.d
}

/** Écarts entre rangs successifs : gaps[k] = cases entre le début du rang k et celui du rang k+1. */
interface Gaps {
  x: number[]
  y: number[]
}

function offset(gaps: number[], rank: number): number {
  let o = 0
  for (let k = 0; k < rank; k++) o += gaps[k] ?? 3
  return o
}

function place(ranked: RankedNode[], gaps: Gaps): Placed[] {
  const out: Placed[] = []
  const fixed = ranked.filter((r) => r.fixed)
  const taken: IsoNodePlaced[] = []
  for (const r of fixed) {
    const p = withSize(nodeBase(r.node), r.fixed!.col, r.fixed!.row)
    taken.push(p)
    out.push({ r, placed: p })
  }
  const usedSlots = new Set<string>()
  // Décalages d'emplacement essayés en cas de conflit avec un nœud imposé (ordre fixe).
  const tries: [number, number][] = [[0, 0]]
  for (let rad = 1; rad <= 6; rad++)
    for (let dy = -rad; dy <= rad; dy++)
      for (let dx = -rad; dx <= rad; dx++) if (Math.abs(dx) + Math.abs(dy) === rad) tries.push([dx, dy])
  for (const r of ranked) {
    if (r.fixed) continue
    const base = nodeBase(r.node)
    let chosen: IsoNodePlaced | null = null
    for (const [dx, dy] of tries) {
      const xr = r.xr + dx
      const yr = r.yr + dy
      if (xr < 0 || yr < 0 || usedSlots.has(`${xr}|${yr}`)) continue
      const cand = withSize(base, MARGIN + offset(gaps.x, xr), MARGIN + offset(gaps.y, yr))
      if (taken.some((t) => overlapsBox(t, cand, 1))) continue
      usedSlots.add(`${xr}|${yr}`)
      chosen = cand
      break
    }
    chosen ??= withSize(base, MARGIN + offset(gaps.x, r.xr), MARGIN + offset(gaps.y, r.yr))
    taken.push(chosen)
    out.push({ r, placed: chosen })
  }
  out.sort((a, b) => a.r.index - b.r.index)
  return out
}

/** Longueur (cases) qu'une pastille occupe le long d'un segment de la grille (pente 1:2 à l'écran) + dégagement. */
function labelSpanCells(label: string | undefined): number {
  const b = isoLinkLabelBlock(label)
  if (!b) return 0
  const cell = (ISO_U * Math.sqrt(5)) / 2
  return Math.ceil((b.w * 0.894 + b.h * 0.447) / cell + 0.4)
}

/** Écarts de départ : emprise du rang + une case ; plus, entre deux rangs voisins reliés par un lien direct, la
 *  place de sa pastille. */
function initialGaps(ranked: RankedNode[], edges: GraphEdge[], spread: IsoSpread): Gaps {
  const nx = Math.max(0, ...ranked.map((r) => r.xr)) + 1
  const ny = Math.max(0, ...ranked.map((r) => r.yr)) + 1
  const sizeX = new Array<number>(nx).fill(2)
  const sizeY = new Array<number>(ny).fill(2)
  for (const r of ranked) {
    const spec = ISO_KIND_SPECS[isoKindOf(r.node)]
    sizeX[r.xr] = Math.max(sizeX[r.xr] ?? 2, spec.w)
    sizeY[r.yr] = Math.max(sizeY[r.yr] ?? 2, spec.d)
  }
  const gaps: Gaps = { x: sizeX.map((w) => w + MIN_GAP), y: sizeY.map((d) => d + MIN_GAP) }
  if (spread === 'nodes') return gaps
  const byId = new Map(ranked.map((r) => [r.node.id, r]))
  for (const e of edges) {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    if (!a || !b || a.fixed || b.fixed) continue
    const span = labelSpanCells(e.label)
    if (!span) continue
    if (a.yr === b.yr && Math.abs(a.xr - b.xr) === 1) {
      const k = Math.min(a.xr, b.xr)
      gaps.x[k] = Math.min(MAX_SPACING, Math.max(gaps.x[k]!, sizeX[k]! + span))
    } else if (a.xr === b.xr && Math.abs(a.yr - b.yr) === 1) {
      const k = Math.min(a.yr, b.yr)
      gaps.y[k] = Math.min(MAX_SPACING, Math.max(gaps.y[k]!, sizeY[k]! + span))
    }
  }
  return gaps
}

/** Plus petit écart (puis le premier) entre les rangs lo et hi, s'il peut encore grandir. */
function gapBetween(gaps: number[], lo: number, hi: number): number | null {
  let best: number | null = null
  for (let k = lo; k < hi; k++) {
    if ((gaps[k] ?? 0) >= MAX_SPACING) continue
    if (best === null || gaps[k]! < gaps[best]!) best = k
  }
  return best
}

/** Deux nœuds qui se touchent à l'écran : colonne ou rangée à insérer entre eux, sur l'axe qui les sépare le plus. */
function separation(a: Placed, b: Placed, g: IsoSceneGeom, gaps: Gaps): string | null {
  const kx = a.r.xr !== b.r.xr ? gapBetween(gaps.x, Math.min(a.r.xr, b.r.xr), Math.max(a.r.xr, b.r.xr)) : null
  const ky = a.r.yr !== b.r.yr ? gapBetween(gaps.y, Math.min(a.r.yr, b.r.yr), Math.max(a.r.yr, b.r.yr)) : null
  if (kx === null && ky === null) return null
  if (kx === null) return `y${ky}`
  if (ky === null) return `x${kx}`
  // Les deux axes sont possibles : on compare l'écart à l'écran après l'insertion (boîtes volume + étiquette).
  const A = g.nodes.get(a.placed.id)!.box
  const B = g.nodes.get(b.placed.id)!.box
  const dx = B.x + B.w / 2 - (A.x + A.w / 2)
  const dy = B.y + B.h / 2 - (A.y + A.h / 2)
  const hw = (A.w + B.w) / 2
  const hh = (A.h + B.h) / 2
  const sep = (ex: number, ey: number) => Math.max(Math.abs(dx + ex) / hw, Math.abs(dy + ey) / hh)
  const sx = Math.sign(b.r.xr - a.r.xr)
  const sy = Math.sign(b.r.yr - a.r.yr)
  // +1 colonne : (+U, +U/2) à l'écran ; +1 rangée : (−U, +U/2).
  const byX = sep(sx * ISO_U, (sx * ISO_U) / 2)
  const byY = sep(-sy * ISO_U, (sy * ISO_U) / 2)
  return byX >= byY ? `x${kx}` : `y${ky}`
}

/** Pastille sans place libre : écart à allonger sous le plus long segment de son lien. */
function lengthenFor(path: [number, number][], ranked: RankedNode[], gaps: Gaps): string | null {
  let best: { i: number; len: number } | null = null
  for (let i = 1; i < path.length; i++) {
    const len = Math.abs(path[i]![0] - path[i - 1]![0]) + Math.abs(path[i]![1] - path[i - 1]![1])
    if (!best || len > best.len) best = { i, len }
  }
  if (!best) return null
  const p = path[best.i - 1]!
  const q = path[best.i]!
  const alongX = p[1] === q[1]
  const lo = Math.min(alongX ? p[0] : p[1], alongX ? q[0] : q[1])
  const hi = Math.max(alongX ? p[0] : p[1], alongX ? q[0] : q[1])
  const arr = alongX ? gaps.x : gaps.y
  const size = new Array<number>(arr.length + 1).fill(2)
  for (const r of ranked) {
    const k = alongX ? r.xr : r.yr
    const spec = ISO_KIND_SPECS[isoKindOf(r.node)]
    size[k] = Math.max(size[k] ?? 2, alongX ? spec.w : spec.d)
  }
  let pick: { k: number; score: number } | null = null
  for (let k = 0; k < arr.length; k++) {
    if (arr[k]! >= MAX_SPACING) continue
    const g0 = MARGIN + offset(arr, k) + size[k]!
    const g1 = MARGIN + offset(arr, k + 1)
    const overlap = Math.min(hi, g1) - Math.max(lo, g0)
    // Recouvrement du segment d'abord ; sinon le couloir le plus proche.
    const score = overlap > 0 ? 1000 + overlap * 10 - arr[k]! : -Math.abs((g0 + g1) / 2 - (lo + hi) / 2)
    if (!pick || score > pick.score) pick = { k, score }
  }
  return pick ? `${alongX ? 'x' : 'y'}${pick.k}` : null
}

function extent(nodes: IsoNodePlaced[]): { cols: number; rows: number } {
  let cols = 0
  let rows = 0
  for (const n of nodes) {
    cols = Math.max(cols, Math.ceil(n.col + n.w))
    rows = Math.max(rows, Math.ceil(n.row + n.d))
  }
  return { cols: cols + MARGIN, rows: rows + MARGIN }
}

function bumpAll(gaps: Gaps, keys: Set<string>) {
  for (const k of [...keys].sort()) {
    const arr = k[0] === 'x' ? gaps.x : gaps.y
    const i = Number(k.slice(1))
    arr[i] = Math.min(MAX_SPACING, (arr[i] ?? 3) + 1)
  }
}

/** Placement et routage, élargis jusqu'à zéro collision entre nœuds et une place libre pour chaque pastille. */
function layoutGrid(
  ranked: RankedNode[],
  edges: GraphEdge[],
  spread: IsoSpread,
): { nodes: IsoNodePlaced[]; paths: Map<string, [number, number][]>; cols: number; rows: number } {
  const gaps = initialGaps(ranked, edges, spread)
  const linkBumps = new Map<string, number>()
  let result: { nodes: IsoNodePlaced[]; paths: Map<string, [number, number][]>; cols: number; rows: number } | null = null
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const placed = place(ranked, gaps)
    const nodes = placed.map((p) => p.placed)
    const g0 = isoSceneGeometry({ nodes, links: [] })
    const hits = isoCollisions(g0).filter((c) => c.kind === 'nodes')
    if (hits.length) {
      const byId = new Map(placed.map((p) => [p.placed.id, p]))
      const keys = new Set<string>()
      for (const h of hits) {
        const a = byId.get(h.a)!
        const b = byId.get(h.b)!
        if (a.r.fixed && b.r.fixed) continue
        const k = separation(a, b, g0, gaps)
        if (k) keys.add(k)
      }
      if (keys.size) {
        bumpAll(gaps, keys)
        continue
      }
    }
    const { cols, rows } = extent(nodes)
    const paths = routeAll(nodes, edges, cols, rows, softCosts(g0, cols, rows))
    result = { nodes, paths, cols, rows }
    const links: IsoLinkPlaced[] = []
    for (const e of edges) {
      const path = paths.get(e.id)
      if (path && path.length >= 2) links.push(linkOf(e, path))
    }
    if (spread === 'nodes') break
    const g = isoSceneGeometry({ nodes, links })
    const hidden = isoDisplay(g, { visible: null }).hidden
    if (!hidden.length) break
    const keys = new Set<string>()
    for (const id of hidden) {
      const n = linkBumps.get(id) ?? 0
      if (n >= MAX_LINK_BUMPS) continue
      const k = lengthenFor(paths.get(id)!, ranked, gaps)
      if (!k) continue
      linkBumps.set(id, n + 1)
      keys.add(k)
    }
    if (!keys.size) break
    bumpAll(gaps, keys)
  }
  if (!result) {
    // Collisions irréductibles (nœuds imposés) : on route tel quel.
    const nodes = place(ranked, gaps).map((p) => p.placed)
    const { cols, rows } = extent(nodes)
    result = { nodes, paths: routeAll(nodes, edges, cols, rows, softCosts(isoSceneGeometry({ nodes, links: [] }), cols, rows)), cols, rows }
  }
  return result
}

// ───────────────────────── Routage ─────────────────────────

const DIRS: [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
const TURN = 6
const BLOCKED = 60
const OVERLAP = 12
const CROSS = 1.5
const PORT_USED = 14
const PORT_OFFCENTER = 1.5
const PORT_BACK = 1
/** Case cachée derrière un volume (à l'écran) ; case sous une pastille de nœud. */
const HIDDEN = 4
const UNDER_LABEL = 8

function insideConvex(p: IsoPt, poly: readonly IsoPt[]): boolean {
  let sign = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    if (Math.abs(c) < 1e-9) continue
    const s = c > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

/** Coût doux de chaque point de la demi-grille : caché derrière un volume, ou sous l'étiquette d'un nœud. */
function softCosts(g: IsoSceneGeom, cols: number, rows: number): Uint8Array {
  const GW = cols * 2
  const GH = rows * 2
  const W1 = GW + 1
  const out = new Uint8Array(W1 * (GH + 1))
  const geoms = [...g.nodes.values()]
  const pad = (r: IsoRect, p: number) => ({ x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p })
  const labels = geoms.map((n) => pad(n.label.box, 6))
  for (let y = 0; y <= GH; y++)
    for (let x = 0; x <= GW; x++) {
      const p = isoProject(x / 2, y / 2, 0)
      let c = 0
      geoms.forEach((n, i) => {
        const b = n.drawing.bounds
        if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && insideConvex(p, n.drawing.hull)) c += HIDDEN
        const l = labels[i]!
        if (p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h) c += UNDER_LABEL
      })
      out[y * W1 + x] = Math.min(255, c)
    }
  return out
}

interface Port {
  /** Point du bord (grille ½ case). */
  bx: number
  by: number
  /** Point de sortie, une case plus loin. */
  ex: number
  ey: number
  /** Direction sortante. */
  dir: number
  cost: number
}

class MinHeap {
  private a: { f: number; s: number; v: number }[] = []
  get size() {
    return this.a.length
  }
  push(f: number, s: number, v: number) {
    const a = this.a
    a.push({ f, s, v })
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.less(a[i]!, a[p]!)) {
        ;[a[i], a[p]] = [a[p]!, a[i]!]
        i = p
      } else break
    }
  }
  pop(): { f: number; s: number; v: number } | undefined {
    const a = this.a
    if (!a.length) return undefined
    const top = a[0]!
    const last = a.pop()!
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < a.length && this.less(a[l]!, a[m]!)) m = l
        if (r < a.length && this.less(a[r]!, a[m]!)) m = r
        if (m === i) break
        ;[a[i], a[m]] = [a[m]!, a[i]!]
        i = m
      }
    }
    return top
  }
  private less(x: { f: number; s: number }, y: { f: number; s: number }) {
    return x.f < y.f || (x.f === y.f && x.s < y.s)
  }
}

function routeAll(nodes: IsoNodePlaced[], edges: GraphEdge[], cols: number, rows: number, soft: Uint8Array): Map<string, [number, number][]> {
  const GW = cols * 2
  const GH = rows * 2
  const W1 = GW + 1
  const H1 = GH + 1
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const fp = (n: IsoNodePlaced) => ({ x0: Math.round(n.col * 2), y0: Math.round(n.row * 2), x1: Math.round((n.col + n.w) * 2), y1: Math.round((n.row + n.d) * 2) })
  // Zones interdites : emprise + ½ case.
  const blocked = new Uint8Array(W1 * H1)
  for (const n of nodes) {
    const f = fp(n)
    for (let y = Math.max(0, f.y0 - 1); y <= Math.min(GH, f.y1 + 1); y++)
      for (let x = Math.max(0, f.x0 - 1); x <= Math.min(GW, f.x1 + 1); x++) blocked[y * W1 + x] = 1
  }
  const usedSeg = new Set<number>() // (point * 2 + horizontal?)
  const usedPt = new Uint8Array(W1 * H1) // bit 1 : horizontal, bit 2 : vertical
  const portUse = new Map<number, number>()
  const result = new Map<string, [number, number][]>()

  const segKey = (x: number, y: number, d: number) => {
    // Segment unité entre (x,y) et (x+dx, y+dy), normalisé vers le point le plus petit.
    const [dx, dy] = DIRS[d]!
    const ax = dx < 0 || dy < 0 ? x + dx : x
    const ay = dx < 0 || dy < 0 ? y + dy : y
    return (ay * W1 + ax) * 2 + (dx !== 0 ? 1 : 0)
  }

  const portsOf = (n: IsoNodePlaced): Port[] => {
    const f = fp(n)
    const ports: Port[] = []
    const cx = (f.x0 + f.x1) / 2
    const cy = (f.y0 + f.y1) / 2
    const add = (bx: number, by: number, dir: number, back: boolean, center: number) => {
      const [dx, dy] = DIRS[dir]!
      const ex = bx + 2 * dx
      const ey = by + 2 * dy
      if (ex < 0 || ey < 0 || ex > GW || ey > GH) return
      const k = by * W1 + bx
      const c = (back ? PORT_BACK : 0) + (Math.abs(center) > 0.01 ? PORT_OFFCENTER * Math.abs(center) : 0) + PORT_USED * (portUse.get(k) ?? 0)
      // Le point de sortie est hors de la zone du nœud : s'il est bloqué, c'est par un voisin.
      ports.push({ bx, by, ex, ey, dir, cost: c + (blocked[ey * W1 + ex] ? BLOCKED : 0) })
    }
    for (let y = f.y0 + 1; y <= f.y1 - 1; y++) {
      add(f.x1, y, 0, false, y - cy)
      add(f.x0, y, 2, true, y - cy)
    }
    for (let x = f.x0 + 1; x <= f.x1 - 1; x++) {
      add(x, f.y1, 1, false, x - cx)
      add(x, f.y0, 3, true, x - cx)
    }
    return ports
  }

  for (const e of edges) {
    const A = byId.get(e.from)
    const B = byId.get(e.to)
    if (!A || !B || A === B) continue
    const starts = portsOf(A)
    const goals = portsOf(B)
    if (!starts.length || !goals.length) continue
    const goalAt = new Map<number, Port[]>()
    for (const g of goals) {
      const k = g.ey * W1 + g.ex
      const list = goalAt.get(k)
      if (list) list.push(g)
      else goalAt.set(k, [g])
    }
    const heur = (x: number, y: number) => {
      let best = Infinity
      for (const g of goals) best = Math.min(best, Math.abs(g.ex - x) + Math.abs(g.ey - y))
      return best
    }
    const N = W1 * H1 * 4
    const dist = new Float64Array(N + 1).fill(Infinity)
    const parent = new Int32Array(N + 1).fill(-1)
    const startOf = new Int32Array(N).fill(-1)
    const GOAL = N
    let goalPort: Port | null = null
    const goalFrom = { v: -1 }
    const heap = new MinHeap()
    let seq = 0
    starts.forEach((p, i) => {
      const v = (p.ey * W1 + p.ex) * 4 + p.dir
      const c = p.cost + 2
      if (c < dist[v]!) {
        dist[v] = c
        startOf[v] = i
        heap.push(c + heur(p.ex, p.ey), seq++, v)
      }
    })
    let found = false
    while (heap.size) {
      const cur = heap.pop()!
      const v = cur.v
      if (v === GOAL) {
        found = true
        break
      }
      const d0 = dist[v]!
      const p = v >> 2
      const dir = v & 3
      const x = p % W1
      const y = (p - x) / W1
      if (cur.f - heur(x, y) > d0 + 1e-9) continue // entrée périmée
      // Arrivée : depuis un point d'approche du nœud cible, dernier tronçon vers le bord.
      const gl = goalAt.get(p)
      if (gl) {
        for (const g of gl) {
          const inward = (g.dir + 2) & 3
          const c = d0 + g.cost + 2 + (dir === inward ? 0 : TURN)
          if (c < dist[GOAL]!) {
            dist[GOAL] = c
            parent[GOAL] = v
            goalPort = g
            goalFrom.v = v
            heap.push(c, seq++, GOAL)
          }
        }
      }
      for (let nd = 0; nd < 4; nd++) {
        if (nd === ((dir + 2) & 3)) continue
        const [dx, dy] = DIRS[nd]!
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx > GW || ny > GH) continue
        const q = ny * W1 + nx
        let c = d0 + 1 + (nd !== dir ? TURN : 0)
        if (blocked[q]) c += BLOCKED
        else c += soft[q] ?? 0
        if (usedSeg.has(segKey(x, y, nd))) c += OVERLAP
        else if (usedPt[q]) c += CROSS
        const w = q * 4 + nd
        if (c < dist[w]!) {
          dist[w] = c
          parent[w] = v
          heap.push(c + heur(nx, ny), seq++, w)
        }
      }
    }
    if (!found || !goalPort) continue
    // Reconstruction.
    const pts: [number, number][] = []
    let v = goalFrom.v
    const chain: number[] = []
    while (v !== -1) {
      chain.push(v)
      if (startOf[v] !== -1 && parent[v] === -1) break
      v = parent[v]!
    }
    chain.reverse()
    const first = chain[0]!
    const sp = starts[startOf[first]!]!
    pts.push([sp.bx, sp.by])
    for (const s of chain) {
      const p = s >> 2
      pts.push([p % W1, Math.floor(p / W1)])
    }
    pts.push([goalPort.bx, goalPort.by])
    // Marque l'occupation (tronçons, points, ports).
    const full = expand(pts)
    for (let i = 1; i < full.length; i++) {
      const [x0, y0] = full[i - 1]!
      const [x1, y1] = full[i]!
      const d = DIRS.findIndex(([dx, dy]) => dx === x1 - x0 && dy === y1 - y0)
      if (d >= 0) usedSeg.add(segKey(x0, y0, d))
      const flag = x1 !== x0 ? 1 : 2
      usedPt[y1 * W1 + x1] = (usedPt[y1 * W1 + x1] ?? 0) | flag
      usedPt[y0 * W1 + x0] = (usedPt[y0 * W1 + x0] ?? 0) | flag
    }
    for (const [x, y] of [pts[0]!, pts[pts.length - 1]!]) portUse.set(y * W1 + x, (portUse.get(y * W1 + x) ?? 0) + 1)
    result.set(e.id, simplify(pts).map(([x, y]) => [round2(x / 2), round2(y / 2)]))
  }
  return result
}

/** Points unité par unité d'une polyligne en équerre. */
function expand(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i]!
    if (i === 0) {
      out.push([x, y])
      continue
    }
    const [px, py] = pts[i - 1]!
    const sx = Math.sign(x - px)
    const sy = Math.sign(y - py)
    let cx = px
    let cy = py
    while (cx !== x || cy !== y) {
      if (cx !== x) cx += sx
      else cy += sy
      out.push([cx, cy])
    }
  }
  return out
}

/** Retire les points alignés et les doublons. */
function simplify(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (last && last[0] === p[0] && last[1] === p[1]) continue
    if (out.length >= 2) {
      const a = out[out.length - 2]!
      const b = out[out.length - 1]!
      if ((a[0] === b[0] && b[0] === p[0]) || (a[1] === b[1] && b[1] === p[1])) {
        out[out.length - 1] = p
        continue
      }
    }
    out.push(p)
  }
  return out
}

// ───────────────────────── Entrée ─────────────────────────

function cleanGraph(graph: GraphSpec): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const seen = new Set<string>()
  const nodes: GraphNode[] = []
  for (const n of graph?.nodes ?? []) {
    if (!n || typeof n.id !== 'string' || !n.id || seen.has(n.id)) continue
    seen.add(n.id)
    nodes.push(n)
  }
  const edgeIds = new Set<string>()
  const edges: GraphEdge[] = []
  for (const e of graph?.edges ?? []) {
    if (!e || typeof e.id !== 'string' || !e.id || edgeIds.has(e.id) || seen.has(e.id)) continue
    if (!seen.has(e.from) || !seen.has(e.to) || e.from === e.to) continue
    edgeIds.add(e.id)
    edges.push(e)
  }
  return { nodes, edges }
}

function linkOf(e: GraphEdge, path: [number, number][]): IsoLinkPlaced {
  const l: Record<string, unknown> = { id: e.id, from: e.from, to: e.to }
  if (e.label) l.label = e.label
  if (e.dashed) l.dashed = true
  if (e.detail) l.detail = e.detail
  if (e.bidir) l.bidir = true
  l.path = path
  return l as unknown as IsoLinkPlaced
}

/** Espacement : `labels` élargit les écarts pour loger chaque pastille de lien ; `nodes` s'en tient à l'écart entre
 *  blocs (les pastilles sans place libre sont alors masquées à l'affichage). */
export type IsoSpread = 'labels' | 'nodes'

export function layoutIsoScene(
  def: { id: string; title: string; graph: GraphSpec },
  excalidraw?: ExcalidrawScene | null,
  opts: { spread?: IsoSpread } = {},
): IsoScene {
  const { nodes, edges } = cleanGraph(def.graph)
  if (!nodes.length) return { id: def.id, title: def.title, nodes: [], links: [], cols: MARGIN * 2, rows: MARGIN * 2 }
  const direction = def.graph.direction === 'TB' ? 'TB' : 'LR'
  const ranked = ranksFromExcalidraw(nodes, excalidraw) ?? ranksFallback(nodes, edges, direction)
  for (const r of ranked) {
    const iso = r.node.iso
    if (iso && Number.isFinite(iso.col) && Number.isFinite(iso.row)) r.fixed = { col: iso.col, row: iso.row }
  }
  fold(ranked)
  splitCollisions(ranked)
  if (opts.spread === 'nodes') mergeRanks(ranked, edges)

  const { nodes: out, paths, cols, rows } = layoutGrid(ranked, edges, opts.spread ?? 'labels')
  const links: IsoLinkPlaced[] = []
  for (const e of edges) {
    const path = paths.get(e.id)
    if (path && path.length >= 2) links.push(linkOf(e, path))
  }
  return { id: def.id, title: def.title, nodes: out, links, cols, rows }
}

// ───────────────────────── Placement par étape ─────────────────────────

/** Note d'un placement sur les états d'une étape : niveau de détail le plus réduit, pastilles masquées, plus petit
 *  texte à l'écran (px). Plus petit est meilleur, dans cet ordre. */
function stepScore(scene: IsoScene, states: readonly IsoReplayState[], viewport: IsoViewport): [number, number, number] {
  const full = isoSceneGeometry(scene)
  let bare: IsoSceneGeom | null = null
  const bareOf = () => (bare ??= isoSceneGeometry(scene, { subs: false }))
  let level = 0
  let hidden = 0
  let px = Infinity
  for (const st of states) {
    const fit = isoDetailFit(full, bareOf, { visible: st.visible, highlighted: st.highlighted, flows: st.flows }, viewport)
    level = Math.max(level, fit.level)
    hidden += fit.display.hidden.length
    px = Math.min(px, fit.scale * fit.minFont)
  }
  return [level, hidden, -Math.round(px * 100) / 100]
}

const better = (a: [number, number, number], b: [number, number, number]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/**
 * Schémas isométriques d'une leçon : pour chaque scène qui a une version iso, le placement complet (tous les
 * nœuds), plus un placement par étape qui la montre (`steps[stepId]`), calculé avec les seuls nœuds et liens que
 * l'étape affiche à un moment ou un autre. Pour chaque étape, on garde le placement qui tient le mieux dans
 * `viewport` (l'emplacement de la séance) : d'abord aéré selon les pastilles de liens, sinon serré (les pastilles
 * sans place libre se masquent) ; la variante n'est pas écrite si c'est le placement complet.
 */
export function layoutIsoLesson(
  lesson: Pick<Lesson, 'scenes' | 'steps'>,
  excalidrawOf: (def: SceneDef) => ExcalidrawScene | null | undefined,
  opts: { viewport?: IsoViewport } = {},
): Record<string, IsoScene> {
  const viewport = opts.viewport ?? ISO_REFERENCE_VIEWPORT
  const defs = new Map(lesson.scenes.filter((d) => hasIsoVersion(d)).map((d) => [d.id, d]))
  const sources = new Map([...defs].map(([id, d]) => [id, excalidrawOf(d) ?? null]))
  const out: Record<string, IsoScene> = {}
  for (const [id, def] of defs) out[id] = layoutIsoScene({ id, title: def.title, graph: def.graph }, sources.get(id))

  // États atteints, regroupés par étape puis par scène (ordre d'apparition).
  const groups = new Map<string, { stepId: string; sceneId: string; states: IsoReplayState[] }>()
  isoReplay(lesson, new Map(Object.entries(out)), (at, scene, st) => {
    const key = `${at.stepId}\u0000${scene.id}`
    let grp = groups.get(key)
    if (!grp) groups.set(key, (grp = { stepId: at.stepId, sceneId: scene.id, states: [] }))
    grp.states.push(st)
  })

  for (const { stepId, sceneId, states } of groups.values()) {
    const def = defs.get(sceneId)!
    const base = out[sceneId]!
    const seen = new Set(states.flatMap((st) => st.visible))
    const nodes = def.graph.nodes.filter((n) => seen.has(n.id))
    if (!nodes.length) continue
    const kept = new Set(nodes.map((n) => n.id))
    const edges = def.graph.edges.filter((e) => seen.has(e.id) && kept.has(e.from) && kept.has(e.to))
    const whole = nodes.length === base.nodes.length && edges.length === base.links.length
    let best: { scene: IsoScene; score: [number, number, number] } | null = null
    for (const spread of ['labels', 'nodes'] as const) {
      const scene =
        whole && spread === 'labels'
          ? base
          : layoutIsoScene({ id: sceneId, title: def.title, graph: { ...def.graph, nodes, edges } }, sources.get(sceneId), { spread })
      const score = stepScore(scene, states, viewport)
      if (!best || better(score, best.score) < 0) best = { scene, score }
    }
    if (best!.scene === base) continue
    const v: IsoStepLayout = { nodes: best!.scene.nodes, links: best!.scene.links, cols: best!.scene.cols, rows: best!.scene.rows }
    base.steps = { ...(base.steps ?? {}), [stepId]: v }
  }
  return out
}
