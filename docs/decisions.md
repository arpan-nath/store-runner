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

## 2026-12-30 — Annulation par clientRequestId, sans ticket fantôme

- Question : comment annuler une demande que le téléphone ne connaît que par sa clé, y compris quand l'annulation arrive avant le `POST /tickets` ?
- Options : A / pierre tombale dans une table séparée, écrite sous le verrou `stores` que prend déjà la création. B / créer un ticket directement `CANCELLED`. C / annuler seulement côté téléphone. B et C n'ont pas été construites : B exige une variante et un `ticketNumber` que l'annulation ne connaît pas, C ne couvre pas un `POST` déjà parti dont la réponse s'est perdue.
- Mesure : 120 courses création / annulation par exécution (100 avec une annulation, 20 avec cinq), 0 ticket actif restant à chaque fois. H2, après sérialisation des envois : annulation gagnante 64 fois (0 ticket, 0 événement, 0 push), création gagnante 56 fois (1 ticket `CANCELLED`, `TICKET_UPDATED` (`CANCELLED`) en dernier, 55 push « Nouveau ticket »). MySQL 8.4.6 : annulation gagnante 61 fois, création gagnante 59 fois, 59 push. `TICKET_UPDATED` publié avant `TICKET_CREATED` : 0 fois sur les deux moteurs. Suite complète : 959 tests verts sur H2 et sur MySQL 8.4.6.
- Choix : A, avec `POST /tickets/by-client-request/{clientRequestId}/cancel`.
- Pourquoi :
  - Chemin : le téléphone n'a pas encore de `ticketId`. `by-client-request` évite de confondre une clé avec un `ticketId`, et le magasin vient du JWT.
  - Verrou commun : création et annulation verrouillent d'abord `stores`, puis cherchent la clé. L'une voit donc toujours le commit de l'autre. L'ordre magasin, variante, ticket est inchangé.
  - Table séparée : `tickets` ne contient que de vraies demandes, donc la file, les statistiques et la numérotation n'ont rien à filtrer.
  - `409 REQUEST_CANCELLED` au `POST` tardif : le client doit distinguer « acceptée » de « annulée », ce qu'un `200` masquerait. `410` désigne une ressource qui a existé ; `409` est déjà la famille des conflits d'état.
  - `409 TICKET_ALREADY_CLAIMED` si un runner a répondu : le message donne le statut courant.
- Garanties et limites :
  - L'annulation obtient le verrou avant le `POST` : aucun ticket, aucun `TICKET_CREATED`, aucun push. Garanti.
  - Le `POST` obtient le verrou avant l'annulation : le ticket est committé, puis l'annulation le passe à `CANCELLED` et publie `TICKET_UPDATED`, qui permet aux écrans connectés de retirer la carte. Aucun ticket ne reste actif.
  - Envois sérialisés par ticket : les `TICKET_CREATED` et `TICKET_UPDATED` d'un même ticket sont envoyés sous un même verrou en mémoire, par bandes de 64 verrous. `TICKET_UPDATED` (`CANCELLED`) ne peut donc plus précéder le `TICKET_CREATED` du même ticket.
  - Si l'annulation est committée avant l'envoi du `TICKET_CREATED`, ou avant l'envoi asynchrone du push « Nouveau ticket », cet envoi est omis : le serveur relit le statut juste avant d'envoyer. Le runner ne voit alors rien.
  - Limite : si le `TICKET_CREATED` ou le push est déjà parti quand l'annulation est committée, une carte, un carillon ou un push bref a pu se produire, suivi du `TICKET_UPDATED` (`CANCELLED`). Le serveur ne peut pas rappeler un push envoyé. Aucun délai n'est ajouté pour masquer ce cas : l'objectif est un ticket visible en moins de 2 s.
  - Les verrous d'envoi sont locaux à l'instance : avec plusieurs instances backend, l'ordre entre instances n'est pas garanti. Le déploiement actuel n'en a qu'une.
  - Les pierres tombales ne sont pas purgées : une ligne par demande annulée avant son arrivée.
- Preuve : `cd backend && ./mvnw -B test` (`CancelByClientRequestIdTest`).
