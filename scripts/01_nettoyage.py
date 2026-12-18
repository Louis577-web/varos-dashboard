"""Étape 1 — Nettoyage du rapport de validations RATP Dev (1er-8 déc. 2026).

Entrée  : data/raw/Rapport_des_validations_par_station.xlsx (non versionné, confidentiel)
Sorties : data/processed/
  - stations.csv                    une ligne par station (code, nom propre, ligne, ordre)
  - validations_station_jour.csv    validations par station, jour et type
  - validations_station_produit.csv validations par station et produit
  - evenements_billettique.csv      sorties frauduleuses / entrées suspectes

Usage : python scripts/01_nettoyage.py
"""
from pathlib import Path
import re
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/Rapport_des_validations_par_station.xlsx"
OUT = ROOT / "data/processed"

LIGNES = {"1": "T1", "2": "T2", "3": "T3", "4": "T4", "5": "BW1", "6": "BW2"}
MODE = {"T1": "Tramway", "T2": "Tramway", "T3": "Tramway", "T4": "Tramway", "BW1": "Busway", "BW2": "Busway"}

# Types d'opération -> catégorie utilisée par le modèle
TYPE_OP = {
    "Validation 1ere Montee": "premiere_montee",
    "Validation 1ere Montee DEV Glissante": "premiere_montee",
    "Validation Correspondance": "correspondance",
    "Sortie frauduleuse": "evenement_suspect",
    "Entrée suspecte": "evenement_suspect",
    "Tardif": "evenement_suspect",
}
# Regroupement des produits (titres) en familles lisibles
FAMILLE = {
    "Ticket unitaire": "Ticket unitaire",
    "Carte rechargeable": "Carte rechargeable",
    "Abonnement mensuel": "Abonnement",
    "Abonnement Hebdomada": "Abonnement",
    "MOIS MILLITAIRE": "Abonnement",
    "TRAMOTION ETUDIANT": "Étudiant",
    "TITRE EXP/PAR": "Titre exploitation / partenaire",
    "PREJUDICE": "Préjudice (régularisation)",
    "Offre Open Payment": "Open Payment (carte bancaire)",
    "TITRE DE VOYAGE": "Autre",
    "CITY PASS 24H": "Autre",
}


def nom_propre(libelle: str) -> str:
    """'ST1-37 - ABDELMOUMEN' ou 'ST3-01-Casa Port Terminus' -> 'Abdelmoumen' / 'Casa Port'."""
    nom = re.sub(r"^ST\d-\d+\s*-\s*", "", libelle.strip())
    nom = re.sub(r"\s*terminus\s*$", "", nom, flags=re.I).strip()
    if nom.isupper():
        petits = {"de", "des", "du", "la", "le", "les", "el", "al", "d", "l", "ii"}
        mots = []
        for i, m in enumerate(nom.lower().split()):
            if m == "ii":
                mots.append("II")
            elif i > 0 and m in petits:
                mots.append(m)
            else:
                mots.append("'".join(p.capitalize() for p in m.split("'")))
        nom = " ".join(mots)
    nom = re.sub(r"\s+", " ", nom)
    return ACCENTS.get(nom, nom)


ACCENTS = {"Les Hopitaux": "Les Hôpitaux", "Facultes de Medecine": "Facultés de Médecine",
           "Facultes": "Facultés", "Gare de l'Oasis": "Gare de l'Oasis", "Zenith": "Zénith",
           "Marche Central": "Marché Central", "Cite de l'Air": "Cité de l'Air",
           "Place Financiere": "Place Financière", "Beausejour": "Beauséjour",
           "Prefecture Ain Sebaa": "Préfecture Aïn Sebaâ", "Gare de Ain Sebaa": "Gare d'Aïn Sebaâ",
           "Carrieres Centrales": "Carrières Centrales", "Parc de la ligue arabe": "Parc de la Ligue Arabe",
           "Les musees": "Les Musées", "Aeropostale": "Aéropostale", "Les Ecoles": "Les Écoles",
           "Ain Diab Plage": "Aïn Diab Plage", "Faculté Ben Msik": "Faculté Ben M'sik",
           "Abou Chouaïb Doukali": "Abou Chouaïb Doukkali", "6 novembre": "6 Novembre", "10 mars": "10 Mars"}


def main():
    df = pd.read_excel(RAW, sheet_name=0, header=3)
    df.columns = ["jour", "code_produit", "produit", "site", "libelle", "operation", "direction", "n"]
    n0 = len(df)
    df = df.dropna(subset=["site", "n"])
    df["jour"] = pd.to_datetime(df["jour"]).dt.date
    df["libelle"] = df["libelle"].str.strip()
    df["produit"] = df["produit"].str.strip()
    df["code"] = df["site"].str.replace("M--", "", regex=False)          # ST1-37
    df["ligne"] = df["code"].str.extract(r"ST(\d)")[0].map(LIGNES)
    df["ordre"] = df["code"].str.extract(r"-(\d+)$")[0].astype(int)
    df["type"] = df["operation"].map(TYPE_OP)
    df["famille"] = df["produit"].map(FAMILLE).fillna("Autre")
    assert df["type"].notna().all(), df.loc[df["type"].isna(), "operation"].unique()
    print(f"{n0} lignes lues, {len(df)} gardées, {df.n.sum():,} validations".replace(",", " "))

    # --- Référentiel des stations
    st = (df.groupby(["code", "ligne", "ordre"], as_index=False)["libelle"].first())
    st["nom"] = st["libelle"].map(nom_propre)
    st["mode"] = st["ligne"].map(MODE)
    st = st.sort_values(["ligne", "ordre"])
    rang = st.groupby("ligne").cumcount()
    nb = st.groupby("ligne")["code"].transform("count")
    st["terminus"] = (rang == 0) | (rang == nb - 1)
    st[["code", "nom", "ligne", "mode", "ordre", "terminus"]].to_csv(OUT / "stations.csv", index=False)

    # --- Validations par station x jour x type (hors événements suspects)
    v = df[df["type"] != "evenement_suspect"]
    sj = (v.pivot_table(index=["code", "jour"], columns="type", values="n", aggfunc="sum", fill_value=0)
            .reset_index())
    sj["total"] = sj["premiere_montee"] + sj["correspondance"]
    sj.to_csv(OUT / "validations_station_jour.csv", index=False)

    # --- Validations par station x famille de produit
    sp = v.groupby(["code", "famille"], as_index=False)["n"].sum()
    sp.to_csv(OUT / "validations_station_produit.csv", index=False)

    # --- Événements billettiques suspects (signal faible de fraude)
    ev = (df[df["type"] == "evenement_suspect"]
            .groupby(["code", "jour", "operation"], as_index=False)["n"].sum())
    ev.to_csv(OUT / "evenements_billettique.csv", index=False)

    print(f"{len(st)} stations, {sj.jour.nunique()} jours, {int(ev.n.sum())} événements suspects")
    print(st.groupby("ligne").size().to_dict())


if __name__ == "__main__":
    main()
