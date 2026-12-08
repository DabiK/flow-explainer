<script setup lang="ts">
// Lecteur d'une explication animée : le schéma isométrique (moteur extrait de prof-ia) et le texte de l'étape.
// Avancer d'une étape anime ses actions ; reculer ou sauter rejoue les étapes d'avant sans animation, puis anime la
// cible. Le hash de l'URL suit l'étape (#step=3) ; #step=3&instant=1 affiche l'état final sans animation.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import IsoStage from '../app/components/iso/IsoStage.vue'
import type { IsoStage as IsoStageApi } from '../app/composables/useIsoStage.ts'
import type { BoardAction } from '../shared/types.ts'
import { stepDuration, type FlowSpec } from './spec.ts'
import { SCENE_ID } from './scene.ts'

const props = defineProps<{ spec: FlowSpec; stage: IsoStageApi; actions: BoardAction[][] }>()

const T = {
  fr: { step: 'Étape', prev: 'Précédent', next: 'Suivant', replay: "Rejouer l'étape", auto: 'Lecture auto', stop: 'Arrêter', end: 'Fin', close: 'Fermer', hint: '← → pour naviguer · clic sur un bloc pour le détail' },
  en: { step: 'Step', prev: 'Previous', next: 'Next', replay: 'Replay step', auto: 'Autoplay', stop: 'Stop', end: 'End', close: 'Close', hint: '← → to navigate · click a block for details' },
}
const t = computed(() => (props.spec.lang?.startsWith('en') ? T.en : T.fr))

