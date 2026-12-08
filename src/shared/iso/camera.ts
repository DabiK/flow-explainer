// Cadrage et lisibilité du schéma isométrique : fonctions pures (Node et navigateur), sans état ni DOM.
// - isoDetailFit : niveau de détail qui tient dans le canevas avec un texte d'au moins ~11 px à l'écran ; d'abord
//   tout, puis sans les pastilles de liens qui débordent, puis sans pastilles ni sous-titres. Rien n'est jamais
//   coupé : si même le niveau le plus sobre ne tient pas, le cadre rapetisse (texte sous 11 px), sans rogner.
// - fitCamera : viewBox du canevas qui montre des boîtes écran (isoElementBoxes), centré, au rapport du canevas.
// Aucun déplacement ni zoom côté apprenant ici : la caméra commune (app/composables/board/useCamera.ts, sur main)
// s'en charge et peut reprendre ces boîtes, ce cadrage et ce choix de détail tels quels.
import { rectPad, rectUnion, type IsoRect } from './project.ts'
import { isoDisplay, isoElementBoxes, type IsoDisplay, type IsoDisplayState, type IsoElementBox, type IsoSceneGeom } from './scene.ts'

/** Grossissement maximal (px par unité de scène) d'un cadrage automatique ; un zoom explicite peut le dépasser. */
export const ISO_CAMERA_MAX_SCALE = 1.45
/** Plus petit corps de texte admis à l'écran (px). */
export const ISO_TEXT_FLOOR_PX = 11
/** Marge (unités de scène) autour de ce qui est cadré. */
export const ISO_OVERVIEW_PAD = 14
/** Cadre par défaut quand il n'y a rien à montrer. */
const EMPTY_FRAME: IsoRect = { x: -450, y: -280, w: 900, h: 560 }

export interface IsoViewport {
  /** Taille du canevas (px). */
  w: number
  h: number
  /** Bords réservés (boutons…) : le cadre est placé dans la zone libre qui reste. */
  insets?: { t: number; r: number; b: number; l: number }
}

/** Bords réservés par <IsoStage> : boutons « Rejouer » et pause en bas à droite. */
export function isoStageInsets(controls: boolean): { t: number; r: number; b: number; l: number } {
  return { t: 14, l: 14, r: 14, b: controls ? 58 : 14 }
}

/** Emplacement du schéma dans la séance à 1440 × 900 (colonne de la slide) : cible du placement par étape. */
export const ISO_REFERENCE_VIEWPORT: IsoViewport = { w: 591, h: 490, insets: isoStageInsets(true) }

/** Zone libre du canevas (px). */
function zoneOf(viewport: IsoViewport): { w: number; h: number } {
  const ins = viewport.insets ?? { t: 0, r: 0, b: 0, l: 0 }
  return { w: Math.max(80, viewport.w - ins.l - ins.r), h: Math.max(80, viewport.h - ins.t - ins.b) }
}

export interface IsoFitOptions {
  /** Ids à cadrer (ceux absents de `boxes` sont ignorés). Absent, vide ou sans id connu : toutes les boîtes. */
  ids?: readonly string[] | null
  /** Marge autour des boîtes cadrées (unités de scène). Défaut : ISO_OVERVIEW_PAD. */
  pad?: number
  /** Zoom explicite (1 : aucun), au centre du cadre ; un zoom arrière ne descend pas sous `minScale`. */
  level?: number
  /** Cadre (unités de scène) quand il n'y a aucune boîte. */
  fallback?: IsoRect
  maxScale?: number
  /** Grossissement sous lequel un zoom arrière explicite ne descend pas (défaut : 11 px pour une police de 13). */
  minScale?: number
}

/** Une boîte, ou un élément qui en porte une (IsoElementBox). */
export type IsoBoxLike = IsoRect | { box: IsoRect }
const boxOf = (b: IsoBoxLike): IsoRect => ('box' in b ? b.box : b)

/** Cadre (unités de scène) des boîtes, avec marge ; null si aucune. */
function frameOf(boxes: ReadonlyMap<string, IsoBoxLike>, ids: readonly string[] | null | undefined, pad: number): IsoRect | null {
  const wanted = ids?.filter((id) => boxes.has(id)) ?? []
  const pick = wanted.length ? wanted : [...boxes.keys()]
  let u: IsoRect | null = null
  for (const id of pick) u = rectUnion(u, boxOf(boxes.get(id)!))
  return u ? rectPad(u, pad) : null
}

