// Entrée de la page : lit la spec posée par la CLI (<script type="application/json" id="flow-spec">) et le schéma
// déjà placé (id="flow-scene", calculé par la CLI avec ELK), prépare le moteur et monte le lecteur. Exposé aussi en
// global (FlowExplainer.mount) pour une page faite main : sans schéma fourni, placement de secours dans la page.
import { createApp, h } from 'vue'
import { createIsoStage } from '../app/composables/useIsoStage.ts'
import Player from './Player.vue'
import type { IsoScene } from '../shared/types.ts'
import { SCENE_ID, sceneOf } from './scene.ts'
import { checkSpec, stepActions, type FlowSpec } from './spec.ts'

function showErrors(el: Element, lines: string[]) {
  el.innerHTML = ''
  const box = document.createElement('pre')
  box.style.cssText = 'margin:24px;padding:16px;border:2px solid #c92a2a;border-radius:10px;background:#fff5f5;font:14px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap'
  box.textContent = `Spec invalide :\n${lines.map((l) => `- ${l}`).join('\n')}`
  el.appendChild(box)
}

export function mount(el: Element, raw: unknown, scene?: IsoScene | null) {
  const { spec, issues } = checkSpec(raw)
  const errors = issues.filter((i) => i.level === 'error').map((i) => `${i.where} : ${i.message}`)
  if (!spec || errors.length) return showErrors(el, errors.length ? errors : ['spec illisible'])
  const stage = createIsoStage()
  stage.load({ [SCENE_ID]: scene?.nodes?.length ? { ...scene, id: SCENE_ID } : sceneOf(spec) })
  document.title = spec.title
  if (spec.lang) document.documentElement.lang = spec.lang
  createApp({ render: () => h(Player, { spec: spec as FlowSpec, stage, actions: stepActions(spec) }) }).mount(el)
}

const data = document.getElementById('flow-spec')
const placed = document.getElementById('flow-scene')
const root = document.getElementById('app')
if (data && root) {
  try {
    mount(root, JSON.parse(data.textContent ?? ''), placed ? (JSON.parse(placed.textContent ?? 'null') as IsoScene | null) : null)
  } catch (err) {
    showErrors(root, [`JSON illisible : ${(err as Error).message}`])
  }
}
