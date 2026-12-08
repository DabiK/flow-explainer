// Contrat partagé du POC « Professeur IA ». Source de vérité : ne modifier qu'avec l'accord de l'orchestrateur.
// Voir docs/ARCHITECTURE.md pour le rôle de chaque type.

// ───────────────────────── Tableau (style Excalidraw) ─────────────────────────

export type Tone = 'default' | 'accent' | 'warn' | 'ok' | 'muted'

/** Nœud d'un schéma, dessiné par la CLI Excalidraw. `id` devient l'id de l'élément Excalidraw. */
export interface GraphNode {
  id: string // kebab-case, unique dans la leçon
  label: string // français, ≤ 40 caractères
  shape?: 'rectangle' | 'ellipse' | 'diamond' | 'database'
  tone?: Tone
  detail: string // explication affichée/dite quand on clique (1 à 3 phrases)
  // ── Rendu isométrique des slides (spike du 5 déc.) ; ignorés par le tableau Excalidraw ──
  // Une scène dont au moins un nœud a un `kind` reçoit une version isométrique (npm run slides:build).
  kind?: IsoKind // volume 2,5D ; défaut 'block'
  sub?: string // sous-titre court sur le volume (≤ 28 caractères)
  color?: IsoColor // teinte du volume ; défaut selon kind
  icon?: IsoIcon // pictogramme sur la face du dessus
  iso?: { col: number; row: number } // place forcée sur la grille isométrique (sinon : déduite de la mise en page ELK)
}

export interface GraphEdge {
  id: string // unique dans la leçon
  from: string
  to: string
  label?: string
  dashed?: boolean
  detail?: string
  bidir?: boolean // rendu isométrique : flèche aux deux bouts (ignoré par le tableau Excalidraw)
}

export interface GraphSpec {
  direction?: 'LR' | 'TB'
  nodes: GraphNode[]
  edges: GraphEdge[]
}

/** Élément Excalidraw (sous-ensemble utilisé par le rendu). Les champs inconnus sont conservés. */
export interface ExcalidrawElement {
  id: string
  type: 'rectangle' | 'ellipse' | 'diamond' | 'arrow' | 'line' | 'text' | string
  x: number
  y: number
  width: number
  height: number
  angle?: number
  strokeColor?: string
  backgroundColor?: string
  fillStyle?: 'solid' | 'hachure' | 'cross-hatch' | string
  strokeWidth?: number
  strokeStyle?: 'solid' | 'dashed' | 'dotted' | string
  roughness?: number
  opacity?: number
  seed?: number
  points?: [number, number][]
  text?: string
  fontSize?: number
  fontFamily?: number
  textAlign?: string
  verticalAlign?: string
  containerId?: string | null
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
  startArrowhead?: string | null
  endArrowhead?: string | null
  boundElements?: { id: string; type: string }[] | null
  /** Ajouté par le wrapper : id de l'item (nœud ou arête) auquel l'élément appartient. */
  customData?: { owner?: string; [k: string]: unknown }
  [k: string]: unknown
}

export interface ExcalidrawScene {
  type: 'excalidraw'
  version: number
  source: string
  elements: ExcalidrawElement[]
  appState?: Record<string, unknown>
  files?: Record<string, unknown>
}

/** Scène préparée de la leçon. `scene` est généré par `npm run board:build` depuis `graph`. */
export interface SceneDef {
  id: string
  title: string
  graph: GraphSpec
  file: string // chemin relatif : content/scenes/<id>.excalidraw
}

/** Schéma généré à la volée par l'outil draw_diagram du cerveau. */
export interface AdhocScene {
  id: string
  title: string
  graph: GraphSpec
  scene: ExcalidrawScene
}

