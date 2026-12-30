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

## 2026-12-30 — Envoi de la trame ERROR STOMP avant fermeture

- Question : pourquoi `StompAuthTest` échoue-t-il par intermittence en attendant une trame ERROR, et comment rendre le refus fiable ?
- Options : A / attendre seulement dans le test que l'envoi de `CONNECTED` soit terminé. B / différer la fermeture serveur `PROTOCOL_ERROR` jusqu'à ce que les envois de la session aient vidé leur tampon.
- Mesure : avant correction, sous 16 processus CPU sur 8 CPU, 3 exécutions de `StompAuthTest` sur 10 échouent. Test instrumenté : 4 connexions sur 300 perdent la trame ERROR, et 3/3 quand `SUBSCRIBE` arrive pendant l'envoi de `CONNECTED`. Après correction, les 24 tests de `StompAuthTest`, dont le test de cet ordre forcé en WebSocket natif et SockJS, passent.
- Choix : B.
- Pourquoi : Spring met `ERROR` dans le tampon de `ConcurrentWebSocketSessionDecorator` si un autre envoi est en cours, puis ferme immédiatement la session et perd cette trame. La fermeture différée est faite par le dernier envoi terminé, sans sleep et sans bloquer de thread. Les limites d'envoi et l'ordre des publications sont conservés. Dans les tests, l'abonnement accepté attend l'enregistrement effectif par le broker, et une fermeture sans erreur fait échouer le test immédiatement.
- Preuve : `cd backend && ./mvnw -B test -Dtest=StompAuthTest,FlushBeforeCloseSessionTest,StompEventsTest`.
