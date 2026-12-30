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
- Mesure : 120 courses création / annulation par exécution (100 avec une annulation, 20 avec cinq), 0 ticket actif restant à chaque fois, sur H2 et MySQL 8.4.6. Suite complète : 960 tests verts sur H2 et sur MySQL 8.4.6. Classe de course relancée 5 fois sous charge CPU : 0 échec ; le `TICKET_CREATED` d'un ticket déjà annulé a été omis 16 fois au total (6, 4, 1, 1, 4), et aucun `TICKET_UPDATED` (`CANCELLED`) n'a été suivi d'un `TICKET_CREATED`. Avant correctif, `backend-ci` de la PR #21 avait échoué 2 fois sur 100 pour cette inversion : pendant `afterCommit`, le contexte de persistance de la création est encore lié au thread, et la relecture JPA renvoyait l'entité en cache, encore `PENDING`. Le statut est désormais lu en SQL direct.
- Choix : A, avec `POST /tickets/by-client-request/{clientRequestId}/cancel`.
- Pourquoi :
  - Chemin : le téléphone n'a pas encore de `ticketId`. `by-client-request` évite de confondre une clé avec un `ticketId`, et le magasin vient du JWT.
  - Verrou commun : création et annulation verrouillent d'abord `stores`, puis cherchent la clé. L'une voit donc toujours le commit de l'autre. L'ordre magasin, variante, ticket est inchangé.
  - Table séparée : `tickets` ne contient que de vraies demandes, donc la file, les statistiques et la numérotation n'ont rien à filtrer.
  - `409 REQUEST_CANCELLED` au `POST` tardif : le client doit distinguer « acceptée » de « annulée », ce qu'un `200` masquerait. `410` désigne une ressource qui a existé ; `409` est déjà la famille des conflits d'état.
  - `409 TICKET_ALREADY_CLAIMED` si un runner a répondu : le message donne le statut courant.
- Garanties et limites :
  - Annulation gagnante (elle obtient le verrou `stores` avant le `POST`) : aucun ticket, aucun `TICKET_CREATED`, aucun push. Garanti.
  - Dans tous les cas, aucun ticket ne reste actif : un ticket créé par un `POST` gagnant finit `CANCELLED`, et les écrans connectés reçoivent `TICKET_UPDATED` (`CANCELLED`).
  - `POST` gagnant : le ticket est committé avant l'annulation. Si l'annulation est committée avant l'envoi du `TICKET_CREATED`, ou avant l'envoi asynchrone du push « Nouveau ticket », cet envoi est omis et le runner ne voit rien. Les envois d'un même ticket sont sérialisés par un verrou en mémoire : un `TICKET_CREATED` omis n'est jamais précédé d'un `TICKET_UPDATED`.
  - Limite, `POST` gagnant : si le `TICKET_CREATED` ou le push est déjà parti quand l'annulation est committée, le runner a pu voir une carte, entendre un carillon ou recevoir un push pour un ticket ensuite annulé. Le `TICKET_UPDATED` (`CANCELLED`) suit, mais un push envoyé ne peut pas être rappelé. **Cela s'écarte de l'objectif d'Arpan « jamais de ticket fantôme »** : le fantôme est bref et corrigé ensuite sur les écrans connectés, mais il reste possible dans ce cas.
  - Les verrous d'envoi sont locaux à l'instance : avec plusieurs instances backend, l'ordre entre instances n'est pas garanti. Le déploiement actuel n'en a qu'une.
  - Les pierres tombales ne sont pas purgées : une ligne par demande annulée avant son arrivée.
- Option non implémentée pour fermer ce cas : un court délai de grâce (par exemple 300 à 500 ms) avant l'envoi du `TICKET_CREATED` et du push « Nouveau ticket », avec relecture du statut à la fin du délai ; si le ticket est alors `CANCELLED`, rien n'est envoyé. Côté runner, le carillon pourrait aussi n'être joué qu'après ce délai si le ticket est toujours actif. Coût : chaque nouveau ticket serait visible et notifié plus tard, du même délai, ce qui réduit la marge sur l'objectif « visible au backstore en moins de 2 s ». Aucun délai n'a été mesuré, ni la fréquence réelle des annulations pendant ce délai. À trancher par Arpan.
- Preuve : `cd backend && ./mvnw -B test` (`CancelByClientRequestIdTest`).

## 2026-12-30 — Envoi de la trame ERROR STOMP avant fermeture

- Question : pourquoi `StompAuthTest` échoue-t-il par intermittence en attendant une trame ERROR, et comment rendre le refus fiable ?
- Options : A / attendre seulement dans le test que l'envoi de `CONNECTED` soit terminé. B / différer la fermeture serveur `PROTOCOL_ERROR` jusqu'à ce que les envois de la session aient vidé leur tampon.
- Mesure : avant correction, sous 16 processus CPU sur 8 CPU, 3 exécutions de `StompAuthTest` sur 10 échouent. Test instrumenté : 4 connexions sur 300 perdent la trame ERROR, et 3/3 quand `SUBSCRIBE` arrive pendant l'envoi de `CONNECTED`. Après correction, les 24 tests de `StompAuthTest`, dont le test de cet ordre forcé en WebSocket natif et SockJS, passent.
- Choix : B.
- Pourquoi : Spring met `ERROR` dans le tampon de `ConcurrentWebSocketSessionDecorator` si un autre envoi est en cours, puis ferme immédiatement la session et perd cette trame. La fermeture différée est faite par le dernier envoi terminé, sans sleep et sans bloquer de thread. Les limites d'envoi et l'ordre des publications sont conservés. Dans les tests, l'abonnement accepté attend l'enregistrement effectif par le broker, et une fermeture sans erreur fait échouer le test immédiatement.
- Preuve : `cd backend && ./mvnw -B test -Dtest=StompAuthTest,FlushBeforeCloseSessionTest,StompEventsTest`.
