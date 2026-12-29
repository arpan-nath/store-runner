# Floor alternative response

When a runner proposes another size or color, the associate who owns the ticket accepts or declines in one tap.

## Sub-features

- `alt-banner` shows `Alternative proposée` for that associate.
- `alt-accept` accepts; runner then sees `Alternative acceptée : prendre cet article`.
- `alt-decline` declines; runner can act again on the original request.

## How to get to it (user POV)

- Runner proposes an alternative (see [runner queue](./runner-queue.md)).
- Associate stays on `/floor`. A violet banner appears.

## Driving it with Playwright

Preconditions:

- Associate and runner sessions. A `PENDING` ticket for `Air Max 90` size `8` `Noir`. Another in-stock variant of the same product exists (size `8.5` `Noir`).

- **Propose.** Runner taps `Proposer une alternative`, then `Proposer taille 8.5, Noir`.
- **Banner.** Associate sees `Alternative proposée` with `Accepter` and `Refuser`.
- **Accept path.** Tap `Accepter`. Banner disappears. Runner card shows the alternative item.
- **Decline path.** On a new ticket, propose then `Refuser`. Runner can tap `J'ai l'item` on the original variant.
- **Proof.** Screenshots of the banner and of the runner card after the answer.

## Gotchas

- Only the associate whose name is on the ticket sees the banner.
- Accept is disabled if the alternative is no longer requestable (`Cette alternative n'est plus en stock...`).
