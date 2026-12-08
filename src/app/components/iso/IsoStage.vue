<script setup lang="ts">
// Rendu du schéma isométrique (2,5D) d'une slide : un seul SVG, calques sol → liens → paquets → volumes → étiquettes.
// Le rendu est une fonction de `stage.state` ; les animations (WAAPI, rAF pour le cadre et les paquets) partent
// de l'état caché, comme <ExcaliBoard>. Remplit son conteneur (100 % × 100 %).
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import type { IsoColor, IsoKind, IsoLinkPlaced, IsoNodePlaced } from '../../../shared/types'
import { ISO_COLORS, ISO_COLOR_NAMES, ISO_GRID, ISO_HIGHLIGHT, ISO_INK } from '../../../shared/iso/palette'
import { isoCollisions, type IsoLinkGeom, type IsoNodeGeom } from '../../../shared/iso/scene'
import { fitCamera, isoStageInsets, ISO_OVERVIEW_PAD, type IsoViewport } from '../../../shared/iso/camera'
import {
  ISO_U,
  isoProject,
  pointAlong,
  polylineLength,
  r2,
  rectPad,
  rectUnion,
  roundedPolyline,
  type IsoPt,
  type IsoRect,
} from '../../../shared/iso/project'
import { ellipsePath, type IsoFill, type IsoPart } from '../../../shared/iso/shapes'
import { ISO_ICONS } from './isoIcons'
import { isoAnimationFrom, type IsoAnimation, type IsoCameraMove, type IsoStage } from '../../composables/useIsoStage'
import { edgeArrow, useCamera } from '../../composables/board/useCamera'

const props = withDefaults(
  defineProps<{
    stage: IsoStage
    /** Boutons « Rejouer » et pause des paquets, en bas à droite. */
    controls?: boolean
    /** Mise au point : dessine les formes testées (volumes, étiquettes, pastilles), rouges si elles se touchent. */
    boxes?: boolean
    /** Schéma que l'apprenant déplace et zoome (vue libre, useCamera), comme le tableau de la séance : la molette ne
     *  défile plus la page. */
    pannable?: boolean
  }>(),
  { controls: true, boxes: false, pannable: false },
)

const stage = props.stage
const uid = `iso${(useId() ?? '').replace(/[^\w-]/g, '')}-`

const REVEAL_MS = 450
const LINK_MS = 400
const CAMERA_MS = 600
const FOCUS_MAX_SCALE = 2.4

const rootEl = ref<HTMLDivElement | null>(null)
const svgEl = ref<SVGSVGElement | null>(null)
const size = ref({ w: 900, h: 560 })
const reduced = ref(false)

// ── Géométrie ──

const geom = stage.geometry
const visibleSet = computed(() => new Set(stage.state.visible))
const hlSet = computed(() => new Set(stage.state.highlighted))
/** Ce qui est affiché et la place des pastilles de liens (calculés par le stage à chaque changement d'état :
 *  visible, surlignés, paquets) : une pastille sans place libre est masquée, jamais superposée. */
const display = stage.display

const shownNodes = computed<IsoNodeGeom[]>(() => {
  const g = geom.value
  if (!g) return []
  return g.order.filter((id) => visibleSet.value.has(id)).map((id) => g.nodes.get(id)!)
})

interface LinkView {
  geom: IsoLinkGeom
  d: string
  heads: string[]
  length: number
}

/** Retrait du volume dans son emprise (petits volumes) : le lien est prolongé jusqu'au volume. */
function insetFor(kind: IsoKind, alongRow: boolean): number {
  switch (kind) {
    case 'tool':
      return 0.35
    case 'person':
      return 0.4
    case 'document':
      return alongRow ? 0.27 : 0.42
    case 'cache':
      return 0.15
    case 'queue':
      return alongRow ? 0.35 : 0.2
    case 'gate':
      return alongRow ? 0.79 : 0.1
    case 'store':
      return 0.06
    default:
      return 0
  }
}

/** Points écran d'un lien, bouts prolongés jusqu'aux volumes. */
function linkScreenPoints(link: IsoLinkPlaced, nodes: Map<string, IsoNodeGeom>): IsoPt[] {
  const p = link.path.map(([c, r]) => [c, r] as [number, number])
  if (p.length < 2) return []
  const extend = (i: number, j: number, node: IsoNodePlaced | undefined) => {
    if (!node) return
    const a = p[i]!
    const b = p[j]!
    const dc = a[0] - b[0]
    const dr = a[1] - b[1]
    const len = Math.hypot(dc, dr) || 1
    const k = insetFor(node.kind, Math.abs(dr) > Math.abs(dc))
    p[i] = [a[0] + (dc / len) * k, a[1] + (dr / len) * k]
  }
  extend(0, 1, nodes.get(link.from)?.node)
  extend(p.length - 1, p.length - 2, nodes.get(link.to)?.node)
  return p.map(([c, r]) => isoProject(c, r, 0))
}

function arrowHead(tip: IsoPt, from: IsoPt): string {
  const dx = tip.x - from.x
  const dy = tip.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const L = 11
  const W = 5.2
  const bx = tip.x - ux * L
  const by = tip.y - uy * L
  return `M${r2(tip.x)},${r2(tip.y)} L${r2(bx - uy * W)},${r2(by + ux * W)} Q${r2(bx + ux * 2)},${r2(by + uy * 2)} ${r2(bx + uy * W)},${r2(by - ux * W)} Z`
}

