# Store Runner

Application de tickets temps réel **plancher → backstore**, façon écran de cuisine (KDS), pour boutiques retail. Store Runner complète le passage en caisse sans remplacer le POS.

L'associé au plancher demande un article en **1 à 3 taps**, sans texte libre. Le runner en backstore traite la file sur mobile ou écran KDS : « J'ai l'item », « Je n'ai pas l'item », ou « Proposer une alternative » (autre taille ou couleur encore en stock).

## Garde-fou stock

Un ticket ne part que si la variante est demandable : `stock_quantity > 0` **et** `is_available = true`. Sinon l'API répond `409 VARIANT_OUT_OF_STOCK`.

L'action « Je n'ai pas l'item » (`OUT_OF_STOCK`) passe **dans la même transaction** la variante à `stock_quantity = 0` et `is_available = false`, ce qui bloque les demandes suivantes.

## Architecture monorepo

```
store-runner/
├── backend/          Java 21 · Spring Boot · WebSockets STOMP · MySQL 8
├── frontend/         Next.js App Router · TypeScript · Tailwind · PWA
├── docs/
│   ├── schema.sql        Schéma MySQL idempotent
│   └── api-contract.md   Contrat REST /api/v1 + STOMP /ws
├── .github/workflows/ci.yml
└── README.md
```

| Dossier | Rôle |
| --- | --- |
| `backend/` | API REST, machine à états des tickets, garde-fou stock, topics STOMP |
| `frontend/` | Vue Associé (PWA mobile-first) et vue Runner (mobile + KDS) |
| [`docs/schema.sql`](docs/schema.sql) | Tables `stores`, `products`, `product_variants`, `tickets` + index KDS et alternatives |
| [`docs/api-contract.md`](docs/api-contract.md) | Endpoints, JSON, erreurs `{ code, message, timestamp }`, transitions, WebSocket |

Les dossiers `backend/` et `frontend/` seront ajoutés dans les tâches suivantes. La CI détecte `backend/pom.xml` et `frontend/package.json` : elle reste verte tant qu'ils sont absents, puis exécute les jobs dès qu'ils existent.

### Temps réel

- STOMP sur `/ws`
- File tickets : `/topic/stores/{storeId}/tickets`
- Stock : `/topic/stores/{storeId}/inventory`

### Vues

- **Associé (plancher)** : PWA 100 % mobile-first. Sélection produit → variante (taille, couleur). Envoi bloqué si la variante n'est pas en stock.
- **Runner (backstore)** : responsive mobile + KDS. Trois actions en 1 clic : `FOUND`, `OUT_OF_STOCK`, `ALTERNATIVE_PROPOSED`. L'associé accepte ou refuse une alternative en 1 clic.

## Workflow

**1 tâche = 1 branche = 1 Pull Request** vers `main`.

1. Partir de `main` à jour.
2. Créer une branche dédiée à la tâche.
3. Implémenter, avec revue via PR.
4. Merger uniquement après CI verte.

## TDD sur la logique critique

Les tests ciblent d'abord les règles qui cassent le plancher si elles dérivent :

- garde-fou stock à la création de ticket et à la proposition / acceptation d'alternative (`VARIANT_OUT_OF_STOCK`), avec `SELECT … FOR UPDATE`
- machine à états : transitions autorisées et interdites
- concurrence runners : mise à jour conditionnelle sur le statut lu, retry idempotent
- transaction atomique de `/out-of-stock` (ticket + variante à 0 / indisponible) ; tickets frères laissés ouverts
- appartenance de la variante au `storeId` du ticket
- allocation concurrente de `ticketNumber`
- sélection d'alternatives : même produit, variante distincte, stock disponible, tri naturel des tailles

Le Backend vise `mvn test`. Le Frontend vise `npm test`, `npm run lint`, `npm run typecheck` et `npm run build`.

## CI

Le workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) tourne sur chaque Pull Request et sur push `main` :

| Job | Quand il s'active | Commandes |
| --- | --- | --- |
| `backend-ci` | `backend/pom.xml` présent | Java 21 · `mvn test` |
| `frontend-ci` | `frontend/package.json` présent | Node 20 · `npm ci` · lint · typecheck · test · build |

## Démarrage (après ajout des apps)

```bash
# Schéma
mysql -u root -p < docs/schema.sql

# Backend
cd backend && mvn spring-boot:run

# Frontend
cd frontend && npm ci && npm run dev
```

Le contrat à respecter pour développer Backend et Frontend en parallèle est [`docs/api-contract.md`](docs/api-contract.md).

## Travail des agents

Les règles partagées, pstack et la carte de vérification sont listées dans [`AGENTS.md`](AGENTS.md).

- Principes : [`.cursor/skills/design-principles/SKILL.md`](.cursor/skills/design-principles/SKILL.md)
- Objectifs : [`.cursor/skills/project-goals/SKILL.md`](.cursor/skills/project-goals/SKILL.md)
- Recherche empirique : [`.cursor/skills/empirical-research/SKILL.md`](.cursor/skills/empirical-research/SKILL.md)
- Décisions : [`docs/decisions.md`](docs/decisions.md)
- Preuve QA : [`.cursor/skills/verify-store-runner/SKILL.md`](.cursor/skills/verify-store-runner/SKILL.md)

pstack est activé dans [`.cursor/settings.json`](.cursor/settings.json). Arpan lance `/setup-pstack` pour choisir modèles et budget.
