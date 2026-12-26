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

Horodatages : ISO-8601 UTC (`2026-12-26T02:20:00.000Z`).  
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
| 404 | `STORE_NOT_FOUND` | `storeId` inconnu |
| 404 | `PRODUCT_NOT_FOUND` | `productId` inconnu |
| 404 | `VARIANT_NOT_FOUND` | `variantId` inconnu |
| 404 | `TICKET_NOT_FOUND` | `ticketId` inconnu |
| 409 | `VARIANT_OUT_OF_STOCK` | Garde-fou stock : `stockQuantity <= 0` **ou** `isAvailable = false` |
| 409 | `INVALID_TICKET_TRANSITION` | Transition d'état interdite |
| 409 | `ALTERNATIVE_INVALID` | Alternative hors produit, identique à la variante demandée, ou magasin différent |
| 409 | `TICKET_ALREADY_RESOLVED` | Action sur un ticket terminal (`OUT_OF_STOCK`, `COMPLETED`, `CANCELLED`) |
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

### 2.3 Zéro texte libre

`associateName`, `zoneLabel` et `runnerName` proviennent de listes prédéfinies côté client (badges / zones du magasin). L'API exige des chaînes non vides, sans imposer le catalogue.

### 2.4 Numérotation KDS

`ticketNumber` est un entier monotone **par magasin**, attribué à la création. Affichage KDS : `#001`, `#002`, …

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
                     ┌────┼──────────────┐
                     │    │              │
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

`CANCELLED` est réservé (aucun endpoint public en v1). Un ticket `CANCELLED` est terminal.

### 3.1 Transitions autorisées

| Action | Depuis | Vers | Effets |
| --- | --- | --- | --- |
| `POST /tickets` | — | `PENDING` | Crée le ticket si la variante est demandable |
| `POST .../found` | `PENDING` | `FOUND` | `runnerName` obligatoire |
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

### 3.2 Transitions interdites (extrait)

Toute transition absente du tableau §3.1 est interdite et renvoie `409 INVALID_TICKET_TRANSITION` (ou `409 TICKET_ALREADY_RESOLVED` si le ticket est déjà terminal).

| Depuis | Action | Résultat |
| --- | --- | --- |
| `PENDING` | `/complete` | `INVALID_TICKET_TRANSITION` |
| `PENDING` | `/alternative-response` | `INVALID_TICKET_TRANSITION` |
| `FOUND` | `/found`, `/out-of-stock`, `/propose-alternative`, `/alternative-response` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_PROPOSED` | `/found`, `/out-of-stock`, `/propose-alternative`, `/complete` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_ACCEPTED` | `/propose-alternative`, `/alternative-response`, `/complete` | `INVALID_TICKET_TRANSITION` |
| `ALTERNATIVE_DECLINED` | `/alternative-response`, `/complete` | `INVALID_TICKET_TRANSITION` |
| `OUT_OF_STOCK` | toute action | `TICKET_ALREADY_RESOLVED` |
| `COMPLETED` | toute action | `TICKET_ALREADY_RESOLVED` |
| `CANCELLED` | toute action | `TICKET_ALREADY_RESOLVED` |

`/complete` n'est autorisé que depuis `FOUND` : le runner doit d'abord confirmer « J'ai l'item ».

---

## 4. Endpoints REST

Préfixe commun : `/api/v1`.  
`Content-Type: application/json` sur les corps.  
Pas d'authentification en v1 (ajout ultérieur).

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

| Param | Type | Description |
| --- | --- | --- |
| `excludeVariantId` | number | Variante à exclure (en général `requestedVariantId`) |

**Règles de sélection**