/** Item du tableau = id d'un nœud ou d'une arête (ses éléments Excalidraw ont customData.owner = id). */
export type BoardAction =
  | { type: 'scene'; sceneId: string } // change de scène : tableau vide, rien de visible
  | { type: 'show'; ids: string[] } // révèle des items, dans l'ordre, avec animation de tracé
  | { type: 'hide'; ids: string[] }
  | { type: 'showAll' }
  | { type: 'highlight'; id: string; style?: 'circle' | 'underline' | 'glow' }
  | { type: 'clearHighlights' }
  | { type: 'example'; exampleId: string } // panneau latéral
  | { type: 'note'; text: string } // post-it dans le panneau latéral
  | { type: 'adhoc'; diagram: AdhocScene } // affiche un schéma généré (remplace la scène tant qu'on n'en change pas) ;
  //   si des items du nouveau schéma portent les ids d'items déjà visibles, ils apparaissent sans animation (retouche)
  | { type: 'clear'; side?: boolean } // tableau vide : ni scène ni schéma généré, rien de visible, surlignages effacés (exemple et post-its gardés ; side: true retire aussi l'exemple, pour une navigation ou une remise du tableau du cours qui rejoue la leçon)
  // Caméra (transition ~600 ms, pausable comme le tracé ; `scene` et `adhoc` remettent la vue d'ensemble)
  | { type: 'focus'; ids: string[]; padding?: number; force?: boolean } // cadre la boîte englobant ces items (padding en unités de scène, défaut 40) ; remet level à 1 ;
  //   force : reprend la vue même si l'apprenant vient de déplacer le tableau (« regardez ici »)
  | { type: 'zoom'; level: number } // zoom centré sur le cadre courant : 1 = le cadre, 2 = deux fois plus près (borné 0.5 à 4)
  | { type: 'overview' } // vue d'ensemble de la scène ; ids = null, level = 1
  // Schéma isométrique des slides seulement (le tableau Excalidraw les ignore sans bruit)
  | { type: 'flow'; from: string; to: string; color?: IsoColor; label?: string; loop?: boolean } // paquet animé de `from` vers `to`
  //   (ids de nœuds ; le long du lien qui les relie s'il existe, sinon en ligne droite au sol) ; loop : en boucle jusqu'au
  //   prochain `scene`, `clear` ou `stopFlows`. En rejeu instantané : les paquets sans loop sont sautés, les boucles gardées.
  | { type: 'stopFlows' }

export interface BoardCamera {
  ids: string[] | null // items cadrés ; null = vue d'ensemble
  level: number // zoom appliqué au cadre courant (1 = le cadre tel quel)
}

export interface BoardState {
  sceneId: string | null
  adhocId: string | null
  visible: string[] // items visibles
  highlighted: string[]
  exampleId: string | null
  notes: string[]
  camera: BoardCamera
  /** Vue libre de l'apprenant (il a déplacé ou zoomé le tableau) : items qu'il voit ; null ou absent : il suit la
   *  caméra du prof. Posé par le rendu (app/composables/board/useCamera.ts). */
  learnerView?: { ids: string[] } | null
}

// ───────────────────────── Leçon ─────────────────────────

export interface Beat {
  id: string
  actions: BoardAction[] // appliquées au début du beat, en parallèle de la narration
  narration: string // ≤ 110 mots, lue telle quelle par la voix
  waitFor?: 'none' | 'learner'
}

export interface Question {
  id: string
  kind: 'mcq' | 'open'
  prompt: string
  choices?: { id: string; text: string }[]
  expected: string // id du bon choix (mcq) ou réponse modèle (open)
  rubric: string // critères de correction
  commonMistake?: string
}

export interface Example {
  id: string
  title: string
  body: string
  code?: string
  lang?: string
}

export interface Step {
  id: string
  title: string
  kind: 'intro' | 'explain' | 'check' | 'exercise' | 'recap'
  keyPoints: string[]
  beats: Beat[]
  questionId?: string // posée après le dernier beat de l'étape
  /** Slides écrites à la main (spike du 5 déc.) : elles couvrent tous les beats de l'étape, dans l'ordre.
   *  Absent : une slide est dérivée automatiquement (titre et points clés de l'étape) par npm run slides:build. */
  slides?: SlideDef[]
}

