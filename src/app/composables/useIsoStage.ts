// Schéma isométrique des slides : état, file d'actions pausable, paquets animés. Contrat : IsoController
// (shared/types.ts). Même vocabulaire et même file que le tableau (useBoard) :
//   apply → file ; pause fige l'animation en cours et la file ; resume reprend ; cancelPending saute à l'état final ;
//   instant applique sans animation. Sans <IsoStage> monté, tout s'applique instantanément.
// Différences voulues avec le tableau : pas de « réveil » d'une scène par show/highlight sur un schéma vide ;
// `clear` simple ignoré (seul `clear` avec side: true vide tout) ; une scène sans version iso → sceneId null et
// les actions suivantes (ids inconnus) sont ignorées. Un lien n'apparaît qu'une fois ses deux bouts visibles.
// Placement par étape : setStep(stepId) choisit IsoScene.steps[stepId] (nœuds de l'étape seulement) ; une action qui
// vise un id de la scène absent de ce placement repasse au placement complet jusqu'au changement d'étape ou de scène.
// Lisibilité : setViewport(canevas) choisit le niveau de détail (isoDetailFit) pour ce qui est affiché : tout, puis
// sans les pastilles qui débordent, puis sans pastilles ni sous-titres ; rien n'est coupé.
// Vue libre de l'apprenant (<IsoStage pannable>, caméra commune useCamera) : comme le tableau, chaque mouvement de
// caméra de l'agent passe par `agentCamera` (suivre, ou garder la vue et afficher la pastille) ; scène et effacement
// abandonnent la vue libre ; followAgent() et un changement d'étape la ramènent au cadrage du prof.
import { computed, markRaw, nextTick, reactive, ref, shallowRef, type ComputedRef } from 'vue'
import type { BoardAction, BoardCamera, IsoColor, IsoController, IsoLinkPlaced, IsoScene, IsoStageState } from '../../shared/types'
import { isIsoColor } from '../../shared/iso/palette'
import { isoDisplay, isoElementBoxes, isoSceneGeometry, type IsoDisplay, type IsoElementBox, type IsoSceneGeom } from '../../shared/iso/scene'
import { isoDetailFit, type IsoDetailLevel, type IsoViewport } from '../../shared/iso/camera'

/** Animation en cours, pilotée par la file. */
export interface IsoAnimation {
  finished: Promise<void>
  pause(): void
  play(): void
  finish(): void
}

/** Ce que <IsoStage> fournit à la file pour animer. */
export interface IsoRenderer {
  /** Anime l'apparition d'items déjà dans `state.visible` (DOM à jour). */
  reveal(ids: string[], opts?: { stagger?: number }): IsoAnimation | null
  /** Anime un surlignage déjà dans `state.highlighted`. */
  highlight(id: string): IsoAnimation | null
  /** Mémorise le cadre affiché, juste avant un changement de `state.camera`. */
  holdCamera(): void
  /** Anime le cadre depuis la valeur mémorisée jusqu'à celle du nouvel état. */
  moveCamera(): IsoAnimation | null
  /** Mouvement de caméra de l'agent (après holdCamera, avant le changement d'état) : 'hold' garde la vue libre de
   *  l'apprenant (moveCamera ne fait rien), 'follow' l'abandonne. Absent : 'follow'. Comme le tableau (useBoard). */
  agentCamera?(move: IsoCameraMove): 'follow' | 'hold'
  /** « Suivre le prof » : retour animé de la vue libre au cadrage de l'agent. */
  followAgent?(): void
  /** Abandon immédiat de la vue libre (nouvelle scène, effacement). */
  resetView?(): void
}

/** Mouvement de caméra de l'agent, vu par le rendu (même forme que BoardCameraMove). */
export interface IsoCameraMove {
  /** Reprend la vue même pendant le délai de grâce (« regardez ici »). */
  force?: boolean
  /** Ce que montre l'agent, pour la pastille « Le prof montre ‹label› → Suivre ». */
  label?: string
}

export type IsoFlow = IsoStageState['flows'][number]

