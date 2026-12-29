# Floor scan

The associate can open a scanner, type a barcode or SKU, and jump to the matching product. Live camera scan exists but depends on the device.

## Sub-features

- `scan-open` opens `Scanner un article`.
- `scan-manual` looks up a typed code.
- `scan-miss` shows `Article introuvable` for an unknown code.
- `scan-camera` uses the camera when the browser allows it. **Headless camera is often missing.**

## How to get to it (user POV)

- `/floor` → button `Scanner`.
- Type `Code-barres ou SKU` → `Rechercher`.

## Driving it with Playwright

Preconditions:

- Associate on `/floor`.

- **Open.** Tap `Scanner`. Dialog `Scanner un article` appears.
- **Manual hit.** Fill `Code-barres ou SKU` with `NK-AIR-MAX-90-8-BLK`, tap `Rechercher`. Dialog closes. Scanned product `Air Max 90` is shown; size `8` `Noir` is marked `Scanné`.
- **Manual miss.** Open scanner again, search `NO-SUCH-SKU`. Toast or message `Article introuvable`. Dialog stays open.
- **Proof.** Screenshot of the scanned product card.

## Gotchas

- Without a camera the dialog shows a fallback such as `Le scan par caméra n'est pas disponible sur cet appareil. Saisissez le code.` Manual entry still works. Do not mark camera scan verified in headless runs.
- Product SKU `NK-AIR-MAX-90` also resolves via lookup.
