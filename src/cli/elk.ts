// Placement des blocs par ELK (algorithme « layered » : couches, croisements réduits), côté CLI seulement.
// Mêmes réglages que la génération des schémas de prof-ia (excalidraw-cli + ELK) ; ELK ne fournit que des positions,
// le moteur iso en tire des rangs de grille puis trace lui-même les liens.
import ELK from 'elkjs/lib/elk.bundled.js'
import type { ExcalidrawScene, GraphSpec } from '../shared/types.ts'

const NODE_SPACING = 50
const RANK_SPACING = 80

/** Taille approchée d'un bloc dans le plan (même estimation que excalidraw-cli). */
function boxOf(label: string, sub?: string): { width: number; height: number } {
  const lines = [label, ...(sub ? [sub] : [])]
  const longest = Math.max(...lines.map((l) => l.length))
  return { width: Math.max(100, longest * 10 + 40), height: Math.max(60, lines.length * 25 + 30) }
}

/** Scène « à plat » (rectangles positionnés) que `layoutIsoScene` accepte comme source de placement. */
export async function elkScene(graph: GraphSpec): Promise<ExcalidrawScene> {
  const elk = new ELK()
  const res = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': graph.direction === 'TB' ? 'DOWN' : 'RIGHT',
      'elk.spacing.nodeNode': String(NODE_SPACING),
      'elk.layered.spacing.baseValue': String(RANK_SPACING),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(NODE_SPACING),
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      // Boucles (une réponse qui revient) : on retourne le lien qui remonte l'ordre d'écriture des blocs, pour que
      // le premier bloc écrit reste au début du schéma ; ordre d'écriture gardé aussi dans chaque couche.
      'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: graph.nodes.map((n) => ({ id: n.id, ...boxOf(n.label, (n as { sub?: string }).sub) })),
    edges: graph.edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  })
  const elements = (res.children ?? []).map((c) => ({
    id: c.id,
    type: 'rectangle',
    x: c.x ?? 0,
    y: c.y ?? 0,
    width: c.width ?? 100,
    height: c.height ?? 60,
  }))
  return { type: 'excalidraw', version: 2, elements } as unknown as ExcalidrawScene
}
