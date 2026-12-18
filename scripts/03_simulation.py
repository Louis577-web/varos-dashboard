"""Étape 3 — Simulation des pesées de rames et de la fraude « vraie ».

Ce qui est RÉEL : les validations V par station et par jour (rapport RATP Dev).
Ce qui est SIMULÉ (en attendant les données de pesée) :
  - la répartition horaire des validations (profil type semaine / samedi / dimanche) ;
  - le taux de fraude « vrai » tau par station x heure, selon 3 scénarios calés sur des
    taux publiés (bas 5 %, central 10 %, haut 16 %) ;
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

# Scénarios de fraude (taux moyen réseau visé, pondéré par les voyages).
# Repères publiés : Île-de-France Mobilités, 8 % en moyenne tous modes ; tramway RATP
# 16 % de « fraude dure » en 2023 (+ 9,7 % de défaut de validation) ; métro/RER ~5 %.
# Aucun chiffre public pour Casablanca (Casa Transports a lancé des études en 2023).
SCENARIOS = {"bas": 0.05, "central": 0.10, "haut": 0.16}

def risque_relatif(st):
    """Risque relatif de fraude par station (moyenne ~1), avant effet horaire."""
    base = {"T1": 0.9, "T2": 1.0, "T3": 0.85, "T4": 0.95, "BW1": 1.25, "BW2": 1.35}  # busway : quais ouverts
    r = st["ligne"].map(base).to_numpy().copy()
    cx, cy = 1850, 450                                        # centre-ville sur la carte
    dist = np.hypot(st["x"] - cx, st["y"] - cy) / 1500
    r *= 1 + 0.35 * np.clip(dist, 0, 1.3)                     # périphérie : moins de contrôles
    r *= np.where(st["terminus"], 1.2, 1.0)                    # terminus
    r *= np.exp(RNG.normal(0, 0.2, len(st)))                   # effet propre à la station
    noirs = RNG.choice(len(st), 10, replace=False)             # quelques « points noirs »
    r[noirs] *= RNG.uniform(1.5, 2.0, 10)
    return r

def multiplicateur_heure(h, tj):
    m = np.ones(len(h))
    m *= np.where(np.isin(h, [7, 8, 17, 18]), 1.15, 1)        # foule : fraude plus facile
    m *= np.where(h >= 20, 1.35, 1)                            # soirée : peu de contrôles
    m *= np.where(h <= 5, 1.2, 1)
    return m * (1.1 if tj != "semaine" else 1.0)

def main():
    st = pd.read_csv(ROOT / "data/processed/stations.csv")
    sj = pd.read_csv(ROOT / "data/processed/validations_station_jour.csv")
    st["risque"] = risque_relatif(st)
    H = np.array(HEURES)
    # 1) répartition horaire des validations réelles (commune aux 3 scénarios)
    cells = []
    for _, s in st.iterrows():
        for _, r in sj[sj.code == s.code].iterrows():
            tj = type_jour(r.jour)
            V = RNG.multinomial(int(r.total), RNG.dirichlet(PROFIL[tj] * 400))
            cells.append((s, r.jour, tj, V, s.risque * multiplicateur_heure(H, tj)))
    # 2) pour chaque scénario, facteur d'échelle tel que le taux réseau = cible
    out = {}
    for nom, cible in SCENARIOS.items():
        k = cible
        for _ in range(30):                                     # point fixe sur le taux pondéré
            F = sum((V * np.minimum(k * rr, 0.6) / (1 - np.minimum(k * rr, 0.6) - PART_EXEMPTS)).sum() for _, _, _, V, rr in cells)
            N = sum((V / (1 - np.minimum(k * rr, 0.6) - PART_EXEMPTS)).sum() for _, _, _, V, rr in cells)
            k *= cible / (F / N)
        rng = np.random.default_rng({"bas": 1, "central": 2, "haut": 3}[nom])
        rows = []
        for s, jour, tj, V, rr in cells:
            tau = np.clip(k * rr * np.exp(rng.normal(0, 0.05, len(H))), 0.002, 0.6)
            N = rng.poisson(V / (1 - tau - PART_EXEMPTS))
            passages = 2 * 60 / np.array(FREQ[s.ligne][tj])
            masse = rng.normal(N * POIDS_MOYEN, POIDS_SD * np.sqrt(np.maximum(N, 1)))
            masse += rng.normal(0, SIGMA_CAPTEUR * np.sqrt(passages))
            masse *= 1 + rng.normal(0, ERREUR_FLUX, len(H))
            for i, h in enumerate(H):
                rows.append((s.code, jour, tj, int(h), int(V[i]), int(N[i]), round(float(masse[i]), 1),
                             round(float(passages[i]), 1), round(float(tau[i]), 4)))
        sim = pd.DataFrame(rows, columns=["code", "jour", "type_jour", "heure", "validations", "voyageurs_vrais",
                                          "masse_montee_kg", "passages", "taux_fraude_vrai"])
        sim.to_csv(ROOT / f"data/simulated/simulation_{nom}.csv", index=False)
        vrai = 1 - sim.validations.sum() / sim.voyageurs_vrais.sum() - PART_EXEMPTS
        nfr = (sim.voyageurs_vrais * (1 - PART_EXEMPTS) - sim.validations).sum() / sim.jour.nunique()
        print(f"scénario {nom:8s}: taux vrai réseau {vrai:.1%}, {nfr:,.0f} voyages non payés / jour".replace(",", " "))
    st[["code", "risque"]].to_csv(ROOT / "data/simulated/risque_relatif_station.csv", index=False)
    json.dump({"poids_moyen": POIDS_MOYEN, "poids_sd": POIDS_SD, "sigma_capteur": SIGMA_CAPTEUR,
               "erreur_flux": ERREUR_FLUX, "part_exempts": PART_EXEMPTS, "heures": HEURES,
               "scenarios": SCENARIOS}, open(ROOT / "data/simulated/parametres_simulation.json", "w"), indent=2)

if __name__ == "__main__":
    main()
