# Kortex

**Un cerveau virtuel à super conscient : un seul point d'entrée, plusieurs IA réceptrices spécialisées, un contexte universel trié automatiquement.**

Kortex répond au problème suivant : plutôt que de jongler entre plusieurs modèles de plusieurs fournisseurs, de gérer soi-même le contexte, le prompt engineering et les few-shots, on appelle **une seule fois** `kortex.penser(message)`. Le Super Conscient lit la demande, choisit les parties de la mémoire universelle, reformule la requête, route chaque zone corticale vers le modèle compétent, supervise chaque étape, et répond.

Le projet suit une boucle « produire → évaluer sévèrement → corriger le pire défaut → reproduire », mesurée par un juge LLM impitoyable et des métriques déterministes (`scripts/eval-auto.mjs` dans l'environnement de développement). Sur le scénario adversarial de vente de la Peugeot 301, la trajectoire est : baseline 5,9 → 7,9 → 8,0 → 8,5/10 (rapport complet dans `examples/` et `download/`).

Le projet embarque deux rôles complets et testables, construits sur le même moteur :

- **Junior, vendeur de téléphones dans les rues de Douala** (`vendeur-douala`) ;
- **Patrick, propriétaire d'un parc auto à Douala** (`vendeur-auto-douala`), qui vend ses véhicules d'occasion — voir la discussion complète de vente d'une Peugeot 301 dans [`examples/transcription-vente-peugeot-douala.md`](examples/transcription-vente-peugeot-douala.md) puis la version itérée [`examples/transcription-vente-peugeot-douala-v2.md`](examples/transcription-vente-peugeot-douala-v2.md) : découverte, objection sur les papiers, négociation jusqu'au plancher, essai avec le mécanicien de l'acheteur, reçu de vente et transfert de la carte grise.

---

## 1. Architecture

```
                          ┌─────────────────────────────────────────────┐
  Client                  │              SUPER CONSCIENT                │
  message ──────────────► │  1. LECTURE (intake) : intention, langue,   │
   (un seul appel)         │     urgence, complexité, domaines mémoire   │
                          │  2. TRI du CONTEXTE UNIVERSEL sous budget   │
   mémoire universelle    │  3. PROMPT ENGINEERING : le « bref »       │
   ┌───────────────────┐  │  4. ROUTAGE par compétences                 │
   │ produits          │  │  5. SUPERVISION à chaque étape              │
   │ negociation       │  └───────┬──────────┬──────────────┬──────────┘
   │ marche-douala     │          │          │              │
   │ vente-comportement│   ZONE 1 │   ZONE 2 │       ZONE 3  │   IA réceptrices
   │ parler-douala     │ Compréhension │ Stratégie/Négociation │ Expression
   └───────────────────┘  (contexte isolé)  (contexte isolé)   (contexte isolé)
                                │              │              │
                          fiche de          plan de           réplique
                          compréhension ────► décision ───────► finale
```

- **Super Conscient** (`src/consciousness/`) : `intake.js` lit la requête (premier appel modèle, rapide, orienté classification) ; `prompt-engineer.js` applique mécaniquement les bonnes pratiques — rôle, mission, méthode de raisonnement, contrat de sortie JSON, few-shots, savoir, garde-fous, blocs de mémoire délimités.
- **Mémoire universelle** (`src/memory/universal-memory.js`) : un corpus total potentiellement énorme, découpé en **domaines** et **sections** (markdown à front matter, découpe par titres). La sélection (`select`) classe les sections par pertinence (titre/mots-clés/contenu, rareté des termes, priorité) et n'embarque que ce qui tient dans le **budget de tokens** — la complexité perçue de la requête agrandit le budget (2 500 à 5 000 tokens par zone). Testé sur un corpus factice de **1,6 million de tokens**.
- **Zones corticales** (`src/cortex/`) : chaque zone est une IA réceptrice avec **son** prompt système, **ses** few-shots, **son** savoir et **sa** part de mémoire. Les zones ne partagent que des **artefacts de sortie** (paquets nerveux) : la zone 2 reçoit la fiche de la zone 1, pas sa conversation ; la zone 3 reçoit le plan et les éléments de langue, plus *ses propres dernières répliques* (sa voix à lui) pour ne pas se répéter. Les tests vérifient qu'aucun contexte ne fuit d'une zone à l'autre.
- **Pipeline + superviseur** (`pipeline.js`, `supervisor.js`, `guards.js`) : chaque sortie est vérifiée (contrat JSON, gardes déterministes : prix plancher, montants hors catalogue, tournures d'IA, longueur, répétition…) ; en cas de rejet, la zone **corrige dans son propre contexte** (jusqu'à 2 reprises). Une **critique par modèle** tiers (`kortex-critique`) est activable (`--critic`).
- **Routage** (`src/llm/registry.js`) : registre de modèles avec compétences déclarées, qualité/rapidité/coût ; le routeur oriente chaque zone vers le modèle dont les compétences recouvrent sa tâche. Les fournisseurs sont abstraits (`gateway.js`) : adaptateur `z-ai-web-dev-sdk` et adaptateur générique compatible OpenAI (pour rattacher d'autres prestataires via `KORTEX_OPENAI_PROVIDERS`, clé API dans l'environnement, jamais dans la config).
- **Rôles** (`src/roles/`) : un rôle = un dossier. `role.json` décrit les zones, les entrées autorisées, les gardes, les domaines de mémoire ; `zones/n/system.md` le prompt de zone ; `zones/n/fewshots.json` les exemples ; `zones/n/skills/` le savoir ; `zones/n/schema.json` le contrat de sortie ; `memoire/` la mémoire universelle du rôle ; `donnees/catalogue.json` la donnée structurée (une seule source de vérité : les prix alimentent à la fois la mémoire et les gardes).

## 2. Le rôle « vendeur-douala »

Junior vend des téléphones et accessoires dans une rue de Douala. Trois zones, trois raisonnements distincts :

| Zone | Aire | Reçoit | Produit |
|---|---|---|---|
| 1. Compréhension | intention · situation · profil | bref + conversation + fiche client | fiche de compréhension (intention réelle, étape de vente, profil, budget, signaux appuyés d'extraits, objection) |
| 2. Stratégie | prochain pas · information · confirmation · négociation | bref + **fiche** (rien d'autre) | plan (questionner / confirmer / rassurer / argumenter / négocier / conclure, prix et plancher, échange, arguments pour CE client, instruction d'expression) |
| 3. Expression | langage · registre camerounais | bref + fiche + **plan** + ses dernières répliques | la réplique finale, en français du Cameroun, camfranglais ou pidgin selon le client |

Le savoir des zones synthétise des idées publiques bien connues de livres réels (Rackham *SPIN Selling* ; Voss *Never Split the Difference* ; Fisher et Ury *Getting to Yes* ; Cialdini *Influence* ; Carnegie) et un contexte Douala (quartiers, marchandage, mobile money, pidgin/camfranglais). Les prix, planchers, stocks et garanties du catalogue sont **des données d'exemple** à remplacer dans `src/roles/vendeur-douala/donnees/catalogue.json`.

## 3. Démarrer

```bash
# aucune installation nécessaire en environnement z.ai (SDK global)
node bin/kortex chat --role vendeur-douala --trace      # discuter, trace visible
node bin/kortex chat --role vendeur-douala --critic     # + critique par modèle à chaque zone
node bin/kortex demo                                     # les 4 scénarios scriptés
node bin/kortex info                                     # anatomie du cerveau chargé
npm test                                                 # 21 tests sans réseau
```

En dehors de l'environnement z.ai : `npm install`, puis définir `KORTEX_MODELS_FILE` (registre réel multi-fournisseurs, voir `config/models.example.json`) et `KORTEX_OPENAI_PROVIDERS` (voir `config/providers.example.json`), les clés API restant dans les variables d'environnement.

Commandes du chat : `/trace`, `/detail`, `/reset`, `/memoire`, `/quit`. Sessions persistantes : `--session nom` (fiche client + conversation rechargées).

## 4. Exemple de trace (résumée)

```
Client — « Le chargeur rapide là, c'est 6 000 F ? Sur internet j'ai vu le même à 3 500 F. »
  [lecture: français · 30 %]  domaines rappelés : vente-comportement, produits
  zone 1 (kortex-comprendeur) : objection = comparaison internet, étape = découverte
  zone 2 (kortex-stratege)    : prochain pas = rassurer (garantie, disponibilité immédiate)
  zone 3 (kortex-orateur)     : « Hélas mon ami, je vois que tu compares avec internet.
                                 Mais ici, le chargeur est neuf avec garantie d'une semaine,
                                 le câble USB-C est inclus, et tu repars tout de suite. »
Client — « Donc tu ne peux rien faire sur le prix ? »
  zone 2 : négocier — 5 500 F si paiement comptant, ou film protecteur offert (plancher 4 500 F)
  zone 3 : « On peut faire 5 500 F si tu payes comptant aujourd'hui, ou je t'offre un film
             protecteur pour ton téléphone. Tu prends ou on laisse comme ça ? »
```

Le superviseur a rejeté en cours de route : un prix sous plancher, des prix écrits `0` au lieu de `null`, une réplique répétitive, des montants hors catalogue — chaque rejet a déclenché une correction dans la zone fautive.

## 5. Limites connues (honnêtes)

- **Un seul moteur réel ici.** Dans l'environnement z.ai, tous les profils logiques du registre aboutissent au même modèle hébergé (`glm-4-plus` via le SDK) : le routage, les fournisseurs et les profils sont réels et testés, mais la diversité de modèles ne se matérialise qu'en raccordant d'autres fournisseurs via `config/models.example.json`.
- **Latence.** Un tour = 1 lecture + 3 zones (+ reprises) ≈ 15–25 s avec le moteur ci-dessus. La file sérialisée et la fenêtre glissante (14 appels/min) limitent les 429 du fournisseur, au prix de l'attente.
- **Détails inventés possibles.** Les gardes vérifient les prix et la répétition, mais pas tous les faits : une durée (« je suis là depuis un an ») peut être inventée par la zone d'expression bien que le plan ne la contienne pas. La critique par modèle (`--critic`) réduit ce risque.
- **Données d'exemple.** Catalogue, prix, garanties : fictifs, à remplacer. Les repères sur Douala sont des généralités d'usage, pas des statistiques.
- **Registre des compétences** : la déclaration des forces de chaque modèle est déclarative ; sans fournisseurs multiples, elle n'est pas comparée sur pièces.

## 6. Étendre

Créer un rôle = copier `src/roles/vendeur-douala` ou `src/roles/vendeur-auto-douala`, éditer `role.json` (zones, entrées, gardes, domaines), les prompts, les few-shots, le savoir, la mémoire et le catalogue. `node bin/kortex info --role mon-role` valide le montage ; `npm test` couvre le moteur (mémoire, routage, gardes, isolation, limiteur) sans aucun appel réseau.