const linkViews = computed<Map<string, LinkView>>(() => {
  const g = geom.value
  const out = new Map<string, LinkView>()
  if (!g) return out
  for (const lg of g.links.values()) {
    const pts = linkScreenPoints(lg.link, g.nodes)
    if (pts.length < 2) continue
    const heads = [arrowHead(pts[pts.length - 1]!, pts[pts.length - 2]!)]
    if (lg.link.bidir) heads.push(arrowHead(pts[0]!, pts[1]!))
    // Le trait s'arrête sous la pointe (pas de bout rond qui dépasse).
    const trimmed = pts.map((p) => ({ ...p }))
    const trim = (i: number, j: number) => {
      const a = trimmed[i]!
      const b = trimmed[j]!
      const l = Math.hypot(a.x - b.x, a.y - b.y) || 1
      a.x -= ((a.x - b.x) / l) * 6
      a.y -= ((a.y - b.y) / l) * 6
    }
    trim(trimmed.length - 1, trimmed.length - 2)
    if (lg.link.bidir) trim(0, 1)
    out.set(lg.link.id, { geom: lg, d: roundedPolyline(trimmed, 12), heads, length: polylineLength(trimmed) })
  }
  return out
})

const shownLinks = computed<LinkView[]>(() => {
  const out: LinkView[] = []
  for (const id of display.value?.links ?? []) {
    const v = linkViews.value.get(id)
    if (v) out.push(v)
  }
  return out
})
const shownLabels = computed(() => {
  const d = display.value
  if (!d) return []
  return [...d.labels.entries()].map(([id, label]) => ({ id, label }))
})

/** Formes testées (interrupteur « boîtes ») : rouges si elles touchent une autre forme affichée. */
const debugShapes = computed(() => {
  const g = geom.value
  const d = display.value
  if (!props.boxes || !g || !d) return []
  const bad = new Set<string>()
  for (const c of isoCollisions(g, d)) {
    bad.add(c.a)
    bad.add(c.b)
  }
  const out: { key: string; d: string; bad: boolean }[] = []
  const poly = (pts: IsoPt[]) => `M${pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' L')} Z`
  const rect = (r: IsoRect) => `M${r2(r.x)},${r2(r.y)} h${r2(r.w)} v${r2(r.h)} h${r2(-r.w)} Z`
  for (const id of d.nodes) {
    const n = g.nodes.get(id)!
    out.push({ key: `v-${id}`, d: poly(n.drawing.hull), bad: bad.has(id) })
    out.push({ key: `l-${id}`, d: rect(n.label.box), bad: bad.has(id) })
  }
  for (const [id, lab] of d.labels) out.push({ key: `p-${id}`, d: rect(lab.box), bad: bad.has(id) })
  return out
})

// ── Couleurs ──

const paint = (c: IsoColor, f: IsoFill): string => {
  switch (f) {
    case 'top':
    case 'left':
    case 'right':
    case 'cyl':
    case 'screen':
      return `url(#${uid}g-${c}-${f})`
    case 'decal':
      return ISO_COLORS[c].decal
    case 'ink':
      return ISO_INK
    case 'paper':
      return '#fffdf8'
    case 'white':
      return '#ffffff'
    default:
      return 'none'
  }
}
const strokeOf = (c: IsoColor, p: IsoPart): string | undefined => {
  switch (p.stroke) {
    case 'ink':
      return ISO_INK
    case 'rim':
      return '#ffffff'
    case 'shade':
      return '#3a2a14'
    case 'decal':
      return ISO_COLORS[c].decal
    default:
      return undefined
  }
}
const strokeOpacity = (p: IsoPart) => (p.stroke === 'rim' ? 0.75 : p.stroke === 'shade' ? 0.1 : p.stroke === 'decal' ? 0.55 : undefined)

// ── Caméra ──
// Caméra de l'agent : cadrage automatique, tout ce qui est affiché, en entier (jamais rogné), au niveau de détail
// choisi par le stage pour ce canevas (stage.setViewport) ; fonction pure fitCamera (shared/iso/camera.ts) sur
// stage.elementBoxes. Un `focus` du prof ne resserre pas le cadre (tout nœud visible reste à l'écran) ; un `zoom`
// explicite, si.
// Vue libre de l'apprenant (`pannable`) : la caméra commune du tableau (app/composables/board/useCamera.ts), posée
// par-dessus, comme <ExcaliBoard> : glisser, molette ou pincement, « Suivre le prof » (bouton, double-clic sur le
// vide, stage.followAgent()), délai de grâce et pastille « Le prof montre … ». Le niveau de détail reste celui du
// cadrage de l'agent.

const viewport = computed<IsoViewport>(() => ({ w: size.value.w, h: size.value.h, insets: isoStageInsets(props.controls) }))
watch(viewport, (vp) => stage.setViewport(vp), { immediate: true })
/** Zone libre en px (canevas moins les bords réservés : commandes en bas). */
const freeZone = computed(() => {
  const { w, h } = size.value
  const ins = isoStageInsets(props.controls)
  return { l: ins.l, t: ins.t, w: Math.max(80, w - ins.l - ins.r), h: Math.max(80, h - ins.t - ins.b) }
})

const targetBox = computed<IsoRect>(() => {
  const g = geom.value
  // flow-explainer : `focus` cadre ses ids (dans prof-ia, le schéma iso montre toujours tout ce qui est visible).
  return fitCamera(stage.elementBoxes.value, viewport.value, {
    ids: stage.state.camera.ids,
    // Plafond de grossissement relevé pour un cadrage partiel : sinon un grand schéma est déjà au plafond.
    ...(stage.state.camera.ids?.length ? { maxScale: FOCUS_MAX_SCALE } : {}),
    pad: ISO_OVERVIEW_PAD,
    level: stage.state.camera.level,
    fallback: g ? rectPad(g.bounds, ISO_OVERVIEW_PAD) : undefined,
  })
})

const tweenBox = shallowRef<IsoRect | null>(null)

/** Contenu affiché (borne du déplacement) : boîtes des éléments visibles, sinon tout le schéma. */
const contentBox = computed<IsoRect>(() => {
  let u: IsoRect | null = null
  for (const b of stage.elementBoxes.value.values()) u = rectUnion(u, b.box)
  return u ?? geom.value?.bounds ?? { x: -450, y: -280, w: 900, h: 560 }
})
const camera = useCamera({
  agentBox: () => targetBox.value,
  displayedBox: () => tweenBox.value ?? targetBox.value,
  contentBox: () => contentBox.value,
  size: () => size.value,
})

