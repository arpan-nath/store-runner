# Stats

Any signed-in role can open today's store stats: counts, average response, out-of-stock rate.

## Sub-features

- `stats-open` shows `Stats du jour`.
- `stats-refresh` reloads with `Actualiser`.
- `stats-empty` shows `Aucune demande aujourd'hui.` when the store has no tickets that day.

## How to get to it (user POV)

- Home → `Stats du jour` → `/stats`.

## Driving it with Playwright

Preconditions:

- Any role. Optional: create and complete a ticket first so totals are non-zero.

- **Open.** Tap `Stats du jour`. Heading `Stats du jour` and a date.
- **Refresh.** Tap `Actualiser`. Page stays on stats.
- **Proof.** Screenshot of the stats page.

## Gotchas

- Stats are per store of the JWT, not global.
- A failed fetch shows `Stats non actualisées. Vérifiez le réseau.`
