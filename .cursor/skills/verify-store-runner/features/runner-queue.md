# Runner queue

The backstore runner sees live tickets and answers with found, out of stock, alternative, then delivered.

## Sub-features

- `runner-empty` shows `Aucune demande en attente` when the queue is empty.
- `runner-found` marks `J'ai l'item` (`FOUND`).
- `runner-deliver` marks `Livré` (`COMPLETED`) after found.
- `runner-oos` marks `Je n'ai pas l'item` and zeros that variant.
- `runner-propose` opens `Alternatives en stock` and sends a proposal.
- `runner-alert` shows `Nouvelle demande #…` when a ticket arrives.

## How to get to it (user POV)

- Home → `Runner Backstore` → `/runner`.
- Act on a ticket card named by its number (`#001`).

## Driving it with Playwright

Preconditions:

- Runner on `/runner`. Associate can create tickets from `/floor`.

- **Found then deliver.** Associate sends `Air Max 90` `8` `Noir`. Runner sees the card. Tap `J'ai l'item`. Status becomes found. Tap `Livré`. Card leaves the active queue. Associate gets toast `{number} : article trouvé, il arrive` on found.
- **Out of stock.** New ticket on an in-stock variant. Runner taps `Je n'ai pas l'item`. Ticket leaves the queue. Floor catalog shows that variant as `Rupture`.
- **Propose.** New ticket. Tap `Proposer une alternative`, pick a listed size/color. Card shows `En attente de réponse de l'associé…`.
- **Proof.** Screenshot of the queue with the ticket, then of the empty or updated queue after the action. Confirm the associate view.

## Gotchas

- There is no separate claim button. The first successful runner action is decided by the server.
- Sound toggle `Son coupé` / `Son activé` may need a tap to unlock audio.
- Push may read `Push non configuré`.
- After out-of-stock, sibling tickets on the same variant stay open.