const displayBox = computed(() => camera.free.value ?? tweenBox.value ?? targetBox.value)
const viewBoxAttr = computed(() => {
  const b = displayBox.value
  return `${r2(b.x)} ${r2(b.y)} ${r2(b.w)} ${r2(b.h)}`
})

let heldBox: IsoRect | null = null
let tweenStop: (() => void) | null = null
/** Temps restant (ms) du glissement de caméra en cours : ce qui apparaît attend que le cadre l'englobe. */
let tweenLeft: (() => number) | null = null

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

function startTween(from: IsoRect): IsoAnimation {
  tweenStop?.()
  let elapsed = 0
  let last: number | null = null
  let running = true
  let done = false
  let raf = 0
  let resolve!: () => void
  const finished = new Promise<void>((r) => (resolve = r))
  const left = () => Math.max(0, CAMERA_MS - elapsed)
  const end = () => {
    if (done) return
    done = true
    cancelAnimationFrame(raf)
    tweenBox.value = null
    if (tweenStop === end) tweenStop = null
    if (tweenLeft === left) tweenLeft = null
    resolve()
  }
  const frame = (t: number) => {
    if (done || !running) return
    if (last !== null) elapsed += t - last
    last = t
    const k = easeInOut(Math.min(1, elapsed / CAMERA_MS))
    const to = targetBox.value
    tweenBox.value = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k }
    if (elapsed >= CAMERA_MS) end()
    else raf = requestAnimationFrame(frame)
  }
  tweenBox.value = { ...from }
  tweenStop = end
  tweenLeft = left
  raf = requestAnimationFrame(frame)
  return {
    finished,
    pause() {
      if (done || !running) return
      running = false
      last = null
      cancelAnimationFrame(raf)
    },
    play() {
      if (done || running) return
      running = true
      last = null
      raf = requestAnimationFrame(frame)
    },
    finish: end,
  }
}

const sameBox = (a: IsoRect, b: IsoRect) =>
  Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5

// Cadre déplacé hors de la file (vue d'ensemble qui suit ce qui apparaît) : on glisse au lieu de sauter.
// Pas au changement de scène ni de taille du canevas (saut direct), ni pendant la vue libre de l'apprenant.
watch(
  () => [targetBox.value, geom.value, size.value] as const,
  ([to, g, sz], [from, oldG, oldSz]) => {
    if (tweenStop || heldBox || camera.isFree.value || g !== oldG || sz !== oldSz || sameBox(from, to)) return
    if (reduced.value || !canAnimate()) return
    startTween(from)
  },
)

// ── Animations ──

function canAnimate(): SVGSVGElement | null {
  const svg = svgEl.value
  if (!svg || typeof svg.animate !== 'function') return null
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null
  const r = svg.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return null
  return svg
}

function byId(svg: SVGSVGElement, id: string, sel: string): Element[] {
  return Array.from(svg.querySelectorAll(`${sel}[data-id="${CSS.escape(id)}"]`))
}

function revealOne(svg: SVGSVGElement, id: string, delay: number, anims: Animation[]) {
  const ease = reduced.value ? 'ease-out' : 'cubic-bezier(.2,.9,.25,1.08)'
  const rise = reduced.value ? 0 : 16
  for (const el of byId(svg, id, '.ent')) {
    const body = el.querySelector('.ent-body') ?? el
    anims.push(
      body.animate([{ transform: `translateY(${rise}px)`, opacity: 0 }, { transform: 'translateY(0px)', opacity: 1 }], {
        duration: REVEAL_MS,
        delay,
        fill: 'backwards',
        easing: ease,
      }),
    )
  }
  for (const el of byId(svg, id, '.ent-floor'))
    anims.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: REVEAL_MS, delay, fill: 'backwards', easing: 'ease-out' }))
  for (const el of byId(svg, id, '.ent-label'))
    anims.push(
      el.animate([{ opacity: 0, transform: `translateY(${rise / 2}px)` }, { opacity: 1, transform: 'translateY(0px)' }], {
        duration: 320,
        delay: delay + 200,
        fill: 'backwards',
        easing: 'ease-out',
      }),
    )
  for (const el of byId(svg, id, '.link')) {
    const line = el.querySelector<SVGPathElement>('.link-line')
    if (line && typeof line.getTotalLength === 'function') {
      const L = line.getTotalLength() + 2
      if (el.classList.contains('link--dashed'))
        anims.push(line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: LINK_MS, delay, fill: 'backwards', easing: 'ease-out' }))
      else
        anims.push(
          line.animate(
            [
              { strokeDasharray: `${L} ${L}`, strokeDashoffset: `${L}` },
              { strokeDasharray: `${L} ${L}`, strokeDashoffset: '0' },
            ],
            { duration: LINK_MS, delay, fill: 'backwards', easing: 'ease-in-out' },
          ),
        )
    }
    for (const h of el.querySelectorAll('.link-head'))
      anims.push(h.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, delay: delay + LINK_MS - 60, fill: 'backwards' }))
  }
  for (const el of byId(svg, id, '.link-label'))
    anims.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: delay + LINK_MS * 0.6, fill: 'backwards', easing: 'ease-out' }))
}

