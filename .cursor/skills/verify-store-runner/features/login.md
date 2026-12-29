# Login and roles

Staff pick a store, enter a PIN, land on a role home, and can switch staff. Routes are gated by role.

## Sub-features

- `login-pin` signs in with store + PIN.
- `login-home` shows only the cards allowed for the role.
- `login-switch` logs out via `Changer d'employé / Déconnexion`.
- `login-deny` blocks a runner from `/floor` and an associate from `/runner` and `/admin`.

## How to get to it (user POV)

- Open `/login` while signed out.
- Open any protected URL while signed out (redirects to login).
- Tap `Changer d'employé / Déconnexion` in the header.

## Driving it with Playwright

Preconditions:

- Doctor passes. Signed out.

- **Open login.** Go to `/login`. Heading `Connexion` is visible. Combobox `Magasin` lists stores.
- **Associate.** Choose `MTL-01`, enter PIN `1111` (or `Codes démo` → `Associé 1111`), tap `Valider`. Home shows `Bonjour Camille` and card `Associé Plancher`. Cards `Runner Backstore` and `Admin` are absent.
- **Runner.** Switch staff, PIN `2222` (demo button `Runner 2222`). Home shows `Runner Backstore` and `Stock rapide`. `Associé Plancher` and `Admin` are absent.
- **Manager.** Switch staff, PIN `9999`. Home shows associate, runner, stock, stats, and admin cards.
- **Denied route.** As associate, open `/runner`. The app does not show the runner queue.
- **Proof.** Screenshot home for each role.

## Gotchas

- Demo PIN buttons fill the PIN; `Valider` still has to be tapped.
- Wrong PIN shows an error and clears the PIN unless the failure was a network error.
- `GET /api/v1/stores` failing shows `Impossible de charger les magasins.`
