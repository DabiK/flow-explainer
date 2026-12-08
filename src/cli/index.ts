// CLI : contrôle une spec d'explication animée et écrit une page HTML autonome (lecteur + spec, un seul fichier, aucun
// réseau). Usage :
//   flow-explainer <spec.json | -> [-o page.html] [--check] [--json]
//   flow-explainer --example            (affiche une spec d'exemple)
//   flow-explainer --schema             (affiche les valeurs permises : kinds, colors, icons)
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { layoutIssues, sceneOf } from '../player/scene.ts'
import { checkSpec, COLORS, ICONS, graphOf, KINDS, type SpecIssue } from '../player/spec.ts'
import type { IsoScene } from '../shared/types.ts'
import { elkScene } from './elk.ts'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = existsSync(resolve(here, 'player.js')) ? here : resolve(here, '../dist')

function usage(code: number): never {
  console.log(`flow-explainer — explication animée d'un flux, en une page HTML

  flow-explainer <spec.json | -> [-o page.html] [--check] [--json]
      Contrôle la spec puis écrit la page (défaut : <spec>.html à côté de la spec ; stdin → flow.html dans le dossier courant).
      --check   contrôle seulement, n'écrit rien
      --json    rapport des problèmes en JSON (pour un agent)
      --force   écrit la page malgré des avertissements de mise en page (jamais malgré une erreur)
      --no-elk  placement de secours (couches simples) au lieu d'ELK
  flow-explainer --example   affiche une spec d'exemple
  flow-explainer --schema    affiche les valeurs permises (kinds, colors, icons)`)
  process.exit(code)
}

const args = process.argv.slice(2)
if (!args.length || args.includes('-h') || args.includes('--help')) usage(0)
if (args.includes('--schema')) {
  console.log(JSON.stringify({ kinds: KINDS, colors: COLORS, icons: ICONS }, null, 2))
  process.exit(0)
}
if (args.includes('--example')) {
  process.stdout.write(readFileSync(resolve(DIST, '../examples/oauth-login.json'), 'utf8'))
  process.exit(0)
}
const check = args.includes('--check')
const asJson = args.includes('--json')
const force = args.includes('--force')
const noElk = args.includes('--no-elk')
const oi = args.findIndex((a) => a === '-o' || a === '--out')
const out = oi >= 0 ? args[oi + 1] : undefined
if (oi >= 0 && !out) usage(2)
const positional = args.filter((a, i) => !(oi >= 0 && i === oi + 1) && (a === '-' || !a.startsWith('-')))
const input = positional[0]
if (!input || positional.length > 1) usage(2)

let text: string
try {
  text = input === '-' ? readFileSync(0, 'utf8') : readFileSync(input, 'utf8')
} catch (err) {
  console.error(`Lecture impossible : ${(err as Error).message}`)
  process.exit(2)
}
let raw: unknown
try {
  raw = JSON.parse(text)
} catch (err) {
  console.error(`JSON invalide : ${(err as Error).message}`)
  process.exit(1)
}

const { spec, issues } = checkSpec(raw)
const all: SpecIssue[] = [...issues]
let scene: IsoScene | null = null
if (spec) {
  scene = sceneOf(spec, noElk ? null : await elkScene(graphOf(spec)))
  all.push(...layoutIssues(spec, scene))
}
const errors = all.filter((i) => i.level === 'error')
const warnings = all.filter((i) => i.level === 'warning')

const target = out ? resolve(out) : input === '-' ? resolve('flow.html') : resolve(dirname(input), `${basename(input).replace(/\.json$/i, '')}.html`)
// Avertissement de mise en page (where = 'layout') : bloquant comme une erreur, sauf --force (code 3, rien d'écrit).
const blocked = !force && warnings.some((w) => w.where === 'layout')
const ok = !errors.length && !blocked
const writes = !check && ok

if (writes && spec) {
  const js = readFileSync(resolve(DIST, 'player.js'), 'utf8')
  const css = existsSync(resolve(DIST, 'player.css')) ? readFileSync(resolve(DIST, 'player.css'), 'utf8') : ''
  // Dans un <script>, « </script » ou « <!-- » casseraient la balise : tout « < » devient \u003c (JSON reste valide).
  const safe = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const html = `<!DOCTYPE html>
<html lang="${esc(spec.lang ?? 'fr')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="flow-explainer">
<title>${esc(spec.title)}</title>
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<script type="application/json" id="flow-spec">${safe(spec)}</script>
<script type="application/json" id="flow-scene">${safe(scene)}</script>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>
`
  writeFileSync(target, html)
}

if (asJson) {
  console.log(JSON.stringify({ ok, written: writes ? target : null, errors, warnings }, null, 2))
} else {
  for (const i of errors) console.log(`ERREUR  ${i.where} : ${i.message}`)
  for (const i of warnings) console.log(`attention  ${i.where} : ${i.message}`)
  if (errors.length) console.log(`\n${errors.length} erreur(s) : page non écrite.`)
  else if (blocked) console.log(`\nAvertissements de mise en page${check ? '' : ' : page non écrite'}. Corrigez-les, ou relancez avec --force.`)
  else if (check) console.log(`Spec valide (${spec!.steps.length} étapes, ${spec!.nodes.length} blocs)${warnings.length ? `, ${warnings.length} avertissement(s)` : ''}.`)
  else console.log(`Page écrite : ${target}  (${spec!.steps.length} étapes ; ouvrez-la dans un navigateur, ou ajoutez #step=N à l'URL)`)
}
process.exit(errors.length ? 1 : blocked ? 3 : 0)
