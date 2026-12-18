# VAROS · Tableau de bord de la fraude estimée (prototype)

**VAROS** (du grec βάρος, « le poids ») estime la fraude réelle dans le tramway et le busway de Casablanca en comparant le **nombre de voyageurs déduit du poids des rames** au **nombre de validations**.

Projet innovation · École Centrale Casablanca × RATP Dev Casablanca · 2026–2027
Équipe : Louis AHOMIA · Habib MOUNIROU · Yassir JBILI · Bilal HAKMAOUI · Fatima-Ezzahra MLOUKI

👉 **Tableau de bord en ligne : https://louis577-web.github.io/varos-dashboard/**

> ⚠️ Les volumes de validations sont **réels** (rapport RATP Dev, 1er–8 décembre 2026, 150 stations, 5,08 M validations).
> Les pesées, la répartition horaire et la fraude sont **simulées** : les taux affichés ne décrivent pas la fraude réelle du réseau.

## Ce que fait le tableau de bord

- **Carte des zones à risque** : la carte officielle du réseau, avec une bulle rouge par station (taille = fraudeurs estimés, couleur = taux estimé). Zoom, déplacement, survol et clic.
- **Fiche station** : taux estimé et intervalle à 90 %, comparaison avec la « vérité » simulée, titres validés (réels), événements billettiques suspects (réels).
- **Filtres** : ligne (T1–T4, BW1–BW2), jour ou type de jour, créneau horaire.
- **Profil horaire**, **carte de chaleur ligne × heure**, **classement des stations**.
- **Plan de contrôle** : affectation de *k* équipes aux créneaux station × heure les plus fraudés, comparée à une affectation au hasard.
- **Calibrage** : curseur du poids moyen d'un voyageur ; tout le tableau de bord se recalcule.

## Modèle

Pour chaque station et chaque créneau : `N = M / p̄` voyageurs montés (M = masse mesurée des voyageurs montés, p̄ = poids moyen supposé), `F = N − V − e·N` fraudeurs (V = validations, e = 3 % de dispensés), `τ = F / N`.
L'intervalle à 90 % combine poids individuels (σ = 13 kg), erreur capteur (90 kg par passage), erreur du modèle de flux (5 %) et incertitude de calibrage de p̄ (± 1,5 kg).

## Organisation

```
scripts/
  01_nettoyage.py            rapport Excel -> tables propres (data/processed)
  02_positions_stations.py   place les 150 stations sur la carte réseau
  03_simulation.py           simule pesées et fraude par station x jour x heure
  04_export_dashboard.py     exporte docs/data/varos.json pour le site
  outils/detection_points_carte.py  détection automatique des pastilles de station
data/
  raw/         données RATP Dev (non versionnées)
  processed/   stations.csv, validations_station_jour.csv, ...
  simulated/   simulation_station_jour_heure.csv, paramètres
docs/          le site statique (GitHub Pages) : index.html, app.js, style.css
```

## Reproduire

```bash
pip install -r requirements.txt
# déposer le rapport Excel dans data/raw/
python scripts/01_nettoyage.py
python scripts/02_positions_stations.py
python scripts/03_simulation.py
python scripts/04_export_dashboard.py
python -m http.server -d docs 8000   # puis ouvrir http://localhost:8000
```

Pour brancher les **vraies pesées** : remplacer la colonne `masse_montee_kg` de `data/simulated/simulation_station_jour_heure.csv` par les mesures réelles agrégées (même format), puis relancer l'étape 4.

## Crédits

- Mise en page inspirée du kit **Purity UI Dashboard** (Creative Tim, Figma Community), recolorée avec la charte du rapport VAROS.
- Graphiques : [Apache ECharts](https://echarts.apache.org) (licence Apache 2.0, copie locale dans `docs/vendor/`).
- Carte du réseau © RATP Dev Casablanca / Casa Tramway, utilisée dans le cadre du projet partenaire.
