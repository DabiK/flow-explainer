// Palette du schéma isométrique : teintes pastel (dessus clair, côté gauche moyen, côté droit sombre),
// encre commune, couleur des paquets. Code pur, isomorphe.
import type { GraphNode, IsoColor, IsoKind, Tone } from '../types.ts'

export const ISO_INK = '#1e1e1e'
export const ISO_PAPER = '#fdfcf8'
export const ISO_FLOOR = '#f6f1e7'
export const ISO_GRID = '#a8916f'
export const ISO_HIGHLIGHT = '#e8590c'

export interface IsoShade {
  top: [string, string]
  left: [string, string]
  right: [string, string]
  /** Pictogrammes et motifs posés sur les faces. */
  decal: string
  /** Paquets animés. */
  packet: string
}

export const ISO_COLORS: Record<IsoColor, IsoShade> = {
  orange: { top: ['#fff0dd', '#ffdcb5'], left: ['#ffcd98', '#ffbd7d'], right: ['#f8ad6b', '#f09d58'], decal: '#d9480f', packet: '#fd7e14' },
  blue: { top: ['#e6f0fc', '#d2e4f8'], left: ['#bcd5f2', '#a9c7ec'], right: ['#98b9e3', '#86abda'], decal: '#1864ab', packet: '#339af0' },
  green: { top: ['#e6f5dc', '#d3ebc5'], left: ['#c0e1ad', '#afd69b'], right: ['#9fca89', '#8fbe78'], decal: '#2b8a3e', packet: '#40c057' },
  violet: { top: ['#f1ebfc', '#e3d8f7'], left: ['#d3c4f1', '#c5b2eb'], right: ['#b4a0e0', '#a690d6'], decal: '#5f3dc4', packet: '#845ef7' },
  red: { top: ['#fde8e8', '#fbd5d5'], left: ['#f7bebe', '#f1abab'], right: ['#e99a9a', '#df8888'], decal: '#c92a2a', packet: '#fa5252' },
  teal: { top: ['#def6ef', '#c8eee2'], left: ['#a9e1d0', '#96d7c3'], right: ['#80c9b2', '#6ebda5'], decal: '#087f5b', packet: '#12b886' },
  yellow: { top: ['#fff5d6', '#ffeab3'], left: ['#fddd9c', '#f9d082'], right: ['#f0c26c', '#e7b45a'], decal: '#b35c00', packet: '#fab005' },
  slate: { top: ['#f3f1ec', '#e8e5de'], left: ['#dbd7cf', '#cfcac1'], right: ['#c2bdb3', '#b5b0a5'], decal: '#495057', packet: '#868e96' },
}

export const ISO_COLOR_NAMES = Object.keys(ISO_COLORS) as IsoColor[]

export const ISO_KINDS: IsoKind[] = [
  'client',
  'service',
  'block',
  'store',
  'queue',
  'cache',
  'agent',
  'tool',
  'person',
  'document',
  'gate',
  'slab',
]

/** Teinte par défaut de chaque volume. */
export const ISO_KIND_COLOR: Record<IsoKind, IsoColor> = {
  client: 'slate',
  service: 'teal',
  block: 'blue',
  store: 'blue',
  queue: 'green',
  cache: 'yellow',
  agent: 'violet',
  tool: 'orange',
  person: 'slate',
  document: 'yellow',
  gate: 'red',
  slab: 'slate',
}

/** Tons sémantiques du tableau qui teintent un volume sans couleur explicite (« accent » garde la teinte du volume). */
const TONE_COLOR: Partial<Record<Tone, IsoColor>> = { warn: 'red', ok: 'green', muted: 'slate' }

const KIND_SET = new Set<string>(ISO_KINDS)
const COLOR_SET = new Set<string>(ISO_COLOR_NAMES)

export function isoKindOf(node: Pick<GraphNode, 'kind'>): IsoKind {
  return node.kind && KIND_SET.has(node.kind) ? node.kind : 'block'
}

export function isoColorOf(node: Pick<GraphNode, 'kind' | 'color' | 'tone'>): IsoColor {
  if (node.color && COLOR_SET.has(node.color)) return node.color
  const byTone = node.tone ? TONE_COLOR[node.tone] : undefined
  return byTone ?? ISO_KIND_COLOR[isoKindOf(node)]
}

export function isIsoColor(v: unknown): v is IsoColor {
  return typeof v === 'string' && COLOR_SET.has(v)
}
