# Store Runner verification map

Maintained source for user-facing behavior. Read this index, then the feature file. Marked **missing** items are not in the app yet.

## Baseline preconditions

- App launched by `scripts/launch.sh`. Doctor passes.
- Store `MTL-01`. PINs: associate `1111` (Camille), runner `2222` (Alex), manager `9999` (Arpan). Second runner is not seeded on `MTL-01`; create one as manager, or use two browser contexts logged in as Alex only when proving same-account double tap. For two distinct runners, add a staff member in `/admin`.
- Seed catalog includes `Air Max 90` size `8` / `Noir` in stock (`NK-AIR-MAX-90-8-BLK`). Size `9` / `Noir` is out of stock.
- UI locale default: French.
- Never drive a shared instance this run did not start.

## Driving conventions

- Start from baseline unless the feature file says otherwise.
- Prefer ARIA roles and accessible names.
- Floor and runner proofs use two browser contexts.
- After a mutation, confirm from a second view (the other role, or a reload).
- Cleanup does not delete proof artifacts.

## Proof and skip reporting

- Capture action + resulting state.
- Screenshot or video with `Store Runner` visible.
- If a precondition is missing, record the skip and the reason. Do not call a different path verified.

## Feature entry contract

Each feature file has an H1, one paragraph, then exactly: `Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright`, `Gotchas`.

## Features

- [Login and roles](./login.md) — store + PIN, home cards, logout, RBAC redirects.
- [Floor request](./floor-request.md) — pick a variant, send, see it on the runner queue, cancel while PENDING.
- [Floor scan](./floor-scan.md) — scanner dialog and manual code lookup. Camera may be unavailable.
- [Floor alternative](./floor-alternative.md) — accept or decline a runner proposal.
- [Runner queue](./runner-queue.md) — found, out of stock, propose alternative, deliver.
- [Reconnect](./reconnect.md) — WebSocket drop and resync. Offline send queue is **missing**.
- [Stock](./stock.md) — runner/manager quantity and availability.
- [Stats](./stats.md) — daily stats for the store.
- [Admin](./admin.md) — staff, catalog, CSV import. Manager only.
- [Never-break races](./never-break.md) — request always reaches backstore; two runners never both own one ticket.

## Missing (not implemented)

- Phone-side queue that retries a send after offline → online.
- Dedicated "claim" button: claiming today is `J'ai l'item` (`FOUND`), decided by the server.
- 100-trial automated double-claim proof (Backend test repeats 15).