/** Grossissement auquel un cadre tient dans la zone libre (plafonné à `maxScale`). */
function scaleFor(frame: IsoRect, viewport: IsoViewport, maxScale = ISO_CAMERA_MAX_SCALE): number {
  const z = zoneOf(viewport)
  return Math.min(maxScale, z.w / Math.max(1, frame.w), z.h / Math.max(1, frame.h))
}

/**
 * Cadrage automatique : viewBox (unités de scène) de tout le canevas pour montrer `ids` (ou toutes les boîtes) en
 * entier, avec une marge, centré dans la zone libre, au rapport du canevas, sans dépasser `maxScale`. Jamais de
 * rognage : si c'est grand, le cadre rapetisse. Déterministe ; ne modifie pas ses entrées.
 */
export function fitCamera(boxes: ReadonlyMap<string, IsoBoxLike>, viewport: IsoViewport, opts: IsoFitOptions = {}): IsoRect {
  const ins = viewport.insets ?? { t: 0, r: 0, b: 0, l: 0 }
  const zone = zoneOf(viewport)
  const maxScale = opts.maxScale ?? ISO_CAMERA_MAX_SCALE
  const minScale = Math.min(opts.minScale ?? ISO_TEXT_FLOOR_PX / 13, maxScale)
  const frame = frameOf(boxes, opts.ids, opts.pad ?? ISO_OVERVIEW_PAD) ?? opts.fallback ?? EMPTY_FRAME

  // Au rapport de la zone libre, centré, sans dépasser maxScale.
  const s = scaleFor(frame, viewport, maxScale)
  let w = zone.w / s
  let h = zone.h / s
  let x = frame.x + frame.w / 2 - w / 2
  let y = frame.y + frame.h / 2 - h / 2

  const level = opts.level && opts.level > 0 && Number.isFinite(opts.level) ? opts.level : 1
  if (level !== 1) {
    // Zoom explicite au centre ; en arrière, pas plus loin que minScale (ni plus près que le cadre s'il est déjà petit).
    const nw = Math.min(w / level, Math.max(w, zone.w / minScale))
    const nh = (nw * zone.h) / zone.w
    x += (w - nw) / 2
    y += (h - nh) / 2
    w = nw
    h = nh
  }

  // Cadre placé dans la zone libre → viewBox de tout le canevas.
  const k = w / zone.w
  return { x: x - ins.l * k, y: y - ins.t * k, w: viewport.w * k, h: viewport.h * k }
}

/** Grossissement (px par unité de scène) d'un viewBox affiché dans un canevas de largeur `w` px. */
export function isoCameraScale(viewBox: IsoRect, viewport: Pick<IsoViewport, 'w'>): number {
  return viewport.w / viewBox.w
}

/** Zone libre (unités de scène) d'un viewBox : ce que le cadrage garantit de montrer. */
export function isoCameraZone(viewBox: IsoRect, viewport: IsoViewport): IsoRect {
  const ins = viewport.insets ?? { t: 0, r: 0, b: 0, l: 0 }
  const k = viewBox.w / viewport.w
  return { x: viewBox.x + ins.l * k, y: viewBox.y + ins.t * k, w: viewBox.w - (ins.l + ins.r) * k, h: viewBox.h - (ins.t + ins.b) * k }
}

// ───────────────────────── Niveau de détail ─────────────────────────

/** 0 : tout ; 1 : pastilles de liens qui débordent du cadre masquées ; 2 : ni pastilles ni sous-titres ;
 *  3 : comme 2, mais même ainsi le texte passe sous le plancher (rien n'est coupé pour autant). */
export type IsoDetailLevel = 0 | 1 | 2 | 3

export interface IsoFit {
  level: IsoDetailLevel
  /** Géométrie à rendre (sans sous-titres aux niveaux 2 et 3). */
  geom: IsoSceneGeom
  display: IsoDisplay
  /** Boîtes écran de ce qui est rendu (à cadrer en entier). */
  boxes: Map<string, IsoElementBox>
  /** Grossissement de la vue d'ensemble. */
  scale: number
  /** Plus petit corps de texte rendu (unités de scène). */
  minFont: number
}

