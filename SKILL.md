---
name: flow-explainer
description: Fabrique une explication animée d'un flux sous forme d'une page HTML autonome qui se joue étape par étape. À gauche, un schéma isométrique : les blocs apparaissent, des paquets circulent sur les liens, le bloc dont on parle est surligné. À droite, le texte de chaque étape. On l'écrit en JSON (blocs, liens, étapes), puis une CLI contrôle la spec et produit la page, en un seul fichier, sans réseau et sans installation. Utilise ce skill dès qu'il faut expliquer un flux, un protocole, une architecture, un pipeline, une requête de bout en bout, un algorithme à plusieurs acteurs ou « qui parle à qui et dans quel ordre ». Il vaut aussi quand on te demande un diagramme de séquence animé, un schéma « pas à pas », une explication visuelle d'un parcours (auth, paiement, CI/CD, RAG, agent et outils, file de messages…), ou une page à partager pour faire comprendre un système, même sans le mot « animation ». Ne sert pas aux graphiques de données (courbes, barres) ni aux diagrammes statiques à coller dans un document.
---

# flow-explainer

Une page = un schéma + des étapes. Chaque étape a un titre et un texte court. Elle dit quels blocs et liens
apparaissent, quels paquets circulent (et dans quel sens), et ce qui est surligné ou cadré. Le lecteur avance avec
Suivant ou les flèches du clavier, ou lance la lecture automatique. Un clic sur un bloc affiche son `detail`.

Tout se fait avec une seule commande. Rien à installer : le moteur est déjà compilé dans `dist/`. Il faut seulement
Node 18 ou plus.

```bash
node <dossier-du-skill>/bin/flow-explainer.mjs explication.json -o explication.html --json
```

`<dossier-du-skill>` est le dossier de ce fichier (« Base directory for this skill »).

## Démarche

1. **Comprendre le flux avant d'écrire.** Liste les acteurs, puis la suite des échanges : qui envoie quoi à qui. Pense
   à ce que le lecteur doit retenir à la fin. Pour un flux tiré d'un code, lis le code : un schéma inventé trompe plus
   qu'il n'aide.
2. **Écrire la spec JSON.** Le format est plus bas ; tous les détails sont dans [reference.md](reference.md). Pour partir
   d'un modèle, `--example` affiche une spec complète (connexion OAuth en 7 étapes).
