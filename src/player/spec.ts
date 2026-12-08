// Format d'une explication animée (fichier JSON écrit par un agent) : un schéma (nœuds + liens) et des étapes.
// Partagé par la CLI (contrôle, avant d'écrire la page) et par la page (lecture). Aucune dépendance au DOM.
import type { BoardAction, GraphSpec, IsoColor, IsoIcon, IsoKind } from '../shared/types.ts'

export const KINDS: readonly IsoKind[] = ['client', 'service', 'block', 'store', 'queue', 'cache', 'agent', 'tool', 'person', 'document', 'gate', 'slab']
export const COLORS: readonly IsoColor[] = ['orange', 'blue', 'green', 'violet', 'red', 'teal', 'yellow', 'slate']
export const ICONS: readonly IsoIcon[] = [
  'brain', 'chat', 'wrench', 'terminal', 'file', 'database', 'shield', 'check', 'chart', 'user',
  'loop', 'folder', 'globe', 'lock', 'clock', 'bolt', 'list', 'eye', 'flag', 'cpu',
]

export const MAX_LABEL = 28
export const MAX_SUB = 28
export const MAX_EDGE_LABEL = 24
export const MAX_FLOW_LABEL = 24
export const MAX_STEP_TITLE = 80
export const MAX_STEP_TEXT = 700

export interface FlowNode {
  id: string
  label: string
  kind?: IsoKind
  color?: IsoColor
  icon?: IsoIcon
  sub?: string
  /** Texte affiché quand on clique le bloc. */
  detail?: string
  /** Place forcée sur la grille [colonne, rangée] ; sinon, placement automatique. */
  at?: [number, number]
}

export interface FlowEdge {
  id?: string
  from: string
  to: string
  label?: string
  bidir?: boolean
}

export interface FlowPacket {
  from: string
  to: string
  label?: string
  color?: IsoColor
  /** Défaut true : le paquet circule en boucle tant que l'étape est affichée. */
  loop?: boolean
}

export interface FlowStep {
  title: string
  text?: string
  /** Items (nœuds ou liens) qui apparaissent, dans cet ordre. */
  show?: string[] | 'all'
  hide?: string[]
  /** Cadrage : ids à cadrer, ou 'all' (vue d'ensemble). Défaut : vue d'ensemble. */
  focus?: string[] | 'all'
  highlight?: string[]
  flows?: FlowPacket[]
  /** Actions brutes du moteur, jouées après les champs ci-dessus (usage avancé). */
  actions?: BoardAction[]
  /** Secondes de lecture en mode auto (défaut : selon la longueur du texte). */
  duration?: number
}

export interface FlowSpec {
  title: string
  subtitle?: string
  direction?: 'LR' | 'TB'
  /** 'labels' (défaut) écarte les blocs pour loger les étiquettes de liens ; 'nodes' serre les blocs. */
  spread?: 'labels' | 'nodes'
  lang?: string
  nodes: FlowNode[]
  edges?: FlowEdge[]
  steps: FlowStep[]
}

export interface SpecIssue {
  level: 'error' | 'warning'
  where: string
  message: string
}

const ID = /^[A-Za-z0-9][\w.-]*$/

export function edgeIdOf(e: FlowEdge): string {
  return e.id ?? `${e.from}->${e.to}`
}

/** Graphe du moteur (GraphSpec) tiré de la spec. */
export function graphOf(spec: FlowSpec): GraphSpec {
  return {
    direction: spec.direction === 'TB' ? 'TB' : 'LR',
    nodes: spec.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      detail: n.detail ?? '',
      kind: n.kind ?? 'block',
      ...(n.color ? { color: n.color } : {}),
      ...(n.icon ? { icon: n.icon } : {}),
      ...(n.sub ? { sub: n.sub } : {}),
      ...(n.at ? { iso: { col: n.at[0], row: n.at[1] } } : {}),
    })),
    edges: (spec.edges ?? []).map((e) => ({ id: edgeIdOf(e), from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}), ...(e.bidir ? { bidir: true } : {}) })),
  }
}

/** Actions du moteur pour chaque étape, dans un ordre fixe : on garde ce qui est visible, on efface surlignages et
 *  paquets, puis hide, show, cadrage, surlignages, paquets, actions brutes. */
