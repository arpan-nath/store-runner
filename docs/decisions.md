# Journal des décisions

Une entrée par choix tranché par la recherche empirique. Garder le texte court.

## Modèle

```
## AAAA-MM-JJ — Titre court

- Question :
- Options : A / B
- Mesure : (contre project-goals, chiffres)
- Choix :
- Pourquoi :
- Preuve : (commande, test, capture, vidéo)
```

## Entrées

## 2026-12-29 — Création de ticket idempotente

- Question : comment réessayer `POST /tickets` après une coupure réseau sans perdre la demande ni créer de doublon ?
- Options : A / clé `clientRequestId` recherchée sous le verrou du magasin, avec contrainte unique en dernier recours. B / contrainte unique seule, en rattrapant chaque violation. B n'a pas été construite : le verrou `stores` existe déjà pour `ticketNumber`, A n'ajoute qu'une lecture indexée.
- Mesure : 100 envois simultanés avec la même clé, 5 répétitions : 1 ticket, 1 réponse `201`, 99 réponses `200`, 1 événement `TICKET_CREATED`. Même résultat sur H2 et MySQL 8.4.
- Choix : A.
- Pourquoi :
  - Ordre des verrous inchangé (magasin, variante, ticket). La clé est lue après le verrou du magasin, donc le commit du gagnant est visible en READ COMMITTED, et avant la variante, donc un rejeu ne repasse pas le garde-fou stock.
  - Si la contrainte `(store_id, client_request_id)` est quand même violée, la transaction est annulée sans événement, puis une nouvelle relit le ticket du gagnant.
  - Le contenu comparé est celui qui est stocké : un `associateName` omis vaut le nom du JWT. Un contenu différent renvoie `409 IDEMPOTENCY_KEY_REUSED` plutôt que de masquer une erreur du client.
  - L'UUID est validé en String (8-4-4-4-12), puis stocké en minuscules : `UUID.fromString` seul accepte `1-1-1-1-1`.
- Preuve : `cd backend && ./mvnw -B test` (`IdempotentTicketCreateTest`, `Sprint3MigrationTest`, `WebPushTest`), rejoué sur MySQL 8.4 avec `TEST_DB_URL`.