const renderer = {
  reveal(ids: string[], opts?: { stagger?: number }) {
    const svg = canAnimate()
    if (!svg) return null
    const anims: Animation[] = []
    // Le cadre s'élargit pour ce qui apparaît : on attend la fin du glissement, rien ne se montre hors cadre.
    const wait = tweenLeft?.() ?? 0
    ids.forEach((id, i) => revealOne(svg, id, wait + i * (opts?.stagger ?? 0), anims))
    return anims.length ? isoAnimationFrom(anims) : null
  },
  highlight(id: string) {
    const svg = canAnimate()
    if (!svg) return null
    const anims: Animation[] = []
    for (const el of svg.querySelectorAll(`.ring[data-ring="${CSS.escape(id)}"]`))
      anims.push(el.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 420, fill: 'backwards', easing: 'ease-out' }))
    for (const el of byId(svg, id, '.link'))
      anims.push(el.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 360, fill: 'backwards', easing: 'ease-out' }))
    return anims.length ? isoAnimationFrom(anims) : null
  },
  holdCamera() {
    heldBox = { ...displayBox.value }
  },
  moveCamera() {
    const from = heldBox ?? displayBox.value
    heldBox = null
    // Vue libre gardée (délai de grâce) : l'état change, l'affichage non (pastille « Le prof montre … »).
    if (camera.isFree.value) return null
    if (reduced.value || !canAnimate()) return null
    if (sameBox(from, targetBox.value)) return null
    return startTween(from)
  },
  agentCamera(move: IsoCameraMove) {
    return props.pannable ? camera.onAgentMove(move) : 'follow'
  },
  followAgent() {
    camera.follow()
  },
  resetView() {
    camera.release()
  },
}

/** Flèches de bord : surlignages hors champ (vue libre). */
const edgeArrows = computed(() => {
  if (!props.pannable || !camera.isFree.value) return []
  const boxes = stage.elementBoxes.value
  const z = freeZone.value
  const out: { id: string; label: string; x: number; y: number; angle: number }[] = []
  for (const id of stage.state.highlighted) {
    const b = boxes.get(id)
    if (!b) continue
    const a = edgeArrow(displayBox.value, size.value, z, b.box, camera.options.edgeInsetPx)
    if (a) out.push({ id, label: stage.item(id)?.label ?? id, ...a })
  }
  return out
})
function showArrowTarget(id: string) {
  const b = stage.elementBoxes.value.get(id)
  const z = freeZone.value
  if (b) camera.centerOn(b.box, { x: z.l + z.w / 2, y: z.t + z.h / 2 })
}

// ── Paquets (dessinés hors du rendu réactif, une horloge pausable dans le stage) ──

interface PacketRoute {
  pts: IsoPt[]
  len: number
}

const packetFlows = computed(() => {
  const g = geom.value
  if (!g) return []
  const out: { key: string; color: IsoColor; label?: string; loop: boolean; route: PacketRoute; count: number }[] = []
  const pills = display.value?.labels
  for (const f of stage.state.flows) {
    if (!visibleSet.value.has(f.from) || !visibleSet.value.has(f.to)) continue
    let pts: IsoPt[] | null = null
    const fwd = [...g.links.values()].find((l) => l.link.from === f.from && l.link.to === f.to)
    const back = fwd ? null : [...g.links.values()].find((l) => l.link.from === f.to && l.link.to === f.from)
    // Le lien porte déjà sa pastille : pas de seconde étiquette qui passerait dessus à chaque trajet ; détail réduit
    // (pastilles masquées faute de place) : pas d'étiquette volante non plus.
    const carrier = fwd ?? back
    const label = stage.detail.value > 0 || (carrier && pills?.has(carrier.link.id)) ? undefined : f.label
    if (fwd) pts = linkScreenPoints(fwd.link, g.nodes)
    else if (back) pts = linkScreenPoints(back.link, g.nodes).reverse()
    else {
      const a = g.nodes.get(f.from)!.node
      const b = g.nodes.get(f.to)!.node
      pts = [isoProject(a.col + a.w / 2, a.row + a.d / 2), isoProject(b.col + b.w / 2, b.row + b.d / 2)]
    }
    const len = polylineLength(pts)
    const count = f.loop && !reduced.value && len > 260 ? 2 : 1
    out.push({ key: f.key, color: f.color, label, loop: f.loop, route: { pts, len }, count })
  }
  return out
})

let packetRaf = 0
function drawPackets() {
  packetRaf = 0
  const svg = svgEl.value
  const flows = packetFlows.value
  if (!svg || !flows.length) return
  const t = stage.packetTime()
  const trip = stage.tripMs * (reduced.value ? 1.8 : 1)
  for (const f of flows) {
    const group = svg.querySelector(`[data-flow="${CSS.escape(f.key)}"]`)
    if (!group) continue
    const start = stage.flowStart(f.key)
    const dots = group.querySelectorAll<SVGGElement>('.pkt')
    dots.forEach((dot, i) => {
      let p = (t - start) / trip
      if (f.loop) p = (((p + i / f.count) % 1) + 1) % 1
      const visible = f.loop || (p >= 0 && p <= 1)
      p = Math.min(1, Math.max(0, p))
      const at = pointAlong(f.route.pts, p * f.route.len)
      const fade = f.loop ? Math.min(1, p * 7, (1 - p) * 7) : Math.min(1, p * 8, (1 - p) * 8)
      dot.setAttribute('transform', `translate(${r2(at.x)} ${r2(at.y)})`)
      dot.setAttribute('opacity', visible ? String(r2(Math.max(0, fade))) : '0')
    })
    const tag = group.querySelector<SVGGElement>('.pkt-tag')
    if (tag) {
      let p = (t - start) / trip
      if (f.loop) p = ((p % 1) + 1) % 1
      p = Math.min(1, Math.max(0, p))
      const at = pointAlong(f.route.pts, p * f.route.len)
      tag.setAttribute('transform', `translate(${r2(at.x)} ${r2(at.y - 16)})`)
      tag.setAttribute('opacity', String(r2(Math.max(0, Math.min(1, p * 7, (1 - p) * 7)))))
    }
  }
  packetRaf = requestAnimationFrame(drawPackets)
}
function kickPackets() {
  if (typeof requestAnimationFrame === 'undefined') return
  if (!packetRaf && packetFlows.value.length) packetRaf = requestAnimationFrame(drawPackets)
}
watch(packetFlows, kickPackets, { flush: 'post' })

