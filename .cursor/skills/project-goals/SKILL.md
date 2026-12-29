---
name: project-goals
description: Objectifs chiffrés de succès Store Runner, plus les deux invariants qui ne doivent jamais casser. À lire pour juger une PR ou un prototype.
---

# Objectifs du projet

- 0 demande perdue.
- 100 % des demandes envoyées apparaissent au backstore, même après une coupure réseau et une reconnexion.
- 0 double prise quand 2 runners tapent le même ticket en même temps, testé 100 fois.
- Envoyer une demande en 3 taps ou moins et en moins de 10 secondes.
- Le ticket apparaît au backstore en moins de 2 secondes.
- Premier vrai test pendant un des shifts retail d'Arpan.

## Ne doit jamais casser

- Une demande envoyée depuis le plancher arrive toujours au backstore.
- Deux runners ne prennent jamais le même ticket.