/** Plus petit corps de texte rendu : étiquettes des nœuds affichés et pastilles posées. */
export function isoMinFont(g: IsoSceneGeom, d: IsoDisplay): number {
  let min = Infinity
  for (const id of d.nodes) for (const t of g.nodes.get(id)!.label.lines) min = Math.min(min, t.size)
  for (const lab of d.labels.values()) for (const t of lab.lines) min = Math.min(min, t.size)
  return Number.isFinite(min) ? min : 13
}

/** Boîtes sans les pastilles : nœuds entiers, liens réduits à leur tracé. */
function withoutPills(boxes: Map<string, IsoElementBox>): Map<string, IsoElementBox> {
  const out = new Map<string, IsoElementBox>()
  for (const [id, b] of boxes) out.set(id, b.kind === 'link' ? { ...b, box: b.body, label: null } : b)
  return out
}

const inside = (a: IsoRect, b: IsoRect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5

/**
 * Niveau de détail pour un état et un canevas : le plus riche dont la vue d'ensemble garde tout le texte rendu à
 * `floorPx` px au moins (pastilles de liens d'abord, puis sous-titres). `bare` : géométrie sans sous-titres de la
 * même scène (calculée au besoin). `from` : niveau de départ (on ne remonte pas plus riche). Tous les nœuds
 * affichés restent dans le cadre, quel que soit le niveau.
 */
export function isoDetailFit(
  full: IsoSceneGeom,
  bare: () => IsoSceneGeom,
  state: IsoDisplayState,
  viewport: IsoViewport,
  opts: { pad?: number; floorPx?: number; maxScale?: number; from?: IsoDetailLevel } = {},
): IsoFit {
  const pad = opts.pad ?? ISO_OVERVIEW_PAD
  const floor = opts.floorPx ?? ISO_TEXT_FLOOR_PX
  const maxScale = opts.maxScale ?? ISO_CAMERA_MAX_SCALE
  const from = opts.from ?? 0
  const scaleOf = (boxes: Map<string, IsoElementBox>) => {
    const f = frameOf(boxes, null, pad)
    return f ? scaleFor(f, viewport, maxScale) : maxScale
  }

  // 0 : tout ce qui est affiché.
  const d0 = isoDisplay(full, state)
  const b0 = isoElementBoxes(full, d0)
  const s0 = scaleOf(b0)
  const f0 = isoMinFont(full, d0)
  if (from <= 0 && s0 * f0 >= floor - 1e-6) return { level: 0, geom: full, display: d0, boxes: b0, scale: s0, minFont: f0 }

  // 1 : cadre des nœuds et des tracés ; on garde les pastilles qui y tiennent.
  const core = withoutPills(b0)
  const s1 = scaleOf(core)
  const zone = isoCameraZone(fitCamera(core, viewport, { pad, maxScale }), viewport)
  const labels = new Map([...d0.labels].filter(([, lab]) => inside(lab.box, zone)))
  const d1: IsoDisplay = { ...d0, labels, hidden: [...d0.hidden, ...[...d0.labels.keys()].filter((id) => !labels.has(id))].sort() }
  const f1 = isoMinFont(full, d1)
  if (from <= 1 && s1 * f1 >= floor - 1e-6) return { level: 1, geom: full, display: d1, boxes: isoElementBoxes(full, d1), scale: s1, minFont: f1 }

  // 2 : ni pastilles ni sous-titres (titres seuls, en plus gros corps) ; 3 : idem, sous le plancher.
  const g2 = bare()
  const d2 = isoDisplay(g2, { ...state, pills: false })
  const b2 = isoElementBoxes(g2, d2)
  const s2 = scaleOf(b2)
  const f2 = isoMinFont(g2, d2)
  const muted = [...d0.labels.keys(), ...d0.hidden].sort()
  return { level: s2 * f2 >= floor - 1e-6 ? 2 : 3, geom: g2, display: { ...d2, hidden: muted }, boxes: b2, scale: s2, minFont: f2 }
}