// ───────────────────────── Slides et schémas isométriques (spike du 5 déc.) ─────────────────────────
// Le parcours = les slides ; le tableau Excalidraw = surface de démonstration (ouverte par-dessus la slide).
// Une slide couvre une suite de beats consécutifs d'une étape : la position dans les slides se DÉDUIT du curseur
// (stepIndex, beatIndex). Le schéma isométrique d'une slide suit les actions des beats (mêmes ids que le tableau).

/** Volume 2,5D d'un nœud. */
export type IsoKind =
  | 'client' // poste, laptop
  | 'service' // prisme hexagonal
  | 'block' // bloc cubique (défaut)
  | 'store' // base de données (cylindre)
  | 'queue' // file : rangée de petites dalles
  | 'cache' // dalle basse
  | 'agent' // agent, modèle : bloc avec halo
  | 'tool' // outil
  | 'person' // utilisateur : pastille posée au sol
  | 'document' // document : feuille en relief
  | 'gate' // garde-fou, barrière
  | 'slab' // socle, plateforme, zone

export type IsoColor = 'orange' | 'blue' | 'green' | 'violet' | 'red' | 'teal' | 'yellow' | 'slate'

/** Pictogrammes dessinés par le rendu (tracés maison, aucune bibliothèque d'icônes). */
export type IsoIcon =
  | 'brain' | 'chat' | 'wrench' | 'terminal' | 'file' | 'database' | 'shield' | 'check' | 'chart' | 'user'
  | 'loop' | 'folder' | 'globe' | 'lock' | 'clock' | 'bolt' | 'list' | 'eye' | 'flag' | 'cpu'

/** Graphe d'un schéma isométrique : un GraphSpec dont les nœuds portent kind / sub / color / icon. API du cerveau. */
export type IsoGraph = GraphSpec

/** Nœud placé sur la grille au sol. col : axe qui descend vers la droite ; row : axe qui descend vers la gauche. */
export interface IsoNodePlaced extends GraphNode {
  kind: IsoKind
  color: IsoColor
  col: number // case du coin arrière (la plus petite col / row couverte)
  row: number
  w: number // emprise en cases (col)
  d: number // emprise en cases (row)
  h: number // hauteur du volume, en unités de case
}

export interface IsoLinkPlaced extends GraphEdge {
  path: [number, number][] // points au sol (col, row), du bord du nœud `from` au bord du nœud `to`
}

/** Schéma isométrique mis en page (généré par npm run slides:build ; id = id de la scène du cours). */
export interface IsoScene {
  id: string
  title: string
  nodes: IsoNodePlaced[]
  links: IsoLinkPlaced[]
  cols: number // taille de la grille
  rows: number
  /** Placement par étape du cours (id de l'étape) : seulement les nœuds et liens que l'étape montre, resserrés pour
   *  l'emplacement de la séance. Absent pour une étape : placement complet ci-dessus. */
  steps?: Record<string, IsoStepLayout>
}

/** Placement d'une scène isométrique pour une étape (même ids que la scène, sous-ensemble). */
export interface IsoStepLayout {
  nodes: IsoNodePlaced[]
  links: IsoLinkPlaced[]
  cols: number
  rows: number
}

export interface SlideBullet {
  text: string // ≤ 90 caractères
  at?: string // id du beat (de la slide) à partir duquel la puce est visible ; défaut : premier beat de la slide
}

/** Carte « chiffre clé » au-dessus du schéma (façon HUD). */
export interface SlideFact {
  label: string // ex. « Agent seul »
  value: string // ex. « 20 min · 9 $ »
  tone?: Tone
  at?: string // id du beat à partir duquel la carte est visible ; défaut : premier beat de la slide
}

/** Slide écrite à la main dans Step.slides. */
export interface SlideDef {
  id: string // unique dans la leçon
  title: string
  kicker?: string // surtitre court
  beats: string[] // ids de beats consécutifs de l'étape
  bullets: SlideBullet[] // 2 ou 3
  facts?: SlideFact[] // 0 à 3
  legend?: { color: IsoColor; label: string }[] // couleurs des paquets
}