// ── Sol ──

const floorCenter = computed(() => {
  const b = geom.value?.bounds ?? { x: -450, y: -280, w: 900, h: 560 }
  return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, r: Math.max(b.w, b.h) * 0.75 + 160 }
})

// ── Interaction ──

function itemOf(e: Event): string | null {
  const t = e.target as Element | null
  return t?.closest?.('[data-id]')?.getAttribute('data-id') ?? null
}
function onClick(e: MouseEvent) {
  const id = itemOf(e)
  if (id) stage.emitClick(id)
}
/** Double-clic sur le vide : « Suivre le prof ». */
function onDblClick(e: MouseEvent) {
  if (props.pannable && !itemOf(e)) camera.follow()
}
function onKey(e: KeyboardEvent, id: string) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    stage.emitClick(id)
  }
}

function togglePackets() {
  stage.setPacketsPaused(!stage.packetsPaused)
}

// ── Montage ──

let detach: (() => void) | null = null
let observer: ResizeObserver | null = null
let unbindGestures: (() => void) | null = null
let mql: MediaQueryList | null = null
const onMql = () => (reduced.value = !!mql?.matches)

onMounted(() => {
  detach = stage.attachRenderer(renderer)
  const el = rootEl.value
  if (el && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(([entry]) => {
      const r = entry?.contentRect
      if (r && r.width > 0 && r.height > 0) {
        const old = size.value
        size.value = { w: r.width, h: r.height }
        camera.resize(old, size.value)
      }
    })
    observer.observe(el)
  }
  if (typeof matchMedia === 'function') {
    mql = matchMedia('(prefers-reduced-motion: reduce)')
    onMql()
    mql.addEventListener?.('change', onMql)
  }
  kickPackets()
})

// Gestes sur le SVG (rendu après le montage, dans <ClientOnly>) : seulement pour un schéma déplaçable.
watch(
  () => [svgEl.value, props.pannable] as const,
  ([svg, pannable]) => {
    unbindGestures?.()
    unbindGestures = svg && pannable ? camera.bind(svg) : null
    if (!pannable) camera.release()
  },
  { immediate: true },
)

// Autre placement (scène, étape, repli sur le placement complet) : les coordonnées de la vue libre ne désignent
// plus la même chose, elle est abandonnée.
watch(
  () => stage.scene.value,
  () => camera.release(),
)

onBeforeUnmount(() => {
  detach?.()
  stage.setViewport(null)
  observer?.disconnect()
  tweenStop?.()
  unbindGestures?.()
  if (packetRaf) cancelAnimationFrame(packetRaf)
  mql?.removeEventListener?.('change', onMql)
})

const iconStroke = (size: number) => r2((1.9 * 24) / size)
const glyph = (name: string) => ISO_ICONS[name as keyof typeof ISO_ICONS] ?? null
</script>