export function stepActions(spec: FlowSpec): BoardAction[][] {
  const edges = (spec.edges ?? []).map((e) => ({ id: edgeIdOf(e), from: e.from, to: e.to }))
  const all = [...spec.nodes.map((n) => n.id), ...edges.map((e) => e.id)]
  const visible = new Set<string>()
  return spec.steps.map((st) => {
    const out: BoardAction[] = [{ type: 'clearHighlights' }, { type: 'stopFlows' }]
    if (st.hide?.length) out.push({ type: 'hide', ids: st.hide })
    for (const id of st.hide ?? []) {
      visible.delete(id)
      for (const e of edges) if (e.from === id || e.to === id) visible.delete(e.id)
    }
    if (st.show === 'all') out.push({ type: 'showAll' })
    else if (st.show?.length) out.push({ type: 'show', ids: st.show })
    for (const id of st.show === 'all' ? all : (st.show ?? [])) visible.add(id)
    if (Array.isArray(st.focus) && st.focus.length) {
      // Le cadrage englobe aussi les liens visibles entre les blocs cadrés (sinon un lien coudé peut sortir du cadre).
      const inFocus = new Set(st.focus)
      const links = edges.filter((e) => inFocus.has(e.from) && inFocus.has(e.to) && visible.has(e.id) && !inFocus.has(e.id)).map((e) => e.id)
      out.push({ type: 'focus', ids: [...st.focus, ...links] })
    } else out.push({ type: 'overview' })
    for (const id of st.highlight ?? []) out.push({ type: 'highlight', id })
    for (const f of st.flows ?? [])
      out.push({ type: 'flow', from: f.from, to: f.to, loop: f.loop ?? true, ...(f.label ? { label: f.label } : {}), ...(f.color ? { color: f.color } : {}) })
    for (const a of st.actions ?? []) out.push(a)
    return out
  })
}