/** Slide compilée (deck généré). Indices de beats relatifs à l'étape. */
export interface Slide {
  id: string
  title: string
  kicker?: string
  stepId: string
  stepIndex: number
  beatStart: number // premier beat couvert (inclus)
  beatEnd: number // dernier beat couvert (inclus)
  bullets: { text: string; beatIndex: number }[] // beatIndex : beat (dans l'étape) qui révèle la puce
  facts: { label: string; value: string; tone?: Tone; beatIndex: number }[]
  legend: { color: IsoColor; label: string }[]
  sceneId: string | null // scène du cours au début de la slide (version iso si bundle.iso[sceneId] existe)
  auto: boolean // dérivée automatiquement de l'étape (titre, points clés)
}

export interface SlideDeck {
  lessonId: string
  slides: Slide[] // dans l'ordre du cours ; couvrent tous les beats
}

/** Fichier généré content/slides/<lessonId>.json (npm run slides:build). */
export interface SlideBuild {
  deck: SlideDeck
  iso: Record<string, IsoScene> // par id de scène
}

/** Position dans les slides, déduite du curseur. */
export interface SlidePosition {
  slide: Slide
  index: number // dans deck.slides
  revealed: number // puces visibles
}

/** État du schéma isométrique (fourni par useIsoStage). */
export interface IsoStageState {
  sceneId: string | null // scène iso affichée ; null : aucune (ou scène du cours sans version iso → la slide montre le tableau)
  visible: string[]
  highlighted: string[]
  camera: BoardCamera
  flows: { key: string; from: string; to: string; color: IsoColor; label?: string; loop: boolean }[] // paquets en vol ou en boucle
}

/** Contrôleur du schéma isométrique (useIsoStage), même vocabulaire que BoardController. */
export interface IsoController {
  readonly state: IsoStageState // réactif
  readonly isPaused: boolean
  /** Schémas iso du bundle (bundle.iso) ; remet l'état à zéro. */
  load(iso: Record<string, IsoScene>): void
  /** scene, show, hide, showAll, highlight, clearHighlights, focus, zoom, overview, clear (avec side: true seulement :
   *  vide tout), flow, stopFlows ; les autres actions sont ignorées sans bruit. `scene` d'une scène sans version iso →
   *  sceneId null. Ids inconnus de la scène iso : ignorés. instant : sans animation (rejeu). */
  apply(actions: BoardAction[], opts?: { instant?: boolean }): Promise<void>
  pause(): void
  resume(): void
  cancelPending(): void
  item(itemId: string): { label: string; detail?: string } | null
  onElementClick(handler: (itemId: string) => void): () => void
  /** Rejoue l'apparition des items visibles de la scène courante (bouton « Rejouer »). */
  replay(): void
  /** Étape du cours en cours (id) : choisit le placement IsoScene.steps[stepId] ; null ou étape sans variante :
   *  placement complet. Indépendant de load / apply (appelable avant ou après). */
  setStep?(stepId: string | null): void
  /** Ramène la vue de l'apprenant (schéma déplacé ou zoomé, <IsoStage pannable>) au cadrage du prof, animé.
   *  Absent : pas de vue libre. Comme BoardController.followAgent. */
  followAgent?(): void
}

export interface Lesson {
  id: string
  title: string
  objective: string
  durationMin: number
  audience: string
  sources: { title: string; url: string; date?: string }[]
  scenes: SceneDef[]
  examples: Example[]
  questions: Question[]
  steps: Step[]
  faq: { q: string; a: string }[]
  /** Couleur propre au cours : image fil rouge et tics, ajoutés au personnage commun (voix et cerveau). Absent : aucune. */
  persona?: { image?: string; tics?: string[] }
}

// ───────────────────────── Déroulé (côté navigateur) ─────────────────────────

