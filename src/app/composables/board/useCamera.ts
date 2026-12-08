// Caméra d'un tableau : deux caméras, indépendantes du moteur de rendu (SVG roughjs aujourd'hui, isométrique demain).
//
// - Caméra de l'agent : la source de vérité (`BoardState.camera`, actions focus / zoom / overview). Le rendu la
//   traduit en viewBox (`agentBox`) et l'anime lui-même (transition pausable de la file du tableau).
// - Vue libre de l'apprenant : un viewBox absolu (unités de scène) posé par-dessus, qui l'emporte tant qu'il est
//   actif. Glisser = déplacer ; molette ou pincement du pavé = zoom autour du curseur ; tactile : pincer, glisser à
//   deux doigts. Zoom borné à ×0,5–×4 de la caméra de l'agent (et toujours assez pour voir tout le contenu) ; le
//   centre de la vue reste près du contenu.
// - Retour à la cohérence : « Suivre le prof » (bouton, double-clic sur le vide, touche 0) ramène en ~600 ms au
//   cadrage de l'agent. Un mouvement de l'agent pendant la vue libre : si l'apprenant a manipulé il y a moins de
//   `followGraceMs` (8 s), la vue ne bouge pas et une pastille « Le prof montre … → Suivre » s'affiche ; sinon la
//   vue suit. `force` (focus_element force) et `reset` (scène, schéma, effacement) suivent toujours. Pendant le
//   retour animé, la vue n'est plus « libre » : un mouvement de l'agent le remplace par sa propre transition.
//
// Tout ce qui décide (bornes, suivi, clic ou glisser, flèche de bord) est en fonctions pures, testées sans DOM
// (tests/runner/camera.test.ts). Le composable n'ajoute que l'état réactif, les gestes et l'animation de retour.
// TS effaçable (chargé tel quel par Node dans les tests).
import { computed, ref, shallowRef } from 'vue'

export interface CamBox {
  x: number
  y: number
  w: number
  h: number
}
export interface CamSize {
  w: number
  h: number
}
/** Zone libre en px (canevas moins les calques flottants). */
export interface CamZone {
  l: number
  t: number
  w: number
  h: number
}

export interface CameraOptions {
  /** Zoom de la vue libre, relatif au cadrage de l'agent. */
  minScale: number
  maxScale: number
  /** Après une manipulation, un mouvement de l'agent ne déplace pas la vue pendant ce délai (ms). */
  followGraceMs: number
  /** Au-dessous de ce déplacement (px), un appui reste un clic d'élément. */
  clickSlopPx: number
  /** Durée du retour au cadrage de l'agent (ms). */
  returnMs: number
  /** Marge de la flèche de bord (px). */
  edgeInsetPx: number
}

export const CAMERA_DEFAULTS: CameraOptions = {
  minScale: 0.5,
  maxScale: 4,
  followGraceMs: 8_000,
  clickSlopPx: 4,
  returnMs: 600,
  edgeInsetPx: 28,
}

// ── Fonctions pures ──

/** Point de scène sous un point du canevas (px). Le viewBox a le rapport du canevas (pas de bandes). */
export function screenToScene(view: CamBox, size: CamSize, px: number, py: number): { x: number; y: number } {
  return { x: view.x + (px / size.w) * view.w, y: view.y + (py / size.h) * view.h }
}

/** Largeur proposée bornée à ×min…×max de `refW` (cadrage de l'agent) ; dézoomer va toujours au moins jusqu'à
 *  `fitW` (tout le contenu), même depuis un gros plan. Une vue déjà hors bornes (l'agent a changé de cadrage
 *  depuis) peut revenir vers elles, jamais s'en éloigner : pas de saut au premier geste. */
export function clampWidth(currentW: number, proposedW: number, refW: number, o: Pick<CameraOptions, 'minScale' | 'maxScale'>, fitW = 0): number {
  const minW = refW / o.maxScale
  const maxW = Math.max(refW / o.minScale, fitW)
  if (proposedW < minW) return Math.max(proposedW, Math.min(currentW, minW))
  if (proposedW > maxW) return Math.min(proposedW, Math.max(currentW, maxW))
  return proposedW
}

/** Zoom de `factor` (> 1 : plus près) autour d'un point de scène, borné. */
export function zoomAt(view: CamBox, factor: number, at: { x: number; y: number }, refW: number, o: Pick<CameraOptions, 'minScale' | 'maxScale'>, fitW = 0): CamBox {
  if (!(factor > 0) || !Number.isFinite(factor)) return view
  const w = clampWidth(view.w, view.w / factor, refW, o, fitW)
  const k = w / view.w
  return { x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k, w, h: view.h * k }
}

