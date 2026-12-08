# Référence du format flow-explainer

Ce fichier est à lire quand [SKILL.md](SKILL.md) ne suffit pas : champ rare, action avancée, comportement exact du
lecteur.

## Spec (racine)

| Champ | Type | Défaut | Rôle |
|---|---|---|---|
| `title` | texte, **requis** | — | Titre de la page et de l'onglet. |
| `subtitle` | texte | — | Ligne sous le titre. |
| `lang` | `fr`, `en`, … | `fr` | Langue de la page. Avec `en`, l'interface est en anglais. |
| `direction` | `LR` ou `TB` | `LR` | Sens du flux. En vue isométrique, `LR` le fait descendre vers la droite et `TB` vers la gauche. `LR` convient presque toujours. |
| `spread` | `labels` ou `nodes` | `labels` | `labels` écarte les blocs pour loger les étiquettes de liens. `nodes` serre les blocs ; les étiquettes sans place sont alors masquées. |
| `nodes` | liste, **requise** | — | Les blocs, dans l'ordre du flux. |
| `edges` | liste | `[]` | Les liens. |
| `steps` | liste, **requise** | — | Les étapes, dans l'ordre de lecture. |

## Bloc (`nodes[]`)

| Champ | Type | Rôle |
|---|---|---|
| `id` | **requis** | Lettres, chiffres, `-`, `_`, `.` ; commence par une lettre ou un chiffre. Unique parmi blocs et liens. |
| `label` | **requis** | Nom affiché, 28 caractères au plus conseillés. |
| `kind` | voir plus bas | Forme du bloc ; `block` par défaut. |
| `color` | voir plus bas | Couleur. Sans couleur, chaque forme a sa couleur par défaut. |
| `icon` | voir plus bas | Petit pictogramme devant le label. |
| `sub` | texte | Seconde ligne sous le label (rôle, techno), 28 caractères au plus. |
| `detail` | texte | Affiché dans le panneau quand on clique le bloc. Peut être long. |
| `at` | `[colonne, rangée]` | Place forcée sur la grille au sol (entiers ≥ 0). Sans `at`, placement automatique. |

**Formes (`kind`) :**

| `kind` | Forme | Usage |
|---|---|---|
| `client` | portable | navigateur, appli, poste |
| `service` | prisme hexagonal | serveur, API, microservice |
| `block` | cube | composant générique |
| `store` | cylindre | base de données, stockage |
| `queue` | rangée de dalles | file de messages, bus |
| `cache` | dalle basse | cache, mémoire |
| `agent` | bloc avec halo | agent, modèle d'IA |
| `tool` | outil | outil, script, fonction |
| `person` | pastille au sol | utilisateur, acteur humain |
| `document` | feuille | fichier, document, journal |
| `gate` | barrière | pare-feu, garde-fou, validation |
| `slab` | socle plat | plateforme, zone, environnement |

**Couleurs (`color`) :** `orange`, `blue`, `green`, `violet`, `red`, `teal`, `yellow`, `slate`.

**Icônes (`icon`) :** `brain`, `chat`, `wrench`, `terminal`, `file`, `database`, `shield`, `check`, `chart`, `user`,
`loop`, `folder`, `globe`, `lock`, `clock`, `bolt`, `list`, `eye`, `flag`, `cpu`.

## Lien (`edges[]`)

| Champ | Type | Rôle |
|---|---|---|
| `from`, `to` | id de bloc, **requis** | Les deux bouts ; ils doivent être différents. |
| `id` | texte | Par défaut `from->to`. Obligatoire seulement pour deux liens entre les mêmes blocs, ce qui est déconseillé. |
| `label` | texte | Étiquette posée sur le lien, 24 caractères au plus conseillés. |
| `bidir` | booléen | Flèche aux deux bouts, pour un échange qui va dans les deux sens. Reste un seul lien, donc pas de boucle. |

Les liens sont tracés à angle droit sur la grille, en évitant les blocs.

## Étape (`steps[]`)

Les champs sont appliqués dans cet ordre :

1. Les surlignages et les paquets de l'étape d'avant sont effacés. Ce qui est visible reste visible.
2. `hide` retire des blocs ou des liens. Les liens d'un bloc retiré sont mis de côté et reviennent tout seuls quand le
   bloc réapparaît.
3. `show` fait apparaître des blocs et des liens, un par un, dans l'ordre de la liste. `"show": "all"` fait tout
   apparaître.
4. La caméra cadre les ids de `focus`, plus les liens visibles entre ces blocs. Elle zoome jusqu'à ×2,4, et le reste
   sort du cadre. Sans `focus`, ou avec `"all"`, elle montre tout ce qui est visible.
5. `highlight` surligne des blocs ou des liens. Ils doivent être visibles.
6. `flows` lance les paquets, tous en même temps. Ils ne retardent pas l'étape.
7. `actions` joue des actions brutes du moteur (voir plus bas).