export type RunnerPhase =
  | 'idle'
  | 'connecting'
  | 'presenting' // le prof lit un beat
  | 'waiting_learner' // question posée, on attend l'apprenant
  | 'interrupted' // l'apprenant parle pendant un beat
  | 'discussing' // discussion ouverte après une interruption : plusieurs échanges possibles avant le retour au cours
  | 'thinking' // appel au cerveau en cours
  | 'answering' // le prof dit la réponse du cerveau
  | 'finished'
  | 'error'

export interface LessonCursor {
  stepIndex: number
  beatIndex: number
  beatDelivered: boolean // false si le beat a été coupé
}

// ───────────────────────── Primitives d'agilité et d'écran (spike du 4 déc. au soir) ─────────────────────────

/** Rythme du cours. fast : passages condensés à l'essentiel (exemples et anecdotes sautés) ; slow : plus détaillé. */
export type Pace = 'normal' | 'fast' | 'slow'

/** Carte affichée par-dessus le tableau, à la demande du cerveau. */
export interface UiCard {
  id: string // généré par le serveur (« card-xxxx »)
  kind: 'callout' | 'definition' | 'quote' | 'code'
  /** callout et code : titre court ; definition : le terme défini ; quote : la source. */
  title?: string
  /** Contenu (code : le code lui-même). Court : ≤ 280 caractères, ≤ 12 lignes pour du code. */
  text: string
  lang?: string // code
  /** Sources web d'une carte de recherche (résultat différé, cerveau outillé phase 2) : http(s) seulement, vues par
   *  le cerveau pendant sa recherche (le serveur retire les autres). Affichées en liens sous la carte. */
  sources?: { url: string; title?: string }[]
}

/** Panneau récapitulatif / progression à la demande (calculé par le runner depuis la leçon, sans modèle). */
export interface RecapView {
  title: string // ex. « Où on en est »
  percent: number // 0 à 100
  steps: {
    id: string
    title: string
    status: 'done' | 'current' | 'todo'
    keyPoints: string[] // points clés des étapes 'done' et 'current' ; vide pour 'todo'
  }[]
}

// ───────────────────────── Cerveau (POST /api/brain) ─────────────────────────

export type BrainTool =
  | { tool: 'show_step'; stepId: string } // aller à une étape (beat 0) ; le serveur accepte un id ou un titre d'étape
  // Pilotage du cours (le serveur force resume = 'continue' quand l'une d'elles est présente, sauf 'hold')
  | { tool: 'restart_course' } // tableau vidé, retour au beat 0 de la première étape
  | { tool: 'next_step' } // saute la fin de l'étape courante
  | { tool: 'previous_step' } // revient au beat 0 de l'étape précédente (ou de l'étape courante si c'est la première)
  | { tool: 'set_pace'; pace: Pace } // vaut pour les passages suivants
  // Écran
  | { tool: 'show_recap' } // panneau RecapView (le runner le calcule)
  | { tool: 'show_card'; card: UiCard }
  | { tool: 'quiz'; question: Question } // QCM éclair généré : id « quiz-xxxx », kind 'mcq', corrigé localement par l'app
  // Tableau
  | { tool: 'clear_board' } // → action { type: 'clear' }
  | { tool: 'restore_board' } // le runner rejoue l'état du tableau de la leçon au curseur (instantané)
  | { tool: 'highlight_element'; elementId: string }
  | { tool: 'show_example'; exampleId: string }
  | { tool: 'ask_question'; questionId: string }
  | { tool: 'record_answer'; questionId: string; correct: boolean; feedback: string; difficulty?: string; score?: number } // score : note sur 10, question ouverte
  | { tool: 'add_note'; text: string }
  | { tool: 'focus_element'; elementId: string; force?: boolean } // → action { type: 'focus', ids: [elementId], force }
  | { tool: 'overview' } // → action { type: 'overview' }
  | { tool: 'show_diagram'; diagram: AdhocScene } // schéma dessiné ou retouché par le cerveau (compilé côté serveur en GraphSpec → scène)
  // Slides (spike du 5 déc.)
  | { tool: 'goto_slide'; slideId: string } // début d'une slide ; le serveur accepte un id ou un titre ; navigation (resume forcé comme show_step)
  | { tool: 'reveal_next' } // beat suivant (puce suivante ; après la dernière : slide suivante) ; navigation
  | { tool: 'open_board' } // ouvre le tableau blanc (démo) par-dessus la slide ; show_diagram l'ouvre aussi
  | { tool: 'close_board' } // referme le tableau blanc (le retour au cours le referme aussi)
  | { tool: 'send_packet'; from: string; to: string; color?: IsoColor; label?: string } // paquet animé sur le schéma de la slide

