# Stock

Runners and managers correct quantity and availability. Associates cannot open `/stock`.

## Sub-features

- `stock-plus` increases quantity.
- `stock-minus` decreases quantity.
- `stock-zero` sets quantity to 0.
- `stock-toggle` flips availability.

## How to get to it (user POV)

- Home → `Stock rapide` → `/stock`.

## Driving it with Playwright

Preconditions:

- Runner or manager session.

- **Open.** Tap `Stock rapide`. Heading `Stock rapide`.
- **Plus.** On `Air Max 90`, tap `Ajouter 1 : NK-AIR-MAX-90-8-BLK`. Quantity output increases by 1.
- **Toggle.** Tap `Disponibilité : NK-AIR-MAX-90-8-BLK`. Badge becomes `Bloquée` or `Demandable`.
- **Proof.** Screenshot of the variant row after the change. Reload and confirm the value stuck.

## Gotchas

- Associate opening `/stock` is denied.
- Setting quantity 0 makes the variant not requestable on the floor.
