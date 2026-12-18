"""Étape 2 — Placer chaque station sur la carte réseau officielle.

La carte (PDF Illustrator) n'a pas de texte exploitable : les noms sont vectorisés.
On a donc :
 1. rendu la carte en image à 100 dpi (pdftoppm -r 100) ;
 2. détecté automatiquement les pastilles de station (points blancs dans le trait
    de chaque ligne, cercles « C » de correspondance, losanges du busway) avec
    scripts/outils/detection_points_carte.py ;
 3. ordonné ces pastilles le long de chaque ligne (distance géodésique depuis le
    terminus de départ), puis retiré à la main les faux positifs (lettres des
    cartouches « Terminus », pictogrammes) et la station ST2-32, présente sur la
    carte mais absente du rapport ;
 4. associé la k-ième pastille au k-ième code station du rapport (ST1-11, ST1-12…).
Le résultat de 1-3 est data/processed/positions_carte_ordre.json (pixels, carte 100 dpi).

Ce script fait l'étape 4 et exprime les positions dans le repère de l'image
recadrée utilisée par le tableau de bord (docs/assets/carte-reseau.webp).
"""
from pathlib import Path
import json
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
CROP = (0, 560, 3544, 2260)  # x0, y0, x1, y1 du recadrage de la carte 100 dpi

def main():
    st = pd.read_csv(ROOT / "data/processed/stations.csv")
    pos = json.load(open(ROOT / "data/processed/positions_carte_ordre.json"))
    rows = []
    for ligne, pts in pos.items():
        sub = st[st.ligne == ligne].sort_values("ordre")
        assert len(sub) == len(pts), (ligne, len(sub), len(pts))
        for (_, s), (x, y) in zip(sub.iterrows(), pts):
            rows.append({"code": s.code, "x": x - CROP[0], "y": y - CROP[1]})
    out = st.merge(pd.DataFrame(rows), on="code")
    out.to_csv(ROOT / "data/processed/stations.csv", index=False)
    print(out.groupby("ligne").size().to_dict(), "stations positionnées")

if __name__ == "__main__":
    main()