| Champ | Type | Rôle |
|---|---|---|
| `title` | **requis** | Titre de l'étape, 80 caractères au plus conseillés. |
| `text` | texte | Texte du panneau, 700 caractères au plus (400 conseillés). Il accepte `**gras**`, `` `code` ``, les listes en `- `, les paragraphes séparés par une ligne vide et les retours à la ligne simples. |
| `show` | liste d'ids ou `"all"` | Ce qui apparaît. |
| `hide` | liste d'ids | Ce qui disparaît. |
| `focus` | liste d'ids ou `"all"` | Cadrage. |
| `highlight` | liste d'ids | Surlignage pour cette étape. |
| `flows` | liste de paquets | Voir le tableau suivant. |
| `duration` | secondes | Durée de l'étape en lecture automatique. Par défaut, 4 à 20 s selon la longueur du texte. |
| `actions` | liste | Actions brutes, pour un usage avancé. |

**Paquet (`flows[]`) :**

| Champ | Rôle |
|---|---|
| `from`, `to` | Blocs de départ et d'arrivée, visibles à cette étape. Le paquet suit le lien qui les relie, dans un sens ou dans l'autre. Sans lien, il va en ligne droite. |
| `label` | Étiquette qui voyage avec le paquet, 24 caractères au plus. |
| `color` | Couleur du paquet. Par défaut, celle du bloc de départ. |
| `loop` | `true` par défaut : le paquet tourne en boucle pendant toute l'étape. `false` : un seul trajet. |

## Actions brutes (`actions[]`)

Elles sont rarement utiles. Chaque action est un objet `{ "type": … }` :

- `{ "type": "zoom", "level": 1.5 }` : zoom de 0,5 à 4 autour du cadrage actuel.
- `{ "type": "overview" }` : vue d'ensemble.
- `{ "type": "focus", "ids": ["a"], "padding": 20 }` : cadrage avec une marge choisie.
- `{ "type": "flow", "from": "a", "to": "b", "loop": false }` : paquet qui ne fait qu'un trajet.
- `show`, `hide`, `showAll`, `highlight` (avec `id`), `clearHighlights`, `stopFlows` : comme les champs de l'étape.

## Contrôles de la CLI

**Erreurs** (la page n'est pas écrite, code de sortie 1) :
- id manquant, invalide ou en double ;
- `kind`, `color` ou `icon` inconnu ;
- bout de lien qui n'est pas un bloc ;
- id inconnu dans une étape ;
- lien montré avant ses deux blocs ;
- `highlight` ou paquet sur un élément pas encore visible ;
- bloc impossible à placer.

**Avertissements de mise en page** (la page n'est pas écrite sans `--force`, code de sortie 3) :
- blocs qui se touchent ;
- étiquette de lien qui touche un bloc ;
- étiquettes masquées faute de place ;
- lien qui fait un grand détour.

**Autres avertissements** (la page est écrite, code de sortie 0) :
- label trop long ;
- deuxième lien entre les deux mêmes blocs ;
- lien retour qui referme une boucle ;
- paquet sans lien ;
- élément jamais montré ;
- étape où rien n'est visible.

Avec `--json`, la sortie a cette forme :

```json
{ "ok": true, "written": "/chemin/page.html",
  "errors":   [{ "level": "error",   "where": "steps[2] « Titre »", "message": "…" }],
  "warnings": [{ "level": "warning", "where": "layout",             "message": "…" }] }
```

- `ok` vaut `true` quand il n'y a ni erreur ni avertissement de mise en page bloquant (ou avec `--force`).
- `written` est `null` quand rien n'est écrit : en cas d'échec, ou avec `--check`.
- Les avertissements de mise en page sont ceux dont `where` vaut `"layout"`.
- Les codes de sortie suivent : 0 si `ok`, 1 en cas d'erreur, 3 en cas d'avertissement de mise en page sans
  `--force`. Il en va de même avec `--check`.

## Placement

La CLI place les blocs avec ELK (algorithme en couches qui limite les croisements) dans l'ordre d'écriture des blocs.
Le moteur isométrique en déduit une case pour chaque bloc, puis trace les liens. Le résultat est calculé une seule
fois et posé dans la page, qui affiche donc exactement ce que la CLI a contrôlé. `--no-elk` utilise à la place un
placement de secours plus simple, par couches.

## Lecteur (page produite)

- **Clavier** :
  - → ou Espace ou Page suivante : étape suivante ;
  - ← ou Page précédente : étape précédente ;
  - Début et Fin : première et dernière étape ;
  - R : rejouer l'étape ;
  - Échap : fermer le détail.
- **Adresse** : `#step=N` ouvre l'étape N ; `#step=N&instant=1` l'affiche déjà finie, sans animation (pratique pour une
  capture).
- **Navigation** : avancer d'une étape anime seulement cette étape. Reculer ou sauter reconstruit le schéma sans
  animation jusqu'à l'étape d'avant, puis anime l'étape visée. On obtient donc le même état final quel que soit le
  chemin.
- **Pilotage par script** : `window.flowExplainer.goTo(n, instant)` ; `step` donne l'étape courante (à partir de 1),
  `busy` vaut `true` pendant une animation, `steps` donne le nombre d'étapes.
- **Écran étroit** (moins de 860 px de large) : le panneau passe sous le schéma.
- **Fichier unique** : la page contient le lecteur, les styles, la spec et le placement. Elle ne charge rien sur le
  réseau.
