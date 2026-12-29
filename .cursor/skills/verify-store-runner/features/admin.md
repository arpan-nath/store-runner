# Admin

Managers maintain staff, catalog, and CSV inventory import for their store.

## Sub-features

- `admin-staff` add, edit, deactivate staff.
- `admin-catalog` add or edit products and variants.
- `admin-csv` three-step CSV import (`Importer CSV`).
- `admin-deny` non-managers cannot use `/admin`.

## How to get to it (user POV)

- Manager home → `Administration` → `/admin`.
- Tabs `Équipe` and `Catalogue`.
- Catalog → `Importer CSV`.

## Driving it with Playwright

Preconditions:

- Manager PIN `9999` on `MTL-01`.

- **Open.** Tap `Administration`. Heading `Administration`. Tab `Équipe` lists Camille, Alex, Arpan.
- **Staff.** Tap `Ajouter un employé`, fill a unique name, role Runner, PIN `3333`, save. New name appears. Deactivate that test user afterwards if the run must restore baseline.
- **Catalog.** Tab `Catalogue`. Existing products listed. Do not delete seed products needed by other features.
- **CSV.** Tap `Importer CSV`. Dialog `Import CSV de l'inventaire`, step `Étape 1 sur 3 : fichier`. `Télécharger un modèle CSV` is available. Full import is optional unless the PR touches import.
- **Deny.** As associate, `/admin` is not usable.
- **Proof.** Screenshot of staff list and of the CSV step 1 dialog.

## Gotchas

- Last active manager cannot be deactivated (`LAST_MANAGER_REQUIRED`).
- PIN must be unique among active staff in the store.
- CSV import writes real catalog rows; use a disposable SKU.
