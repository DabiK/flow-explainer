// Rejeu des actions iso d'une leçon, beat par beat, sur un état minimal (mêmes règles que useIsoStage, sans
// animation) : sert à slides:build (placement par étape) et aux tests (contrôle de chaque état atteint).
// Code pur, isomorphe, déterministe.
import type { BoardAction, IsoScene, Lesson } from '../types.ts'

export interface IsoReplayState {
  sceneId: string | null
  visible: string[]
  highlighted: string[]
  flows: { from: string; to: string; loop: boolean }[]
  /** Liens montrés avant leurs deux bouts. */
  deferred: string[]
  /** Caméra demandée par le prof (focus / zoom / overview), comme state.camera + focusPadding. */
  camera: { ids: string[] | null; level: number; padding: number }
}

export interface IsoReplayAt {
  stepId: string
  stepIndex: number
  beatId: string
  action: BoardAction
}

type SceneLike = Pick<IsoScene, 'id' | 'nodes' | 'links'>

const FOCUS_PADDING = 40
const overview = () => ({ ids: null, level: 1, padding: FOCUS_PADDING })

/**
 * Rejoue toutes les actions des beats de la leçon et appelle `onState` après chaque action qui touche le schéma,
 * tant qu'une scène iso est affichée (copie de l'état : libre de la garder). Les paquets sans boucle sont tenus
 * pour finis au beat suivant.
 */
export function isoReplay(
  lesson: Pick<Lesson, 'steps'>,
  scenes: ReadonlyMap<string, SceneLike>,
  onState: (at: IsoReplayAt, scene: SceneLike, st: IsoReplayState) => void,
): void {
  const st: IsoReplayState = { sceneId: null, visible: [], highlighted: [], flows: [], deferred: [], camera: overview() }
  const reset = (id: string | null) => {
    st.sceneId = id
    st.visible = []
    st.highlighted = []
    st.flows = []
    st.deferred = []
    st.camera = overview()
  }
  lesson.steps.forEach((step, stepIndex) => {
    for (const beat of step.beats) {
      st.flows = st.flows.filter((f) => f.loop)
      for (const a of (beat.actions ?? []) as BoardAction[]) {
        const scene = st.sceneId ? scenes.get(st.sceneId) : undefined
        const nodeIds = new Set(scene?.nodes.map((n) => n.id) ?? [])
        const linkOf = (id: string) => scene?.links.find((l) => l.id === id)
        const ends = (id: string) => {
          const l = linkOf(id)!
          return st.visible.includes(l.from) && st.visible.includes(l.to)
        }
        switch (a.type) {
          case 'scene':
            reset(scenes.has(a.sceneId) ? a.sceneId : null)
            break
          case 'clear':
            if (a.side) reset(null)
            break
          case 'show':
            for (const id of a.ids) {
              if (st.visible.includes(id)) continue
              if (nodeIds.has(id)) {
                st.visible.push(id)
                for (const l of [...st.deferred])
                  if (ends(l)) {
                    st.visible.push(l)
                    st.deferred = st.deferred.filter((x) => x !== l)
                  }
              } else if (linkOf(id)) {
                if (ends(id)) st.visible.push(id)
                else if (!st.deferred.includes(id)) st.deferred.push(id)
              }
            }
            break
          case 'hide': {
            const drop = new Set(a.ids)
            const back = (scene?.links ?? [])
              .filter((l) => !drop.has(l.id) && (drop.has(l.from) || drop.has(l.to)) && st.visible.includes(l.id))
              .map((l) => l.id)
            st.visible = st.visible.filter((id) => !drop.has(id) && !back.includes(id))
            st.highlighted = st.highlighted.filter((id) => !drop.has(id))
            st.deferred = [...st.deferred.filter((id) => !drop.has(id)), ...back]
            break
          }
          case 'showAll':
            if (scene) st.visible = [...new Set([...st.visible, ...scene.nodes.map((n) => n.id), ...scene.links.map((l) => l.id)])]
            break
          case 'highlight':
            if (nodeIds.has(a.id) || linkOf(a.id)) st.highlighted = [...new Set([...st.highlighted, a.id])]
            break
          case 'clearHighlights':
            st.highlighted = []
            break
          case 'flow':
            if (nodeIds.has(a.from) && nodeIds.has(a.to)) st.flows.push({ from: a.from, to: a.to, loop: !!a.loop })
            break
          case 'stopFlows':
            st.flows = []
            break
          case 'focus': {
            const ids = [...new Set(a.ids.filter((id) => nodeIds.has(id) || linkOf(id)))]
            if (ids.length) st.camera = { ids, level: 1, padding: Number.isFinite(a.padding) ? Math.max(0, a.padding!) : FOCUS_PADDING }
            break
          }
          case 'zoom':
            if (scene) st.camera = { ...st.camera, level: Math.min(4, Math.max(0.5, Number.isFinite(a.level) ? a.level : 1)) }
            break
          case 'overview':
            st.camera = overview()
            break
          default:
            continue
        }
        const now = st.sceneId ? scenes.get(st.sceneId) : undefined
        if (now) onState({ stepId: step.id, stepIndex, beatId: beat.id, action: a }, now, JSON.parse(JSON.stringify(st)) as IsoReplayState)
      }
    }
  })
}
