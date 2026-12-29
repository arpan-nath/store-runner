# Floor request

A floor associate requests an in-stock variant in a few taps. The ticket appears on the associate's active list and on the runner queue. The associate can cancel while the ticket is still `PENDING`.

## Sub-features

- `floor-send` creates a ticket from a variant button.
- `floor-oos-blocked` cannot request a variant marked `Rupture`.
- `floor-list` shows the ticket under `Mes demandes`.
- `floor-cancel` cancels a `PENDING` ticket.
- `floor-to-runner` the same ticket appears on `/runner`.

## How to get to it (user POV)

- Home → `Associé Plancher` → `/floor`.
- Choose zone, optionally search, tap a size/color button.

## Driving it with Playwright

Preconditions:

- Associate session on `/floor`. Runner session on `/runner` in a second context.
- `Air Max 90` size `8` `Noir` is requestable.

- **Open floor.** From home tap `Associé Plancher`. Heading area shows `Zone` and catalog.
- **Send.** Tap the button named `Demander Air Max 90, taille 8, Noir`. Toast `Demande #… envoyée au runner`. The variant button shows `Envoyé` briefly.
- **See on floor.** `Mes demandes` lists the ticket number, `Air Max 90`, `Taille 8, Noir`.
- **See on runner.** Runner context shows the same `#` with `J'ai l'item`. Record timestamps if measuring the 2 second goal.
- **Cancel.** On a fresh `PENDING` ticket, tap `Annuler la demande #…`. Ticket leaves the active list. Runner queue no longer shows it as actionable.
- **Blocked variant.** `Air Max 90` size `9` `Noir` button is disabled, name includes `rupture`.
- **Proof.** Screenshots of floor after send and runner queue with the same number.

## Gotchas

- A double tap is locked for 1.5s after send (`SENT_LOCK_MS`); that is UI debounce, not the server claim lock.
- Cancel after a runner has acted shows `Le runner a déjà pris ce ticket.`
- Search placeholder is `Nom, marque ou SKU`.
- There is no offline outbox: if send fails on network, the associate must retry. See [reconnect](./reconnect.md).