<template>
  <div
    ref="rootEl"
    class="iso-stage"
    :class="{ 'iso-stage--reduced': reduced, 'iso-stage--pannable': pannable, 'is-dragging': camera.dragging.value }"
  >
    <ClientOnly>
      <svg
        ref="svgEl"
        class="iso-svg"
        xmlns="http://www.w3.org/2000/svg"
        :viewBox="viewBoxAttr"
        preserveAspectRatio="xMidYMid meet"
        role="group"
        :aria-label="stage.scene.value ? `Schéma : ${stage.scene.value.title}` : 'Schéma'"
        @click="onClick"
        @dblclick="onDblClick"
      >
        <defs>
          <template v-for="c in ISO_COLOR_NAMES" :key="c">
            <linearGradient :id="`${uid}g-${c}-top`" x1="0" y1="0" x2="0.35" y2="1">
              <stop offset="0" :stop-color="ISO_COLORS[c].top[0]" />
              <stop offset="1" :stop-color="ISO_COLORS[c].top[1]" />
            </linearGradient>
            <linearGradient :id="`${uid}g-${c}-left`" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" :stop-color="ISO_COLORS[c].left[0]" />
              <stop offset="1" :stop-color="ISO_COLORS[c].left[1]" />
            </linearGradient>
            <linearGradient :id="`${uid}g-${c}-right`" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" :stop-color="ISO_COLORS[c].right[0]" />
              <stop offset="1" :stop-color="ISO_COLORS[c].right[1]" />
            </linearGradient>
            <linearGradient :id="`${uid}g-${c}-cyl`" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" :stop-color="ISO_COLORS[c].left[0]" />
              <stop offset="0.45" :stop-color="ISO_COLORS[c].left[1]" />
              <stop offset="0.62" :stop-color="ISO_COLORS[c].right[0]" />
              <stop offset="1" :stop-color="ISO_COLORS[c].right[1]" />
            </linearGradient>
            <linearGradient :id="`${uid}g-${c}-screen`" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" :stop-color="ISO_COLORS[c].top[0]" />
              <stop offset="1" :stop-color="ISO_COLORS[c].left[1]" />
            </linearGradient>
          </template>
          <filter :id="`${uid}blur-lg`" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5" />
          </filter>
          <filter :id="`${uid}glow`" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
          <pattern :id="`${uid}grid`" patternUnits="userSpaceOnUse" x="0" y="0" :width="ISO_U" :height="ISO_U / 2">
            <path :d="`M0 0 L${ISO_U} ${ISO_U / 2} M${ISO_U} 0 L0 ${ISO_U / 2}`" fill="none" :stroke="ISO_GRID" stroke-opacity="0.26" stroke-width="0.8" />
          </pattern>
          <radialGradient :id="`${uid}fade`" gradientUnits="userSpaceOnUse" :cx="floorCenter.cx" :cy="floorCenter.cy" :r="floorCenter.r">
            <stop offset="0" stop-color="#fff" stop-opacity="1" />
            <stop offset="0.7" stop-color="#fff" stop-opacity="0.85" />
            <stop offset="1" stop-color="#fff" stop-opacity="0" />
          </radialGradient>
          <mask :id="`${uid}fade-mask`" maskUnits="userSpaceOnUse" x="-6000" y="-6000" width="12000" height="12000">
            <rect x="-6000" y="-6000" width="12000" height="12000" :fill="`url(#${uid}fade)`" />
          </mask>
        </defs>

        <!-- Sol : quadrillage isométrique, ombres de contact, halos, anneaux de surlignage -->
        <g class="layer-floor">
          <rect x="-6000" y="-6000" width="12000" height="12000" :fill="`url(#${uid}grid)`" :mask="`url(#${uid}fade-mask)`" />
          <g v-for="n in shownNodes" :key="`f-${n.node.id}`" class="ent-floor" :data-id="n.node.id">
            <path
              v-if="n.drawing.halo"
              :d="ellipsePath(n.drawing.halo)"
              :fill="ISO_COLORS[n.node.color].packet"
              fill-opacity="0.1"
              :stroke="ISO_COLORS[n.node.color].decal"
              stroke-opacity="0.32"
              stroke-width="2"
              stroke-dasharray="2 5"
              stroke-linecap="round"
            />
            <path v-if="n.drawing.shadow" :d="n.drawing.shadow" fill="#6b5236" fill-opacity="0.22" :filter="`url(#${uid}blur-lg)`" />
          </g>
          <g v-for="n in shownNodes.filter((x) => hlSet.has(x.node.id))" :key="`r-${n.node.id}`" class="ring" :data-ring="n.node.id">
            <path :d="ellipsePath(n.drawing.ring)" class="ring-fill" />
            <path :d="ellipsePath(n.drawing.ring)" class="ring-line" />
          </g>
        </g>

        <!-- Liens au sol -->
        <g class="layer-links">
          <g
            v-for="l in shownLinks"
            :key="l.geom.link.id"
            class="link"
            :class="{ 'link--dashed': l.geom.link.dashed, 'is-hl': hlSet.has(l.geom.link.id) }"
            :data-id="l.geom.link.id"
          >
            <path class="link-hit" :d="l.d" />
            <path class="link-line" :d="l.d" />
            <path v-for="(h, i) in l.heads" :key="i" class="link-head" :d="h" />
          </g>
        </g>

        <!-- Paquets -->
        <g class="layer-packets" aria-hidden="true">
          <g v-for="f in packetFlows" :key="f.key" :data-flow="f.key">
            <g v-for="i in f.count" :key="i" class="pkt" opacity="0">
              <circle r="9" :fill="ISO_COLORS[f.color].packet" fill-opacity="0.45" :filter="`url(#${uid}glow)`" />
              <circle r="5" :fill="ISO_COLORS[f.color].packet" stroke="#fff" stroke-width="2" />
            </g>
            <g v-if="f.label" class="pkt-tag" opacity="0">
              <rect :x="-(f.label.length * 4.3 + 8)" y="-11" :width="f.label.length * 8.6 + 16" height="21" rx="10.5" class="pkt-tag__bg" />
              <text x="0" y="4.5" text-anchor="middle" class="pkt-tag__text">{{ f.label }}</text>
            </g>
          </g>
        </g>

        <!-- Volumes (de l'arrière vers l'avant) -->
        <g class="layer-ents">
          <g
            v-for="n in shownNodes"
            :key="n.node.id"
            class="ent"
            :class="[`ent--${n.node.kind}`, { 'is-hl': hlSet.has(n.node.id) }]"
            :data-id="n.node.id"
            role="button"
            tabindex="0"
            :aria-label="n.node.sub ? `${n.node.label} — ${n.node.sub}` : n.node.label"
            @keydown="onKey($event, n.node.id)"
          >
            <g class="ent-body">
              <g class="ent-lift">
                <path
                  v-for="(p, i) in n.drawing.parts"
                  :key="i"
                  :d="p.d"
                  :fill="paint(n.node.color, p.fill)"
                  :fill-opacity="p.opacity"
                  :stroke="strokeOf(n.node.color, p)"
                  :stroke-opacity="strokeOpacity(p)"
                  :stroke-width="p.width"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
                <path v-if="n.drawing.outline" class="ent-outline" :d="n.drawing.outline" />
                <g
                  v-if="n.drawing.decal && glyph(n.drawing.decal.icon)"
                  :transform="n.drawing.decal.transform"
                  fill="none"
                  :stroke="ISO_COLORS[n.node.color].decal"
                  stroke-width="2.4"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path :d="glyph(n.drawing.decal.icon)!.d" />
                  <circle v-for="(dt, i) in glyph(n.drawing.decal.icon)!.dots ?? []" :key="i" :cx="dt[0]" :cy="dt[1]" r="1.4" :fill="ISO_COLORS[n.node.color].decal" stroke="none" />
                </g>
                <g
                  v-if="n.drawing.icon && glyph(n.drawing.icon.icon)"
                  :transform="`translate(${r2(n.drawing.icon.x - n.drawing.icon.size / 2)} ${r2(n.drawing.icon.y - n.drawing.icon.size / 2)}) scale(${r2(n.drawing.icon.size / 24)})`"
                  fill="none"
                  :stroke="ISO_INK"
                  :stroke-width="iconStroke(n.drawing.icon.size)"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path :d="glyph(n.drawing.icon.icon)!.d" />
                  <circle v-for="(dt, i) in glyph(n.drawing.icon.icon)!.dots ?? []" :key="i" :cx="dt[0]" :cy="dt[1]" r="1.5" :fill="ISO_INK" stroke="none" />
                </g>
              </g>
            </g>
          </g>
        </g>

        <!-- Étiquettes : texte imprimé sur l'avant, pastilles des petits volumes et des liens -->
        <g class="layer-over">
          <g v-for="l in shownLabels" :key="`ll-${l.id}`" class="link-label" :class="{ 'is-hl': hlSet.has(l.id) }" :data-id="l.id">
            <rect :x="l.label.pill.x" :y="l.label.pill.y" :width="l.label.pill.w" :height="l.label.pill.h" rx="8" class="link-label__bg" />
            <text v-for="(t, i) in l.label.lines" :key="i" :x="t.x" :y="t.y" :font-size="t.size" :font-weight="t.weight" text-anchor="middle" class="link-label__text">
              {{ t.text }}
            </text>
          </g>
          <g
            v-for="n in shownNodes"
            :key="`lb-${n.node.id}`"
            class="ent-label"
            :class="[`ent-label--${n.label.style}`, { 'is-hl': hlSet.has(n.node.id) }]"
            :data-id="n.node.id"
          >
            <g class="ent-lift">
              <template v-if="n.label.pill">
                <path v-if="n.label.tail" :d="`M${n.label.tail.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' L')} Z`" class="pill-tail" />
                <rect :x="n.label.pill.x" :y="n.label.pill.y + 2" :width="n.label.pill.w" :height="n.label.pill.h" :rx="Math.min(12, n.label.pill.h / 2)" class="pill-shadow" />
                <rect :x="n.label.pill.x" :y="n.label.pill.y" :width="n.label.pill.w" :height="n.label.pill.h" :rx="Math.min(12, n.label.pill.h / 2)" class="pill-bg" />
                <g
                  v-if="n.label.icon && glyph(n.label.icon.icon)"
                  :transform="`translate(${r2(n.label.icon.x - n.label.icon.size / 2)} ${r2(n.label.icon.y - n.label.icon.size / 2)}) scale(${r2(n.label.icon.size / 24)})`"
                  fill="none"
                  :stroke="ISO_INK"
                  :stroke-width="iconStroke(n.label.icon.size)"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path :d="glyph(n.label.icon.icon)!.d" />
                </g>
              </template>
              <text
                v-for="(t, i) in n.label.lines"
                :key="i"
                :x="r2(t.x)"
                :y="r2(t.y)"
                :font-size="t.size"
                :font-weight="t.weight"
                text-anchor="middle"
                :class="t.role === 'sub' ? 'lbl-sub' : 'lbl-main'"
              >
                {{ t.text }}
              </text>
            </g>
          </g>
        </g>

        <!-- Mise au point : formes testées par la détection de collisions -->
        <g v-if="boxes" class="layer-debug" aria-hidden="true">
          <path v-for="b in debugShapes" :key="b.key" :d="b.d" :class="b.bad ? 'dbg dbg--bad' : 'dbg'" />
        </g>
      </svg>
    </ClientOnly>

    <template v-if="pannable">
      <button
        v-for="a in edgeArrows"
        :key="a.id"
        type="button"
        class="iso-edge"
        :style="{ left: `${a.x}px`, top: `${a.y}px` }"
        :title="`Surligné hors champ : ${a.label}`"
        :aria-label="`Aller à ${a.label}, surligné hors champ`"
        @click="showArrowTarget(a.id)"
      >
        <span class="iso-edge__arrow" :style="{ transform: `rotate(${a.angle}deg)` }" aria-hidden="true">➜</span>
      </button>
      <button
        v-if="camera.pending.value"
        type="button"
        class="iso-pill"
        :style="{ top: `${freeZone.t + 4}px`, left: `${freeZone.l + freeZone.w / 2}px` }"
        @click="camera.follow()"
      >
        Le prof montre <b>{{ camera.pending.value }}</b> <span class="iso-pill__go">→ Suivre</span>
      </button>
      <button
        v-if="camera.isFree.value && !camera.returning.value"
        type="button"
        class="iso-follow"
        :style="controls ? { right: '108px', bottom: '12px' } : { right: '14px', bottom: '14px' }"
        title="Revenir au cadrage du prof (double-clic sur le vide, ou touche 0)"
        @click="camera.follow()"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <circle cx="12" cy="12" r="3.2" fill="currentColor" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2" />
        </svg>
        Suivre le prof <kbd>0</kbd>
      </button>
    </template>

    <div v-if="controls" class="iso-controls">
      <button type="button" class="iso-btn" title="Rejouer" aria-label="Rejouer" @click="stage.replay()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9" /></svg>
      </button>
      <button
        type="button"
        class="iso-btn"
        :title="stage.packetsPaused ? 'Relancer les paquets' : 'Mettre les paquets en pause'"
        :aria-label="stage.packetsPaused ? 'Relancer les paquets' : 'Mettre les paquets en pause'"
        :aria-pressed="stage.packetsPaused"
        @click="togglePackets"
      >
        <svg v-if="stage.packetsPaused" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5-10-6.5Z" /></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.5v13M15.5 5.5v13" /></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.iso-stage {
  --iso-ink: #1e1e1e;
  --iso-floor: #f7f2e8;
  --iso-font: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 160px;
  overflow: hidden;
  background: var(--iso-floor);
}
.iso-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  user-select: none;
  -webkit-user-select: none;
  font-family: var(--iso-font);
}

