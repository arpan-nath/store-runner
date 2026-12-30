# Contrat d'API — Store Runner v1

Contrat partagé Backend / Frontend. Les noms de champs JSON sont en **camelCase** et correspondent 1:1 aux colonnes SQL (`docs/schema.sql`) :

| SQL | JSON |
| --- | --- |
| `store_id` | `storeId` |
| `ticket_number` | `ticketNumber` |
| `requested_variant_id` | `requestedVariantId` |
| `alternative_variant_id` | `alternativeVariantId` |
| `associate_name` | `associateName` |
| `zone_label` | `zoneLabel` |
| `runner_name` | `runnerName` |
| `created_at` | `createdAt` |
| `updated_at` | `updatedAt` |
| `resolved_at` | `resolvedAt` |
| `variant_sku` | `variantSku` |
| `stock_quantity` | `stockQuantity` |
| `is_available` | `isAvailable` |
| `location_code` | `locationCode` |
| `image_url` | `imageUrl` |
| `product_id` | `productId` |
| `subscriber_name` | `subscriberName` |
| `is_active` | `isActive` |
| `client_request_id` | `clientRequestId` (`null` si la demande n'en portait pas) |

`staff_members.pin_hash` n'est jamais exposé.

Horodatages : ISO-8601 UTC (`2026-12-26T02:20:00.000Z`).  
Les colonnes `DATETIME(3)` sont stockées en UTC. La session MySQL et l'application utilisent `time_zone = '+00:00'`.  
Base REST : `/api/v1`.  
WebSocket STOMP : `/ws`.

---

## 1. Format d'erreur standard

Toute erreur HTTP renvoie :

```json
{
  "code": "VARIANT_OUT_OF_STOCK",
  "message": "La variante 42 n'est pas en stock.",
  "timestamp": "2026-12-26T02:20:00.000Z"
}
```

| Champ | Type | Description |
| --- | --- | --- |
| `code` | string | Code machine stable (voir catalogue) |
| `message` | string | Message lisible (logs / debug ; l'UI Associé reste sans texte libre) |
| `timestamp` | string | Instant UTC de l'erreur |

### Catalogue des codes

| HTTP | `code` | Quand |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Corps ou query invalide (champ manquant, type incorrect, `stockQuantity < 0`) |
| 401 | `UNAUTHORIZED` | JWT absent, invalide, expiré ou révoqué (§8.2) |
| 401 | `INVALID_CREDENTIALS` | Connexion refusée : magasin inconnu, PIN erroné ou membre inactif (§4.19) |
| 403 | `FORBIDDEN` | Rôle insuffisant, ou ressource d'un autre magasin (§8.3, §8.4) |
| 404 | `STORE_NOT_FOUND` | `storeId` inconnu |
| 404 | `PRODUCT_NOT_FOUND` | `productId` inconnu, ou aucun produit pour le `code` recherché (§4.12) |
| 404 | `VARIANT_NOT_FOUND` | `variantId` inconnu |
| 404 | `TICKET_NOT_FOUND` | `ticketId` inconnu |
| 404 | `STAFF_NOT_FOUND` | `staffId` inconnu |
| 409 | `VARIANT_OUT_OF_STOCK` | Garde-fou stock : `stockQuantity <= 0` **ou** `isAvailable = false` |
| 409 | `INVALID_TICKET_TRANSITION` | Transition d'état interdite |
| 409 | `ALTERNATIVE_INVALID` | Alternative hors produit, identique à la variante demandée, ou magasin différent |
| 409 | `TICKET_ALREADY_RESOLVED` | Action sur un ticket terminal (`OUT_OF_STOCK`, `COMPLETED`, `CANCELLED`) |
| 409 | `TICKET_CONFLICT` | Annulation (`/cancel`) d'un ticket qui n'est plus `PENDING` |
| 409 | `TICKET_ALREADY_CLAIMED` | Annulation par `clientRequestId` d'un ticket qui n'est plus `PENDING` ni `CANCELLED` (§4.22) |
| 409 | `IDEMPOTENCY_KEY_REUSED` | `clientRequestId` déjà utilisé dans ce magasin pour une demande au contenu différent (§4.6) |
| 409 | `REQUEST_CANCELLED` | `POST /tickets` avec un `clientRequestId` annulé avant l'arrivée de la demande (§4.6, §4.22) |
| 409 | `STAFF_NAME_EXISTS` | Nom déjà pris dans le magasin (sans tenir compte de la casse) |
| 409 | `PIN_ALREADY_IN_USE` | PIN déjà utilisé par un membre actif du magasin |
| 409 | `LAST_MANAGER_REQUIRED` | Désactivation ou rétrogradation du dernier `MANAGER` actif |
| 409 | `PRODUCT_SKU_EXISTS` | `sku` produit déjà présent dans le magasin |
| 409 | `VARIANT_CONFLICT` | `variantSku` déjà présent dans le magasin, ou couple (`size`, `color`) déjà présent sur le produit |
| 429 | `RATE_LIMITED` | Trop de connexions échouées pour ce magasin et cette adresse IP (§4.19) |
| 500 | `INTERNAL_ERROR` | Erreur non prévue |

---

## 2. Règles métier critiques

### 2.1 Garde-fou stock (création de ticket et proposition d'alternative)

Une variante est **demandable** uniquement si :

```
stockQuantity > 0 AND isAvailable = true
```

Sinon l'API répond **`409 VARIANT_OUT_OF_STOCK`**.  
`stockQuantity <= 0` **ou** `isAvailable = false` suffisent chacun à bloquer.

Ce contrôle s'applique à :

- `POST /api/v1/tickets` sur `requestedVariantId`
- `POST /api/v1/tickets/{ticketId}/propose-alternative` sur `alternativeVariantId`
- `POST /api/v1/tickets/{ticketId}/alternative-response` avec `accepted = true` (recontrôle au moment de l'acceptation)

La création **ne réserve pas** et **ne décrémente pas** le stock. Plusieurs tickets `PENDING` peuvent donc coexister sur la même variante tant qu'elle reste demandable.

**Verrouillage.** La lecture de la variante, le garde-fou et l'écriture (insert ticket, proposition, acceptation, `/out-of-stock`, `PATCH` stock) s'exécutent dans **la même transaction**. La variante est lue avec `SELECT … FOR UPDATE` afin qu'une création concurrente d'un `/out-of-stock` ne puisse pas passer après la mise à 0.

**Appartenance magasin.** `requestedVariantId` (et `alternativeVariantId` s'il est présent) doit appartenir au `storeId` du ticket. Cette règle est applicative : le schéma n'a pas de FK composite `tickets.store_id` → variante. Un écart renvoie `404 VARIANT_NOT_FOUND`. À couvrir par un test Backend.

### 2.2 Effet de bord atomique de `/out-of-stock`

`POST /api/v1/tickets/{ticketId}/out-of-stock` s'exécute dans **une seule transaction** :

1. Passe le ticket à `OUT_OF_STOCK`, renseigne `runnerName`, `resolvedAt`, `updatedAt`.
2. Met à jour la variante concernée : `stockQuantity = 0`, `isAvailable = false`, `updatedAt = now`.
3. Publie un événement ticket **et** un événement inventaire (voir §5).

Variante mise à zéro :

| Statut avant l'appel | Variante mise à 0 / indisponible |
| --- | --- |
| `PENDING` | `requestedVariantId` |
| `ALTERNATIVE_DECLINED` | `requestedVariantId` |
| `ALTERNATIVE_ACCEPTED` | `alternativeVariantId` |

Si la transaction échoue, aucun des deux enregistrements n'est modifié. Les demandes suivantes sur cette variante sont bloquées par le garde-fou §2.1.

**Tickets frères.** Les autres tickets encore actifs sur la même variante **restent ouverts**. `/out-of-stock` ne les clôt pas automatiquement. Chaque ticket reste une demande distincte : le runner le traite ensuite (`/found` si l'article est finalement là, `/propose-alternative`, ou `/out-of-stock`). L'événement `INVENTORY_UPDATED` prévient les clients que la variante n'est plus demandable. Un second `/out-of-stock` sur un ticket frère reste autorisé : la variante est déjà à 0 / indisponible, l'écriture stock est idempotente.

### 2.3 Zéro texte libre

`associateName`, `zoneLabel` et `runnerName` proviennent de listes prédéfinies côté client (badges / zones du magasin). `zoneLabel` est obligatoire. `associateName` et `runnerName` sont facultatifs : omis, `null` ou vides, ils prennent le `name` du JWT. Max 80 caractères (`VARCHAR(80)`), sans imposer le catalogue.

### 2.4 Numérotation KDS

`ticketNumber` est un entier monotone **par magasin**, attribué à la création. Affichage KDS : `#001`, `#002`, …

Attribution concurrente : dans la transaction de création, verrouiller la ligne `stores` (`SELECT id FROM stores WHERE id = :storeId FOR UPDATE`), lire `MAX(ticket_number)` du magasin, insérer `MAX + 1` (ou `1` si aucun ticket). En cas de violation résiduelle de `uk_tickets_store_number`, réessayer l'allocation. Un `MAX + 1` sans verrou est interdit.

### 2.5 Filtre `status=ACTIVE`

`GET /api/v1/tickets?status=ACTIVE` retourne les tickets encore visibles sur le KDS / l'écran Associé :

`PENDING`, `FOUND`, `ALTERNATIVE_PROPOSED`, `ALTERNATIVE_ACCEPTED`, `ALTERNATIVE_DECLINED`

Terminaux (hors file active) : `OUT_OF_STOCK`, `COMPLETED`, `CANCELLED`.

---

## 3. Machine à états des tickets

```
                         POST /tickets
                              │
                              ▼
                          PENDING
          /cancel    ┌────┼──────────────┐
   CANCELLED ◄───────┤    │              │
              /found │    │ /out-of-stock│ /propose-alternative
                     │    │              │
                     ▼    ▼              ▼
                   FOUND  OUT_OF_STOCK   ALTERNATIVE_PROPOSED
                     │                   │            │
            /complete│     accepted=true │            │ accepted=false
                     │                   ▼            ▼
                     │         ALTERNATIVE_ACCEPTED  ALTERNATIVE_DECLINED
                     │                   │            │
                     │            /found │            │ /found
                     │                   ▼            ▼
                     │                 FOUND        FOUND
                     │                   │
                     └───────────────────┘
                                         │
                                         ▼
                                     COMPLETED
```

`CANCELLED` n'est atteignable que depuis `PENDING`, via `/cancel` (§4.13) ou l'annulation par `clientRequestId` (§4.22). Un ticket `CANCELLED` est terminal.

**Limite.** Dès qu'un runner a répondu, l'annulation n'est plus possible : un ticket abandonné ensuite (`FOUND`, proposition en cours) reste `ACTIVE` jusqu'à une action Runner / Associé prévue par cette machine.

### 3.1 Transitions autorisées

| Action | Depuis | Vers | Effets |
| --- | --- | --- | --- |
| `POST /tickets` | — | `PENDING` | Crée le ticket si la variante est demandable |
| `POST .../found` | `PENDING` | `FOUND` | `runnerName` renseigné (par défaut : nom du JWT) |
| `POST .../found` | `ALTERNATIVE_ACCEPTED` | `FOUND` | Runner a l'alternative en main |
| `POST .../found` | `ALTERNATIVE_DECLINED` | `FOUND` | Runner a finalement l'article d'origine |
| `POST .../out-of-stock` | `PENDING` | `OUT_OF_STOCK` | Atomique : variante demandée → 0 / indisponible |
| `POST .../out-of-stock` | `ALTERNATIVE_DECLINED` | `OUT_OF_STOCK` | Atomique : variante demandée → 0 / indisponible |
| `POST .../out-of-stock` | `ALTERNATIVE_ACCEPTED` | `OUT_OF_STOCK` | Atomique : variante alternative → 0 / indisponible |
| `POST .../propose-alternative` | `PENDING` | `ALTERNATIVE_PROPOSED` | `alternativeVariantId` renseigné ; variante en stock |
| `POST .../propose-alternative` | `ALTERNATIVE_DECLINED` | `ALTERNATIVE_PROPOSED` | Nouvelle proposition après un refus |
| `POST .../alternative-response` `{ "accepted": true }` | `ALTERNATIVE_PROPOSED` | `ALTERNATIVE_ACCEPTED` | Recontrôle stock de l'alternative |
| `POST .../alternative-response` `{ "accepted": false }` | `ALTERNATIVE_PROPOSED` | `ALTERNATIVE_DECLINED` | `alternativeVariantId` conservé pour l'historique |
| `POST .../complete` | `FOUND` | `COMPLETED` | `resolvedAt` renseigné |
| `POST .../cancel`, `POST /tickets/by-client-request/{clientRequestId}/cancel` | `PENDING` | `CANCELLED` | `resolvedAt` renseigné ; stock inchangé |

### 3.2 Transitions interdites (extrait)

Toute transition absente du tableau §3.1 est interdite et renvoie `409 INVALID_TICKET_TRANSITION` (ou `409 TICKET_ALREADY_RESOLVED` si le ticket est déjà terminal), **sauf** le retry idempotent de la même action décrit en §3.3, `/cancel` dont tout refus renvoie `409 TICKET_CONFLICT`, et l'annulation par `clientRequestId` dont tout refus renvoie `409 TICKET_ALREADY_CLAIMED` (§4.22).

| Depuis | Action | Résultat |
| --- | --- | --- |
| `PENDING` | `/complete` | `INVALID_TICKET_TRANSITION` |
| `PENDING` | `/alternative-response` | `INVALID_TICKET_TRANSITION` |
| `FOUND` | `/found` | retry idempotent §3.3 → `200` |
| `FOUND` | `/out-of-stock`, `/propose-alternative`, `/alternative-response` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_PROPOSED` | `/propose-alternative` (même `alternativeVariantId`) | retry idempotent §3.3 → `200` |
| `ALTERNATIVE_PROPOSED` | `/found`, `/out-of-stock`, `/complete`, autre `alternativeVariantId` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_ACCEPTED` | `/propose-alternative`, `/alternative-response`, `/complete` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_DECLINED` | `/alternative-response`, `/complete` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_ACCEPTED` | `/alternative-response` `{ "accepted": true }` | retry idempotent §3.3 → `200` |
| `ALTERNATIVE_DECLINED` | `/alternative-response` `{ "accepted": false }` | retry idempotent §3.3 → `200` |
| `OUT_OF_STOCK` | `/out-of-stock` | retry idempotent §3.3 → `200` |
| `OUT_OF_STOCK` | autre action | `TICKET_ALREADY_RESOLVED` |
| `COMPLETED` | `/complete` | retry idempotent §3.3 → `200` |
| `COMPLETED` | autre action | `TICKET_ALREADY_RESOLVED` |
| `CANCELLED` | `/cancel` | retry idempotent §3.3 → `200` |
| `CANCELLED` | autre action | `TICKET_ALREADY_RESOLVED` |
| tout statut sauf `PENDING` et `CANCELLED` | `/cancel` | `TICKET_CONFLICT` |
| tout statut sauf `PENDING` et `CANCELLED` | annulation par `clientRequestId` (§4.22) | `TICKET_ALREADY_CLAIMED` |

`/complete` n'est autorisé que depuis `FOUND` : le runner doit d'abord confirmer « J'ai l'item ».

Le diagramme §3 résume le flux nominal depuis `PENDING`. Les transitions depuis `ALTERNATIVE_ACCEPTED` et `ALTERNATIVE_DECLINED` (`/found`, `/out-of-stock`, nouvelle proposition) sont celles du tableau §3.1.

### 3.3 Concurrence entre runners

Deux actions simultanées sur le même ticket (ex. `/found` contre `/out-of-stock`, ou double `/found`) se départagent ainsi :

1. Lire le ticket, vérifier la transition §3.1.
2. Écrire avec une mise à jour conditionnelle :  
   `UPDATE tickets SET status = :cible, … WHERE id = :id AND status = :statutLu`.
3. Si `0` ligne est mise à jour, un autre acteur a gagné la course. Relire le ticket :
   - s'il est déjà dans l'état cible de **la même action**, répondre `200` avec l'état courant (retry idempotent, pas de second effet de bord, pas de second événement WebSocket) ;
   - sinon répondre `409 INVALID_TICKET_TRANSITION` (ou `409 TICKET_ALREADY_RESOLVED` si l'état relu est terminal ; `409 TICKET_CONFLICT` pour `/cancel`, `409 TICKET_ALREADY_CLAIMED` pour l'annulation par `clientRequestId`).

Pas de colonne `version` en v1 : le statut lu fait office de jeton de concurrence. Un test Backend de concurrence (`/found` vs `/out-of-stock` sur le même ticket) est obligatoire.

Retry identique après timeout réseau :

| Action rejouée | Ticket déjà dans l'état cible | Réponse |
| --- | --- | --- |
| `/found` | `FOUND` | `200` ticket courant |
| `/out-of-stock` | `OUT_OF_STOCK` | `200` ticket + variante (stock déjà à 0) |
| `/propose-alternative` | `ALTERNATIVE_PROPOSED` avec le même `alternativeVariantId` | `200` ticket courant |
| `/alternative-response` | `ALTERNATIVE_ACCEPTED` ou `ALTERNATIVE_DECLINED` selon `accepted` | `200` ticket courant |
| `/complete` | `COMPLETED` | `200` ticket courant |
| `/cancel`, annulation par `clientRequestId` | `CANCELLED` | `200` ticket courant |

---

## 4. Endpoints REST

Préfixe commun : `/api/v1`.  
`Content-Type: application/json` sur les corps.  
Tous les endpoints exigent `Authorization: Bearer <token>`, sauf `GET /health`, `GET /stores` et `POST /auth/pin-login`. Rôles et cloisonnement par magasin : §8.

Chaque endpoint protégé peut donc répondre `401 UNAUTHORIZED` et `403 FORBIDDEN`, en plus des erreurs listées ci-dessous. Le rôle est contrôlé avant le corps de la requête.

### 4.1 `GET /api/v1/health`

Sonde de disponibilité.

**Réponse `200`**

```json
{
  "status": "UP",
  "timestamp": "2026-12-26T02:20:00.000Z"
}
```

---

### 4.2 `GET /api/v1/products`

Catalogue Associé : produits et variantes du magasin.

**Query**

| Param | Type | Défaut | Description |
| --- | --- | --- | --- |
| `storeId` | number | requis | Magasin |
| `q` | string | `""` | Recherche sur `name`, `sku`, `brand` (insensible à la casse) |
| `category` | string | — | Filtre exact sur `category` |
| `inStockOnly` | boolean | `false` | Si `true`, ne conserve que les produits ayant au moins une variante demandable ; les variantes non demandables sont omises |

**Réponse `200`**

```json
{
  "storeId": 1,
  "items": [
    {
      "id": 10,
      "storeId": 1,
      "sku": "NK-AIR-MAX-90",
      "name": "Air Max 90",
      "brand": "Nike",
      "category": "chaussures",
      "imageUrl": "https://cdn.example/air-max-90.jpg",
      "createdAt": "2026-12-01T10:00:00.000Z",
      "variants": [
        {
          "id": 42,
          "productId": 10,
          "variantSku": "NK-AIR-MAX-90-8-BLK",
          "size": "8",
          "color": "Noir",
          "stockQuantity": 2,
          "isAvailable": true,
          "locationCode": "B-12",
          "updatedAt": "2026-12-26T01:00:00.000Z"
        }
      ]
    }
  ]
}
```

**Erreurs** : `400 VALIDATION_ERROR` (`storeId` manquant), `404 STORE_NOT_FOUND`.

---

### 4.3 `GET /api/v1/products/{productId}/alternatives`

Sélecteur rapide Runner : autres tailles / couleurs **en stock** du même produit.

**Query**

| Param | Type | Défaut | Description |
| --- | --- | --- | --- |
| `excludeVariantId` | number | requis | Variante à exclure (en général `requestedVariantId`) |

Si `excludeVariantId` est omis → `400 VALIDATION_ERROR`.

**Règles de sélection**

- Même `productId`
- `id != excludeVariantId`
- `stockQuantity > 0 AND isAvailable = true`
- Tri : taille en ordre naturel (numérique si la valeur est un nombre, ex. `7.5` < `8` < `8.5` < `10`), puis `color`. Un tri lexicographique SQL brut (`"10"` avant `"8"`) est interdit.

**Réponse `200`**

```json
{
  "productId": 10,
  "excludeVariantId": 42,
  "items": [
    {
      "id": 43,
      "productId": 10,
      "variantSku": "NK-AIR-MAX-90-75-BLK",
      "size": "7.5",
      "color": "Noir",
      "stockQuantity": 1,
      "isAvailable": true,
      "locationCode": "B-12",
      "updatedAt": "2026-12-26T01:00:00.000Z"
    },
    {
      "id": 44,
      "productId": 10,
      "variantSku": "NK-AIR-MAX-90-85-BLK",
      "size": "8.5",
      "color": "Noir",
      "stockQuantity": 3,
      "isAvailable": true,
      "locationCode": "B-13",
      "updatedAt": "2026-12-26T01:00:00.000Z"
    }
  ]
}
```

Liste vide : `200` avec `"items": []`.  
**Erreurs** : `400 VALIDATION_ERROR`, `404 PRODUCT_NOT_FOUND`, `404 VARIANT_NOT_FOUND` (`excludeVariantId` inconnu ou autre produit).

---

### 4.4 `PATCH /api/v1/variants/{variantId}/stock`

Mise à jour manuelle du stock (réception, inventaire backstore).

**Corps** (au moins un champ)

```json
{
  "stockQuantity": 4,
  "isAvailable": true
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `stockQuantity` | integer | `>= 0` si présent |
| `isAvailable` | boolean | optionnel |

Règles d'application :

- Si `stockQuantity` est envoyé à `0` et `isAvailable` est omis → `isAvailable` passe à `false`.
- Si `stockQuantity` est envoyé `> 0` et `isAvailable` est omis → `isAvailable` passe à `true`.
- Si les deux sont envoyés, les deux valeurs sont persistées (`stockQuantity = 0` avec `isAvailable = true` reste bloquant via le garde-fou).

**Réponse `200`** : objet variante (même forme que dans §4.2).

Après succès : événement WebSocket inventaire (§5).

**Erreurs** : `400 VALIDATION_ERROR`, `404 VARIANT_NOT_FOUND`.

---

### 4.5 `GET /api/v1/tickets`

File KDS / suivi Associé.

**Query**

| Param | Type | Défaut | Description |
| --- | --- | --- | --- |
| `storeId` | number | requis | Magasin |
| `status` | string | `ACTIVE` | `ACTIVE` ou une valeur d'ENUM (`PENDING`, `FOUND`, …) |

Tri : `createdAt` croissant (plus ancien en premier, ordre KDS).

**Réponse `200`**

```json
{
  "storeId": 1,
  "status": "ACTIVE",
  "items": [
    {
      "id": 100,
      "storeId": 1,
      "ticketNumber": 17,
      "requestedVariantId": 42,
      "alternativeVariantId": null,
      "associateName": "Camille",
      "zoneLabel": "Femme",
      "status": "PENDING",
      "runnerName": null,
      "createdAt": "2026-12-26T02:10:00.000Z",
      "updatedAt": "2026-12-26T02:10:00.000Z",
      "resolvedAt": null,
      "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318",
      "requestedVariant": {
        "id": 42,
        "productId": 10,
        "variantSku": "NK-AIR-MAX-90-8-BLK",
        "size": "8",
        "color": "Noir",
        "stockQuantity": 2,
        "isAvailable": true,
        "locationCode": "B-12",
        "updatedAt": "2026-12-26T01:00:00.000Z",
        "product": {
          "id": 10,
          "sku": "NK-AIR-MAX-90",
          "name": "Air Max 90",
          "brand": "Nike",
          "category": "chaussures",
          "imageUrl": "https://cdn.example/air-max-90.jpg"
        }
      },
      "alternativeVariant": null
    }
  ]
}
```

`requestedVariant` et `alternativeVariant` sont des vues dénormalisées pour l'affichage KDS (évite un second aller-retour). Les identifiants restent la source de vérité.

`clientRequestId` est la clé envoyée à la création (§4.6), en minuscules. Le champ est toujours présent, `null` si la demande n'en portait pas.

**Erreurs** : `400 VALIDATION_ERROR` (`status` inconnu), `404 STORE_NOT_FOUND`.

---

### 4.6 `POST /api/v1/tickets`

Création d'un ticket Associé (1 à 3 taps : produit → variante → envoi).

**Corps**

```json
{
  "storeId": 1,
  "requestedVariantId": 42,
  "associateName": "Camille",
  "zoneLabel": "Femme",
  "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `storeId` | number | requis, magasin existant |
| `requestedVariantId` | number | requis, variante du même magasin |
| `associateName` | string | optionnel, max 80 ; omis, `null` ou vide → `name` du JWT |
| `zoneLabel` | string | requis, non vide, max 80 |
| `clientRequestId` | string | optionnel (omis ou `null` : pas d'idempotence) ; UUID au format 8-4-4-4-12, casse indifférente |

**Réponse `201`** : ticket créé (même forme qu'un élément de §4.5), `status = PENDING`.

**Réponse `200`** : rejeu d'une demande déjà acceptée ; ticket existant dans son **état actuel**.

**Garde-fou** : si la variante a `stockQuantity <= 0` ou `isAvailable = false` → **`409 VARIANT_OUT_OF_STOCK`**. Aucun ticket n'est créé.

Création transactionnelle : verrou `stores` (§2.4), `SELECT … FOR UPDATE` sur la variante (§2.1), contrôle d'appartenance au `storeId`, puis insert. La variante doit appartenir au magasin ; sinon `404 VARIANT_NOT_FOUND`.

Après une création (`201`) : événement WebSocket ticket `TICKET_CREATED` et notification push (§7).

**Réessai sans doublon.** Le téléphone génère un `clientRequestId` par demande et le renvoie à l'identique, avec le même corps, tant qu'il n'a pas reçu de réponse. Sans `clientRequestId`, chaque envoi crée un ticket.

| `clientRequestId` dans ce magasin | Contenu | Réponse |
| --- | --- | --- |
| jamais accepté | — | `201`, nouveau ticket |
| déjà accepté | identique | `200`, même `id` et même `ticketNumber` ; ni événement, ni push, ni garde-fou stock |
| déjà accepté | différent | `409 IDEMPOTENCY_KEY_REUSED`, ticket d'origine inchangé |
| annulé avant la création (§4.22) | — | `409 REQUEST_CANCELLED` ; ni ticket, ni événement, ni push, ni garde-fou stock |

- Contenu comparé : `requestedVariantId`, `associateName` et `zoneLabel`, au caractère près, sur les valeurs **effectives** (celles qui sont stockées). Un `associateName` omis équivaut donc au `name` du JWT envoyé explicitement. Si un autre membre se connecte entre les deux envois, un `associateName` omis change de valeur : `409`.
- Le rejeu renvoie `200` même si la variante est devenue indisponible ou si le ticket a changé d'état (y compris terminal).
- La clé est propre au magasin : la même clé dans un autre magasin désigne une autre demande.
- `409 REQUEST_CANCELLED` est définitif : le client retire la demande de sa file. Un ticket créé puis annulé suit la règle du rejeu (`200`, `status = CANCELLED`).
- Une demande refusée (`4xx`) ne consomme pas la clé.
- Format : seule une chaîne JSON 8-4-4-4-12 est acceptée. Nombre, booléen, chaîne vide, accolades ou UUID sans tirets → `400 VALIDATION_ERROR`. La clé est stockée et comparée en minuscules.
- Envois simultanés avec la même clé : un seul `201`, les autres reçoivent `200` ou `409` selon leur contenu. La clé est recherchée sous le verrou `stores`, avant le verrou de la variante ; `uk_tickets_store_client_request` tranche en dernier recours, puis le ticket du gagnant est relu dans une nouvelle transaction.

**Erreurs** : `400 VALIDATION_ERROR`, `404 STORE_NOT_FOUND`, `404 VARIANT_NOT_FOUND`, `409 VARIANT_OUT_OF_STOCK`, `409 IDEMPOTENCY_KEY_REUSED`, `409 REQUEST_CANCELLED`.

---

### 4.7 `POST /api/v1/tickets/{ticketId}/found`

Action Runner : « J'ai l'item ».

**Corps** (optionnel : corps absent, `{}` ou)

```json
{
  "runnerName": "Alex"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `runnerName` | string | optionnel, max 80 ; omis, `null` ou vide → `name` du JWT |

**Réponse `200`** : ticket `status = FOUND`.

Transitions : `PENDING` \| `ALTERNATIVE_ACCEPTED` \| `ALTERNATIVE_DECLINED` → `FOUND`.

Écriture conditionnelle et retry idempotent : §3.3.

Événement : `TICKET_UPDATED` (omis si retry idempotent sans changement).

**Erreurs** : `400 VALIDATION_ERROR`, `404 TICKET_NOT_FOUND`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.8 `POST /api/v1/tickets/{ticketId}/out-of-stock`

Action Runner : « Je n'ai pas l'item ». Effet de bord atomique §2.2.

**Corps** (optionnel : corps absent, `{}` ou)

```json
{
  "runnerName": "Alex"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `runnerName` | string | optionnel, max 80 ; omis, `null` ou vide → `name` du JWT |

**Réponse `200`**

```json
{
  "ticket": {
    "id": 100,
    "storeId": 1,
    "ticketNumber": 17,
    "requestedVariantId": 42,
    "alternativeVariantId": null,
    "associateName": "Camille",
    "zoneLabel": "Femme",
    "status": "OUT_OF_STOCK",
    "runnerName": "Alex",
    "createdAt": "2026-12-26T02:10:00.000Z",
    "updatedAt": "2026-12-26T02:12:00.000Z",
    "resolvedAt": "2026-12-26T02:12:00.000Z",
    "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318"
  },
  "variant": {
    "id": 42,
    "productId": 10,
    "variantSku": "NK-AIR-MAX-90-8-BLK",
    "size": "8",
    "color": "Noir",
    "stockQuantity": 0,
    "isAvailable": false,
    "locationCode": "B-12",
    "updatedAt": "2026-12-26T02:12:00.000Z"
  }
}
```

Écriture conditionnelle, verrou variante, tickets frères et retry idempotent : §2.1, §2.2, §3.3.

Événements : `TICKET_UPDATED` **et** `INVENTORY_UPDATED` (omis si retry idempotent sans changement).

**Erreurs** : `400 VALIDATION_ERROR`, `404 TICKET_NOT_FOUND`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.9 `POST /api/v1/tickets/{ticketId}/propose-alternative`

Action Runner : « Proposer une alternative ».

**Corps**

```json
{
  "runnerName": "Alex",
  "alternativeVariantId": 43
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `runnerName` | string | optionnel, max 80 ; omis, `null` ou vide → `name` du JWT |
| `alternativeVariantId` | number | requis |

Règles sur `alternativeVariantId` :

- Existe, même produit que `requestedVariantId`, même magasin
- Différent de `requestedVariantId`
- Demandable (`stockQuantity > 0 AND isAvailable = true`), sinon `409 VARIANT_OUT_OF_STOCK`
- Sinon (autre produit, même variante) → `409 ALTERNATIVE_INVALID`

**Réponse `200`** : ticket `status = ALTERNATIVE_PROPOSED`, `alternativeVariantId` renseigné.

Transitions : `PENDING` \| `ALTERNATIVE_DECLINED` → `ALTERNATIVE_PROPOSED`.

Événement : `TICKET_UPDATED`. L'écran Associé affiche la proposition (accepter / refuser en 1 tap).

Retry idempotent si le ticket est déjà `ALTERNATIVE_PROPOSED` avec le même `alternativeVariantId` : §3.3.

**Erreurs** : `400 VALIDATION_ERROR`, `404 TICKET_NOT_FOUND`, `404 VARIANT_NOT_FOUND`, `409 VARIANT_OUT_OF_STOCK`, `409 ALTERNATIVE_INVALID`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.10 `POST /api/v1/tickets/{ticketId}/alternative-response`

Réponse Associé en 1 tap.

**Corps**

```json
{
  "accepted": true
}
```

| `accepted` | Nouveau statut |
| --- | --- |
| `true` | `ALTERNATIVE_ACCEPTED` |
| `false` | `ALTERNATIVE_DECLINED` |

Si `accepted = true`, recontrôle du garde-fou sur `alternativeVariantId`. Si l'alternative n'est plus demandable → `409 VARIANT_OUT_OF_STOCK` ; le ticket reste `ALTERNATIVE_PROPOSED`.

**Réponse `200`** : ticket mis à jour.

Uniquement depuis `ALTERNATIVE_PROPOSED`. Retry idempotent si le ticket est déjà dans l'état correspondant à `accepted` : §3.3.

Événement : `TICKET_UPDATED` (omis si retry idempotent sans changement).

**Erreurs** : `400 VALIDATION_ERROR`, `404 TICKET_NOT_FOUND`, `409 VARIANT_OUT_OF_STOCK`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.11 `POST /api/v1/tickets/{ticketId}/complete`

Clôture après remise de l'article à l'associé.

**Corps** (optionnel)

```json
{
  "runnerName": "Alex"
}
```

`runnerName` est optionnel, max 80. Omis, `null` ou vide, il prend le `name` du JWT : le ticket garde le nom de la personne qui l'a clôturé.

**Réponse `200`** : ticket `status = COMPLETED`, `resolvedAt` renseigné.

Uniquement depuis `FOUND`. Retry idempotent si le ticket est déjà `COMPLETED` : §3.3.

Événement : `TICKET_UPDATED` (omis si retry idempotent sans changement).

**Erreurs** : `400 VALIDATION_ERROR`, `404 TICKET_NOT_FOUND`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.12 `GET /api/v1/products/lookup`

Recherche exacte d'un code scanné ou saisi (code-barres / SKU).

**Query**

| Param | Type | Défaut | Description |
| --- | --- | --- | --- |
| `storeId` | number | requis | Magasin |
| `code` | string | requis | Non vide ; espaces de début et de fin ignorés |

Recherche insensible à la casse, limitée au magasin, dans cet ordre :

1. `variantSku` exact → `matchedVariantId` = la variante trouvée ;
2. sinon `sku` du produit exact → `matchedVariantId = null`.

Le schéma n'impose l'unicité de `variantSku` que par produit ; l'administration (§4.21) l'impose dans tout le magasin. Si d'anciennes données partagent un même `variantSku`, la variante de plus petit `id` est retenue.

**Réponse `200`** : `product` a la même forme que dans §4.2, avec **toutes** ses variantes (y compris non demandables), triées par taille en ordre naturel puis `color`.

```json
{
  "product": {
    "id": 10,
    "storeId": 1,
    "sku": "NK-AIR-MAX-90",
    "name": "Air Max 90",
    "brand": "Nike",
    "category": "chaussures",
    "imageUrl": "https://cdn.example/air-max-90.jpg",
    "createdAt": "2026-12-01T10:00:00.000Z",
    "variants": [
      {
        "id": 42,
        "productId": 10,
        "variantSku": "NK-AIR-MAX-90-8-BLK",
        "size": "8",
        "color": "Noir",
        "stockQuantity": 2,
        "isAvailable": true,
        "locationCode": "B-12",
        "updatedAt": "2026-12-26T01:00:00.000Z"
      }
    ]
  },
  "matchedVariantId": 42
}
```

**Erreurs** : `400 VALIDATION_ERROR` (`storeId` ou `code` manquant, `code` vide), `404 STORE_NOT_FOUND`, `404 PRODUCT_NOT_FOUND`.

---

### 4.13 `POST /api/v1/tickets/{ticketId}/cancel`

Annulation Associé en 1 tap, tant qu'aucun runner n'a répondu.

**Corps** (optionnel : corps absent, `{}` ou)

```json
{
  "associateName": "Lina"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `associateName` | string | optionnel, max 80 ; validé mais non enregistré (le ticket garde l'associé qui l'a créé) |

**Réponse `200`** : ticket complet (même forme qu'un élément de §4.5), `status = CANCELLED`, `resolvedAt` renseigné.

Uniquement depuis `PENDING`. Écriture conditionnelle et retry idempotent si le ticket est déjà `CANCELLED` : §3.3.

Événement : `TICKET_UPDATED` (omis si retry idempotent sans changement).

**Erreurs** : `400 VALIDATION_ERROR`, `404 TICKET_NOT_FOUND`, `409 TICKET_CONFLICT` (tout autre statut, y compris si un runner gagne la course).

---

### 4.14 `GET /api/v1/push/vapid-public-key`

Clé publique à passer à `PushManager.subscribe()` (`applicationServerKey`).

**Réponse `200`**

```json
{
  "enabled": true,
  "publicKey": "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U"
}
```

Si `VAPID_PUBLIC_KEY` ou `VAPID_PRIVATE_KEY` n'est pas configurée côté serveur : `{ "enabled": false, "publicKey": null }`. Les abonnements restent acceptés, mais rien n'est envoyé.

| Variable d'environnement | Description |
| --- | --- |
| `VAPID_PUBLIC_KEY` | Clé publique P-256, base64url |
| `VAPID_PRIVATE_KEY` | Clé privée P-256, base64url (secret) |
| `VAPID_SUBJECT` | Contact `mailto:` ou `https:` ; défaut `mailto:admin@storerunner.local` |

---

### 4.15 `POST /api/v1/push/subscribe`

Enregistre l'abonnement Web Push d'un navigateur. Upsert par `endpoint`.

**Corps**

```json
{
  "storeId": 1,
  "role": "ASSOCIATE",
  "subscriberName": "Camille",
  "endpoint": "https://fcm.googleapis.com/fcm/send/abc123",
  "keys": {
    "p256dh": "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    "auth": "tBHItJI5svbpez7KI4CCXg"
  }
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `storeId` | number | requis, magasin existant |
| `role` | string | requis, `RUNNER` ou `ASSOCIATE` ; doit être le rôle du JWT, sauf pour un `MANAGER` (sinon `403 FORBIDDEN`) |
| `subscriberName` | string | optionnel, max 80 ; espaces de bord retirés, vide → `null` |
| `endpoint` | string | requis, non vide, max 512 ; URL HTTPS d'un fournisseur Web Push autorisé (FCM, Mozilla, Apple, Windows) ; espaces de bord retirés |
| `keys.p256dh` | string | requis, non vide, max 255 |
| `keys.auth` | string | requis, non vide, max 255 |

**Réponse** : `201` à la création, `200` si l'`endpoint` existait déjà (tous les autres champs sont remplacés, l'`id` est conservé). Un navigateur déjà abonné dans un autre magasin est rattaché au nouveau.

```json
{
  "id": 7,
  "storeId": 1,
  "role": "ASSOCIATE",
  "endpoint": "https://fcm.googleapis.com/fcm/send/abc123"
}
```

**Erreurs** : `400 VALIDATION_ERROR`, `404 STORE_NOT_FOUND`.

---

### 4.16 `DELETE /api/v1/push/subscribe`

Supprime un abonnement.

**Corps**

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/abc123"
}
```

**Réponse `204`** sans corps, que l'abonnement ait existé ou non (idempotent). Un abonnement rattaché à un autre magasin n'est pas supprimé : `403 FORBIDDEN`.

**Erreurs** : `400 VALIDATION_ERROR` (`endpoint` manquant ou vide).

---

### 4.17 `GET /api/v1/stores/{storeId}/stats/today`

Statistiques KDS du jour. La journée est la **journée UTC** courante, et le périmètre est l'ensemble des tickets **créés** dans `[00:00, lendemain 00:00[`.

**Réponse `200`**

```json
{
  "storeId": 1,
  "date": "2026-12-26",
  "totalTickets": 24,
  "activeTickets": 3,
  "foundCount": 1,
  "completedCount": 16,
  "outOfStockCount": 4,
  "alternativeProposedCount": 1,
  "alternativeAcceptedCount": 0,
  "cancelledCount": 1,
  "avgResponseSeconds": 48.5,
  "outOfStockRate": 0.167,
  "topOutOfStockVariants": [
    {
      "variantId": 12,
      "productName": "Samba OG",
      "size": "8",
      "color": "Noir",
      "variantSku": "AD-SAMBA-OG-8-BLK",
      "count": 2
    }
  ]
}
```

| Champ | Calcul |
| --- | --- |
| `totalTickets` | Tickets créés aujourd'hui |
| `activeTickets` | Ceux dont le statut est actif (§2.5) |
| `foundCount`, `completedCount`, `outOfStockCount`, `alternativeProposedCount`, `alternativeAcceptedCount`, `cancelledCount` | Tickets **actuellement** dans ce statut (un ticket `COMPLETED` ne compte plus dans `foundCount`) |
| `avgResponseSeconds` | Moyenne de `resolvedAt - createdAt` des tickets résolus (annulés compris), arrondie à 1 décimale ; `null` si aucun |
| `outOfStockRate` | `outOfStockCount / totalTickets`, arrondi à 3 décimales ; `0.0` sans ticket |
| `topOutOfStockVariants` | 5 variantes au plus, par nombre de tickets `OUT_OF_STOCK` décroissant puis `variantId` croissant. Regroupement sur `requestedVariantId` |

**Erreurs** : `400 VALIDATION_ERROR`, `404 STORE_NOT_FOUND`.

---

### 4.18 `GET /api/v1/stores`

Public. Liste des magasins pour l'écran de connexion, triée par `code` croissant.

**Réponse `200`**

```json
{
  "items": [
    { "id": 2, "code": "LAV-01", "name": "Carrefour Laval" },
    { "id": 1, "code": "MTL-01", "name": "Carrefour Laval — Boutique Démo" }
  ]
}
```

---

### 4.19 Connexion

#### `POST /api/v1/auth/pin-login`

Public. Le PIN identifie le membre : il est unique parmi les actifs du magasin.

**Corps**

```json
{
  "storeCode": "MTL-01",
  "pin": "2222"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `storeCode` | string | requis, non vide, max 32 ; espaces de bord retirés, converti en majuscules |
| `pin` | string | requis, `^\d{4,6}$` |

**Réponse `200`**

```json
{
  "token": "eyJhbGciOiJIUzI1NiJ9…",
  "expiresAt": "2026-12-26T14:20:00.000Z",
  "staff": {
    "id": 2,
    "storeId": 1,
    "storeCode": "MTL-01",
    "storeName": "Carrefour Laval — Boutique Démo",
    "name": "Alex",
    "role": "RUNNER"
  }
}
```

**Limitation.** 10 échecs sur 5 minutes glissantes par couple (`storeCode`, adresse IP) → `429 RATE_LIMITED`, même avec le bon PIN. Une connexion réussie remet le compteur à zéro ; une requête `400` ou `429` ne compte pas. Les compteurs sont en mémoire : propres à chaque instance et perdus au redémarrage.

L'adresse IP est celle de la connexion. Derrière un reverse proxy, définir `SERVER_FORWARD_HEADERS_STRATEGY=native`, sinon tous les clients partagent l'adresse du proxy.

**Erreurs** : `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS` (réponse identique pour un magasin inconnu, un PIN erroné et un membre inactif), `429 RATE_LIMITED`.

#### `GET /api/v1/auth/me`

Tous les rôles. **Réponse `200`** : même objet que `staff` ci-dessus. `name` est celui du JWT : un renommage apparaît à la connexion suivante.

---

### 4.20 Équipe (`MANAGER`)

Limité au magasin du JWT. Le PIN et son hash ne sont jamais renvoyés.

#### `GET /api/v1/admin/staff`

Membres actifs et inactifs, triés par nom sans tenir compte de la casse.

**Réponse `200`**

```json
{
  "storeId": 1,
  "items": [
    {
      "id": 2,
      "storeId": 1,
      "name": "Alex",
      "role": "RUNNER",
      "isActive": true,
      "createdAt": "2026-12-26T01:00:00.000Z",
      "updatedAt": "2026-12-26T01:00:00.000Z"
    }
  ]
}
```

#### `POST /api/v1/admin/staff`

```json
{
  "name": "Lou",
  "role": "RUNNER",
  "pin": "4826"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `name` | string | requis, non vide, max 80 ; espaces de bord retirés ; unique dans le magasin sans tenir compte de la casse, membres inactifs compris |
| `role` | string | requis, `ASSOCIATE`, `RUNNER` ou `MANAGER` |
| `pin` | string | requis, `^\d{4,6}$` ; unique parmi les membres actifs du magasin |

**Réponse `201`** : objet membre (même forme qu'un élément de la liste).

**Erreurs** : `400 VALIDATION_ERROR`, `409 STAFF_NAME_EXISTS`, `409 PIN_ALREADY_IN_USE`.

#### `PATCH /api/v1/admin/staff/{staffId}`

Corps : au moins un champ parmi `name`, `role`, `pin`, `isActive`, avec les mêmes règles. Un champ absent ou `null` est inchangé.

- Désactiver ou rétrograder le dernier `MANAGER` actif → `409 LAST_MANAGER_REQUIRED`.
- Le PIN d'un membre inactif peut être repris. Réactiver ce membre renvoie alors `409 PIN_ALREADY_IN_USE`, sauf si la même requête fournit un nouveau `pin`.
- Désactiver un membre ou changer son rôle révoque ses jetons (§8.2).

**Réponse `200`** : objet membre.

**Erreurs** : `400 VALIDATION_ERROR`, `403 FORBIDDEN` (membre d'un autre magasin), `404 STAFF_NOT_FOUND`, `409 STAFF_NAME_EXISTS`, `409 PIN_ALREADY_IN_USE`, `409 LAST_MANAGER_REQUIRED`.

Les contrôles d'unicité et du dernier manager s'exécutent sous `SELECT … FOR UPDATE` de la ligne `stores`.

---

### 4.21 Catalogue (`MANAGER`)

Limité au magasin du JWT. Les réponses reprennent les formes produit et variante de §4.2. Espaces de bord retirés partout ; les contrôles d'unicité ignorent la casse et s'exécutent sous le verrou de la ligne `stores`.

| Champ produit | Règles |
| --- | --- |
| `sku` | requis, max 64, unique dans le magasin |
| `name` | requis, max 180 |
| `brand` | requis, max 120 |
| `category` | requis, max 80 |
| `imageUrl` | optionnel, max 512 |
| `variants` | optionnel, création uniquement |

| Champ variante | Règles |
| --- | --- |
| `variantSku` | requis, max 80, unique dans **tout le magasin** (un code scanné désigne une seule variante) |
| `size`, `color` | requis, max 32 et 64 ; couple unique par produit |
| `stockQuantity` | requis, entier `>= 0` |
| `isAvailable` | optionnel ; omis → `stockQuantity > 0` (§4.4) |
| `locationCode` | optionnel, max 32 |

Sur les `PATCH`, tous les champs sont optionnels mais au moins un est requis. Un champ absent ou `null` est inchangé ; une chaîne vide efface `imageUrl` ou `locationCode`.

#### `POST /api/v1/admin/products`

```json
{
  "sku": "AD-SAMBA-OG",
  "name": "Samba OG",
  "brand": "Adidas",
  "category": "chaussures",
  "imageUrl": "https://cdn.example/samba.jpg",
  "variants": [
    { "variantSku": "AD-SAMBA-OG-8-BLK", "size": "8", "color": "Noir", "stockQuantity": 2, "locationCode": "A-22" }
  ]
}
```

**Réponse `201`** : objet produit avec ses variantes. Tout ou rien : un conflit sur une variante annule la création. Aucun événement WebSocket.

**Erreurs** : `400 VALIDATION_ERROR`, `409 PRODUCT_SKU_EXISTS`, `409 VARIANT_CONFLICT` (dans la requête ou en base).

#### `PATCH /api/v1/admin/products/{productId}`

Champs `sku`, `name`, `brand`, `category`, `imageUrl`. **Réponse `200`** : objet produit. Aucun événement WebSocket.

**Erreurs** : `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 PRODUCT_NOT_FOUND`, `409 PRODUCT_SKU_EXISTS`.

#### `POST /api/v1/admin/products/{productId}/variants`

**Réponse `201`** : objet variante. Événement `INVENTORY_UPDATED`.

**Erreurs** : `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 PRODUCT_NOT_FOUND`, `409 VARIANT_CONFLICT`.

#### `PATCH /api/v1/admin/variants/{variantId}`

Mêmes champs. `stockQuantity` sans `isAvailable` recalcule la disponibilité (§4.4) ; sans `stockQuantity`, elle est conservée. **Réponse `200`** : objet variante. Événement `INVENTORY_UPDATED`.

**Erreurs** : `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 VARIANT_NOT_FOUND`, `409 VARIANT_CONFLICT`.

#### `POST /api/v1/admin/inventory/import`

Import d'inventaire en masse. Le client lit le CSV et envoie ses lignes en JSON. Tout se passe dans le magasin du JWT : un `variantSku` d'un autre magasin est inconnu ici.

```json
{
  "mode": "UPSERT",
  "dryRun": false,
  "items": [
    {
      "sku": "MK-JETSET-01",
      "name": "Jet Set Travel Tote",
      "brand": "Michael Kors",
      "category": "Sacs",
      "variantSku": "MK-JETSET-01-BLK-OS",
      "size": "OS",
      "color": "Noir",
      "stockQuantity": 12,
      "locationCode": "B2-04",
      "imageUrl": null
    }
  ]
}
```

| Champ | Règles |
| --- | --- |
| `mode` | `UPSERT` (défaut) ou `STOCK_ONLY` |
| `dryRun` | défaut `false` ; `true` : évalue l'import sans rien écrire |
| `items` | requis, 1 à 2000 lignes |

| Champ d'une ligne | Règles |
| --- | --- |
| `variantSku` | requis, max 80, une seule fois dans la requête |
| `stockQuantity` | requis, entier `>= 0` |
| `sku`, `name`, `size`, `color` | requis pour créer une variante, max 64, 180, 32 et 64 ; ignorés sinon |
| `brand`, `category` | optionnels, max 120 et 80 ; défauts `Générique` et `Général` à la création du produit |
| `locationCode`, `imageUrl` | optionnels, max 32 et 512 |

Un texte vide équivaut à un champ absent. Les comparaisons ignorent la casse et les accents, comme la collation de la base.

| `variantSku` | `UPSERT` | `STOCK_ONLY` |
| --- | --- | --- |
| Connu dans le magasin | mise à jour (`variantsUpdated`) | mise à jour (`variantsUpdated`) |
| Inconnu | création (`variantsCreated`) | ligne ignorée (`skipped`) |

- Mise à jour : `stockQuantity`, `isAvailable = stockQuantity > 0`, et `locationCode` seulement s'il est fourni. Les autres champs de la ligne sont ignorés.
- Création : la variante rejoint le produit de même `sku`, qui n'est pas modifié. S'il n'existe pas, il est créé une seule fois, à partir de la première ligne qui le cite (`productsCreated`).

**Réponse `200`**, y compris quand des lignes sont en erreur :

```json
{
  "applied": false,
  "dryRun": false,
  "mode": "UPSERT",
  "totalRows": 120,
  "productsCreated": 15,
  "variantsCreated": 42,
  "variantsUpdated": 77,
  "skipped": 0,
  "errors": [
    { "row": 8, "variantSku": "BAD-SKU", "code": "VALIDATION_ERROR", "message": "stockQuantity : requis" }
  ]
}
```

Tout ou rien : l'import n'est écrit (`applied = true`) que si `dryRun` vaut `false` et que `errors` est vide. Sinon, rien n'est modifié et aucun événement n'est émis. Avec `dryRun` et sans erreur, les compteurs sont ceux qu'aurait l'import appliqué ; avec des erreurs, ils ne couvrent que les lignes valides.

`errors` contient toutes les erreurs, dans l'ordre des lignes, `[]` s'il n'y en a pas. `row` commence à 1 ; `variantSku` vaut `null` s'il manque.

| `code` d'une ligne | Quand |
| --- | --- |
| `VALIDATION_ERROR` | Champ requis absent, trop long, ou `stockQuantity < 0` ; `message` cite tous les champs fautifs de la ligne |
| `DUPLICATE_VARIANT_SKU` | `variantSku` déjà présent sur une ligne précédente ; peut s'ajouter à `VALIDATION_ERROR` sur la même ligne |
| `VARIANT_CONFLICT` | Couple (`size`, `color`) déjà pris sur le produit, en base ou par une ligne précédente |

Import appliqué : un événement `INVENTORY_UPDATED` par variante créée ou mise à jour (§5.4).

**Erreurs** : `400 VALIDATION_ERROR` (corps absent, `items` vide ou de plus de 2000 lignes, `mode` inconnu, type JSON incorrect sur une ligne), `401 UNAUTHORIZED`, `403 FORBIDDEN`. Exceptionnellement, `409 PRODUCT_SKU_EXISTS` ou `409 VARIANT_CONFLICT` si seule la base détecte un doublon (« ß » et « ss ») : rien n'est écrit.

### 4.22 `POST /api/v1/tickets/by-client-request/{clientRequestId}/cancel`

Annulation d'une demande par la clé que le téléphone a générée (§4.6). Utilisable même si la demande est encore en file sur le téléphone, ou si sa réponse s'est perdue : l'annulation peut arriver **avant** le `POST /tickets`.

`ASSOCIATE` et `MANAGER`. Le magasin est celui du JWT ; la même clé dans un autre magasin désigne une autre demande. Aucun corps n'est requis, un corps éventuel est ignoré.

| Paramètre | Règles |
| --- | --- |
| `clientRequestId` | UUID au format 8-4-4-4-12, casse indifférente ; renvoyé en minuscules |

| État dans ce magasin | Réponse | Événement |
| --- | --- | --- |
| Ticket `PENDING` | `200`, `outcome = CANCELLED` ; le ticket passe à `CANCELLED` | `TICKET_UPDATED` |
| Ticket déjà `CANCELLED` (par cet endpoint ou §4.13) | `200`, `outcome = CANCELLED` | aucun |
| Ticket dans tout autre statut | `409 TICKET_ALREADY_CLAIMED`, ticket inchangé | aucun |
| Aucun ticket | `200`, `outcome = CANCELLED_BEFORE_CREATION` ; la clé est mémorisée comme annulée | aucun |

Aucun cas n'envoie de notification push. Répéter l'appel donne la même réponse, tant qu'aucune autre action ne change le ticket.

**Réponse `200`**, ticket annulé (`ticket` : même forme qu'un élément de §4.5) :

```json
{
  "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318",
  "outcome": "CANCELLED",
  "ticket": {
    "id": 100,
    "storeId": 1,
    "ticketNumber": 17,
    "requestedVariantId": 42,
    "alternativeVariantId": null,
    "associateName": "Camille",
    "zoneLabel": "Femme",
    "status": "CANCELLED",
    "runnerName": null,
    "createdAt": "2026-12-26T02:10:00.000Z",
    "updatedAt": "2026-12-26T02:11:00.000Z",
    "resolvedAt": "2026-12-26T02:11:00.000Z",
    "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318",
    "requestedVariant": {
      "id": 42,
      "productId": 10,
      "variantSku": "NK-AIR-MAX-90-8-BLK",
      "size": "8",
      "color": "Noir",
      "stockQuantity": 2,
      "isAvailable": true,
      "locationCode": "B-12",
      "updatedAt": "2026-12-26T01:00:00.000Z",
      "product": {
        "id": 10,
        "sku": "NK-AIR-MAX-90",
        "name": "Air Max 90",
        "brand": "Nike",
        "category": "chaussures",
        "imageUrl": "https://cdn.example/air-max-90.jpg"
      }
    },
    "alternativeVariant": null
  }
}
```

**Réponse `200`**, demande annulée avant son arrivée (`ticket` est présent et vaut `null`) :

```json
{
  "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318",
  "outcome": "CANCELLED_BEFORE_CREATION",
  "ticket": null
}
```

Tout `POST /tickets` ultérieur avec cette clé reçoit `409 REQUEST_CANCELLED` (§4.6).

**Réponse `409`**, un runner a déjà répondu ; le message contient le statut courant :

```json
{
  "code": "TICKET_ALREADY_CLAIMED",
  "message": "Le ticket est déjà pris en charge par un runner (statut FOUND).",
  "timestamp": "2026-12-26T02:12:00.000Z"
}
```

**Concurrence.** L'annulation et la création prennent d'abord le même verrou `stores` (§2.4), puis cherchent la clé. Si l'annulation passe la première, aucun ticket n'est créé et rien n'est diffusé. Si la création passe la première, le ticket existe, puis l'annulation le passe à `CANCELLED` et publie `TICKET_UPDATED` (`CANCELLED`) ; aucun ticket ne reste actif. Si l'annulation est committée avant l'envoi du `TICKET_CREATED` ou du push « Nouveau ticket », cet envoi est omis. Sinon, `TICKET_CREATED` et le push partent avant le `TICKET_UPDATED` (`CANCELLED`) : une carte, un carillon ou un push a pu se produire pour un ticket ensuite annulé. Un push envoyé ne peut pas être rappelé.

**Erreurs** : `400 VALIDATION_ERROR` (clé mal formée), `401 UNAUTHORIZED`, `403 FORBIDDEN` (`RUNNER`), `409 TICKET_ALREADY_CLAIMED`.

---

## 5. Contrat WebSocket STOMP

### 5.1 Connexion

| Élément | Valeur |
| --- | --- |
| URL | `/ws` (SockJS autorisé en fallback Spring) |
| Protocole | STOMP 1.2 |
| Heartbeat | obligatoire 10s / 10s (détection de perte réseau en magasin) |

Le handshake HTTP est public. La trame `CONNECT` doit porter l'en-tête STOMP natif `Authorization: Bearer <token>`.

Le client s'abonne ensuite, uniquement aux deux topics du magasin de son JWT, quel que soit son rôle :

- `/topic/stores/{storeId}/tickets`
- `/topic/stores/{storeId}/inventory`

Toute autre destination est refusée, jokers compris (`/topic/stores/*/tickets`). Un refus produit une trame `ERROR`, puis la fermeture de la connexion. L'en-tête `message` porte le code et le corps est au format §1 :

| Cas | `message` |
| --- | --- |
| `CONNECT` sans JWT valide, ou trame envoyée avant `CONNECT` | `UNAUTHORIZED` |
| `SUBSCRIBE` vers un autre magasin ou une autre destination | `FORBIDDEN` |

Le jeton est vérifié au `CONNECT` : une session déjà ouverte n'est pas coupée à son expiration ni à la désactivation du membre.

Aucun message client → serveur n'est requis en v1 (les actions passent par REST). Le serveur pousse uniquement.

### 5.2 Enveloppe commune

Tous les messages ont la même enveloppe. `payload` reprend les objets REST (mêmes noms de champs).

```json
{
  "type": "TICKET_UPDATED",
  "storeId": 1,
  "occurredAt": "2026-12-26T02:12:00.000Z",
  "payload": {}
}
```

### 5.3 Topic `/topic/stores/{storeId}/tickets`

| `type` | Déclencheur | `payload` |
| --- | --- | --- |
| `TICKET_CREATED` | `POST /tickets` | objet ticket §4.5 |
| `TICKET_UPDATED` | `found`, `out-of-stock`, `propose-alternative`, `alternative-response`, `complete`, `cancel`, annulation par `clientRequestId` (§4.22) | objet ticket §4.5 |

Exemple `TICKET_CREATED` :

```json
{
  "type": "TICKET_CREATED",
  "storeId": 1,
  "occurredAt": "2026-12-26T02:10:00.000Z",
  "payload": {
    "id": 100,
    "storeId": 1,
    "ticketNumber": 17,
    "requestedVariantId": 42,
    "alternativeVariantId": null,
    "associateName": "Camille",
    "zoneLabel": "Femme",
    "status": "PENDING",
    "runnerName": null,
    "createdAt": "2026-12-26T02:10:00.000Z",
    "updatedAt": "2026-12-26T02:10:00.000Z",
    "resolvedAt": null,
    "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318",
    "requestedVariant": {
      "id": 42,
      "productId": 10,
      "variantSku": "NK-AIR-MAX-90-8-BLK",
      "size": "8",
      "color": "Noir",
      "stockQuantity": 2,
      "isAvailable": true,
      "locationCode": "B-12",
      "updatedAt": "2026-12-26T01:00:00.000Z",
      "product": {
        "id": 10,
        "sku": "NK-AIR-MAX-90",
        "name": "Air Max 90",
        "brand": "Nike",
        "category": "chaussures",
        "imageUrl": "https://cdn.example/air-max-90.jpg"
      }
    },
    "alternativeVariant": null
  }
}
```

Les clients KDS et Associé appliquent le payload en upsert local (`id` du ticket). Un ticket terminal peut être retiré de la file `ACTIVE`.

### 5.4 Topic `/topic/stores/{storeId}/inventory`

| `type` | Déclencheur | `payload` |
| --- | --- | --- |
| `INVENTORY_UPDATED` | `PATCH /variants/{id}/stock` | objet variante |
| `INVENTORY_UPDATED` | `POST /admin/products/{id}/variants`, `PATCH /admin/variants/{id}` | objet variante |
| `INVENTORY_UPDATED` | `POST /admin/inventory/import` appliqué : un événement par variante créée ou mise à jour, dans l'ordre des lignes | objet variante |
| `INVENTORY_UPDATED` | `POST .../out-of-stock` (effet de bord) | objet variante (`stockQuantity = 0`, `isAvailable = false`) |

```json
{
  "type": "INVENTORY_UPDATED",
  "storeId": 1,
  "occurredAt": "2026-12-26T02:12:00.000Z",
  "payload": {
    "id": 42,
    "productId": 10,
    "variantSku": "NK-AIR-MAX-90-8-BLK",
    "size": "8",
    "color": "Noir",
    "stockQuantity": 0,
    "isAvailable": false,
    "locationCode": "B-12",
    "updatedAt": "2026-12-26T02:12:00.000Z"
  }
}
```

L'écran Associé retire immédiatement la variante des choix demandables. Le sélecteur d'alternatives Runner se met à jour de la même façon.

### 5.5 Ordre et fiabilité

- Publication **après commit** de la transaction REST.
- Sur une même instance, les événements d'un même ticket sont envoyés dans l'ordre de leurs commits : `TICKET_UPDATED` (`CANCELLED`) ne précède jamais le `TICKET_CREATED` du même ticket. Si le ticket est déjà `CANCELLED` quand son `TICKET_CREATED` doit partir, celui-ci est omis (§4.22). Un `TICKET_CREATED` déjà parti avant l'annulation est suivi du `TICKET_UPDATED` (`CANCELLED`). Par prudence, un statut terminal reste définitif pour le client.
- `/out-of-stock` émet d'abord `TICKET_UPDATED`, puis `INVENTORY_UPDATED`.
- En cas de reconnexion, le client recharge `GET /tickets?status=ACTIVE` et `GET /products` : le WebSocket est un canal de fraîcheur, la REST reste la source de vérité.

---

## 6. Objets JSON de référence

### Variante

```json
{
  "id": 42,
  "productId": 10,
  "variantSku": "NK-AIR-MAX-90-8-BLK",
  "size": "8",
  "color": "Noir",
  "stockQuantity": 2,
  "isAvailable": true,
  "locationCode": "B-12",
  "updatedAt": "2026-12-26T01:00:00.000Z"
}
```

### Ticket (champs persistés)

```json
{
  "id": 100,
  "storeId": 1,
  "ticketNumber": 17,
  "requestedVariantId": 42,
  "alternativeVariantId": null,
  "associateName": "Camille",
  "zoneLabel": "Femme",
  "status": "PENDING",
  "runnerName": null,
  "createdAt": "2026-12-26T02:10:00.000Z",
  "updatedAt": "2026-12-26T02:10:00.000Z",
  "resolvedAt": null,
  "clientRequestId": "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318"
}
```

### Statuts ENUM

`PENDING` · `FOUND` · `OUT_OF_STOCK` · `ALTERNATIVE_PROPOSED` · `ALTERNATIVE_ACCEPTED` · `ALTERNATIVE_DECLINED` · `COMPLETED` · `CANCELLED`

---

## 7. Notifications Web Push

Complément du WebSocket pour les appareils dont l'application est en arrière-plan. Envoi **après commit**, asynchrone et sans garantie : un échec n'affecte jamais la réponse REST.

| Déclencheur | Destinataires | `title` | `body` | `url` |
| --- | --- | --- | --- | --- |
| `POST /tickets` | `RUNNER` du magasin | `Nouveau ticket #17` | `Air Max 90 · 8 · Noir (B-12)` | `/runner` |
| `/found` | `ASSOCIATE` concernés | `Ticket #17 trouvé` | `Air Max 90 · 8 · Noir est prêt` | `/floor` |
| `/out-of-stock` | `ASSOCIATE` concernés | `Ticket #17 en rupture` | `Air Max 90 · 8 · Noir est en rupture de stock` | `/floor` |
| `/propose-alternative` | `ASSOCIATE` concernés | `Alternative proposée (#17)` | `Air Max 90 · 8.5 · Noir proposée` | `/floor` |

- `ASSOCIATE` concernés : `subscriberName` égal à l'`associateName` du ticket (insensible à la casse), ou `null`.
- `(locationCode)` est omis si l'emplacement est absent ou vide.
- Après `ALTERNATIVE_ACCEPTED`, `/found` et `/out-of-stock` décrivent la variante alternative.
- Un retry idempotent (§3.3) n'envoie rien.
- Si le service push répond `404` ou `410`, l'abonnement est supprimé.

Message reçu par le service worker :

```json
{
  "title": "Nouveau ticket #17",
  "body": "Air Max 90 · 8 · Noir (B-12)",
  "url": "/runner",
  "ticketId": 100,
  "tag": "ticket-17"
}
```

---

## 8. Authentification et autorisations

### 8.1 Jeton

JWT signé en HS256, obtenu par §4.19 et envoyé dans `Authorization: Bearer <token>`.

| Claim | Contenu |
| --- | --- |
| `sub` | Identifiant du membre (chaîne) |
| `storeId`, `storeCode` | Magasin du membre |
| `name` | Nom affiché, valeur par défaut de `associateName` et `runnerName` |
| `role` | `ASSOCIATE`, `RUNNER` ou `MANAGER` |
| `iat`, `exp` | Émission et expiration, en secondes |

| Variable d'environnement | Défaut | Description |
| --- | --- | --- |
| `JWT_SECRET` | secret de développement | 32 octets minimum, sinon l'application ne démarre pas. Absent ou égal au défaut : avertissement au démarrage. **À définir en production** : le défaut est public. |
| `JWT_EXPIRATION_HOURS` | `12` | Durée de vie, en heures entières (`>= 1`) |

### 8.2 Validité et révocation

`401 UNAUTHORIZED` si le jeton est absent, mal formé, mal signé ou expiré. À chaque requête, le serveur vérifie aussi que le membre est toujours actif, avec le même rôle : une désactivation ou un changement de rôle prend effet immédiatement et impose une reconnexion. Changer un PIN ou un nom ne révoque pas les jetons déjà émis.

### 8.3 Cloisonnement par magasin

Le magasin visé doit être celui du JWT, y compris pour un `MANAGER`.

| Magasin visé par | Autre magasin | Inexistant |
| --- | --- | --- |
| `storeId` (query, chemin ou corps) | `403 FORBIDDEN` | `404 STORE_NOT_FOUND` |
| Produit, variante, ticket ou membre désigné dans le chemin | `403 FORBIDDEN` | `404` de l'entité |
| Abonnement push à supprimer | `403 FORBIDDEN` | `204` |
| `requestedVariantId`, `alternativeVariantId`, `excludeVariantId` | `404 VARIANT_NOT_FOUND` (§2.1) | `404 VARIANT_NOT_FOUND` |

### 8.4 Rôles

| Endpoint | `ASSOCIATE` | `RUNNER` | `MANAGER` |
| --- | :-: | :-: | :-: |
| `GET /auth/me` | ✓ | ✓ | ✓ |
| `GET /products` | ✓ | ✓ | ✓ |
| `GET /products/lookup` | ✓ | — | ✓ |
| `GET /products/{id}/alternatives` | — | ✓ | ✓ |
| `PATCH /variants/{id}/stock` | — | ✓ | ✓ |
| `GET /tickets` | ✓ | ✓ | ✓ |
| `POST /tickets` | ✓ | — | ✓ |
| `POST /tickets/{id}/cancel`, `/alternative-response`, `POST /tickets/by-client-request/{clientRequestId}/cancel` | ✓ | — | ✓ |
| `POST /tickets/{id}/found`, `/out-of-stock`, `/propose-alternative`, `/complete` | — | ✓ | ✓ |
| `GET /push/vapid-public-key` | ✓ | ✓ | ✓ |
| `POST /push/subscribe` | `role = ASSOCIATE` | `role = RUNNER` | ✓ |
| `DELETE /push/subscribe` | ✓ | ✓ | ✓ |
| `GET /stores/{storeId}/stats/today` | ✓ | ✓ | ✓ |
| `/admin/**` (équipe, catalogue, import d'inventaire) | — | — | ✓ |

Publics : `GET /health`, `GET /stores`, `POST /auth/pin-login` et le handshake `/ws`.