/** Centre de la vue ramené dans le contenu élargi de 40 % de la vue : au moins un dixième de la vue montre
 *  toujours le schéma, il ne se perd pas. */
export function clampPan(view: CamBox, content: CamBox): CamBox {
  const mx = view.w * 0.4
  const my = view.h * 0.4
  const cx = Math.min(Math.max(view.x + view.w / 2, content.x - mx), content.x + content.w + mx)
  const cy = Math.min(Math.max(view.y + view.h / 2, content.y - my), content.y + content.h + my)
  return { x: cx - view.w / 2, y: cy - view.h / 2, w: view.w, h: view.h }
}

/** Largeur de viewBox qui montre tout le contenu (marge de 60 unités) au rapport du canevas. */
export function fitWidth(content: CamBox, size: CamSize): number {
  const w = content.w + 120
  const h = content.h + 120
  return size.h > 0 ? Math.max(w, h * (size.w / size.h)) : w
}

/** Même échelle (unités par px) et même centre, au rapport d'un nouveau canevas (redimensionnement). */
export function refitToSize(view: CamBox, oldSize: CamSize, size: CamSize): CamBox {
  const k = view.w / oldSize.w
  const w = size.w * k
  const h = size.h * k
  return { x: view.x + view.w / 2 - w / 2, y: view.y + view.h / 2 - h / 2, w, h }
}

/** Un appui dont le plus grand déplacement est sous le seuil reste un clic (d'élément). */
export function isClick(maxMovePx: number, slopPx: number): boolean {
  return maxMovePx < slopPx
}

export type AgentMoveDecision = 'follow' | 'hold'

/** Mouvement de caméra de l'agent : la vue le suit-elle ? */
export function decideAgentMove(s: {
  free: boolean
  lastInteraction: number
  now: number
  graceMs: number
  force?: boolean
  reset?: boolean
}): AgentMoveDecision {
  if (!s.free || s.force || s.reset) return 'follow'
  return s.now - s.lastInteraction < s.graceMs ? 'hold' : 'follow'
}

/** Items dont la boîte touche la vue (ordre de `ids`) : un gros nœud vu en partie compte. */
export function visibleItems(view: CamBox, boxes: ReadonlyMap<string, CamBox>, ids: readonly string[]): string[] {
  return ids.filter((id) => {
    const b = boxes.get(id)
    if (!b) return false
    return b.x < view.x + view.w && b.x + b.w > view.x && b.y < view.y + view.h && b.y + b.h > view.y
  })
}

/** Flèche au bord de la zone libre vers une cible hors champ (px du canevas, angle en degrés, 0 = vers la
 *  droite) ; null si le centre de la cible est dans la zone. */
export function edgeArrow(view: CamBox, size: CamSize, zone: CamZone, target: CamBox, insetPx: number): { x: number; y: number; angle: number } | null {
  const tx = ((target.x + target.w / 2 - view.x) / view.w) * size.w
  const ty = ((target.y + target.h / 2 - view.y) / view.h) * size.h
  if (tx >= zone.l && tx <= zone.l + zone.w && ty >= zone.t && ty <= zone.t + zone.h) return null
  const cx = zone.l + zone.w / 2
  const cy = zone.t + zone.h / 2
  const dx = tx - cx
  const dy = ty - cy
  const hw = Math.max(1, zone.w / 2 - insetPx)
  const hh = Math.max(1, zone.h / 2 - insetPx)
  const k = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity)
  return { x: cx + dx * k, y: cy + dy * k, angle: (Math.atan2(dy, dx) * 180) / Math.PI }
}

