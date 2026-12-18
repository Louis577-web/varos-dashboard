"""Étape 3 — Simulation des pesées de rames et de la fraude « vraie ».

Ce qui est RÉEL : les validations V par station et par jour (rapport RATP Dev).
Ce qui est SIMULÉ (en attendant les données de pesée) :
  - la répartition horaire des validations (profil type semaine / samedi / dimanche) ;
  - le taux de fraude « vrai » tau par station x heure (modèle de risque ci-dessous) ;
  - la masse des voyageurs montés M, telle que la mesureraient les capteurs de charge.

Modèle génératif, pour une station s, un jour d, une heure h :
  N_vrai = V / (1 - tau - e)               voyageurs réellement montés
           e = part de voyageurs légitimes sans validation (agents, ayants droit) = 3 %
  M      = somme des poids individuels (moyenne 70 kg, écart-type 13 kg)
           + erreur capteur (sigma 90 kg par passage de rame, sur la variation de charge)
           + erreur du modèle de flux montées/descentes (5 % de la masse)
Le tableau de bord n'utilise que V et M (comme il le fera avec les vraies données)
et ré-estime N = M / p_moyen, puis tau = 1 - V / N - e.

Usage : python scripts/03_simulation.py   (graine fixe => résultats reproductibles)
"""
from pathlib import Path
import json
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RNG = np.random.default_rng(2026)
HEURES = list(range(5, 23))            # créneaux 5h-6h ... 22h-23h (service 5h30-22h30)
POIDS_MOYEN, POIDS_SD = 70.0, 13.0     # kg, poids réel simulé (vêtements, sacs inclus)
SIGMA_CAPTEUR = 90.0                   # kg par passage de rame
ERREUR_FLUX = 0.05                     # erreur relative du modèle montées/descentes
PART_EXEMPTS = 0.03

# Intervalles de passage (min) lus sur les fiches « Fréquences de passage » (semaine,
# samedi, dimanche), une valeur par créneau horaire 5h..22h.
def grille(segments):
    out = []
    for h in HEURES:
        t = h + 0.5
        out.append(next(v for (a, b, v) in segments if a <= t < b))
    return out
FREQ = {
    "T1": {"semaine": grille([(5, 6.4, 12), (6.4, 8.7, 5), (8.7, 11.25, 7), (11.25, 13.9, 10), (13.9, 15, 7),
                              (15, 17, 5), (17, 19.2, 7), (19.2, 21.25, 10), (21.25, 24, 15)]),
           "samedi": grille([(5, 7.25, 15), (7.25, 9, 7), (9, 20, 10), (20, 24, 15)]),
           "dimanche": grille([(5, 6.5, 30), (6.5, 12, 15), (12, 21, 10), (21, 24, 15)])},
    "T2": {"semaine": grille([(5, 5.75, 15), (5.75, 6.9, 10), (6.9, 7.05, 7), (7.05, 7.85, 6), (7.85, 8.1, 7),
                              (8.1, 16.1, 10), (16.1, 17.85, 7), (17.85, 21.5, 10), (21.5, 24, 15)]),
           "samedi": grille([(5, 7.5, 15), (7.5, 21.5, 10), (21.5, 24, 15)]),
           "dimanche": grille([(5, 12, 15), (12, 21, 10), (21, 24, 15)])},
    "BW1": {"semaine": grille([(5, 5.9, 12), (5.9, 6.85, 8), (6.85, 9.05, 5.5), (9.05, 16.05, 7), (16.05, 18.25, 5.5),
                               (18.25, 20.9, 8), (20.9, 21.5, 12), (21.5, 24, 15)]),
            "samedi": grille([(5, 5.9, 12), (5.9, 20.3, 8), (20.3, 21.5, 12), (21.5, 24, 15)]),
            "dimanche": grille([(5, 6, 15), (6, 14.2, 12), (14.2, 21, 8), (21, 24, 12)])},
}
FREQ["T3"] = FREQ["T4"] = FREQ["T2"]     # hypothèse : grille de T2 (fiches au format identique)
FREQ["BW2"] = FREQ["BW1"]                # hypothèse : grille de BW1

# Profils horaires de la demande (part des validations du jour par créneau)
def profil(pics):
    x = np.array(HEURES) + 0.5
    p = np.full(len(x), 0.15)
    for centre, largeur, poids in pics:
        p += poids * np.exp(-0.5 * ((x - centre) / largeur) ** 2)
    p[x < 6] *= 0.4
    return p / p.sum()
