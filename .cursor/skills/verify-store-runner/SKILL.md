---
name: verify-store-runner
description: Drive the real Store Runner app (floor associate PWA and backstore runner KDS) and capture proof. Use when verifying a PR, proving a ticket flow, or checking that a floor request reaches the backstore.
---

# Verify Store Runner

Store Runner is a Next.js PWA plus a Java Spring Boot API. Floor associates send item requests; backstore runners treat the queue like a kitchen display. This skill drives the real UI. Read [`features/README.md`](features/README.md) before exercising a flow.

Never invent a missing flow. If the map marks it missing, report that.

## Launch

From the repo root:

```bash
.cursor/skills/verify-store-runner/scripts/launch.sh
```

Ready when the script prints `ready backend=... frontend=...`. Backend health is `GET http://localhost:8080/api/v1/health`. Frontend login is `http://localhost:3000/login`. Use `localhost`, not `127.0.0.1`: CORS allows `http://localhost:3000` only. Flyway applies schema and demo seed on backend start (`MTL-01`, `LAV-01`).

Demo PINs on the login screen (`Codes démo`): associate `1111`, runner `2222`, manager `9999`. Default store for proof: `MTL-01`.

Two verification runs must not share ports 8080/3000. Launch refuses to start if those ports already answer.

Teardown: [Cleanup](#cleanup).

## Doctor

```bash
.cursor/skills/verify-store-runner/scripts/doctor.sh
```

Pass means: backend health JSON, seed store `MTL-01`, frontend `/login` HTML. Run this first whenever anything looks off. Do not drive an instance this run did not start, unless doctor passes and the ports belong to this checkout.

## Drive

Harness: Playwright against `http://localhost:3000`. Prefer accessible names (French UI by default). Locale toggle is the `FR`/`EN` button.

Install once per machine if needed:

```bash
npx --yes playwright install chromium
```

Login recipe (every authenticated flow starts here):

1. Open `/login`.
2. Choose store `MTL-01 · …` in the `Magasin` combobox if it is not already selected.
3. Optionally open `Codes démo` and tap `Associé 1111` / `Runner 2222` / `Manager 9999`, or tap digits then `Valider`.
4. Home shows `Bonjour {name}` and role cards.

Then follow the matching file under `features/`. Use two browser contexts for floor + runner so WebSocket updates are visible on both.

Selectors that stay stable:

- Login: heading `Connexion`, group `Code PIN`, button `Valider`
- Floor request: button whose name starts with `Demander {product}, taille {size}, {color}`
- Runner ticket: `article` named `#001` (zero-padded `ticketNumber`)
- Runner actions: `J'ai l'item`, `Je n'ai pas l'item`, `Proposer une alternative`, `Livré`
- Connection: `[data-testid=connection-status]`

## Evidence

Proof directory: `.verify-artifacts/<run-id>/` (gitignored). Copy the same files to `/opt/cursor/artifacts/` when that directory exists.

A proof includes:

- the user action (click/tap), not an internal setter
- the resulting state on the other surface when the flow crosses floor ↔ backstore
- a screenshot or video of the real app, plus test output when a Backend race is in scope

Never-break checks:

1. Floor send → runner queue shows the same ticket number and item, in under 2 seconds when measuring the goal.
2. Two runner sessions acting on the same ticket: at most one distinct claim. Current server rule (`docs/api-contract.md` §3.3): a second identical `/found` is an idempotent `200`; a competing different action gets `409`. Record `runnerName` on the ticket. The project goal asks for 100 trials; `ConcurrencyTest` currently repeats 15.

Capture the action and the result, not only the last screen.

## Cleanup

```bash
.cursor/skills/verify-store-runner/scripts/cleanup.sh
```

Kills only the tmux sessions recorded by `launch.sh`. Does not delete `.verify-artifacts/`. Does not stop MySQL.

## Helpers

| Script | Role |
| --- | --- |
| `scripts/launch.sh` | MySQL DB, backend, frontend; wait until usable |
| `scripts/doctor.sh` | Read-only health |
| `scripts/cleanup.sh` | Stop launched processes |

## Missing today (do not fake)

- Offline send queue: a request tapped while the network is down is not stored on the phone for later delivery. Reconnect resyncs tickets already on the server.
- Camera barcode scan in headless CI: the scanner UI exists, including manual `Code-barres ou SKU` entry. Live camera depends on the device.
- Web Push: UI shows `Push non configuré` until VAPID keys are set.
- First real store-shift test: not done; no production users yet.