export interface TranscriptLine {
  who: 'learner' | 'prof'
  text: string
}

export interface BrainRequest {
  sessionId: string
  trigger: 'question' | 'answer' | 'click'
  learnerUtterance: string // vide pour un clic
  clickedElementId?: string
  recentTranscript: TranscriptLine[] // ~10 dernières lignes
  cursor: LessonCursor
  board: BoardState
  pendingQuestionId?: string
  /** Qui dit la réponse, donc la longueur de `say` :
   *  - voice : la voix GPT-Live répond elle-même ; say = note silencieuse pour elle (très courte, souvent vide) ;
   *  - delegated : la voix a passé la main et attend ; say lui est rendu (commentary) et elle le dit ;
   *  - text : pas de modèle vocal ; say est affiché / lu tel quel.
   *  Absent (ancien client) : 'voice' si voiceReply est présent, sinon 'text'. */
  mode?: 'voice' | 'delegated' | 'text'
  /** Rythme courant du cours. */
  pace?: Pace
  /** Mode voix d'abord : ce que la voix a déjà répondu à l'apprenant. Le cerveau complète ou corrige sans répéter ;
   *  `say` peut alors être vide. Absent en mode texte ou quand la voix a passé la main (délégation). */
  voiceReply?: string
  /** Slide affichée (absent : étape sans slide, ou ancien client). */
  slide?: { slideId: string; revealed: number; boardOpen: boolean }
}

export interface BrainMeta {
  provider: string
  model: string
  latencyMs: number
  costUsd: number | null
  inputTokens?: number
  outputTokens?: number
  toolCalls?: number
}

export interface BrainResponse {
  say: string // français oral ; plafonds par mode : voice ≤ 15 mots, delegated ≤ 35, text ≤ 45
  actions: BrainTool[] // ids validés côté serveur ; les invalides sont retirés et journalisés
  /** continue : revenir au cours ; repeat_beat : reprendre le passage courant ; wait : attendre une réponse (question posée) ;
   *  discuss : rester dans la discussion (l'apprenant explore encore le sujet) ;
   *  hold : « stop, laisse-moi poser une question » — le cours attend, AUCUN retour automatique sur silence ;
   *  seul un « on continue » de l'apprenant (ou le bouton) le relance. */
  resume: 'continue' | 'repeat_beat' | 'wait' | 'discuss' | 'hold'
  meta: BrainMeta
  /** Recherche web longue (cerveau outillé, phase 2) : au premier appel d'un outil web (WebSearch, WebFetch), le
   *  serveur répond tout de suite et la recherche continue en arrière-plan. Réponse immédiate : say = phrase d'attente,
   *  actions vides, resume = 'continue' (le cours reprend ; la garde refuse le web quand une question attend sa
   *  réponse, donc jamais 'wait' ici). Le runner lit le résultat par GET /api/brain/deferred/<id>?sessionId=<séance>&wait=1
   *  (attente longue côté serveur, 20 s au plus par appel ; DeferredResult), en boucle jusqu'à status done ou failed,
   *  affiche la carte dès qu'elle arrive et dit la phrase à la prochaine pause. Jamais de navigation, jamais de
   *  record_answer. Réponse périmée (une saisie plus récente l'a remplacée avant son arrivée) : jetée comme les autres,
   *  sans lecture du résultat ni carte. */
  deferred?: BrainDeferred
}