export interface IsoStage extends IsoController {
  /** Schéma affiché. */
  readonly scene: ComputedRef<IsoScene | null>
  readonly scenes: Readonly<Record<string, IsoScene>>
  /** Géométrie écran (unités du viewBox) du schéma tel qu'il est rendu (sans sous-titres aux niveaux 2 et 3). */
  readonly geometry: ComputedRef<IsoSceneGeom | null>
  /** Ce qui est affiché pour l'état courant (visible, surlignés, paquets) et la place des pastilles de liens. */
  readonly display: ComputedRef<IsoDisplay | null>
  /** Boîtes écran des éléments affichés, par id (volumes, étiquettes, tracés, pastilles) : ce que la caméra
   *  consomme (fitCamera dans shared/iso/camera.ts, useCamera à la fusion) ; tout doit rester dans le cadre. */
  readonly elementBoxes: ComputedRef<Map<string, IsoElementBox>>
  /** Niveau de détail rendu (0 : tout ; 1 : pastilles qui débordent masquées ; 2 : sans pastilles ni sous-titres ;
   *  3 : idem et texte sous 11 px faute de place). */
  readonly detail: ComputedRef<IsoDetailLevel>
  /** Étape du cours retenue par setStep. */
  readonly stepId: string | null
  /** Canevas du rendu (px, bords réservés) : sert au choix du niveau de détail. null : tout afficher. */
  setViewport(viewport: IsoViewport | null): void
  setStep(stepId: string | null): void
  /** Ramène la vue libre de l'apprenant (schéma déplacé ou zoomé) au cadrage du prof, animé. */
  followAgent(): void
  /** Appels `apply` pas encore terminés. */
  readonly pending: number
  /** Marge (unités de scène du tableau) du dernier `focus`. */
  readonly focusPadding: number
  /** Paquets figés (bouton du rendu, ou pause de la file). */
  readonly packetsPaused: boolean
  setPacketsPaused(paused: boolean): void
  /** Horloge des paquets (ms, arrêtée pendant les pauses). */
  packetTime(): number
  /** Départ d'un paquet sur l'horloge des paquets. */
  flowStart(key: string): number
  /** Durée d'un trajet de paquet (ms). */
  readonly tripMs: number
  /** Liens en attente de leurs deux bouts. */
  readonly deferred: readonly string[]
  snapshot(): IsoStageState
  attachRenderer(renderer: IsoRenderer): () => void
  emitClick(itemId: string): void
}

export const ISO_ZOOM_MIN = 0.5
export const ISO_ZOOM_MAX = 4
export const ISO_FOCUS_PADDING = 40
export const ISO_TRIP_MS = 1100
const SHOW_ALL_STAGGER_MS = 110
const REPLAY_STAGGER_MS = 120
/** Durée maximale (hors pause) d'une animation avant de forcer l'état final. */
const ANIM_BUDGET_MS = 3000

function noop() {}

/** Regroupe des animations Web Animations en une seule poignée pausable. */
export function isoAnimationFrom(anims: Animation[]): IsoAnimation {
  const paused = new Set<Animation>()
  return {
    finished: Promise.all(anims.map((a) => a.finished.then(noop, noop))).then(noop),
    pause() {
      for (const a of anims) {
        if (a.playState === 'running' || a.playState === 'idle') {
          a.pause()
          paused.add(a)
        }
      }
    },
    play() {
      for (const a of paused) a.play()
      paused.clear()
    },
    finish() {
      for (const a of anims) {
        try {
          a.finish()
        } catch {
          a.cancel()
        }
      }
      paused.clear()
    },
  }
}

export function isoAnimationAll(list: IsoAnimation[]): IsoAnimation {
  return {
    finished: Promise.all(list.map((a) => a.finished)).then(noop),
    pause: () => list.forEach((a) => a.pause()),
    play: () => list.forEach((a) => a.play()),
    finish: () => list.forEach((a) => a.finish()),
  }
}

type InternalAction = BoardAction | { type: '__replay' }

interface Job {
  actions: InternalAction[]
  instant: boolean
  epoch: number
  skip: boolean
  dropped: boolean
  resolve: () => void
}

const overviewCamera = (): BoardCamera => ({ ids: null, level: 1 })

function clampZoom(level: number): number {
  if (!Number.isFinite(level)) return 1
  return Math.min(ISO_ZOOM_MAX, Math.max(ISO_ZOOM_MIN, level))
}