PROFIL = {"semaine": profil([(7.8, 1.0, 1.6), (13, 1.5, 0.7), (17.8, 1.3, 1.4)]),
          "samedi": profil([(11, 2.5, 0.9), (17, 2.5, 0.9)]),
          "dimanche": profil([(13, 3.0, 0.9), (18, 2.0, 0.6)])}

def type_jour(d):
    wd = pd.Timestamp(d).weekday()
    return "dimanche" if wd == 6 else "samedi" if wd == 5 else "semaine"

def taux_vrai(st):
    """Taux de fraude « vrai » simulé par station (avant effet horaire)."""
    base = {"T1": 0.11, "T2": 0.13, "T3": 0.10, "T4": 0.12, "BW1": 0.16, "BW2": 0.18}
    t = st["ligne"].map(base).to_numpy().copy()
    # périphérie (loin du centre de la carte) : plus de fraude
    cx, cy = 1850, 450
    dist = np.hypot(st["x"] - cx, st["y"] - cy) / 1500
    t += 0.05 * np.clip(dist, 0, 1.3)
    t += 0.03 * st["terminus"].astype(float)          # terminus : montée sans contrôle à quai
    t += RNG.normal(0, 0.025, len(st))                  # effet station inexpliqué
    # quelques « points noirs » marqués
    noirs = RNG.choice(len(st), 10, replace=False)
    t[noirs] += RNG.uniform(0.06, 0.12, 10)
    return np.clip(t, 0.03, 0.40)

def effet_heure(h, tj):
    e = np.zeros(len(h))
    e += np.where(np.isin(h, [7, 8, 17, 18]), 0.025, 0)   # foule : fraude plus facile
    e += np.where(h >= 20, 0.05, 0)                         # soirée : peu de contrôles
    e += np.where(h <= 5, 0.03, 0)
    e += 0.02 if tj != "semaine" else 0
    return e

def main():
    st = pd.read_csv(ROOT / "data/processed/stations.csv")
    sj = pd.read_csv(ROOT / "data/processed/validations_station_jour.csv")
    st["tau_station"] = taux_vrai(st)
    rows = []
    H = np.array(HEURES)
    for _, s in st.iterrows():
        for _, r in sj[sj.code == s.code].iterrows():
            tj = type_jour(r.jour)
            # répartition horaire des validations réelles (multinomiale autour du profil)
            p = RNG.dirichlet(PROFIL[tj] * 400)
            V = RNG.multinomial(int(r.total), p)
            tau = np.clip(s.tau_station + effet_heure(H, tj) + RNG.normal(0, 0.01, len(H)), 0.01, 0.6)
            N = V / (1 - tau - PART_EXEMPTS)
            N = RNG.poisson(N)
            passages = 2 * 60 / np.array(FREQ[s.ligne][tj])          # deux sens
            masse = RNG.normal(N * POIDS_MOYEN, POIDS_SD * np.sqrt(np.maximum(N, 1)))
            masse += RNG.normal(0, SIGMA_CAPTEUR * np.sqrt(passages))
            masse *= 1 + RNG.normal(0, ERREUR_FLUX, len(H))
            for i, h in enumerate(H):
                rows.append((s.code, r.jour, tj, int(h), int(V[i]), int(N[i]), round(float(masse[i]), 1),
                             round(float(passages[i]), 1), round(float(tau[i]), 4)))
    sim = pd.DataFrame(rows, columns=["code", "jour", "type_jour", "heure", "validations", "voyageurs_vrais",
                                      "masse_montee_kg", "passages", "taux_fraude_vrai"])
    sim.to_csv(ROOT / "data/simulated/simulation_station_jour_heure.csv", index=False)
    st[["code", "tau_station"]].to_csv(ROOT / "data/simulated/taux_vrai_station.csv", index=False)
    vrai = 1 - (sim.validations.sum() / sim.voyageurs_vrais.sum()) - PART_EXEMPTS
    print(f"{len(sim)} lignes simulées ; taux de fraude vrai réseau = {vrai:.1%}")
    json.dump({"poids_moyen": POIDS_MOYEN, "poids_sd": POIDS_SD, "sigma_capteur": SIGMA_CAPTEUR,
               "erreur_flux": ERREUR_FLUX, "part_exempts": PART_EXEMPTS, "heures": HEURES},
              open(ROOT / "data/simulated/parametres_simulation.json", "w"), indent=2)

if __name__ == "__main__":
    main()