function ease(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

// ── Composable ──

export interface AgentMove {
  force?: boolean
  reset?: boolean
  /** Ce que montre l'agent (« Le prof montre ‹label› »). */
  label?: string
}

export interface CameraSource {
  /** Cadrage de l'agent (viewBox au rapport du canevas). */
  agentBox: () => CamBox
  /** Viewbox affiché à cet instant (transition de l'agent comprise) : point de départ d'un geste. */
  displayedBox: () => CamBox
  /** Contenu tracé (borne du déplacement). */
  contentBox: () => CamBox
  size: () => CamSize
  options?: Partial<CameraOptions>
  now?: () => number
  /** Images de l'animation de retour (défaut : requestAnimationFrame ; les tests l'injectent). */
  frame?: (cb: (t: number) => void) => () => void
}

function rafFrame(cb: (t: number) => void): () => void {
  if (typeof requestAnimationFrame !== 'function') return () => {}
  const id = requestAnimationFrame(cb)
  return () => cancelAnimationFrame(id)
}

export function useCamera(src: CameraSource) {
  const o: CameraOptions = { ...CAMERA_DEFAULTS, ...src.options }
  const now = src.now ?? (() => Date.now())
  /** Vue libre (unités de scène) ; null : la vue suit l'agent. */
  const free = shallowRef<CamBox | null>(null)
  /** Pastille « Le prof montre ‹label› → Suivre » (mouvement de l'agent retenu). */
  const pending = ref<string | null>(null)
  const dragging = ref(false)
  /** Retour animé vers le cadrage de l'agent en cours (la vue n'est plus libre). */
  const returning = ref(false)
  let lastInteraction = -Infinity
  let returnStop: (() => void) | null = null
  const nextFrame = src.frame ?? rafFrame

  const isFree = computed(() => free.value !== null)

  function touch() {
    lastInteraction = now()
  }
  function stopReturn() {
    returnStop?.()
  }
  function setFree(next: CamBox) {
    stopReturn()
    free.value = clampPan(next, src.contentBox())
    touch()
  }
  const base = () => free.value ?? src.displayedBox()

  /** Abandonne la vue libre sans animation (l'agent anime lui-même sa transition depuis la vue affichée). */
  function release() {
    stopReturn()
    free.value = null
    pending.value = null
  }

  /** « Suivre le prof » : retour animé au cadrage de l'agent (la cible est relue à chaque image). Sans images
   *  (onglet ou panneau masqué), la vue revient d'un coup au bout de `returnMs` + 250 ms. */
  function follow() {
    pending.value = null
    const from = free.value
    if (!from || returning.value) return
    stopReturn()
    if (o.returnMs <= 0) {
      free.value = null
      return
    }
    let start: number | null = null
    let cancel: () => void = () => {}
    let done = false
    const end = () => {
      if (done) return
      done = true
      cancel()
      clearTimeout(fallback)
      returning.value = false
      if (returnStop === end) returnStop = null
    }
    const land = () => {
      if (done) return
      end()
      free.value = null
    }
    const fallback = setTimeout(land, o.returnMs + 250)
    const frame = (t: number) => {
      if (done) return
      start ??= t
      const p = Math.min(1, (t - start) / o.returnMs)
      if (p >= 1) return land()
      const to = src.agentBox()
      const k = ease(p)
      free.value = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k }
      cancel = nextFrame(frame)
    }
    returning.value = true
    returnStop = end
    cancel = nextFrame(frame)
  }

  /** Mouvement de caméra de l'agent : 'hold' laisse la vue libre (pastille), 'follow' l'abandonne. */
  function onAgentMove(move: AgentMove = {}): AgentMoveDecision {
    const d = decideAgentMove({ free: isFree.value && !returning.value, lastInteraction, now: now(), graceMs: o.followGraceMs, force: move.force, reset: move.reset })
    if (d === 'hold') pending.value = move.label ?? 'autre chose'
    else release()
    return d
  }

  /** Amène le centre d'une boîte (flèche de bord) sous un point du canevas (px ; défaut : son centre), même
   *  échelle. Le rendu passe le centre de sa zone libre, hors des calques flottants. */
  function centerOn(b: CamBox, at?: { x: number; y: number }) {
    const v = base()
    const size = src.size()
    const px = at?.x ?? size.w / 2
    const py = at?.y ?? size.h / 2
    setFree({ x: b.x + b.w / 2 - (px / size.w) * v.w, y: b.y + b.h / 2 - (py / size.h) * v.h, w: v.w, h: v.h })
  }

  function zoomBy(factor: number, px: number, py: number) {
    const v = base()
    const size = src.size()
    setFree(zoomAt(v, factor, screenToScene(v, size, px, py), src.agentBox().w, o, fitWidth(src.contentBox(), size)))
  }

  function panByPx(dx: number, dy: number) {
    const v = base()
    const size = src.size()
    setFree({ x: v.x - (dx / size.w) * v.w, y: v.y - (dy / size.h) * v.h, w: v.w, h: v.h })
  }

  /** Redimensionnement du canevas : la vue libre garde son échelle et son centre. */
  function resize(oldSize: CamSize, size: CamSize) {
    if (free.value && oldSize.w > 0 && oldSize.h > 0) free.value = refitToSize(free.value, oldSize, size)
  }

  // ── Gestes (pointeurs, molette) ──

  interface Pt {
    x: number
    y: number
  }
  const pointers = new Map<number, Pt>()
  let drag: { id: number; start: Pt; view: CamBox; maxMove: number } | null = null
  let pinch: { dist: number; mid: Pt; view: CamBox; anchor: Pt } | null = null
  let suppressClick = false

  function local(el: Element, e: { clientX: number; clientY: number }): Pt {
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  function startPinch() {
    const [a, b] = [...pointers.values()]
    if (!a || !b) return
    const v = base()
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    pinch = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid, view: v, anchor: screenToScene(v, src.size(), mid.x, mid.y) }
  }

  function onPointerDown(el: Element, e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    suppressClick = false
    const p = local(el, e)
    pointers.set(e.pointerId, p)
    if (pointers.size === 1) {
      drag = { id: e.pointerId, start: p, view: base(), maxMove: 0 }
      pinch = null
    } else if (pointers.size === 2) {
      // Deux doigts : pincer et glisser ; jamais un clic.
      drag = null
      suppressClick = true
      dragging.value = true
      for (const id of pointers.keys()) {
        try {
          el.setPointerCapture?.(id)
        } catch {}
      }
      startPinch()
    }
  }

  function onPointerMove(el: Element, e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return
    const p = local(el, e)
    pointers.set(e.pointerId, p)
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()]
      if (!a || !b) return
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const factor = Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist
      const size = src.size()
      const w = clampWidth(pinch.view.w, pinch.view.w / factor, src.agentBox().w, o, fitWidth(src.contentBox(), size))
      const h = pinch.view.h * (w / pinch.view.w)
      // Le point de scène sous le milieu des doigts au départ reste sous leur milieu actuel.
      setFree({ x: pinch.anchor.x - (mid.x / size.w) * w, y: pinch.anchor.y - (mid.y / size.h) * h, w, h })
      return
    }
    if (!drag || drag.id !== e.pointerId) return
    const dx = p.x - drag.start.x
    const dy = p.y - drag.start.y
    drag.maxMove = Math.max(drag.maxMove, Math.hypot(dx, dy))
    if (!dragging.value) {
      if (isClick(drag.maxMove, o.clickSlopPx)) return
      dragging.value = true
      // Capture seulement une fois le glisser commencé : un clic garde sa cible (l'élément sous le pointeur).
      try {
        el.setPointerCapture?.(e.pointerId)
      } catch {}
    }
    const size = src.size()
    const v = drag.view
    setFree({ x: v.x - (dx / size.w) * v.w, y: v.y - (dy / size.h) * v.h, w: v.w, h: v.h })
  }

  function onPointerUp(_el: Element, e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return
    if (dragging.value) suppressClick = true
    if (pointers.size === 1) {
      // Pincement → un doigt : le glisser repart de la vue actuelle (pas de saut).
      const [[id, p]] = [...pointers.entries()] as [[number, Pt]]
      drag = { id, start: p, view: base(), maxMove: o.clickSlopPx }
      pinch = null
      return
    }
    if (pointers.size === 0) {
      drag = null
      pinch = null
      dragging.value = false
    }
  }

  function onWheel(el: Element, e: WheelEvent) {
    e.preventDefault()
    const p = local(el, e)
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    // Molette et pincement du pavé tactile (Ctrl) : zoom autour du curseur ; le déplacement se fait au glisser.
    const speed = e.ctrlKey ? 0.01 : 0.0015
    zoomBy(Math.exp(-e.deltaY * unit * speed), p.x, p.y)
  }

  /** Clic qui suit un glisser : à avaler (phase de capture), sinon il serait pris pour un clic d'élément. */
  function consumeClick(): boolean {
    const s = suppressClick
    suppressClick = false
    return s
  }

  /** Branche les gestes sur un élément ; renvoie le débranchement. */
  function bind(el: HTMLElement | SVGElement): () => void {
    const down = (e: Event) => onPointerDown(el, e as PointerEvent)
    const move = (e: Event) => onPointerMove(el, e as PointerEvent)
    const up = (e: Event) => onPointerUp(el, e as PointerEvent)
    const wheel = (e: Event) => onWheel(el, e as WheelEvent)
    const click = (e: Event) => {
      if (consumeClick()) {
        // Immédiate : après un glisser capturé, la cible du clic est l'élément lui-même (écouteurs voisins).
        e.stopImmediatePropagation()
        e.preventDefault()
      }
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('click', click, true)
      stopReturn()
      pointers.clear()
    }
  }

  return {
    options: o,
    free,
    isFree,
    pending,
    dragging,
    returning,
    get lastInteraction() {
      return lastInteraction
    },
    release,
    follow,
    onAgentMove,
    centerOn,
    zoomBy,
    panByPx,
    resize,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    consumeClick,
    bind,
  }
}

export type Camera = ReturnType<typeof useCamera>
