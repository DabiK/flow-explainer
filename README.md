# flow-explainer

Ce projet fabrique une page HTML qui explique un flux pas à pas. Le schéma isométrique se construit sous les yeux du
lecteur : les blocs apparaissent, des paquets circulent sur les liens, et le texte de chaque étape s'affiche à côté.
On écrit l'explication en JSON, et la CLI la contrôle puis produit un fichier HTML unique, sans réseau.

![La page d'exemple OAuth jouée de l'étape 1 à l'étape 7](docs/demo.gif)

*La page [examples/oauth-login.html](examples/oauth-login.html) jouée du début à la fin : chaque clic sur « Suivant »
ajoute des blocs, fait circuler un paquet et met en évidence le bloc dont parle le texte.*

C'est aussi un skill Claude Code : ce dossier se place dans `~/.claude/skills/flow-explainer/`. Les agents y trouvent
leur mode d'emploi dans [SKILL.md](SKILL.md) et le format complet dans [reference.md](reference.md).

## Ce que ça donne

**Un grand schéma.** Les 13 blocs d'un agent IA avec ses outils et sa recherche documentaire. La CLI place les blocs
toute seule, avec ELK : on n'écrit aucune coordonnée.

![Vue d'ensemble d'un agent IA : 13 blocs reliés, texte « À retenir » à droite](docs/agent-rag.png)

**Un zoom sur ce dont on parle.** Sur une étape, `"focus": ["agent", "llm"]` fait zoomer la caméra sur ces deux blocs.
Une étape sans `focus` montre de nouveau tout ce qui est visible.

![Zoom sur l'agent et le modèle, un paquet « prompt » circule entre eux](docs/agent-rag-zoom.png)

**Un schéma simple.** Cinq blocs suffisent pour expliquer ce qui se passe quand on tape une adresse de site. Le bloc
dont parle l'étape est entouré, et le point bleu est un paquet en route vers le serveur.

![Étape 4 sur 7 : le navigateur envoie la requête HTTPS au serveur web](docs/url-navigateur.png)

**La fin d'une explication.** La dernière étape affiche souvent tout le schéma et résume l'essentiel. Un clic sur un
bloc affiche son détail.

![Vue d'ensemble du flux OAuth, avec trois idées à retenir](docs/oauth-overview.png)

## Exemples

| Spec | Page | Ce qu'elle montre |
| --- | --- | --- |
| [oauth-login.json](examples/oauth-login.json) | [oauth-login.html](examples/oauth-login.html) | 5 blocs, 7 étapes : la connexion OAuth 2.0 avec PKCE |
| [url-navigateur.json](examples/url-navigateur.json) | [url-navigateur.html](examples/url-navigateur.html) | 5 blocs, 7 étapes : de la touche Entrée à la page affichée |
| [agent-rag.json](examples/agent-rag.json) | [agent-rag.html](examples/agent-rag.html) | 13 blocs, 6 étapes : un grand schéma, avec un zoom (`focus`) |

GitHub affiche le code source des pages HTML. Pour les voir jouer, téléchargez-les (bouton « Download raw file »)
puis ouvrez-les dans un navigateur. Elles marchent hors ligne.

## Écrire une spec

Une spec décrit les blocs (`nodes`), les liens (`edges`) et les étapes (`steps`). Chaque étape dit ce qui apparaît,
ce qui est mis en évidence et quels paquets circulent :

```json
{
  "title": "Connexion avec OAuth 2.0",
  "nodes": [
    { "id": "user", "label": "Utilisateur", "kind": "person", "icon": "user" },
    { "id": "app", "label": "Application web", "kind": "client", "color": "blue" },
    { "id": "auth", "label": "Serveur d'autorisation", "kind": "service", "color": "violet" }
  ],
  "edges": [
    { "from": "user", "to": "app", "label": "clic" },
    { "from": "app", "to": "auth", "label": "redirection" }
  ],
  "steps": [
    { "title": "Au départ", "text": "L'utilisateur arrive sur l'**application**.",
      "show": ["user", "app", "user->app"], "highlight": ["app"] },
    { "title": "Redirection", "text": "L'application envoie le navigateur chez le serveur.",
      "show": ["auth", "app->auth"],
      "flows": [{ "from": "app", "to": "auth", "label": "code_challenge" }] }
  ]
}
```

Le format complet est dans [reference.md](reference.md), et les conseils pour une explication claire dans
[SKILL.md](SKILL.md).

## Utilisation

Il faut Node 18 ou plus. Rien d'autre à installer : le lecteur et la CLI sont compilés dans `dist/`, qui est commité.

```bash
node bin/flow-explainer.mjs examples/oauth-login.json -o oauth.html   # contrôle + page
node bin/flow-explainer.mjs ma-spec.json --check --json              # contrôle seul, rapport JSON
node bin/flow-explainer.mjs --example                                # spec d'exemple
node bin/flow-explainer.mjs --schema                                 # kinds, colors, icons permis
```

La CLI s'arrête avant d'écrire la page si la spec a une erreur (code 1) ou si le schéma serait difficile à lire
(code 3 : blocs qui se touchent, étiquettes masquées, lien qui fait un détour…). Chaque message dit quoi corriger.

Ouvrez ensuite la page dans un navigateur. Pour avancer : les flèches du clavier ou les boutons. `#step=N` ouvre
l'étape N ; `#step=N&instant=1` l'affiche déjà finie, pour une capture.

## Développement

```bash
npm install
npm run build       # dist/player.js + dist/player.css (navigateur) et dist/cli.mjs (Node)
npm run typecheck
npm run examples    # régénère les pages de examples/
```

Après toute modification de `src/`, relancez `npm run build` et commitez `dist/`.

- `src/shared/` et `src/app/` : moteur isométrique (placement, rendu SVG, file d'animations, caméra).
- `src/player/` : format de la spec et ses contrôles (`spec.ts`), mise en page et contrôles de lisibilité
  (`scene.ts`), lecteur Vue (`Player.vue`), entrée de la page (`main.ts`).
- `src/cli/` : CLI (`index.ts`) et placement par ELK (`elk.ts`).
- `docs/` : les images de ce README.

## Origine

Le moteur isométrique (`src/shared/iso/`, `src/app/components/iso/`, `src/app/composables/useIsoStage.ts` et
`board/useCamera.ts`) est extrait du projet privé « professeur IA », au commit `bd0557a`. Le projet d'origine utilise
ce moteur pour les slides animées de ses cours.

Changements faits lors de l'extraction :

- les alias Nuxt sont remplacés par des chemins relatifs ;
- le lien avec la séance de cours (`useIsoStage`) est retiré.

Le reste est propre à ce projet : format de spec, contrôles, lecteur, CLI, placement ELK.

## Licence

MIT, voir [LICENSE](LICENSE).

Les fichiers compilés contiennent aussi du code d'autres projets, sous leur propre licence :

- [Vue](https://vuejs.org) (MIT) est inclus dans `dist/player.js`.
- [elkjs](https://github.com/kieler/elkjs) 0.9.3 (Eclipse Public License 2.0) est inclus dans `dist/cli.mjs`. Il sert
  au placement des blocs.

Les textes de ces licences et l'adresse de leur code source sont dans [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
