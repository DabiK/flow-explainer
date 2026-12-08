// Mise en page du schéma sur la grille isométrique et contrôles de lisibilité. La CLI place les blocs avec ELK
// (`source`, positions à plat) puis pose la scène finie dans la page ; sans source, placement de secours par couches.
import { layoutIsoScene } from '../shared/iso/layout.ts'
import { isoCollisions, isoDisplay, isoSceneGeometry } from '../shared/iso/scene.ts'
import type { ExcalidrawScene, IsoScene } from '../shared/types.ts'
import { graphOf, type FlowSpec, type SpecIssue } from './spec.ts'

export const SCENE_ID = 'flow'

export function sceneOf(spec: FlowSpec, source: ExcalidrawScene | null = null): IsoScene {
  return layoutIsoScene({ id: SCENE_ID, title: spec.title, graph: graphOf(spec) }, source, { spread: spec.spread ?? 'labels' })
}

/** Longueur d'un tracé au sol, en cases. */
function pathLength(path: [number, number][]): number {
  let len = 0
  for (let i = 1; i < path.length; i++) len += Math.abs(path[i]![0] - path[i - 1]![0]) + Math.abs(path[i]![1] - path[i - 1]![1])
  return len
}

/** Liens qui font un grand détour : tracé bien plus long que l'écart entre les deux blocs (centre à centre). */
function detours(scene: IsoScene): { id: string; from: string; to: string; length: number; gap: number }[] {
  const center = new Map(scene.nodes.map((n) => [n.id, [n.col + n.w / 2, n.row + n.d / 2] as const]))
  const out: { id: string; from: string; to: string; length: number; gap: number }[] = []
  for (const l of scene.links) {
    const a = center.get(l.from)
    const b = center.get(l.to)
    if (!a || !b) continue
    const gap = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
    const length = pathLength(l.path)
    if (length >= gap + 6 && length > gap * 1.4) out.push({ id: l.id, from: l.from, to: l.to, length: Math.round(length), gap: Math.round(gap) })
  }
  return out
}

/** Blocs ou liens que la mise en page n'a pas pu placer, chevauchements et étiquettes de liens masquées (schéma
 *  complet affiché). */
export function layoutIssues(spec: FlowSpec, scene: IsoScene): SpecIssue[] {
  const out: SpecIssue[] = []
  const g = isoSceneGeometry(scene)
  const d = isoDisplay(g, { visible: null })
  for (const c of isoCollisions(g, d))
    out.push({
      level: 'warning',
      where: 'layout',
      message:
        c.kind === 'nodes'
          ? `les blocs « ${c.a} » et « ${c.b} » se touchent : raccourcissez les labels ou placez-les avec at`
          : `l'étiquette du lien « ${c.a} » touche « ${c.b} »`,
    })
  if (d.hidden.length)
    out.push({
      level: 'warning',
      where: 'layout',
      message: `étiquettes de liens masquées faute de place : ${d.hidden.join(', ')} (${
        spec.spread === 'nodes' ? 'passez spread à "labels", ou raccourcissez-les' : 'raccourcissez-les, retirez-les (le label du paquet suffit souvent), ou écartez les blocs avec at'
      })`,
    })
  for (const d of detours(scene))
    out.push({
      level: 'warning',
      where: 'layout',
      message: `le lien « ${d.id} » fait un détour (${d.length} cases pour ${d.gap} d'écart) : rapprochez ${d.from} et ${d.to} avec at, ou retirez un lien qui croise`,
    })
  const graph = graphOf(spec)
  const placed = new Set(scene.nodes.map((n) => n.id))
  for (const n of graph.nodes) if (!placed.has(n.id)) out.push({ level: 'error', where: 'layout', message: `bloc non placé : ${n.id}` })
  const routed = new Set(scene.links.map((l) => l.id))
  for (const e of graph.edges)
    if (!routed.has(e.id)) out.push({ level: 'error', where: 'layout', message: `lien « ${e.id} » sans tracé possible (blocs forcés avec at trop serrés ?)` })
  return out
}
