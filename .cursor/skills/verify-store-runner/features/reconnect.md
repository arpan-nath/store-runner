# Reconnect

The UI reconnects the STOMP socket and resyncs tickets already stored on the server. A request that never reached the server is not replayed from the phone.

## Sub-features

- `reconnect-status` shows `Reconnexion` then connected on `[data-testid=connection-status]`.
- `reconnect-resync` header button `Resynchroniser` reloads tickets and catalog.
- `reconnect-missed` tickets created while the runner was offline appear after reconnect.
- `reconnect-offline-send` **missing**: no client queue for a send that failed offline.

## How to get to it (user POV)

- Use the app, drop the network, restore it.
- Tap the resync icon in the header.
- If sync fails: banner `Données non actualisées. Vérifiez le réseau.` and `Réessayer`.

## Driving it with Playwright

Preconditions:

- Runner logged in, connection status `connected`.

- **Drop socket.** In Playwright, context.setOffline(true). Status leaves `connected`.
- **Create while runner offline.** Associate (still online) sends a request.
- **Restore.** context.setOffline(false). Runner connection returns. The missed ticket appears on the queue without a manual refresh. This proves server-side tickets survive a runner drop.
- **Failed send.** Associate offline, tap a variant. Expect a network error, not a later automatic ticket. Mark `reconnect-offline-send` as **missing**, not passed.
- **Proof.** Screenshots of reconnecting status and of the queue after restore. Note the missing offline send.

## Gotchas

- Project goal "100 % of sent requests appear after drop and reconnect" is not met for sends that never reached the API.
- Session is kept in `localStorage` (`store-runner:session`) across a reload while offline until the token is rejected.
