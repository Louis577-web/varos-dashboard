"""Étape 4 — Export compact des données pour le tableau de bord (docs/data/varos.json).

Le tableau de bord est un site statique (GitHub Pages) : tout le calcul d'estimation
se fait dans le navigateur à partir de V (validations) et M (masse mesurée), pour que
l'utilisateur puisse changer le poids moyen supposé et voir l'effet en direct.
"""
from pathlib import Path
import json
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]

def main():
    st = pd.read_csv(ROOT / "data/processed/stations.csv")
    sp = pd.read_csv(ROOT / "data/processed/validations_station_produit.csv")
    ev = pd.read_csv(ROOT / "data/processed/evenements_billettique.csv")
    sj = pd.read_csv(ROOT / "data/processed/validations_station_jour.csv")
    par = json.load(open(ROOT / "data/simulated/parametres_simulation.json"))
    sims = {k: pd.read_csv(ROOT / f"data/simulated/simulation_{k}.csv") for k in par["scenarios"]}
    sim = sims["central"]

    jours = sorted(sim.jour.unique())
    heures = sorted(sim.heure.unique())
    stations = []
    for _, s in st.iterrows():
        subs = {k: d[d.code == s.code].set_index(["jour", "heure"]).sort_index() for k, d in sims.items()}
        sub = subs["central"]
        grid = lambda col, f=int, sub=sub: [[f(sub.loc[(j, h), col]) for h in heures] for j in jours]
        prod = sp[sp.code == s.code].set_index("famille")["n"].astype(int).to_dict()
        corr = sj[sj.code == s.code][["premiere_montee", "correspondance"]].sum()
        stations.append({
            "code": s.code, "nom": s.nom, "ligne": s.ligne, "mode": s["mode"],
            "x": int(s.x), "y": int(s.y), "terminus": bool(s.terminus),
            "produits": prod, "premieres": int(corr.premiere_montee), "correspondances": int(corr.correspondance),
            "evenements": int(ev[ev.code == s.code].n.sum()),
            "V": grid("validations"), "P": grid("passages", float),
            "M": {k: grid("masse_montee_kg", lambda v: round(float(v)), sb) for k, sb in subs.items()},
            "Nvrai": {k: grid("voyageurs_vrais", int, sb) for k, sb in subs.items()},
        })
    out = {"jours": jours, "typeJour": [sim[sim.jour == j].type_jour.iloc[0] for j in jours],
           "heures": [int(h) for h in heures], "params": par, "stations": stations}
    (ROOT / "docs/data").mkdir(exist_ok=True, parents=True)
    with open(ROOT / "docs/data/varos.json", "w") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("docs/data/varos.json :", round((ROOT / "docs/data/varos.json").stat().st_size / 1e6, 2), "Mo")

if __name__ == "__main__":
    main()
