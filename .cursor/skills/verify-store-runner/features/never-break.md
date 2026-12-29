# Never-break races

Two invariants: a floor request always reaches the backstore; two runners never both own the same ticket.

## Sub-features

- `nb-deliver` floor send appears on the runner queue with the same number and item.
- `nb-double-found` two simultaneous `J'ai l'item` (or two `POST .../found`) leave one ticket, one `runnerName`, one WebSocket update.
- `nb-found-vs-oos` simultaneous found and out-of-stock: exactly one winner.

## How to get to it (user POV)

- Associate sends from `/floor`; runner watches `/runner`.
- Two runner devices tap the same ticket together.

## Driving it with Playwright

Preconditions:

- Two runner contexts. On `MTL-01` only Alex is a seeded runner: either open two contexts as Alex, or manager-create a second runner (PIN unused, e.g. `3333`) and log that user in on the second context.
- Fresh `PENDING` ticket.

- **Deliver path.** Associate sends. Runner queue shows the ticket. If it does not appear, the invariant failed.
- **Double found UI.** Both runner contexts tap `J'ai l'item` on the same `#` as close together as possible. Reload both. Ticket is `FOUND` once. Floor still shows one request, not two.
- **API race (preferred for the 100-trial goal).** From Backend: `cd backend && ./mvnw -Dtest=ConcurrencyTest test`. Record the output. Current test repeats 15, not 100. Two `/found` both return 200 (idempotent retry); found vs out-of-stock returns one 200 and one 409.
- **Proof.** Screenshots of both runner queues after the race, plus `ConcurrencyTest` output.

## Gotchas

- Idempotent second `/found` returning 200 is not a second claim, but both UIs may look successful. Check `runnerName` and that only one `TICKET_UPDATED` fired.
- The phone must not decide the winner. Do not "fix" a race in the client.
- Do not report the 100-trial goal as met until a 100-run proof exists.