const isClient = typeof window !== 'undefined'
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** Crée un schéma isométrique indépendant (page d'essai, tests). Dans l'application : `useIsoStage()`. */
export function createIsoStage(): IsoStage {
  const state = reactive<IsoStageState>({ sceneId: null, visible: [], highlighted: [], camera: overviewCamera(), flows: [] })
  const scenes = shallowRef<Record<string, IsoScene>>({})
  const paused = ref(false)
  const packetsPausedByUser = ref(false)
  const pendingCount = ref(0)
  const focusPadding = ref(ISO_FOCUS_PADDING)
  const deferred = ref<string[]>([])
  const stepId = ref<string | null>(null)
  /** Placement d'étape abandonné (id hors variante) jusqu'au prochain changement d'étape ou de scène. */
  const fullLayout = ref(false)
  const viewport = shallowRef<IsoViewport | null>(null)
  /** Variantes d'étape fusionnées (identité stable : géométrie calculée une fois). */
  const merged = new Map<string, IsoScene>()

  const baseScene = computed<IsoScene | null>(() => (state.sceneId ? (scenes.value[state.sceneId] ?? null) : null))
  const variantOf = (base: IsoScene | null, step: string | null): IsoScene | null => {
    const v = base && step ? base.steps?.[step] : undefined
    if (!base || !v) return null
    const key = `${base.id}@${step}`
    let s = merged.get(key)
    if (!s || s.nodes !== v.nodes) merged.set(key, (s = markRaw({ id: base.id, title: base.title, nodes: v.nodes, links: v.links, cols: v.cols, rows: v.rows })))
    return s
  }
  const scene = computed<IsoScene | null>(() => (fullLayout.value ? null : variantOf(baseScene.value, stepId.value)) ?? baseScene.value)
  const fullGeometry = computed<IsoSceneGeom | null>(() => (scene.value ? isoSceneGeometry(scene.value) : null))
  const bareGeometry = computed<IsoSceneGeom | null>(() => (scene.value ? isoSceneGeometry(scene.value, { subs: false }) : null))
  const displayState = () => ({
    visible: state.visible,
    highlighted: state.highlighted,
    flows: state.flows.map((f) => ({ from: f.from, to: f.to })),
  })
  const fit = computed(() => {
    const g = fullGeometry.value
    if (!g) return null
    const vp = viewport.value
    if (!vp) {
      const d = isoDisplay(g, displayState())
      return { level: 0 as IsoDetailLevel, geom: g, display: d, boxes: isoElementBoxes(g, d) }
    }
    return isoDetailFit(g, () => bareGeometry.value!, displayState(), vp)
  })
  const geometry = computed<IsoSceneGeom | null>(() => fit.value?.geom ?? null)
  const display = computed<IsoDisplay | null>(() => fit.value?.display ?? null)
  const elementBoxes = computed(() => fit.value?.boxes ?? new Map<string, IsoElementBox>())
  const detail = computed<IsoDetailLevel>(() => fit.value?.level ?? 0)

  const renderers = new Set<IsoRenderer>()
  const clickHandlers = new Set<(itemId: string) => void>()

  const queue: Job[] = []
  let current: Job | null = null
  let currentAnim: IsoAnimation | null = null
  let pumping = false
  let epoch = 0
  let waiters: (() => void)[] = []
  const wake = () => {
    const list = waiters
    waiters = []
    for (const w of list) w()
  }
  const nextWake = () => new Promise<void>((resolve) => waiters.push(resolve))

  // ── Horloge des paquets (arrêtée pendant les pauses) ──
  let clockBase = 0
  let clockStart: number | null = now()
  const flowStarts = new Map<string, number>()
  let flowSeq = 0
  let expiryTimer: ReturnType<typeof setTimeout> | null = null
  const packetTime = () => clockBase + (clockStart !== null ? now() - clockStart : 0)
  function syncClock() {
    const running = !paused.value && !packetsPausedByUser.value
    if (running && clockStart === null) clockStart = now()
    if (!running && clockStart !== null) {
      clockBase += now() - clockStart
      clockStart = null
    }
    scheduleExpiry()
  }
  /** Les paquets sans boucle quittent `state.flows` à la fin de leur trajet. */
  function scheduleExpiry() {
    if (expiryTimer) clearTimeout(expiryTimer)
    expiryTimer = null
    if (!isClient || clockStart === null) return
    const t = packetTime()
    let next = Infinity
    const keep = state.flows.filter((f) => {
      if (f.loop) return true
      const end = (flowStarts.get(f.key) ?? t) + ISO_TRIP_MS
      if (end <= t) {
        flowStarts.delete(f.key)
        return false
      }
      next = Math.min(next, end - t)
      return true
    })
    if (keep.length !== state.flows.length) state.flows = keep
    if (Number.isFinite(next)) expiryTimer = setTimeout(scheduleExpiry, next + 20)
  }
  function clearFlows() {
    state.flows = []
    flowStarts.clear()
    scheduleExpiry()
  }

  // ── Recherches ──

  /** Ids visés par une action, absents du placement d'étape mais présents dans la scène : placement complet. */
  function widenFor(ids: readonly string[]) {
    const base = baseScene.value
    const s = scene.value
    if (!base || !s || s === base) return
    const has = (sc: IsoScene, id: string) => sc.nodes.some((n) => n.id === id) || sc.links.some((l) => l.id === id)
    if (ids.some((id) => !has(s, id) && has(base, id))) fullLayout.value = true
  }

  const nodeIds = () => new Set(scene.value?.nodes.map((n) => n.id) ?? [])
  const linkOf = (id: string): IsoLinkPlaced | null => scene.value?.links.find((l) => l.id === id) ?? null
  const isNode = (id: string) => !!scene.value?.nodes.some((n) => n.id === id)
  const inScene = (id: string) => isNode(id) || !!linkOf(id)
  const endsVisible = (l: IsoLinkPlaced) => state.visible.includes(l.from) && state.visible.includes(l.to)

  function lookup(s: IsoScene | null | undefined, id: string): { label: string; detail?: string } | null {
    if (!s) return null
    const node = s.nodes.find((n) => n.id === id)
    if (node) return node.detail ? { label: node.label, detail: node.detail } : { label: node.label }
    const link = s.links.find((l) => l.id === id)
    if (!link) return null
    const nodeLabel = (nid: string) => s.nodes.find((n) => n.id === nid)?.label ?? nid
    const label = link.label || `${nodeLabel(link.from)} → ${nodeLabel(link.to)}`
    return link.detail ? { label, detail: link.detail } : { label }
  }

  function item(itemId: string): { label: string; detail?: string } | null {
    const found = lookup(scene.value, itemId)
    if (found) return found
    for (const s of Object.values(scenes.value)) {
      const f = lookup(s, itemId)
      if (f) return f
    }
    return null
  }

  // ── File ──

  async function holdWhilePaused(job: Job) {
    while (paused.value && !job.skip && job.epoch === epoch) await nextWake()
  }

  async function awaitAnimation(anim: IsoAnimation, budgetMs: number) {
    currentAnim = anim
    if (paused.value) anim.pause()
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = Date.now()
    let spent = 0
    const tick = () => {
      if (done) return
      const t = Date.now()
      if (!paused.value) spent += t - last
      last = t
      if (spent > budgetMs) {
        console.warn('[iso] animation sans fin (page en arrière-plan ?) : état final appliqué')
        anim.finish()
        return
      }
      timer = setTimeout(tick, 250)
    }
    timer = setTimeout(tick, 250)
    try {
      await anim.finished
    } finally {
      done = true
      clearTimeout(timer)
      if (currentAnim === anim) currentAnim = null
    }
  }

  async function runAnimation(job: Job, start: (r: IsoRenderer) => IsoAnimation | null, budgetMs = ANIM_BUDGET_MS) {
    await nextTick()
    if (job.skip || job.epoch !== epoch) return
    const list: IsoAnimation[] = []
    for (const r of renderers) {
      const a = start(r)
      if (a) list.push(a)
    }
    if (!list.length) return
    await awaitAnimation(list.length === 1 ? list[0]! : isoAnimationAll(list), budgetMs)
  }

  /** « Le prof montre ‹label› » : ce que vise la caméra demandée. */
  function cameraLabel(cam: BoardCamera): string {
    if (cam.ids?.length) return cam.ids.map((id) => item(id)?.label ?? id).join(', ')
    return cam.level !== 1 ? 'un zoom' : 'tout le schéma'
  }

  function followAgent() {
    for (const r of renderers) r.followAgent?.()
  }

  function resetViews() {
    for (const r of renderers) r.resetView?.()
  }

  /** Change la caméra ; chaque rendu dont l'apprenant a pris la main décide d'abord s'il suit (agentCamera). */
  async function setCamera(job: Job, next: BoardCamera, padding: number, animated: boolean, force = false) {
    const same =
      next.level === state.camera.level && padding === focusPadding.value && JSON.stringify(next.ids) === JSON.stringify(state.camera.ids)
    if (same) {
      // Même cadrage redemandé avec force : l'apprenant qui s'en est éloigné y revient.
      if (force) followAgent()
      return
    }
    const move: IsoCameraMove = { force, label: cameraLabel(next) }
    const commit = () => {
      focusPadding.value = padding
      state.camera = next
    }
    if (!animated) {
      for (const r of renderers) r.agentCamera?.(move)
      return commit()
    }
    for (const r of renderers) r.holdCamera()
    for (const r of renderers) r.agentCamera?.(move)
    commit()
    const list: IsoAnimation[] = []
    for (const r of renderers) {
      const a = r.moveCamera()
      if (a) list.push(a)
    }
    if (!list.length) return
    const anim = list.length === 1 ? list[0]! : isoAnimationAll(list)
    if (job.skip) anim.finish()
    await awaitAnimation(anim, ANIM_BUDGET_MS)
  }

  function resetSurface(sceneId: string | null) {
    resetViews()
    fullLayout.value = false
    state.sceneId = sceneId
    state.visible = []
    state.highlighted = []
    state.camera = overviewCamera()
    focusPadding.value = ISO_FOCUS_PADDING
    deferred.value = []
    clearFlows()
  }

  /** Révèle un nœud (ou un lien dont les bouts sont visibles), puis les liens en attente qu'il débloque. */
  async function reveal(job: Job, id: string, animated: () => boolean) {
    if (state.visible.includes(id)) return
    const link = linkOf(id)
    if (link && !endsVisible(link)) {
      if (!deferred.value.includes(id)) deferred.value = [...deferred.value, id]
      return
    }
    state.visible.push(id)
    deferred.value = deferred.value.filter((d) => d !== id)
    if (animated()) await runAnimation(job, (r) => r.reveal([id]))
    if (link) return
    // Liens en attente dont les deux bouts sont maintenant visibles.
    for (const lid of [...deferred.value]) {
      if (job.epoch !== epoch) return
      const l = linkOf(lid)
      if (!l || !endsVisible(l) || state.visible.includes(lid)) continue
      await holdWhilePaused(job)
      if (job.epoch !== epoch) return
      state.visible.push(lid)
      deferred.value = deferred.value.filter((d) => d !== lid)
      if (animated()) await runAnimation(job, (r) => r.reveal([lid]))
    }
  }

  async function run(action: InternalAction, job: Job): Promise<void> {
    const live = () => job.epoch === epoch
    const animated = () => !job.instant && !job.skip && renderers.size > 0
    if (action.type === 'show' || action.type === 'focus') widenFor(action.ids)
    else if (action.type === 'highlight') widenFor([action.id])
    else if (action.type === 'flow') widenFor([action.from, action.to])
    else if (action.type === 'showAll') widenFor([...(baseScene.value?.nodes ?? []), ...(baseScene.value?.links ?? [])].map((x) => x.id))

    switch (action.type) {
      case 'scene': {
        const target = scenes.value[action.sceneId] ? action.sceneId : null
        // Même scène déjà affichée : le schéma continue (placement compris), seuls surlignages, paquets et cadrage repartent.
        if (target && target === state.sceneId) {
          resetViews()
          state.highlighted = []
          state.camera = overviewCamera()
          focusPadding.value = ISO_FOCUS_PADDING
          clearFlows()
          return
        }
        resetSurface(target)
        return
      }

      case 'clear': {
        if (action.side) resetSurface(null) // le `clear` simple vise le tableau blanc, pas la slide
        return
      }

      case 'show': {
        for (const id of action.ids) {
          if (!live()) return
          if (state.visible.includes(id) || !inScene(id)) continue
          await holdWhilePaused(job)
          if (!live()) return
          await reveal(job, id, animated)
        }
        return
      }

      case 'hide': {
        const drop = new Set(action.ids.filter(inScene))
        if (!drop.size) return
        // Les liens d'un nœud caché repassent en attente : ils reviendront avec lui.
        const back: string[] = []
        for (const l of scene.value?.links ?? []) {
          if (drop.has(l.id)) continue
          if ((drop.has(l.from) || drop.has(l.to)) && state.visible.includes(l.id)) back.push(l.id)
        }
        state.visible = state.visible.filter((id) => !drop.has(id) && !back.includes(id))
        state.highlighted = state.highlighted.filter((id) => !drop.has(id) && !back.includes(id))
        deferred.value = [...deferred.value.filter((id) => !drop.has(id)), ...back.filter((id) => !deferred.value.includes(id))]
        return
      }

      case 'showAll': {
        const s = scene.value
        if (!s) return
        const nodes = s.nodes.map((n) => n.id).filter((id) => !state.visible.includes(id))
        const links = s.links.map((l) => l.id).filter((id) => !state.visible.includes(id))
        const ids = [...nodes, ...links]
        if (!ids.length) return
        state.visible.push(...ids)
        deferred.value = []
        if (animated())
          await runAnimation(job, (r) => r.reveal(ids, { stagger: SHOW_ALL_STAGGER_MS }), ANIM_BUDGET_MS + ids.length * SHOW_ALL_STAGGER_MS)
        return
      }

      case 'highlight': {
        const id = action.id
        if (!inScene(id)) return
        if (!state.visible.includes(id)) {
          const link = linkOf(id)
          if (link && !endsVisible(link)) return
          await reveal(job, id, animated)
          if (!live()) return
        }
        if (state.highlighted.includes(id)) return
        state.highlighted.push(id)
        if (animated()) await runAnimation(job, (r) => r.highlight(id))
        return
      }

      case 'clearHighlights': {
        state.highlighted = []
        return
      }

      case 'focus': {
        const ids: string[] = []
        for (const id of action.ids) if (inScene(id) && !ids.includes(id)) ids.push(id)
        if (!ids.length) return
        const padding = Number.isFinite(action.padding) ? Math.max(0, action.padding!) : ISO_FOCUS_PADDING
        await setCamera(job, { ids, level: 1 }, padding, animated(), !!action.force)
        return
      }

      case 'zoom': {
        if (!scene.value) return
        const ids = state.camera.ids ? [...state.camera.ids] : null
        await setCamera(job, { ids, level: clampZoom(action.level) }, focusPadding.value, animated())
        return
      }

      case 'overview': {
        await setCamera(job, overviewCamera(), ISO_FOCUS_PADDING, animated())
        return
      }

      case 'flow': {
        const ids = nodeIds()
        if (!ids.has(action.from) || !ids.has(action.to) || action.from === action.to) return
        const loop = !!action.loop
        if (!loop && job.instant) return // rejeu instantané : les paquets ponctuels sont sautés
        const color: IsoColor = isIsoColor(action.color)
          ? action.color
          : (scene.value?.nodes.find((n) => n.id === action.from)?.color ?? 'orange')
        const base = `${action.from}>${action.to}:${color}`
        if (loop && state.flows.some((f) => f.key === base && f.loop)) return
        const key = loop ? base : `${base}#${++flowSeq}`
        const flow: IsoFlow = { key, from: action.from, to: action.to, color, loop }
        if (action.label) flow.label = action.label
        flowStarts.set(key, packetTime())
        state.flows = [...state.flows, flow]
        scheduleExpiry()
        return // les paquets ne bloquent pas la file
      }

      case 'stopFlows': {
        clearFlows()
        return
      }

      case '__replay': {
        const ids = [...state.visible]
        if (!ids.length || !animated()) return
        await runAnimation(job, (r) => r.reveal(ids, { stagger: REPLAY_STAGGER_MS }), ANIM_BUDGET_MS + ids.length * REPLAY_STAGGER_MS)
        return
      }

      default:
        return // example, note, adhoc… : tableau blanc ou panneau, pas le schéma iso
    }
  }

  async function pump() {
    if (pumping) return
    pumping = true
    try {
      while (queue.length) {
        if (paused.value) {
          await nextWake()
          continue
        }
        const job = queue.shift()
        if (!job) break
        current = job
        try {
          for (const action of job.actions) {
            if (job.dropped || job.epoch !== epoch) break
            await holdWhilePaused(job)
            if (job.dropped || job.epoch !== epoch) break
            await run(action, job)
          }
        } catch (err) {
          console.error('[iso] action en échec', err)
        } finally {
          current = null
          pendingCount.value = Math.max(0, pendingCount.value - 1)
          job.resolve()
        }
      }
    } finally {
      pumping = false
    }
  }

  function enqueue(actions: InternalAction[], instant: boolean): Promise<void> {
    return new Promise<void>((resolve) => {
      queue.push({ actions, instant, epoch, skip: false, dropped: false, resolve })
      pendingCount.value++
      void pump()
    })
  }

  function apply(actions: BoardAction[], opts?: { instant?: boolean }): Promise<void> {
    if (!actions?.length) return Promise.resolve()
    return enqueue([...actions], !!opts?.instant)
  }

  function pause() {
    if (paused.value) return
    paused.value = true
    currentAnim?.pause()
    syncClock()
  }

  function resume() {
    if (!paused.value) return
    paused.value = false
    currentAnim?.play()
    syncClock()
    wake()
  }

  function cancelPending() {
    for (const job of queue.splice(0)) {
      pendingCount.value = Math.max(0, pendingCount.value - 1)
      job.resolve()
    }
    if (current) {
      current.skip = true
      current.dropped = true
    }
    currentAnim?.finish()
    wake()
  }

  function load(iso: Record<string, IsoScene>) {
    epoch++
    cancelPending()
    paused.value = false
    wake()
    merged.clear()
    scenes.value = markRaw({ ...(iso ?? {}) })
    resetSurface(null)
    syncClock()
  }

  function replay() {
    if (!state.visible.length) return
    void enqueue([{ type: '__replay' }], false)
  }

  function snapshot(): IsoStageState {
    return JSON.parse(JSON.stringify(state)) as IsoStageState
  }

  const stage: IsoStage = {
    state,
    get isPaused() {
      return paused.value
    },
    scene,
    get scenes() {
      return scenes.value
    },
    geometry,
    display,
    elementBoxes,
    detail,
    get stepId() {
      return stepId.value
    },
    setViewport(vp: IsoViewport | null) {
      const cur = viewport.value
      const same =
        cur === vp ||
        (!!cur && !!vp && cur.w === vp.w && cur.h === vp.h && JSON.stringify(cur.insets ?? null) === JSON.stringify(vp.insets ?? null))
      if (!same) viewport.value = vp ? { ...vp } : null
    },
    setStep(id: string | null) {
      if (id === stepId.value) return
      stepId.value = id
      fullLayout.value = false
      // Items déjà affichés hors de la variante (étape changée sans changer de scène) : placement complet.
      widenFor([...state.visible])
      // Changement d'étape : la vue libre de l'apprenant revient au cadrage du prof (comme le tableau).
      followAgent()
    },
    followAgent,
    get pending() {
      return pendingCount.value
    },
    get focusPadding() {
      return focusPadding.value
    },
    get packetsPaused() {
      return paused.value || packetsPausedByUser.value
    },
    setPacketsPaused(v: boolean) {
      packetsPausedByUser.value = v
      syncClock()
    },
    packetTime,
    flowStart: (key: string) => flowStarts.get(key) ?? 0,
    tripMs: ISO_TRIP_MS,
    get deferred() {
      return deferred.value
    },
    load,
    apply,
    pause,
    resume,
    cancelPending,
    item,
    replay,
    snapshot,
    onElementClick(handler) {
      clickHandlers.add(handler)
      return () => {
        clickHandlers.delete(handler)
      }
    },
    attachRenderer(renderer) {
      renderers.add(renderer)
      return () => {
        renderers.delete(renderer)
      }
    },
    emitClick(itemId) {
      for (const h of [...clickHandlers]) {
        try {
          h(itemId)
        } catch (err) {
          console.error('[iso] gestionnaire de clic en échec', err)
        }
      }
    },
  }
  return markRaw(stage)
}