- Même `productId`
- `id != excludeVariantId`
- `stockQuantity > 0 AND isAvailable = true`
- Tri : `size` puis `color`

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
  "zoneLabel": "Femme"
}
```

| Champ | Type | Règles |
| --- | --- | --- |
| `storeId` | number | requis, magasin existant |
| `requestedVariantId` | number | requis, variante du même magasin |
| `associateName` | string | requis, non vide, max 80 |
| `zoneLabel` | string | requis, non vide, max 80 |

**Réponse `201`** : objet ticket (même forme qu'un élément de §4.5), `status = PENDING`.

**Garde-fou** : si la variante a `stockQuantity <= 0` ou `isAvailable = false` → **`409 VARIANT_OUT_OF_STOCK`**. Aucun ticket n'est créé.

Après succès : événement WebSocket ticket `TICKET_CREATED`.

**Erreurs** : `400 VALIDATION_ERROR`, `404 STORE_NOT_FOUND`, `404 VARIANT_NOT_FOUND`, `409 VARIANT_OUT_OF_STOCK`.

---

### 4.7 `POST /api/v1/tickets/{ticketId}/found`

Action Runner : « J'ai l'item ».

**Corps**

```json
{
  "runnerName": "Alex"
}
```

**Réponse `200`** : ticket `status = FOUND`.

Transitions : `PENDING` \| `ALTERNATIVE_ACCEPTED` \| `ALTERNATIVE_DECLINED` → `FOUND`.

Événement : `TICKET_UPDATED`.

**Erreurs** : `400`, `404 TICKET_NOT_FOUND`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.8 `POST /api/v1/tickets/{ticketId}/out-of-stock`

Action Runner : « Je n'ai pas l'item ». Effet de bord atomique §2.2.

**Corps**

```json
{
  "runnerName": "Alex"
}
```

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
    "resolvedAt": "2026-12-26T02:12:00.000Z"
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

Événements : `TICKET_UPDATED` **et** `INVENTORY_UPDATED`.

**Erreurs** : `400`, `404 TICKET_NOT_FOUND`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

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

Règles sur `alternativeVariantId` :

- Existe, même produit que `requestedVariantId`, même magasin
- Différent de `requestedVariantId`
- Demandable (`stockQuantity > 0 AND isAvailable = true`), sinon `409 VARIANT_OUT_OF_STOCK`
- Sinon (autre produit, même variante) → `409 ALTERNATIVE_INVALID`

**Réponse `200`** : ticket `status = ALTERNATIVE_PROPOSED`, `alternativeVariantId` renseigné.

Transitions : `PENDING` \| `ALTERNATIVE_DECLINED` → `ALTERNATIVE_PROPOSED`.

Événement : `TICKET_UPDATED`. L'écran Associé affiche la proposition (accepter / refuser en 1 tap).

**Erreurs** : `400`, `404 TICKET_NOT_FOUND`, `404 VARIANT_NOT_FOUND`, `409 VARIANT_OUT_OF_STOCK`, `409 ALTERNATIVE_INVALID`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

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

Uniquement depuis `ALTERNATIVE_PROPOSED`.

Événement : `TICKET_UPDATED`.

**Erreurs** : `400`, `404 TICKET_NOT_FOUND`, `409 VARIANT_OUT_OF_STOCK`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

### 4.11 `POST /api/v1/tickets/{ticketId}/complete`

Clôture après remise de l'article à l'associé.

**Corps** (optionnel)

```json
{
  "runnerName": "Alex"
}
```

Si `runnerName` est omis, la valeur déjà présente est conservée.

**Réponse `200`** : ticket `status = COMPLETED`, `resolvedAt` renseigné.

Uniquement depuis `FOUND`.

Événement : `TICKET_UPDATED`.

**Erreurs** : `400`, `404 TICKET_NOT_FOUND`, `409 INVALID_TICKET_TRANSITION`, `409 TICKET_ALREADY_RESOLVED`.

---

## 5. Contrat WebSocket STOMP

### 5.1 Connexion

| Élément | Valeur |
| --- | --- |
| URL | `/ws` (SockJS autorisé en fallback Spring) |
| Protocole | STOMP 1.2 |
| Heartbeat | recommandé 10s / 10s |

Le client s'abonne après `CONNECT` :

- `/topic/stores/{storeId}/tickets`
- `/topic/stores/{storeId}/inventory`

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
| `TICKET_UPDATED` | `found`, `out-of-stock`, `propose-alternative`, `alternative-response`, `complete` | objet ticket §4.5 |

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
  "resolvedAt": null
}
```

### Statuts ENUM

`PENDING` · `FOUND` · `OUT_OF_STOCK` · `ALTERNATIVE_PROPOSED` · `ALTERNATIVE_ACCEPTED` · `ALTERNATIVE_DECLINED` · `COMPLETED` · `CANCELLED`