/* Volumes */
.ent {
  cursor: pointer;
  outline: none;
}
.ent-outline {
  fill: none;
  stroke: var(--iso-ink);
  stroke-width: 1.9;
  stroke-linejoin: round;
}
.ent-lift {
  transition: transform 0.3s cubic-bezier(0.2, 0.9, 0.25, 1.1);
}
.ent:hover .ent-lift,
.ent:focus-visible .ent-lift {
  transform: translateY(-3px);
}
.ent:focus-visible .ent-outline {
  stroke: #1971c2;
  stroke-width: 3;
}
.ent.is-hl .ent-lift,
.ent-label.is-hl .ent-lift {
  transform: translateY(-6px);
}

/* Anneau de surlignage, au sol */
.ring {
  transform-box: fill-box;
  transform-origin: center;
  pointer-events: none;
}
.ring-fill {
  fill: #e8590c;
  fill-opacity: 0.08;
}
.ring-line {
  fill: none;
  stroke: #e8590c;
  stroke-width: 2.6;
  stroke-dasharray: 9 7;
  stroke-linecap: round;
  animation: iso-pulse 1.8s ease-in-out infinite;
}
@keyframes iso-pulse {
  0%,
  100% {
    stroke-opacity: 1;
  }
  50% {
    stroke-opacity: 0.45;
  }
}
.iso-stage--reduced .ring-line {
  animation: none;
}