3. **Lancer la CLI avec `--json`** et corriger jusqu'au code de sortie 0. Le JSON contient alors `"ok": true` et le
   chemin de la page dans `written`. Chaque problème dit où il se trouve dans `where` : une étape, un bloc, un lien, ou
   `layout` pour la mise en page. Le message cite les ids en cause.
   - Code 0 : tout va bien, la page est écrite (avec `--check`, rien n'est écrit).
   - Code 1 : erreurs, rien n'est écrit.
   - Code 3 : avertissements de mise en page (`where: "layout"`), rien n'est écrit. Corrige-les ; `--force` est à
     garder pour un cas que tu as regardé.
   - Les autres avertissements ne bloquent pas, mais lis-les : ils signalent souvent un schéma moins lisible.
4. **Regarder la page si tu peux.** Si un navigateur est disponible, `#step=N&instant=1` à la fin de l'URL affiche
   l'état final de l'étape N sans animation : c'est l'idéal pour une capture. Vérifie que rien ne se chevauche et que
   les paquets partent bien.
5. **Rendre le fichier HTML.** Il s'ouvre en double-cliquant, se joint à un message ou se publie tel quel.

## Format minimal

```json
{
  "title": "Connexion avec OAuth 2.0",
  "subtitle": "facultatif",
  "lang": "fr",
  "nodes": [
    { "id": "user", "label": "Utilisateur", "kind": "person", "icon": "user" },
    { "id": "app", "label": "Application web", "kind": "client", "color": "blue",
      "detail": "Texte affiché au clic sur le bloc." },
    { "id": "auth", "label": "Serveur d'autorisation", "kind": "service", "color": "violet", "sub": "OAuth 2.0" }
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
      "flows": [ { "from": "app", "to": "auth", "label": "code_challenge" } ] },
    { "title": "Vue d'ensemble", "text": "- point 1\n- point 2", "show": "all" }
  ]
}
```

Les essentiels :

- **Id d'un lien** : `from->to` (par exemple `user->app`), sauf si tu lui donnes un `id`. On le cite dans `show`
  comme un bloc. Un lien n'apparaît que si ses deux blocs sont visibles.
- **Ce qui est visible s'accumule** d'une étape à l'autre. `hide` retire un élément ; les liens d'un bloc caché
  reviennent avec lui. `"show": "all"` montre tout.
- **Surlignages et paquets ne valent que pour leur étape.** Ils s'effacent à l'étape suivante.
- **Un paquet va d'un bloc à un autre**, dans un sens ou dans l'autre le long d'un lien existant. Ses deux bouts doivent
  être visibles à cette étape. Les paquets d'une étape partent tous en même temps et tournent en boucle tant que
  l'étape est affichée. Pour un aller puis un retour sur le même lien, mets deux paquets en sens inverse : ils se
  croisent. Si l'ordre compte (une question, puis sa réponse), coupe en deux étapes.
- **`bidir: true`** met une flèche aux deux bouts d'un même lien, pour un échange qui va vraiment dans les deux sens.
  C'est toujours un seul lien : il ne crée pas de boucle.
- **`focus`** : liste d'ids à cadrer. La caméra zoome sur ces blocs et sur les liens entre eux, et le reste sort du
  cadre. Sans `focus`, la caméra montre tout ce qui est visible.
- **Le `text`** accepte `**gras**`, `` `code` ``, les listes en `- ` et les paragraphes séparés par une ligne vide.
- **`kind`** donne la forme du bloc : `client`, `service`, `block`, `store`, `queue`, `cache`, `agent`, `tool`,
  `person`, `document`, `gate`, `slab`.
- **`color`** : `orange`, `blue`, `green`, `violet`, `red`, `teal`, `yellow`, `slate`.
- **`icon`** : `--schema` donne la liste complète.

## Ce qui rend une explication claire

- **Révéler peu à peu.** La première étape montre 2 ou 3 blocs. Chaque étape suivante ajoute ce dont son texte parle,
  pas plus. Le lecteur suit mieux un schéma qui se construit sous ses yeux qu'un schéma complet d'entrée.
- **Une idée par étape.** Garde le texte sous 400 caractères environ : le panneau est étroit, et au-delà on ne lit plus,
  on survole. Vise 5 à 10 étapes. S'il en faut plus, le flux mérite sans doute deux pages.
- **Montrer le mouvement.** Les paquets sont ce qui distingue cette page d'un diagramme statique. À chaque échange
  important, fais circuler un paquet avec une étiquette courte (`code`, `token`, `SELECT…`). Surligne le bloc dont parle
  le texte.
- **Montrer un échec avec la couleur.** Un délai dépassé, un refus ou un nouvel essai se montrent par un paquet rouge
  (`"color": "red"`) à l'étiquette explicite (`timeout`, `401`, `2e essai`). Ce qui ne se voit pas, comme une durée ou
  un délai croissant, va dans le texte.
- **Écrire les blocs dans l'ordre du flux.** Le premier bloc de `nodes` est le point de départ. Le placement
  automatique (ELK) suit cet ordre : le schéma se lit alors de gauche à droite.
- **Pas de lien retour.** Pour une réponse qui revient, garde le seul lien aller et fais partir un paquet dans l'autre
  sens (`"from": "api", "to": "app"`). Un deuxième lien en sens inverse referme une boucle, emmêle le placement et
  double les traits. La CLI le signale.
- **Des étiquettes courtes.** Label de bloc : 28 caractères au plus. Étiquette de lien ou de paquet : 24 au plus,
  idéalement un ou deux mots. Le reste va dans `sub` (une ligne sous le label) ou dans `detail` (au clic).
- **Rester entre 4 et 12 blocs.** Au-delà, le texte du schéma devient petit. Pour zoomer sur une partie, utilise
  `focus` ; pour retirer ce qui ne sert plus, utilise `hide`.
- **Finir par une vue d'ensemble.** Une dernière étape avec `"show": "all"` et les 2 ou 3 idées à retenir.

## Quand la CLI se plaint

| Message | Que faire |
|---|---|
| `… n'est pas visible à cette étape` | Ajoute l'élément à `show` dans cette étape ou une étape d'avant. |
| `le lien « a->b » ne peut pas apparaître` | Montre d'abord les deux blocs, dans la même étape ou avant. |
| `lien retour … qui referme une boucle` | Supprime ce lien et remplace-le par un paquet en sens inverse. |
| `les blocs « x » et « y » se touchent` | Raccourcis les labels, ou place les blocs à la main avec `"at": [colonne, rangée]`. |
| `le lien … fait un détour` | Rapproche les deux blocs avec `at`, ou retire le lien qui gêne. |
| `étiquettes de liens masquées faute de place` | Raccourcis-les ou retire-les : l'étiquette du paquet porte souvent la même information. Sinon, écarte les blocs avec `at`. |
| `aucun lien entre a et b` | Le paquet ira en ligne droite. Ajoute le lien s'il a un sens, sinon c'est sans gravité. |

Le placement à la main est un dernier recours. `at` fixe un bloc sur la grille au sol, en `[colonne, rangée]` entiers.
Les autres blocs se placent autour. Un bloc occupe 2 × 2 cases. Entre deux blocs reliés, laisse 2 à 4 cases libres,
davantage si le lien porte une étiquette.

## Autres commandes

- `--check` : contrôle seulement, n'écrit rien.
- `--example` : affiche la spec d'exemple complète.
- `--schema` : affiche les kinds, colors et icons permis.
- `-` à la place du fichier : lit la spec sur l'entrée standard. Sans `-o`, la page s'appelle `flow.html` et va dans le
  dossier courant : donne toujours `-o`.

La page expose `window.flowExplainer` (`goTo(n, instant)`, `step`, `busy`, `steps`), pratique pour piloter une capture.
Le détail de chaque champ et des actions avancées est dans [reference.md](reference.md).
