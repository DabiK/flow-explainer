# flow-explainer

Ce projet fabrique une page HTML qui explique un flux pas à pas. Le schéma isométrique se construit sous les yeux du
lecteur : les blocs apparaissent, des paquets circulent sur les liens, et le texte de chaque étape s'affiche à côté.
On écrit l'explication en JSON, et la CLI la contrôle puis produit un fichier HTML unique, sans réseau.

C'est aussi un skill Claude Code : ce dossier se place dans `~/.claude/skills/flow-explainer/`. Les agents y trouvent
leur mode d'emploi dans [SKILL.md](SKILL.md) et le format complet dans [reference.md](reference.md).

Exemple : [examples/oauth-login.json](examples/oauth-login.json), qui produit
[examples/oauth-login.html](examples/oauth-login.html). Téléchargez la page et ouvrez-la dans un navigateur.

## Utilisation

Il faut Node 18 ou plus. Rien d'autre à installer : le lecteur et la CLI sont compilés dans `dist/`, qui est commité.

```bash
node bin/flow-explainer.mjs examples/oauth-login.json -o oauth.html   # contrôle + page
node bin/flow-explainer.mjs ma-spec.json --check --json              # contrôle seul, rapport JSON
node bin/flow-explainer.mjs --example                                # spec d'exemple
node bin/flow-explainer.mjs --schema                                 # kinds, colors, icons permis
```

Ouvrez ensuite la page dans un navigateur. Pour avancer : les flèches du clavier ou les boutons. `#step=N` ouvre
l'étape N ; `#step=N&instant=1` l'affiche déjà finie, pour une capture.

## Développement

```bash
npm install
npm run build       # dist/player.js + dist/player.css (navigateur) et dist/cli.mjs (Node)
npm run typecheck
npm run example     # régénère examples/oauth-login.html
```

Après toute modification de `src/`, relancez `npm run build` et commitez `dist/`.

- `src/shared/` et `src/app/` : moteur isométrique (placement, rendu SVG, file d'animations, caméra).
- `src/player/` : format de la spec et ses contrôles (`spec.ts`), mise en page et contrôles de lisibilité
  (`scene.ts`), lecteur Vue (`Player.vue`), entrée de la page (`main.ts`).
- `src/cli/` : CLI (`index.ts`) et placement par ELK (`elk.ts`).

## Origine

Le moteur isométrique (`src/shared/iso/`, `src/app/components/iso/`, `src/app/composables/useIsoStage.ts` et
`board/useCamera.ts`) est extrait du projet privé « professeur IA », au commit `bd0557a`. Le projet d'origine utilise
ce moteur pour les slides animées de ses cours.

Changements faits lors de l'extraction :

- les alias Nuxt sont remplacés par des chemins relatifs ;
- le lien avec la séance de cours (`useIsoStage`) est retiré.

Le reste est propre à ce projet : format de spec, contrôles, lecteur, CLI, placement ELK.

## Licences tierces

- [Vue](https://vuejs.org) (MIT) est inclus dans `dist/player.js`.
- [elkjs](https://github.com/kieler/elkjs) 0.9.3 (Eclipse Public License 2.0) est inclus dans `dist/cli.mjs`. Il sert
  au placement des blocs.