/* Liens */
.link {
  cursor: pointer;
}
.link-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 14;
  pointer-events: stroke;
}
.link-line {
  fill: none;
  stroke: var(--iso-ink);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.link--dashed .link-line {
  stroke-dasharray: 6 6;
  stroke: #5c554c;
}
.link-head {
  fill: var(--iso-ink);
  stroke: var(--iso-ink);
  stroke-width: 1;
  stroke-linejoin: round;
}
.link--dashed .link-head {
  fill: #5c554c;
  stroke: #5c554c;
}
.link.is-hl .link-line {
  stroke: #e8590c;
  stroke-width: 3.2;
}
.link.is-hl .link-head {
  fill: #e8590c;
  stroke: #e8590c;
}
.link:hover .link-line {
  stroke-width: 3;
}

/* Étiquettes */
.lbl-main {
  fill: var(--iso-ink);
  letter-spacing: -0.01em;
}
.lbl-sub {
  fill: #4a4540;
}
.ent-label {
  pointer-events: none;
}
.pill-bg {
  fill: #fffdf8;
  stroke: var(--iso-ink);
  stroke-width: 1.5;
}
.pill-shadow {
  fill: var(--iso-ink);
  fill-opacity: 0.85;
}
.pill-tail {
  fill: #fffdf8;
  stroke: var(--iso-ink);
  stroke-width: 1.5;
  stroke-linejoin: round;
}
.link-label {
  cursor: pointer;
}
.link-label__bg {
  fill: #fffdf8;
  stroke: var(--iso-ink);
  stroke-opacity: 0.45;
  stroke-width: 1;
}
.link-label__text {
  fill: #3b3733;
}
.link-label.is-hl .link-label__bg {
  stroke: #e8590c;
  stroke-opacity: 1;
  stroke-width: 1.6;
}

/* Paquets */
.pkt-tag__bg {
  fill: #fffdf8;
  stroke: var(--iso-ink);
  stroke-width: 1.2;
}
.pkt-tag__text {
  font-size: 13px; /* ISO_MIN_FONT */
  font-weight: 700;
  fill: var(--iso-ink);
}

/* Vue libre (pannable) */
.iso-stage--pannable .iso-svg {
  cursor: grab;
  touch-action: none;
}
.iso-stage--pannable.is-dragging .iso-svg,
.iso-stage--pannable.is-dragging .ent,
.iso-stage--pannable.is-dragging .link,
.iso-stage--pannable.is-dragging .link-label {
  cursor: grabbing;
}
.iso-follow,
.iso-pill,
.iso-edge {
  position: absolute;
  z-index: 2;
  font: 600 13px/1 system-ui, sans-serif;
  border: 0;
  cursor: pointer;
}
.iso-follow {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 38px;
  padding: 0 13px;
  border-radius: 999px;
  color: #1971c2;
  background: #fff;
  box-shadow:
    0 0 0 1px rgba(30, 30, 30, 0.1),
    0 2px 8px rgba(30, 30, 30, 0.16);
}
.iso-follow:hover {
  background: #f1f7fd;
}
.iso-follow kbd {
  font: 600 11px/1 system-ui, sans-serif;
  padding: 2px 5px;
  border-radius: 4px;
  color: #495057;
  background: #f1f3f5;
}
.iso-pill {
  transform: translateX(-50%);
  padding: 7px 12px;
  border-radius: 999px;
  color: #fff;
  background: rgba(25, 113, 194, 0.92);
  box-shadow: 0 2px 10px rgba(25, 113, 194, 0.3);
  white-space: nowrap;
  max-width: 80%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iso-pill__go {
  margin-left: 4px;
  opacity: 0.9;
}
.iso-edge {
  width: 30px;
  height: 30px;
  margin: -15px 0 0 -15px;
  border-radius: 50%;
  color: #fff;
  background: #e8590c;
  box-shadow: 0 2px 8px rgba(232, 89, 12, 0.35);
  display: grid;
  place-items: center;
}
.iso-edge__arrow {
  display: block;
  font-size: 16px;
  line-height: 1;
}

/* Commandes */
.iso-controls {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: flex;
  gap: 8px;
}
.iso-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 1.5px solid var(--iso-ink);
  border-radius: 10px;
  background: #fffdf8;
  box-shadow: 0 2px 0 var(--iso-ink);
  cursor: pointer;
  color: var(--iso-ink);
}
.iso-btn:hover {
  background: #fff4e6;
}
.iso-btn:active {
  transform: translateY(2px);
  box-shadow: none;
}
.iso-btn:focus-visible {
  outline: 3px solid #1971c2;
  outline-offset: 2px;
}
.iso-btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.iso-btn[aria-pressed='true'] svg {
  fill: currentColor;
}
.dbg {
  fill: rgba(120, 120, 120, 0.06);
  stroke: #8a8a8a;
  stroke-width: 1;
  stroke-dasharray: 3 3;
  pointer-events: none;
}
.dbg--bad {
  fill: rgba(224, 49, 49, 0.14);
  stroke: #e03131;
  stroke-width: 1.6;
  stroke-dasharray: none;
}
</style>