export interface BrainDeferred {
  id: string // « def-xxxx », généré par le serveur
  kind: 'web'
  /** Ce qui est cherché, en clair (requête ou adresse), pour l'affichage « je cherche… ». */
  label?: string
}

/** Résultat d'une recherche différée (GET /api/brain/deferred/<id>?sessionId=<séance>[&wait=1] ; 404 si inconnu ou
 *  d'une autre séance). Gardé en mémoire 15 min. failed : délai dépassé (60 s) ou erreur (say = phrase d'excuse
 *  courte, pas de carte). Le magasin est une simple fonction du serveur (server/brain/deferred.ts), appelée par la
 *  route et par le banc d'éval (qui n'utilise pas HTTP). */
export interface DeferredResult {
  id: string
  status: 'pending' | 'done' | 'failed'
  /** Phrase à dire (voix) ou afficher (texte) à la prochaine pause, ≤ 35 mots ; vide possible. */
  say?: string
  /** Carte du résultat (kind callout le plus souvent), avec ses sources. */
  card?: UiCard
  /** Durée de la recherche (ms), une fois finie. */
  ms?: number
}

// ───────────────────────── Voix ─────────────────────────

export interface VoiceEvents {
  ready: Record<string, never>
  'learner:speech-start': Record<string, never>
  'learner:speech-end': Record<string, never>
  'prof:speech-start': Record<string, never>
  'prof:speech-end': Record<string, never>
  'learner:transcript': { text: string; final: boolean }
  'prof:transcript': { text: string }
  delegation: { id: string } // GPT-Live : session.delegation.created
  usage: { seconds: number; activeSeconds?: number; pausedSeconds?: number } // cumulatif : remplacer, ne pas additionner
  error: { code: string; message: string; fatal: boolean }
  closed: { reason: string; usageSeconds: number | null; confirmed: boolean }
}

export interface VoiceTransport {
  kind: 'gpt-live' | 'text'
  connect(opts: { sessionId: string; lessonId: string; voice?: string }): Promise<void>
  close(): Promise<{ usageSeconds: number | null; confirmed: boolean }>
  /** Dit un beat. style 'natural' (défaut) : avec ses mots, en gardant chaque fait et chiffre ; 'exact' : lecture mot pour mot.
   *  bridge : sujet de la discussion qui précède → courte transition naturelle avant le passage.
   *  reset : passage après un saut (la voix oublie ce qu'elle n'a pas dit ; GPT-Live : son coupé jusqu'au calme). */
  deliverBeat(text: string, opts?: { style?: 'natural' | 'exact'; bridge?: string; pace?: Pace; reset?: boolean }): void
  /** Consigne ponctuelle à la voix, qui y réagit à l'oral (GPT-Live : instructions.append). */
  instruct(text: string): void
  /** Réponse du cerveau. delegationId non nul → commentary.append ; nul → lecture exacte. */
  sayResult(text: string, delegationId: string | null): void
  /** Contexte silencieux pour la voix (thinking.append, ≤ 500 tokens). */
  pushContext(text: string): void
  /** Coupe la voix localement (audio distant muet) et envoie une consigne corrective. */
  stopSpeaking(): void
  resumeAudio(): void
  setMicMuted(muted: boolean): void
  on<E extends keyof VoiceEvents>(event: E, handler: (payload: VoiceEvents[E]) => void): () => void
}

// ───────────────────────── Persistance et mesures ─────────────────────────

export interface SessionRecord {
  id: string
  lessonId: string
  createdAt: string
  updatedAt: string
  endedAt: string | null
  status: 'active' | 'ended'
  stepIndex: number
  beatIndex: number
  voiceKind: 'gpt-live' | 'text'
  brainProvider: string
  liveUsageSeconds: number | null
}

export interface AnswerRecord {
  sessionId: string
  questionId: string
  answerText: string
  correct: boolean
  feedback: string
  score?: number // note sur 10 d'une question ouverte (record_answer)
  createdAt?: string
}