/** Durée de lecture d'une étape en mode auto (secondes). */
export function stepDuration(st: FlowStep): number {
  if (typeof st.duration === 'number' && st.duration > 0) return st.duration
  const words = `${st.title} ${st.text ?? ''}`.split(/\s+/).filter(Boolean).length
  return Math.min(20, Math.max(4, 2 + words / 3.2))
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const ACTION_TYPES = new Set(['show', 'hide', 'showAll', 'highlight', 'clearHighlights', 'focus', 'zoom', 'overview', 'flow', 'stopFlows'])

/** Contrôle complet de la spec : chaque erreur nomme l'étape et l'id en cause (le moteur, lui, ignore en silence). */
export function checkSpec(raw: unknown): { spec: FlowSpec | null; issues: SpecIssue[] } {
  const issues: SpecIssue[] = []
  const err = (where: string, message: string) => issues.push({ level: 'error', where, message })
  const warn = (where: string, message: string) => issues.push({ level: 'warning', where, message })
  if (!raw || typeof raw !== 'object') {
    err('spec', 'la spec doit être un objet JSON')
    return { spec: null, issues }
  }
  const spec = raw as FlowSpec
  if (!isStr(spec.title)) err('title', 'titre manquant')
  if (spec.direction && spec.direction !== 'LR' && spec.direction !== 'TB') err('direction', '« LR » ou « TB »')
  if (spec.spread && spec.spread !== 'labels' && spec.spread !== 'nodes') err('spread', '« labels » ou « nodes »')
  if (!Array.isArray(spec.nodes) || !spec.nodes.length) err('nodes', 'au moins un nœud')
  if (!Array.isArray(spec.steps) || !spec.steps.length) err('steps', 'au moins une étape')
  if (spec.edges !== undefined && !Array.isArray(spec.edges)) err('edges', 'doit être une liste')
  if (issues.some((i) => i.level === 'error')) return { spec: null, issues }

  const nodeIds = new Set<string>()
  const itemIds = new Set<string>()
  spec.nodes.forEach((n, i) => {
    const w = `nodes[${i}]${isStr(n?.id) ? ` « ${n.id} »` : ''}`
    if (!isStr(n?.id) || !ID.test(n.id)) return err(w, 'id manquant ou invalide (lettres, chiffres, - _ .)')
    if (itemIds.has(n.id)) err(w, 'id en double')
    nodeIds.add(n.id)
    itemIds.add(n.id)
    if (!isStr(n.label)) err(w, 'label manquant')
    else if (n.label.length > MAX_LABEL) warn(w, `label de ${n.label.length} caractères (max conseillé ${MAX_LABEL}) : risque de débordement`)
    if (n.sub && n.sub.length > MAX_SUB) warn(w, `sub de ${n.sub.length} caractères (max conseillé ${MAX_SUB})`)
    if (n.kind && !KINDS.includes(n.kind)) err(w, `kind inconnu « ${n.kind} » (${KINDS.join(', ')})`)
    if (n.color && !COLORS.includes(n.color)) err(w, `color inconnue « ${n.color} » (${COLORS.join(', ')})`)
    if (n.icon && !ICONS.includes(n.icon)) err(w, `icon inconnue « ${n.icon} » (${ICONS.join(', ')})`)
    if (n.at && !(Array.isArray(n.at) && n.at.length === 2 && n.at.every((x) => Number.isInteger(x) && x >= 0)))
      err(w, 'at doit être [colonne, rangée], entiers ≥ 0')
  })
  const pairs = new Map<string, string>()
  ;(spec.edges ?? []).forEach((e, i) => {
    const id = e && isStr(e.from) && isStr(e.to) ? edgeIdOf(e) : ''
    const w = `edges[${i}]${id ? ` « ${id} »` : ''}`
    if (!isStr(e?.from) || !isStr(e?.to)) return err(w, 'from et to requis')
    if (!nodeIds.has(e.from)) err(w, `from « ${e.from} » n'est pas un nœud`)
    if (!nodeIds.has(e.to)) err(w, `to « ${e.to} » n'est pas un nœud`)
    if (e.from === e.to) err(w, 'un lien ne peut pas boucler sur le même nœud')
    if (e.id !== undefined && (!isStr(e.id) || !ID.test(e.id))) err(w, 'id invalide')
    if (itemIds.has(id)) err(w, `id « ${id} » déjà utilisé (donnez un id explicite)`)
    itemIds.add(id)
    const key = [e.from, e.to].sort().join('|')
    if (pairs.has(key)) warn(w, `deuxième lien entre ${e.from} et ${e.to} (déjà « ${pairs.get(key)} ») : un seul tracé sera lisible`)
    pairs.set(key, id)
    if (e.label && e.label.length > MAX_EDGE_LABEL) warn(w, `label de lien de ${e.label.length} caractères (max conseillé ${MAX_EDGE_LABEL})`)
  })
  const edgeById = new Map((spec.edges ?? []).filter((e) => isStr(e?.from) && isStr(e?.to)).map((e) => [edgeIdOf(e), e]))

  // Lien qui remonte l'ordre d'écriture des blocs et referme une boucle (ex. la réponse qui revient à l'appelant) :
  // il tire le placement en arrière. Mieux : garder le seul lien aller et faire repartir un paquet dans l'autre sens.
  const order = new Map(spec.nodes.map((n, i) => [n.id, i]))
  const next = new Map<string, string[]>()
  for (const e of edgeById.values()) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  /** `to` atteignable depuis `from` sans emprunter le lien `skip` lui-même. */
  const reaches = (from: string, to: string, skip: FlowEdge) => {
    const seen = new Set<string>([from])
    const stack = [from]
    while (stack.length) {
      const u = stack.pop()!
      for (const v of next.get(u) ?? []) {
        if (u === skip.from && v === skip.to) continue
        if (v === to) return true
        if (!seen.has(v)) {
          seen.add(v)
          stack.push(v)
        }
      }
    }
    return false
  }
  for (const [id, e] of edgeById)
    if ((order.get(e.from) ?? 0) > (order.get(e.to) ?? 0) && reaches(e.to, e.from, e))
      warn(`edges « ${id} »`, `lien retour (${e.from} → ${e.to}) qui referme une boucle : il dérange le placement. Gardez le lien aller et faites revenir un paquet (flows: from ${e.from}, to ${e.to}) sur ce même lien`)

  // Rejoue la visibilité étape par étape pour vérifier chaque référence au moment où elle sert.
  const visible = new Set<string>()
  const knownItem = (where: string, id: unknown, what: string) => {
    if (!isStr(id) || !itemIds.has(id)) {
      err(where, `${what} « ${String(id)} » inconnu (ni nœud ni lien)`)
      return false
    }
    return true
  }
  // Comme le moteur : les liens d'un bloc caché passent en attente et reviennent seuls quand le bloc réapparaît.
  const parked = new Set<string>()
  const reveal = (id: string) => {
    const e = edgeById.get(id)
    if (e && (!visible.has(e.from) || !visible.has(e.to))) return false
    visible.add(id)
    if (!e)
      for (const lid of [...parked]) {
        const l = edgeById.get(lid)!
        if (visible.has(l.from) && visible.has(l.to)) {
          visible.add(lid)
          parked.delete(lid)
        }
      }
    return true
  }
  const hideItem = (id: string) => {
    visible.delete(id)
    parked.delete(id)
    if (edgeById.has(id)) return
    for (const [lid, l] of edgeById)
      if ((l.from === id || l.to === id) && visible.has(lid)) {
        visible.delete(lid)
        parked.add(lid)
      }
  }
  spec.steps.forEach((st, i) => {
    const w = `steps[${i}] « ${isStr(st?.title) ? st.title.slice(0, 40) : i + 1} »`
    if (!st || typeof st !== 'object') return err(`steps[${i}]`, 'étape invalide')
    if (!isStr(st.title)) err(w, 'title manquant')
    else if (st.title.length > MAX_STEP_TITLE) warn(w, `titre de ${st.title.length} caractères (max conseillé ${MAX_STEP_TITLE})`)
    if (st.text !== undefined && typeof st.text !== 'string') err(w, 'text doit être une chaîne')
    if (st.text && st.text.length > MAX_STEP_TEXT) warn(w, `texte de ${st.text.length} caractères (max conseillé ${MAX_STEP_TEXT}) : coupez en deux étapes`)
    for (const id of st.hide ?? []) if (knownItem(w, id, 'hide')) hideItem(id)
    if (st.show === 'all') {
      for (const id of itemIds) visible.add(id)
      parked.clear()
    }
    else if (st.show !== undefined) {
      if (!Array.isArray(st.show)) err(w, "show doit être une liste d'ids ou 'all'")
      else {
        const pending: string[] = []
        for (const id of st.show) if (knownItem(w, id, 'show') && !reveal(id)) pending.push(id)
        for (const id of pending)
          if (!reveal(id)) {
            const e = edgeById.get(id)!
            err(w, `le lien « ${id} » ne peut pas apparaître : ses deux bouts (${e.from}, ${e.to}) doivent être visibles`)
          }
      }
    }
    if (st.focus !== undefined && st.focus !== 'all') {
      if (!Array.isArray(st.focus)) err(w, "focus doit être une liste d'ids ou 'all'")
      else for (const id of st.focus) if (knownItem(w, id, 'focus') && !visible.has(id)) warn(w, `focus sur « ${id} », pas encore visible`)
    }
    for (const id of st.highlight ?? []) if (knownItem(w, id, 'highlight') && !visible.has(id)) err(w, `highlight « ${id} » : pas visible à cette étape (ajoutez-le à show)`)
    for (const [k, f] of (st.flows ?? []).entries()) {
      const fw = `${w} flows[${k}]`
      if (!f || !isStr(f.from) || !isStr(f.to)) {
        err(fw, 'from et to requis')
        continue
      }
      for (const end of [f.from, f.to]) {
        if (!nodeIds.has(end)) err(fw, `« ${end} » n'est pas un nœud (un paquet va d'un nœud à un autre)`)
        else if (!visible.has(end)) err(fw, `« ${end} » n'est pas visible à cette étape : le paquet ne partirait pas`)
      }
      if (f.from === f.to) err(fw, 'from et to identiques')
      if (f.color && !COLORS.includes(f.color)) err(fw, `color inconnue « ${f.color} »`)
      if (f.label && f.label.length > MAX_FLOW_LABEL) warn(fw, `label de paquet de ${f.label.length} caractères (max conseillé ${MAX_FLOW_LABEL})`)
      const linked = [...edgeById.values()].some((e) => (e.from === f.from && e.to === f.to) || (e.from === f.to && e.to === f.from))
      if (!linked) warn(fw, `aucun lien entre ${f.from} et ${f.to} : le paquet ira en ligne droite`)
    }
    for (const [k, a] of (st.actions ?? []).entries()) {
      if (!a || typeof a !== 'object' || !ACTION_TYPES.has((a as { type?: string }).type ?? ''))
        err(`${w} actions[${k}]`, `action inconnue (${[...ACTION_TYPES].join(', ')})`)
    }
    if (st.duration !== undefined && !(typeof st.duration === 'number' && st.duration > 0)) err(w, 'duration doit être un nombre de secondes > 0')
    if (!visible.size) warn(w, "rien n'est visible à cette étape")
  })
  const never = [...itemIds].filter((id) => !spec.steps.some((st) => st?.show === 'all' || (Array.isArray(st?.show) && st.show.includes(id))))
  if (never.length) warn('steps', `jamais montrés : ${never.join(', ')}`)
  return { spec: issues.some((i) => i.level === 'error') ? null : spec, issues }
}