const count = props.spec.steps.length
const index = ref(-1)
const busy = ref(false)
const auto = ref(false)
const detail = ref<{ label: string; detail?: string } | null>(null)
const step = computed(() => props.spec.steps[index.value] ?? null)
let token = 0
let autoTimer: ReturnType<typeof setTimeout> | undefined

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
/** Texte d'étape : paragraphes, listes « - », **gras**, `code`. Tout est échappé avant. */
function rich(text: string): string {
  const inline = (s: string) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>')
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((block) => {
      // Suites de lignes « - » → liste ; le reste du bloc → paragraphe (une phrase d'intro peut précéder la liste).
      const bullet = /^\s*[-•]\s+/
      const out: string[] = []
      let para: string[] = []
      let items: string[] = []
      const flush = () => {
        if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`)
        if (items.length) out.push(`<ul>${items.map((l) => `<li>${inline(l.replace(bullet, ''))}</li>`).join('')}</ul>`)
        para = []
        items = []
      }
      for (const l of block.split('\n')) {
        if (bullet.test(l)) {
          if (para.length) {
            out.push(`<p>${para.map(inline).join('<br>')}</p>`)
            para = []
          }
          items.push(l)
        } else {
          if (items.length) flush()
          para.push(l)
        }
      }
      flush()
      return out.join('')
    })
    .join('')
}
const html = computed(() => (step.value?.text ? rich(step.value.text) : ''))

function readHash(): { step: number; instant: boolean } {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''))
  const n = Number(p.get('step'))
  return { step: Number.isInteger(n) && n >= 1 ? Math.min(n, count) - 1 : 0, instant: p.get('instant') === '1' }
}
function writeHash(i: number) {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''))
  p.set('step', String(i + 1))
  p.delete('instant') // réservé au premier affichage (lien direct, capture) : la navigation suivante s'anime
  history.replaceState(null, '', `#${p.toString()}`)
}

/** Va à l'étape i. Une étape plus loin : on anime seulement ses actions ; sinon tableau remis à zéro, étapes
 *  d'avant rejouées sans animation, puis l'étape animée (ou pas, avec instant). */
async function goTo(i: number, opts: { instant?: boolean; fromStart?: boolean } = {}) {
  i = Math.max(0, Math.min(count - 1, i))
  const my = ++token
  clearTimeout(autoTimer)
  detail.value = null
  props.stage.cancelPending()
  props.stage.followAgent?.()
  // Étape précédente encore en cours d'animation : ses actions restantes seraient annulées, on reconstruit plutôt.
  const next = i === index.value + 1 && index.value >= 0 && !opts.fromStart && !busy.value
  index.value = i
  writeHash(i)
  busy.value = true
  try {
    if (!next) {
      const before: BoardAction[] = [{ type: 'clear', side: true }, { type: 'scene', sceneId: SCENE_ID }]
      for (let k = 0; k < i; k++) before.push(...props.actions[k]!)
      await props.stage.apply(before, { instant: true })
      if (my !== token) return
    }
    await props.stage.apply(props.actions[i]!, { instant: !!opts.instant })
  } finally {
    if (my === token) busy.value = false
  }
  if (my === token && auto.value) scheduleAuto()
}

function scheduleAuto() {
  clearTimeout(autoTimer)
  if (index.value >= count - 1) {
    auto.value = false
    return
  }
  autoTimer = setTimeout(() => void goTo(index.value + 1), stepDuration(props.spec.steps[index.value]!) * 1000)
}
function toggleAuto() {
  auto.value = !auto.value
  if (!auto.value) return clearTimeout(autoTimer)
  if (index.value >= count - 1) void goTo(0, { fromStart: true })
  else if (!busy.value) scheduleAuto()
}

const prev = () => index.value > 0 && goTo(index.value - 1)
const next = () => index.value < count - 1 && goTo(index.value + 1)
const replay = () => goTo(index.value, { fromStart: true })

function onKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
    e.preventDefault()
    auto.value = false
    void next()
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault()
    auto.value = false
    void prev()
  } else if (e.key === 'Home') void goTo(0)
  else if (e.key === 'End') void goTo(count - 1)
  else if (e.key === 'r' || e.key === 'R') void replay()
  else if (e.key === 'Escape') detail.value = null
}
function onHash() {
  const h = readHash()
  if (h.step !== index.value) void goTo(h.step, { instant: h.instant })
}

let offClick: (() => void) | undefined
onMounted(() => {
  offClick = props.stage.onElementClick((id) => {
    detail.value = props.stage.item(id)
  })
  window.addEventListener('keydown', onKey)
  window.addEventListener('hashchange', onHash)
  const h = readHash()
  void goTo(h.step, { instant: h.instant, fromStart: true })
  ;(window as unknown as { flowExplainer: unknown }).flowExplainer = {
    goTo: (n: number, instant = false) => goTo(n - 1, { instant, fromStart: true }),
    get step() {
      return index.value + 1
    },
    get busy() {
      return busy.value
    },
    steps: count,
  }
})
onBeforeUnmount(() => {
  offClick?.()
  clearTimeout(autoTimer)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('hashchange', onHash)
})
</script>

<template>
  <div class="fx" :data-step="index + 1" :data-busy="busy ? '1' : '0'">
    <header class="fx-head">
      <h1>{{ spec.title }}</h1>
      <p v-if="spec.subtitle">{{ spec.subtitle }}</p>
    </header>
    <main class="fx-main">
      <section class="fx-stage" aria-label="schéma">
        <IsoStage :stage="stage" :controls="false" :pannable="true" />
      </section>
      <aside class="fx-panel" aria-live="polite">
        <div class="fx-count">{{ t.step }} {{ index + 1 }} / {{ count }}</div>
        <h2 v-if="step" class="fx-title">{{ step.title }}</h2>
        <!-- eslint-disable-next-line vue/no-v-html -- texte échappé par rich() -->
        <div v-if="html" class="fx-text" v-html="html" />
        <div v-if="detail" class="fx-detail">
          <button type="button" class="fx-x" :aria-label="t.close" @click="detail = null">×</button>
          <strong>{{ detail.label }}</strong>
          <p v-if="detail.detail">{{ detail.detail }}</p>
        </div>
        <div class="fx-spacer" />
        <nav class="fx-dots" aria-label="étapes">
          <button
            v-for="(s, k) in spec.steps"
            :key="k"
            type="button"
            class="fx-dot"
            :class="{ 'is-done': k < index, 'is-on': k === index }"
            :title="`${k + 1}. ${s.title}`"
            :aria-label="`${t.step} ${k + 1} : ${s.title}`"
            :aria-current="k === index ? 'step' : undefined"
            @click="auto = false; goTo(k)"
          />
        </nav>
        <div class="fx-ctrl">
          <button type="button" class="fx-btn" :disabled="index <= 0" @click="auto = false; prev()">← {{ t.prev }}</button>
          <button type="button" class="fx-btn fx-btn--main" :disabled="index >= count - 1" @click="auto = false; next()">
            {{ index >= count - 1 ? t.end : t.next }} →
          </button>
        </div>
        <div class="fx-ctrl fx-ctrl--small">
          <button type="button" class="fx-link" @click="replay()">⟲ {{ t.replay }}</button>
          <button type="button" class="fx-link" :aria-pressed="auto" @click="toggleAuto()">{{ auto ? `■ ${t.stop}` : `▶ ${t.auto}` }}</button>
        </div>
        <p class="fx-hint">{{ t.hint }}</p>
      </aside>
    </main>
  </div>
</template>

<style>
html,
body {
  margin: 0;
  height: 100%;
  background: #f7f2e8;
}
</style>

<style scoped>
.fx {
  --ink: #1e1e1e;
  --ink-2: #5b5f66;
  --paper: #fffdf8;
  --line: #e4dccb;
  --accent: #e8590c;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  color: var(--ink);
  height: 100vh;
  display: flex;
  flex-direction: column;
}
.fx-head {
  padding: 14px 22px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--paper);
}
.fx-head h1 {
  margin: 0;
  font-size: 19px;
  font-weight: 750;
  letter-spacing: -0.01em;
}
.fx-head p {
  margin: 2px 0 0;
  font-size: 13.5px;
  color: var(--ink-2);
}
.fx-main {
  flex: 1;
  min-height: 0;
  display: flex;
}
.fx-stage {
  flex: 1;
  min-width: 0;
  position: relative;
}
.fx-panel {
  width: 360px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 20px 14px;
  border-left: 1px solid var(--line);
  background: var(--paper);
  overflow-y: auto;
}
.fx-count {
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--accent);
}
.fx-title {
  margin: 0;
  font-size: 20px;
  line-height: 1.25;
  font-weight: 750;
}
.fx-text {
  font-size: 15.5px;
  line-height: 1.55;
}
.fx-text :deep(p) {
  margin: 0 0 0.7em;
}
.fx-text :deep(ul) {
  margin: 0 0 0.7em;
  padding-left: 1.2em;
}
.fx-text :deep(li) {
  margin: 0.2em 0;
}
.fx-text :deep(code),
.fx-detail :deep(code) {
  font-family: ui-monospace, 'SF Mono', Menlo, monospace;
  font-size: 0.88em;
  background: #f1ebdd;
  padding: 0.05em 0.35em;
  border-radius: 4px;
}
.fx-detail {
  position: relative;
  font-size: 14px;
  line-height: 1.45;
  background: #fff7e6;
  border: 1px solid #f2d9a8;
  border-radius: 10px;
  padding: 10px 30px 10px 12px;
}
.fx-detail p {
  margin: 4px 0 0;
}
.fx-x {
  position: absolute;
  top: 4px;
  right: 6px;
  border: 0;
  background: none;
  font-size: 18px;
  cursor: pointer;
  color: var(--ink-2);
}
.fx-spacer {
  flex: 1;
}
.fx-dots {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fx-dot {
  width: 12px;
  height: 12px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid #cfc5b1;
  background: transparent;
  cursor: pointer;
}
.fx-dot.is-done {
  background: #cfc5b1;
}
.fx-dot.is-on {
  border-color: var(--accent);
  background: var(--accent);
}
.fx-ctrl {
  display: flex;
  gap: 8px;
}
.fx-btn {
  flex: 1;
  font: inherit;
  font-size: 14.5px;
  font-weight: 650;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink);
  cursor: pointer;
}
.fx-btn--main {
  background: var(--ink);
  border-color: var(--ink);
  color: #fff;
}
.fx-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.fx-ctrl--small {
  justify-content: space-between;
}
.fx-link {
  font: inherit;
  font-size: 13.5px;
  border: 0;
  background: none;
  color: var(--ink-2);
  cursor: pointer;
  padding: 4px 0;
}
.fx-link:hover,
.fx-btn:not(:disabled):hover {
  filter: brightness(0.95);
}
.fx-hint {
  margin: 0;
  font-size: 12px;
  color: #8a8478;
}
@media (max-width: 860px) {
  .fx-main {
    flex-direction: column;
  }
  .fx-stage {
    min-height: 52vh;
  }
  .fx-panel {
    width: auto;
    border-left: 0;
    border-top: 1px solid var(--line);
    max-height: 48vh;
  }
}
</style>
