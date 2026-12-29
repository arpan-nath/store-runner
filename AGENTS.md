# Store Runner — consignes agents

Lire ces fichiers avant de découper, coder ou merger :

- Principes : [`.cursor/skills/design-principles/SKILL.md`](.cursor/skills/design-principles/SKILL.md)
- Objectifs et invariants : [`.cursor/skills/project-goals/SKILL.md`](.cursor/skills/project-goals/SKILL.md)
- Recherche empirique : [`.cursor/skills/empirical-research/SKILL.md`](.cursor/skills/empirical-research/SKILL.md)
- Journal des décisions : [`docs/decisions.md`](docs/decisions.md)
- Preuve sur l'app réelle : [`.cursor/skills/verify-store-runner/SKILL.md`](.cursor/skills/verify-store-runner/SKILL.md)

## Ne doit jamais casser

- Une demande envoyée depuis le plancher arrive toujours au backstore.
- Deux runners ne prennent jamais le même ticket.

## pstack

pstack est activé dans [`.cursor/settings.json`](.cursor/settings.json) et copié dans [`.cursor/plugins/pstack/`](.cursor/plugins/pstack/). Les skills (`/poteto-mode`, `/in-your-own-words`, `/correct`, `/create-verification-skill`, …) sont aussi sous [`.cursor/skills/`](.cursor/skills/).

Arpan doit encore lancer `/setup-pstack` pour choisir les modèles et le budget. Cette étape est personnelle : elle écrit `~/.cursor/rules/pstack-models.mdc`.

## Preuve

Pas de preuve, pas de merge. Le bot QA suit `verify-store-runner` : lancer l'app, jouer le parcours comme un utilisateur, garder captures, vidéo ou sortie de test.