export interface DifficultyRecord {
  sessionId: string
  stepId: string
  elementId?: string
  text: string
  createdAt?: string
}

export interface MetricEvent {
  sessionId: string
  kind: 'latency' | 'cost' | 'error' | 'event'
  name: string // voir docs/ARCHITECTURE.md § Mesures
  valueMs?: number
  valueUsd?: number
  payload?: Record<string, unknown>
  at?: string
}

// ───────────────────────── Interfaces entre modules du navigateur ─────────────────────────

/** Réponse de GET /api/lesson : la leçon et ses scènes construites, indexées par SceneDef.id. */
export interface LessonBundle {
  lesson: Lesson
  scenes: Record<string, ExcalidrawScene>
  /** content/slides/<id>.json (npm run slides:build) ; absent ou null : pas de slides, ancien tableau seul. */
  deck?: SlideDeck | null
  iso?: Record<string, IsoScene>
}

/** Fourni par useBoard() (agent tableau), consommé par useLessonRunner() (agent voix). */
export interface BoardController {
  readonly state: BoardState // réactif
  readonly isPaused: boolean
  load(bundle: LessonBundle): void
  /** Met les actions en file ; la promesse se résout quand elles ont fini de s'animer (ou sont annulées).
   *  instant: true → applique sans animation (reprise après rechargement). */
  apply(actions: BoardAction[], opts?: { instant?: boolean }): Promise<void>
  pause(): void
  resume(): void
  cancelPending(): void
  /** Texte court : scène, items visibles « id — libellé », surlignés, exemple affiché, cadrage de la caméra. */
  describe(): string
  /** Libellé et détail d'un item de la scène ou du schéma généré courant ; null si inconnu. */
  item(itemId: string): { label: string; detail?: string } | null
  onElementClick(handler: (itemId: string) => void): () => void
  /** Ramène la vue de l'apprenant au cadrage du prof (changement d'étape). Absent : pas de vue libre. */
  followAgent?(): void
}

/** Surface du runner lue par l'écran de séance (Room.vue), en plus de l'existant (phase, cursor, transcript,
 *  pendingQuestion, lastBrain, lastAnswer, error, sessionId, bundle, currentStep, voiceKind, takenOver, start,
 *  stop, sendText, answerChoice, clickItem, pause, returnToCourse, resume, learnerTyping). Noms figés. */
export interface RunnerAgilitySurface {
  pace: { value: Pace } // Ref<Pace>
  setPace(pace: Pace): void // aussi depuis l'interface (bascule de rythme)
  cards: { value: UiCard[] } // Ref<UiCard[]> : la plus récente en dernier ; 3 au plus (les plus anciennes sortent)
  dismissCard(id: string): void
  recap: { value: RecapView | null } // Ref<RecapView | null> : panneau ouvert si non nul
  openRecap(): void // bouton « Où on en est » : calcule et ouvre le panneau, sans modèle
  closeRecap(): void
  holding: { value: boolean } // Ref<boolean> : le cours attend une question de l'apprenant (resume 'hold')
  restartCourse(): void // bouton « Recommencer » éventuel : même effet que restart_course
}
/** Surface « slides » du runner (spike du 5 déc.), lue par Room.vue. */
export interface RunnerSlideSurface {
  deck: { value: SlideDeck | null } // ComputedRef
  slide: { value: SlidePosition | null } // ComputedRef : null si pas de deck
  boardOpen: { value: boolean } // Ref : tableau blanc ouvert par-dessus la slide (démo)
  openBoard(): void
  closeBoard(): void
  gotoSlide(index: number): void // barre de slides, boutons : même chemin que goto_slide
  nextSlide(): void
  prevSlide(): void
}

// Un quiz éclair (BrainTool 'quiz') arrive dans `pendingQuestion` (id « quiz-… », kind 'mcq') : QuestionCard
// l'affiche comme les autres ; answerChoice le corrige localement (pas de POST /answers pour un id « quiz-… »).
