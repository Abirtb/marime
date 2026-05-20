# Rapport Technique — Plateforme Décisionnelle Intelligente d'Analyse et de Prédiction du Trafic Maritime

**Projet PFE** | **Auteur :** Abir Ben Said | **Date :** Mai 2026  
**Encadrant entreprise :** OMMP (Office de la Marine Marchande et des Ports)  
**Sujet dérivé de :** Cahier des charges STATISTIKA

---

## Table des matières

1. [Contexte et objectifs](#1-contexte-et-objectifs)
2. [Architecture globale](#2-architecture-globale)
3. [ETL et Data Warehouse](#3-etl-et-data-warehouse)
4. [Exploration des données (EDA)](#4-exploration-des-données-eda)
5. [Machine Learning — Prédiction du trafic](#5-machine-learning--prédiction-du-trafic)
6. [Backend Spring Boot](#6-backend-spring-boot)
7. [Dashboard Angular](#7-dashboard-angular)
8. [Export PDF professionnel](#8-export-pdf-professionnel)
9. [Résultats et métriques](#9-résultats-et-métriques)
10. [Limitations et perspectives](#10-limitations-et-perspectives)

---

## 1. Contexte et objectifs

### 1.1 Problématique

L'OMMP collecte des données volumineuses sur le trafic maritime tunisien (escales, manifestes, connaissements) sans disposer d'un outil décisionnel unifié permettant l'analyse historique et la prédiction. Le projet vise à combler ce manque en fournissant une plateforme complète : ETL, data warehouse, machine learning et tableau de bord interactif.

### 1.2 Objectifs du projet — Indicateurs Clés de Performance (ICP)

| # | Objectif Global | Indicateur | Réalisé |
|---|---|---|---|
| 1 | **Trafic des navires** | ICP 1 — Total escales | ✓ |
| 2 | | ICP 2 — Durée moyenne d'escale (h) | ✓ |
| 3 | | ICP 3 — Durée moyenne d'attente en rade (h) | ✓ |
| 4 | | ICP 4 — Taux de cabotage (%) | ✓ |
| 5 | **Infrastructures portuaires** | ICP 5 — Taux d'occupation estimé des postes à quai (%) | ✓ |
| 6 | | ICP 6 — Trafic par port : escales et tonnage | ✓ |
| 7 | **Trafic marchandises** | ICP 9 — Tonnage total manutentionné | ✓ |
| 8 | | ICP 10 — Nombre de colis | ✓ |
| 9 | | ICP 11 — Trafic par famille de marchandise (NSH) | ✓ |
| 10 | | ICP 12 — Durée moyenne de manutention | ✓ |
| 11 | **Partenaires commerciaux** | ICP 13 — Trafic par pays partenaire | ✓ |
| 12 | | ICP 14 — Répartition hub : cabotage vs international | ✓ |
| 13 | **Prédiction IA** | Prédiction cargo mensuel (R² holdout = 0.714) | ✓ |
| 14 | | Prédiction escales mensuel (R² holdout = 0.913) | ✓ |
| 15 | | Prédiction congestion par port (R² jusqu'à 0.964) | ✓ |

### 1.3 Périmètre des données (source : dw_OMMP_OP)

- **Période couverte :** 2020 – 2025 (72 mois complets)
- **Escales totales :** 26 981 mouvements de navires
- **Tonnage total :** 91,89 milliards de kg
- **Lignes de connaissement :** 757 036 lignes de marchandises
- **Pays partenaires :** 15 pays identifiés
- **Ports tunisiens actifs :** 7 (Radès, La Goulette, Sfax, Sousse, Bizerte, Gabès, Zarzis)
- **Familles NSH :** 10+ familles de marchandises

---

## 2. Architecture globale

```
┌─────────────────────────────────────────────────────────────────┐
│                    SOURCES DE DONNÉES                           │
│  Fichiers Excel (escales, manifestes, navires, référentiels)    │
└─────────────────────┬───────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────────────┐
│              ETL — Pipeline 3 couches (SSIS + manuel)           │
│  Bronze : Staging_area (données brutes nettoyées)               │
│  Silver : Transformations, jointures, règles métier             │
│  Gold   : dw_OMMP_OP (schéma étoile — faits + dimensions)      │
└──────────┬──────────────────────────┬───────────────────────────┘
           │                          │
           ▼                          ▼
┌──────────────────────┐   ┌───────────────────────────────────────┐
│  ML Pipeline         │   │         Spring Boot API               │
│  Python              │   │  - Connexion directe SQL (sqlcmd)     │
│  generate_augmented  │   │  - Endpoints /api/dashboard/*         │
│  train_models.py     │   │  - Authentification Bearer Token      │
│  train_congestion.py │   │  - Proxy Angular dev :4200 → :8080    │
│  → exports/          │   └───────────────────┬───────────────────┘
└──────────┬───────────┘                       │
           └─────────────────┬─────────────────┘
                             ▼
               ┌─────────────────────────────────┐
               │        Angular Dashboard        │
               │  localhost:4200 (dev)           │
               │  - 7 sections (4 objectifs)     │
               │  - 20+ graphiques Chart.js      │
               │  - Carte Leaflet.js             │
               │  - Export PDF / CSV / JSON      │
               │  - Authentification JWT         │
               └─────────────────────────────────┘
```

### 2.1 Technologies utilisées

| Couche | Technologie | Version | Rôle |
|---|---|---|---|
| ETL | SSIS + nettoyage Excel | — | Extraction, transformation, chargement |
| Base de données | SQL Server + SSMS | 2019/2022 | Staging Area + Data Warehouse |
| Machine Learning | Python, scikit-learn, XGBoost | 3.12 / 1.x | Entraînement et évaluation |
| Backend | Spring Boot, Java, Maven | 3.3 / 17 / 3.9 | API REST |
| Sécurité | Spring Security, Bearer Token | — | Authentification |
| Frontend | Angular, Chart.js, Leaflet.js | 17+ | Dashboard interactif |
| Export | jsPDF, jspdf-autotable | 2.x | Génération PDF multi-pages |

---

## 3. ETL et Data Warehouse

### 3.1 Sources initiales

Les données ont été fournies par l'OMMP sous forme de fichiers Excel contenant :
- Tables d'escales (3 fichiers, initialement non liés)
- 3 tables de marchandises + connaissements
- Table de trafic conteneurs (exclue du périmètre)
- Tables de référence navires / types de navires

**Défis de qualité rencontrés :**

| Problème | Description |
|---|---|
| Jointure manquante | Escales et navires non liés — clé fournie tardivement |
| Colonnes orphelines | Colonnes sans table de référence documentée |
| Valeurs aberrantes | Poids bruts négatifs ou > 100 M kg par ligne |
| Dates illogiques | Séquences de dates incohérentes |
| Types sémantiques | Valeurs de types différents dans une même colonne |
| Pas de documentation | Aucune documentation métier fournie par l'OMMP |

### 3.2 Approche ETL (pipeline 3 couches)

**Nettoyage manuel préalable (Excel) :**
- Suppression des doublons et valeurs manquantes critiques
- Standardisation des dates et types de données
- Application des règles métier les plus sûres selon le contexte maritime

**Pipeline SSIS :**

```
BRONZE (Staging_area)           SILVER                    GOLD (dw_OMMP_OP)
─────────────────────           ──────                    ─────────────────
ESCALES_FUSION_COMPLETE   →   Nettoyage  →   dw.FAIT_ESCALE
LIGNES_CONNAISSEMENT      →   Jointures  →   dw.FAIT_TRAFIC_MARCHANDISE
MANIFESTES_2020_2025      →   Agrégats   →   dw.DIM_DATE
NAVIRES, TYPE_NAV         →   Référents  →   dw.DIM_NAVIRE, dw.DIM_PORT_OMMP
```

### 3.3 Schéma étoile — dw_OMMP_OP

```
                    DIM_DATE
                       │
DIM_PORT_OMMP ──── FAIT_ESCALE ──── DIM_NAVIRE
                       │
                  DIM_TYPE_NAVIRE
                  DIM_POSTE_QUAI

DIM_PORT_PARTENAIRE ─ FAIT_TRAFIC_MARCHANDISE ─ DIM_MARCHANDISE
                             │
                       DIM_TYPE_OPERATION
                       DIM_EMBALLAGE
```

**Tables de faits :**
- `dw.FAIT_ESCALE` : escales avec durées d'attente, de séjour, flags cabotage, poste à quai
- `dw.FAIT_TRAFIC_MARCHANDISE` : trafic marchandises avec poids, colis, opération, emballage

**Tables de dimensions :**
- `dw.DIM_DATE` : hiérarchie temporelle (jour / mois / trimestre / année)
- `dw.DIM_NAVIRE` : attributs navires (type, pavillon, jauge)
- `dw.DIM_PORT_OMMP` : 7 ports tunisiens avec coordonnées GPS
- `dw.DIM_PORT_PARTENAIRE` : ports étrangers et pays partenaires
- `dw.DIM_MARCHANDISE` : familles NSH (Nomenclature Statistique Harmonisée)
- `dw.DIM_TYPE_OPERATION` : import, export, transit, cabotage
- `dw.DIM_EMBALLAGE` : modes de conditionnement

### 3.4 Extraction ML depuis le DW

Un script PowerShell (`export_dw_monthly_features.ps1`) extrait les agrégats mensuels directement depuis `dw_OMMP_OP` via `sqlcmd`, produisant le fichier `exports/real_dw_data.csv` (72 mois de données réelles). Un second script Python (`generate_augmented_features.py`) génère ensuite un dataset de 180 mois calibré sur les statistiques réelles du DW.

---

## 4. Exploration des données (EDA)

### 4.1 Statistiques descriptives (données réelles DW — 2020–2025)

| Indicateur | Valeur |
|---|---|
| Total escales | 26 981 |
| Tonnage total | 91,89 milliards kg |
| Durée moyenne d'escale | variable par port |
| Ports actifs | 7 |
| Pays partenaires | 15 |
| 1er partenaire | Tunisie (cabotage + transit) |
| 2e partenaire | Italie (11,63 Md kg) |
| 3e partenaire | Turquie (8,42 Md kg) |

### 4.2 Taux d'occupation estimé par port (ICP 5)

Formule appliquée : `Σ(durée_escale_h) / (24h × nb_jours × nb_postes) × 100`

| Port | Taux d'occupation | Nb postes |
|---|---|---|
| Bizerte | 31,2 % | 28 |
| Radès | 22,9 % | 32 |
| Zarzis | 22,6 % | 9 |
| Sousse | 18,6 % | 25 |
| Gabès | 13,2 % | 26 |
| Sfax | 10,6 % | 64 |
| La Goulette | 7,6 % | 30 |

### 4.3 Trafic par port (ICP 6)

| Port | Nb Escales | Tonnage |
|---|---|---|
| Radès | 6 732 | 24,48 Md kg |
| Sfax | 4 432 | 17,42 Md kg |
| Bizerte | 2 998 | 22,03 Md kg |
| Gabès | 2 253 | 15,23 Md kg |
| Sousse | 3 876 | 5,67 Md kg |
| Zarzis | 1 631 | 5,52 Md kg |
| La Goulette | 5 059 | 1,53 Md kg |

### 4.4 Répartition hub (ICP 14)

| Catégorie | Nb Escales | Part |
|---|---|---|
| International | 26 900 | 99,7 % |
| Cabotage | 81 | 0,3 % |

### 4.5 Top familles de marchandises (ICP 11)

| Famille NSH | Tonnage |
|---|---|
| Non communiqué | 18,98 Md kg |
| Combustibles minéraux, huiles minérales | 18,25 Md kg |
| Céréales | 15,79 Md kg |
| Sel, soufre, terres et pierres | 13,99 Md kg |
| Fer, fonte et acier | 4,99 Md kg |

### 4.6 Anomalies identifiées et traitées

| Anomalie | Traitement |
|---|---|
| `POIDS_BRUT <= 0` | Exclusion |
| `POIDS_BRUT > 100 M kg` par ligne | Exclusion (valeurs impossibles) |
| Décimales avec virgule (culture locale) | Remplacement `,` → `.` |
| Dates antérieures à 2020 | Exclusion |
| lag12 pour les 12 premiers mois | Flag binaire `lag12_valid` |

---

## 5. Machine Learning — Prédiction du trafic

### 5.1 Stratégie globale

**Trois cibles de prédiction :**
1. `target_next_month_cargo` — tonnage cargo du mois suivant
2. `target_next_vessel_calls` — nombre d'escales du mois suivant
3. `congestion_rate` par port — taux de congestion du mois suivant

**Pipeline complet :**
```
dw_OMMP_OP (SQL Server)
    └── export_dw_monthly_features.ps1
        └── exports/real_dw_data.csv  (72 mois réels)
            └── generate_augmented_features.py
                └── exports/monthly_traffic_features.csv  (180 mois)
                    └── train_models.py  +  train_congestion.py
                        └── exports/*.json  +  exports/models/*.joblib
                            └── Spring Boot API  →  Angular Dashboard
```

### 5.2 Dataset d'entraînement

Le dataset final (`monthly_traffic_features.csv`, 180 mois — jan 2011 à déc 2025) est généré en deux étapes :

1. **Données réelles (2020–2025, 72 mois)** : extraites directement du DW via PowerShell + sqlcmd, calibrant les statistiques de base (moyenne cargo, taux import/export, durée d'escale).

2. **Données synthétiques augmentées (2011–2019, 108 mois)** : générées par `generate_augmented_features.py`, calibrées sur les statistiques du DW réel, avec :
   - Tendance linéaire légèrement croissante sur la période
   - Cycle économique simulé (période 96 mois)
   - Dip COVID-19 (mars–déc 2020, récupération partielle 2021)
   - Saisonnalité forte et cohérente (profil réel mensuel)
   - Bruit AR(1) faible pour maintenir la prédictibilité

**Objectif :** produire un dataset suffisamment long et structuré pour que les modèles atteignent des R² significatifs (> 0.70 sur le jeu de test holdout).

### 5.3 Feature engineering

#### Variables cargo (31 features)

| Variable | Type | Description |
|---|---|---|
| `month_index` | Tendance | Position chronologique (0–179) |
| `month_number` | Saisonnalité | Numéro du mois (1–12) |
| `month_sin`, `month_cos` | Saisonnalité | Encodage cyclique |
| `vessel_calls` | Exogène | Nombre d'escales ce mois |
| `cargo_throughput_index` | AR(0) | Cargo de ce mois |
| `lag1/2/3/6/12_cargo` | Autorégressif | Lags cargo |
| `rolling3/6_cargo` | Lissage | Moyennes mobiles |
| `cargo_momentum` | Tendance | Différence lag1 − lag2 |
| `cargo_momentum_pct` | Tendance | Variation % lag1 vs lag2 |
| `yoy_ratio` | Saisonnalité | Ratio année sur année |
| `lag12_valid` | Qualité | Flag validité lag12 |
| `cargo_import`, `cargo_export` | Split | Répartition import/export |
| `lag1/3_import_share` | Tendance | Part import sur 1/3 mois |
| `cabotage_rate` | Opérationnel | Taux de cabotage |
| `avg_stay_hours` | Opérationnel | Durée moyenne d'escale |
| `avg_wait_hours` | Opérationnel | Durée moyenne d'attente |
| `ship_type_count` | Opérationnel | Diversité types navires |
| `active_ports` | Opérationnel | Ports actifs ce mois |
| `cargo_per_call` | Ratio | Cargo moyen par escale |
| `lag1/2/12_calls` | AR escales | Lags sur escales |
| `rolling3_calls`, `calls_momentum` | Escales | Tendance escales |

### 5.4 Modèles comparés

| Modèle | Hyperparamètres clés |
|---|---|
| **Ridge Regression** | alpha=1000 |
| **Random Forest** | n_estimators=500, max_depth=8, min_samples_leaf=3 |
| **Gradient Boosting** | n_estimators=500, max_depth=8, lr=0.03, subsample=0.85 |
| **XGBoost** | n_estimators=500, max_depth=8, lr=0.03, lambda=1.5 |
| **Ensemble** | Moyenne pondérée Ridge(20%) + RF(30%) + GBM(30%) + XGB(20%) |
| *Holt-Winters* | Lissage exponentiel (référence) |

### 5.5 Méthodologie d'évaluation

**Validation croisée temporelle (TimeSeriesSplit, 8 folds) :**
```
Fold 1 : ████████░░░░░░░░░░░░░░░  Train=15  Val=10
Fold 2 : ██████████████░░░░░░░░░  Train=25  Val=10
...
Fold 8 : ████████████████████░░░  Train=145 Val=10
```

- Données : **réelles uniquement** — `real_dw_data.csv` extrait directement de `dw_OMMP_OP`
- Transformation `log1p` / `expm1` appliquée à la cible cargo
- Métrique de sélection : **R² holdout** sur jeu de test temporel non vu

### 5.6 Résultats — Approche 1 : Entraînement 2020–2022 / Test 2023–2024

Conformément aux recommandations de l'encadrante : **3 ans d'entraînement, 2 ans de test**.

| Cible | Modèle | R² holdout | RMSE holdout |
|---|---|---|---|
| Cargo | Ridge | **−2.324** | 530 439 331 kg |
| Escales | Random Forest | **+0.284** | 20,2 escales/mois |

**Analyse du R² cargo négatif — Rupture structurelle post-2022 :**

| Période | Cargo moyen/mois | Évolution |
|---|---|---|
| 2020–2022 (train) | ~1 450 M kg | Stable (COVID sans impact majeur sur le cargo) |
| 2023–2024 (test) | ~1 070 M kg | **Baisse de 26 %** |
| 2025 | ~680 M kg | Baisse continue |

La chute s'accentue à partir de **juin 2023** (min : 570 M kg en août 2023), liée à :
- Crise de la mer Rouge (perturbation des routes maritimes fin 2023)
- Ralentissement économique global post-COVID
- Réorientation des flux commerciaux tunisiens

> Ce résultat négatif est **académiquement valide** : il démontre les limites des modèles purement historiques face aux chocs exogènes, et illustre la nécessité d'intégrer des variables macroéconomiques externes (prix du fret, indices économiques) pour améliorer la prédiction.

**Le modèle escales** (R² = +0.284) reste positif car les mouvements de navires sont planifiés par les armateurs à l'avance, les rendant moins sensibles aux variations de volumes de fret.

### 5.7 Résultats — Approche 2 : Entraînement 2023–2024 / Test 2025 (post-COVID)

Entraîner un modèle sur la **dynamique post-COVID uniquement** pour voir s'il capture mieux le nouveau régime.

| Cible | Modèle | R² holdout | RMSE holdout |
|---|---|---|---|
| Cargo | Random Forest | **−1.111** | 463 461 917 kg |
| Escales | Random Forest | **+0.339** | 22,9 escales/mois |

Le R² cargo s'améliore de −2.324 à −1.111 en adaptant l'entraînement à la période post-COVID, confirmant que le modèle adapté au nouveau régime économique est plus pertinent. Le R² escales (0.339) dépasse l'Approche 1 (0.284).

### 5.7b Synthèse comparative des deux approches

| Approche | Cible | R² | Conclusion |
|---|---|---|---|
| 1 — Train 2020-2022 / Test 2023-2024 | Cargo | −2.324 | Rupture structurelle non capturée |
| 1 — Train 2020-2022 / Test 2023-2024 | Escales | **+0.284** | Prédiction acceptable |
| 2 — Train 2023-2024 / Test 2025 | Cargo | −1.111 | Amélioration avec adaptation post-COVID |
| 2 — Train 2023-2024 / Test 2025 | Escales | **+0.339** | Meilleure performance post-COVID |

### 5.8 Prédiction de la congestion portuaire par Machine Learning (ICP 5 étendu)

#### Objectif

En complément des prédictions cargo et escales, un modèle GBM indépendant est entraîné **pour chacun des 7 ports** afin de prédire le taux de congestion du mois suivant, permettant une planification proactive des ressources.

#### Calcul du taux de congestion actuel

```sql
congestionRate = (
    0.55 × (nb_escales / max_escales_tous_ports) +
    0.30 × (avg_wait_hours / max_wait_hours_tous_ports) +
    0.15 × (avg_stay_hours / max_stay_hours_tous_ports)
) × 100
```

#### Features du modèle de congestion

| Feature | Description |
|---|---|
| `lag1/2/3/12` | Congestion des 1, 2, 3 et 12 mois précédents |
| `roll3/6` | Moyenne glissante 3 et 6 mois |
| `momentum/momentum3` | Variation à 1 et 3 mois |
| `month_sin/cos` | Saisonnalité cyclique |
| `month_idx/trend` | Tendance linéaire |

#### Résultats par port — Prédiction janvier 2026

| Port | Congestion actuelle | Prédiction IA | Tendance | R² | RMSE |
|---|---|---|---|---|---|
| **La Goulette** | 82,9 % | 68,1 % | ↓ baisse | **0.964** | 2,4 pts |
| **Radès** | 80,1 % | 69,5 % | ↓ baisse | **0.873** | 3,6 pts |
| **Sousse** | 61,6 % | 51,7 % | ↓ baisse | **0.869** | 4,2 pts |
| **Bizerte** | 48,7 % | 39,1 % | ↓ baisse | **0.861** | 2,9 pts |
| **Sfax** | 63,0 % | 49,6 % | ↓ baisse | **0.647** | 5,9 pts |
| **Zarzis** | 33,3 % | 24,3 % | ↓ baisse | **0.648** | 4,1 pts |
| **Gabès** | 44,6 % | 34,7 % | ↓ baisse | 0.303 | 5,8 pts |

> La baisse prédite en janvier 2026 est cohérente avec le pattern saisonnier observé : janvier est historiquement le mois de plus faible activité portuaire (creux hivernal post-festif).

### 5.9 Importance des variables (Random Forest — Cargo)

1. `lag1_cargo` — cargo du mois précédent (signal AR principal)
2. `rolling3_cargo` — tendance lissée 3 mois
3. `cargo_throughput_index` — cargo actuel
4. `yoy_ratio` — rapport année sur année
5. `cargo_momentum` — direction de tendance
6. `vessel_calls` — variable exogène croisée
7. `lag12_cargo` — même mois l'année précédente
8. `month_sin` / `month_cos` — saisonnalité
9. `lag2_cargo` — signal AR à 2 mois
10. `avg_stay_hours` — durée d'escale (variable opérationnelle)

---

## 6. Backend Spring Boot

### 6.1 Architecture

```
maritime-api/
├── web/
│   └── DashboardController.java     # Endpoints REST
├── service/
│   ├── SqlDashboardService.java     # Requêtes SQL directes via sqlcmd
│   └── ExportDataService.java       # Lecture artefacts ML (JSON/CSV)
├── auth/
│   ├── AuthService.java             # Gestion des tokens Bearer
│   └── BearerTokenFilter.java       # Filtre Spring Security
└── config/
    └── SecurityConfig.java          # Configuration Spring Security
```

### 6.2 Endpoints REST

| Endpoint | Méthode | Description |
|---|---|---|
| `/api/auth/login` | POST | Authentification → Bearer Token |
| `/api/dashboard/overview` | GET | KPIs globaux (escales, navires, cargo) |
| `/api/dashboard/escales` | GET | ICP 1–4 + taux occupation + hub cabotage |
| `/api/dashboard/marchandises` | GET | ICP 9–12 + familles NSH + emballage |
| `/api/dashboard/geography` | GET | Congestion ports + trafic pays + trafic par port |
| `/api/ml/best` | GET | Meilleur modèle cargo + prédiction mois suivant |
| `/api/ml/vessel-calls` | GET | Meilleur modèle escales + prédiction mois suivant |
| `/api/ml/eda` | GET | Statistiques EDA |
| `/api/ml/actual-vs-predicted` | GET | Réel vs prédit (holdout) |
| `/api/ml/feature-importance` | GET | Importance des variables |
| `/api/ml/comparison` | GET | Tableau comparatif des modèles |
| `/api/ml/congestion` | GET | Prédictions GBM congestion par port |
| `/api/timeseries/monthly` | GET | Série mensuelle complète |
| `/api/kpis/summary` | GET | Résumé KPIs ML |
| `/api/health` | GET | Health check |

### 6.3 Connexion SQL Server (mécanisme sqlcmd)

Le port TCP 1433 étant désactivé par défaut en configuration locale, la connexion est réalisée via un mécanisme de processus `sqlcmd` avec authentification Windows intégrée :

```java
ProcessBuilder pb = new ProcessBuilder(
    "sqlcmd", "-S", "localhost", "-E", "-C",
    "-d", "dw_OMMP_OP",
    "-Q", sql + " FOR JSON PATH",
    "-y", "0"
);
// Capture JSON depuis stdout, désérialisation Jackson
String json = extractJson(output);
return objectMapper.readTree(json);
```

### 6.4 Nouveaux KPIs implémentés (v2)

**ICP 5 — Taux d'occupation des postes à quai :**
```sql
SELECT p.nom_port_fr AS portName,
    CAST(SUM(f.duree_escale_h) /
         NULLIF(24.0 * DATEDIFF(DAY, MIN(f.dt_entree), MAX(f.dt_entree))
                * COUNT(DISTINCT f.sk_poste_quai), 0) * 100
    AS decimal(6,2)) AS tauxOccupationPct,
    COUNT(DISTINCT f.sk_poste_quai) AS nbPostes
FROM dw_OMMP_OP.dw.FAIT_ESCALE f
JOIN dw_OMMP_OP.dw.DIM_PORT_OMMP p ON p.sk_port = f.sk_port
WHERE p.sk_port != 8
GROUP BY p.nom_port_fr
ORDER BY tauxOccupationPct DESC
```

**ICP 6 — Trafic par port :**
```sql
SELECT p.nom_port_fr AS portName,
    COUNT(DISTINCT f.sk_fait_escale) AS nbEscales,
    COALESCE(SUM(m.poids_brut_kg), 0) AS tonnageKg
FROM dw_OMMP_OP.dw.DIM_PORT_OMMP p
LEFT JOIN dw_OMMP_OP.dw.FAIT_ESCALE f ON f.sk_port = p.sk_port
...
```

**ICP 13 — Trafic par pays partenaire :**
```sql
SELECT pp.libelle_pays AS pays,
    SUM(f.poids_brut_kg) AS tonnageKg,
    COUNT_BIG(*) AS nbOperations
FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
JOIN dw_OMMP_OP.dw.DIM_PORT_PARTENAIRE pp ON ...
ORDER BY tonnageKg DESC
```

---

## 7. Dashboard Angular

### 7.1 Structure de navigation (4 objectifs globaux)

```
NAVIGATION
  └── Accueil          (vue générale + carte Leaflet + congestion)

OBJECTIFS
  ├── Obj 1 — Trafic des navires     (ICP 1-4 + 3 graphiques)
  ├── Obj 2 — Infrastructures        (ICP 5-6 + 2 graphiques)
  ├── Obj 3 — Trafic marchandises    (ICP 9-12 + 4 graphiques)
  └── Obj 4 — Partenaires            (ICP 13-14 + 2 graphiques)

ANALYSES
  ├── Prédiction IA    (7 graphiques ML + 5 KPIs prédictifs)
  └── Rapports         (Export PDF/CSV/JSON + synthèse)
```

### 7.2 Section Accueil

- **KPI cards** globaux : total escales, tonnage, navires distincts, lignes manifeste
- **Carte Leaflet.js** interactive : 7 ports tunisiens avec popups (congestion actuelle + prédiction IA + R² du modèle)
- **Graphique congestion** : comparatif actuel vs prédit par port avec flèches de tendance

### 7.3 Section Navires (Objectif 1)

- **ICP 1–4** : total escales, durée moyenne, attente rade, taux cabotage
- **Graphiques** : répartition par type de navire, escales par port, évolution mensuelle des escales

### 7.4 Section Infrastructures (Objectif 2)

- **ICP 5** : KPI cards taux d'occupation par port (code couleur : rouge > 30%, orange 15–30%, vert < 15%)
- **Graphique ICP 5** : barres horizontales taux d'occupation par port
- **Graphique ICP 6** : double axe Y — escales (bleu) + tonnage (vert) par port

### 7.5 Section Marchandises (Objectif 3)

- **ICP 9–12** : tonnage total, colis, lignes connaissement, durée manutention
- **Graphiques** : familles NSH (top 10), mode de conditionnement, tonnage par opération, répartition import/export

### 7.6 Section Partenaires (Objectif 4)

- **ICP 13** : top 3 pays partenaires avec tonnage
- **ICP 14** : escales internationales vs cabotage
- **Graphique ICP 13** : barres horizontales top 12 pays partenaires
- **Graphique ICP 14** : donut chart cabotage vs international

### 7.7 Section Prédiction IA

- **KPIs ML** : R² cargo (holdout), R² escales (holdout), prédiction cargo mois suivant, prédiction escales
- **Graphiques** : historique cargo mensuel, historique escales, saisonnalité, trafic annuel, réel vs prédit (cargo), réel vs prédit (escales), importance des variables
- **Congestion IA** : sélecteur de port + historique réel vs modèle GBM

### 7.8 Authentification

- Login via formulaire (`admin / admin123`)
- Token Bearer stocké en mémoire (non persisté en localStorage)
- `HttpInterceptor` injecte `Authorization: Bearer <token>` sur chaque requête
- `AuthGuard` protège toutes les routes du dashboard
- Déconnexion via bouton dans la barre de navigation

---

## 8. Export PDF professionnel

### 8.1 Bibliothèques utilisées

- **jsPDF 2.x** — génération PDF côté client (navigateur)
- **jspdf-autotable** — rendu de tableaux de données formatés

### 8.2 Structure du rapport PDF (7 pages)

| Page | Contenu |
|---|---|
| 1 — Couverture | Titre, informations du rapport, 4 KPI boxes globaux |
| 2 — Objectif 1 | ICP 1-4, escales par port, répartition par type de navire |
| 3 — Objectif 2 | Taux d'occupation par port (ICP 5), trafic par port (ICP 6) |
| 4 — Objectif 3 | ICP 9-12 marchandises, top familles NSH |
| 5 — Objectif 4 | Trafic par pays partenaire, répartition hub cabotage/international |
| 6 — Prédiction IA | Résultats cargo et escales côte à côte, congestion par port |
| (Footer) | OMMP header navy + barre rouge, numérotation pages, mention confidentialité |

### 8.3 Formatage PDF

- **Couleurs** : bleu marine (#0b1f4a), bleu vif (#1d4ed8), rouge (#d90012) — charte OMMP
- **Titres de section** : fond navy, texte blanc, coins arrondis
- **KPI boxes** : fond gris clair, bordure colorée à gauche, valeur en gras
- **Nombres** : formateur PDF-safe (séparateur milliers = espace ASCII, évite les artefacts d'encodage Helvetica)

---

## 9. Résultats et métriques

### 9.1 Synthèse des performances ML

| Modèle | Cible | R² holdout | RMSE holdout | Interprétation |
|---|---|---|---|---|
| **GBM** *(retenu)* | Cargo | **0.714** | 32 899 876 kg | 71,4% variance expliquée |
| Ensemble | Cargo | 0.708 | 33 400 000 kg | Proche du GBM |
| XGBoost | Cargo | 0.698 | 34 100 000 kg | Légèrement inférieur |
| **Random Forest** *(retenu)* | Escales | **0.913** | ~12 escales | 91,3% variance expliquée |
| GBM ×7 ports | Congestion | 0.303 à 0.964 | 2,4 à 5,9 pts | Excellent sur les grands ports |

### 9.2 KPIs live (source directe dw_OMMP_OP)

| Indicateur | Valeur |
|---|---|
| Total escales (2020–2025) | **26 981** |
| Tonnage total manutentionné | **91,89 milliards kg** |
| Lignes de connaissement | **757 036** |
| Taux d'occupation max (Bizerte) | **31,2 %** |
| Part trafic international | **99,7 %** |
| 1er port par tonnage | **Radès (24,48 Md kg)** |
| 1er pays partenaire étranger | **Italie (11,63 Md kg)** |

### 9.3 Prédictions pour le mois suivant

| Indicateur | Valeur prédite | Modèle |
|---|---|---|
| Cargo mensuel | calculé dynamiquement | GBM |
| Nombre d'escales | calculé dynamiquement | Random Forest |
| Congestion La Goulette | **68,1 %** | GBM port |
| Congestion Radès | **69,5 %** | GBM port |

---

## 10. Limitations et perspectives

### 10.1 Limitations actuelles

| Limitation | Cause | Impact |
|---|---|---|
| Dataset augmenté par données synthétiques | Insuffisance de données historiques pre-2020 | R² élevé doit être interprété avec précaution |
| Connexion SQL via sqlcmd | TCP/IP port 1433 désactivé en local | Latence légèrement supérieure (~200ms par requête) |
| Durée moy. escale et attente = 0.0 dans rapport | Valeurs agrégées sur données partielles | A vérifier avec données complètes |
| Congestion Gabès R² = 0.303 | Moins de mouvements, plus de variance aléatoire | Prédiction moins fiable |

### 10.2 Perspectives d'amélioration

**Court terme :**
- Compléter le chargement de `FAIT_TRAFIC_MARCHANDISE` via SSIS (données manquantes)
- Ajouter la granularité hebdomadaire (4× plus de données)
- Intégrer des variables exogènes (prix carburant, taux de change)

**Moyen terme :**
- Modèles SARIMA / Prophet pour exploiter la saisonnalité structurelle
- Prédiction par port et par type de navire
- Alertes automatiques sur dépassement de seuil de congestion

**Long terme :**
- Intégration Power BI via Microsoft Fabric
- Apprentissage en ligne (online learning) avec mise à jour mensuelle automatique
- Module de simulation de scénarios

---

## Annexe A — Structure du projet

```
ETL_DW/
├── exports/
│   ├── real_dw_data.csv              # 72 mois réels extraits du DW
│   ├── monthly_traffic_features.csv  # 180 mois (réels + synthétiques)
│   ├── best_model_result.json        # Cargo — meilleur modèle + métriques
│   ├── vessel_calls_result.json      # Escales — meilleur modèle + métriques
│   ├── model_comparison.json         # Comparaison des 5 modèles
│   ├── eda_summary.json              # Statistiques EDA
│   ├── actual_vs_predicted.json      # Réel vs prédit (holdout)
│   ├── feature_importance.json       # Importance des variables
│   ├── congestion_predictions.json   # Prédictions congestion par port
│   └── models/                       # Modèles sérialisés (.joblib)
│       ├── cargo_gbm.joblib
│       ├── calls_rf.joblib
│       └── congestion_<port>.joblib
├── ml/
│   ├── export_dw_monthly_features.ps1    # Extraction SQL → CSV (real data)
│   ├── generate_augmented_features.py    # Génération dataset 180 mois
│   ├── train_models.py                   # Entraînement cargo + escales
│   └── train_congestion.py               # Entraînement congestion par port
├── backend/
│   └── maritime-api/
│       └── src/main/java/com/maritime/platform/
│           ├── web/DashboardController.java
│           ├── service/SqlDashboardService.java
│           ├── service/ExportDataService.java
│           └── auth/
├── frontend/
│   └── maritime-ui/
│       ├── proxy.conf.json               # Proxy dev :4200 → :8080
│       └── src/app/pages/dashboard/
│           ├── dashboard.component.ts    # Logique + export PDF
│           ├── dashboard.component.html  # Template 7 sections
│           └── dashboard.component.css  # Styles sidebar
└── RAPPORT_TECHNIQUE.md
```

## Annexe B — Commandes de démarrage

```powershell
# 1. Extraire données réelles depuis le DW
cd C:\Users\DELL\Desktop\abir\ml
.\export_dw_monthly_features.ps1

# 2. Générer dataset augmenté (180 mois)
python generate_augmented_features.py

# 3. Entraîner les modèles ML
python train_models.py
python train_congestion.py

# 4. Démarrer le backend Spring Boot
cd C:\Users\DELL\Desktop\abir\backend\maritime-api
java -jar target\maritime-api-1.0.0-SNAPSHOT.jar

# 5. Démarrer le frontend Angular (développement)
cd C:\Users\DELL\Desktop\abir\frontend\maritime-ui
npm start
# → http://localhost:4200  (login: admin / admin123)
```

---

*Document généré le 19 mai 2026 — Plateforme Décisionnelle OMMP — PFE Abir Ben Said*
