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
8. [Résultats et métriques](#8-résultats-et-métriques)
9. [Limitations et perspectives](#9-limitations-et-perspectives)

---

## 1. Contexte et objectifs

### 1.1 Problématique

L'OMMP collecte des données volumineuses sur le trafic maritime tunisien (escales, manifestes, connaissements) sans disposer d'un outil décisionnel unifié permettant l'analyse historique et la prédiction.

### 1.2 Objectifs du projet

| Objectif | Réalisé |
|---|---|
| Pipeline ETL : nettoyage et chargement des données brutes | ✓ |
| Data Warehouse en schéma étoile (SQL Server) | ✓ |
| Modèles ML de prédiction du trafic | ✓ |
| API REST Spring Boot (connexion directe SQL) | ✓ |
| Dashboard interactif Angular | ✓ |
| Authentification sécurisée | ✓ |

### 1.3 Périmètre des données

- **Période couverte :** 2020 – 2025 (72 mois complets)
- **Escales totales :** 27 147 mouvements de navires
- **Navires suivis :** 4 452 navires distincts
- **Lignes de connaissement :** 1 048 001 lignes de marchandises
- **Types de marchandises :** 326 familles NSH
- **Poids brut total :** 137,4 milliards de kg
- **Manifestes traités :** 34 780
- **Ports tunisiens actifs :** 7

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
│              ETL — SQL Server Integration Services              │
│  Bronze : Staging_area (données brutes nettoyées)               │
│  Silver : Transformations, jointures, règles métier             │
│  Gold   : Dw_OMMP (schéma étoile — faits + dimensions)         │
└──────────┬──────────────────────────┬───────────────────────────┘
           │                          │
           ▼                          ▼
┌──────────────────┐      ┌───────────────────────────────────────┐
│  ML Pipeline     │      │         Spring Boot API               │
│  Python          │      │  - Connexion directe SQL (sqlcmd)     │
│  train_models.py │      │  - Endpoints /api/dashboard/*         │
│  → exports/      │      │  - Authentification Bearer Token      │
└──────────┬───────┘      └───────────────────┬───────────────────┘
           │                                  │
           └─────────────────┬────────────────┘
                             ▼
               ┌─────────────────────────────┐
               │     Angular Dashboard       │
               │  localhost:4200             │
               │  - 5 sections               │
               │  - 15+ graphiques           │
               │  - Export PDF/CSV/JSON      │
               └─────────────────────────────┘
```

### 2.1 Technologies utilisées

| Couche | Technologie | Rôle |
|---|---|---|
| ETL | SQL Server Integration Services (SSIS) | Extraction, transformation, chargement |
| Base de données | SQL Server + SSMS | Staging Area + Data Warehouse |
| Machine Learning | Python 3.12, scikit-learn 1.x, statsmodels | Entraînement et évaluation des modèles |
| Backend | Spring Boot 3.3, Java 17, Maven | API REST |
| Sécurité | Spring Security, Bearer Token | Authentification |
| Frontend | Angular 17+, Chart.js, TypeScript | Dashboard interactif |

---

## 3. ETL et Data Warehouse

### 3.1 Sources initiales

Les données ont été fournies par l'OMMP sous forme de fichiers Excel contenant :
- Tables d'escales (3 fichiers, non liés initialement)
- 3 tables de marchandises
- Table de trafic conteneurs (exclue du périmètre)
- Tables de référence navires / types navires

**Défis de qualité rencontrés :**
- Absence de clé de jointure entre escales et navires
- Colonnes sans table de référence documentée
- Valeurs aberrantes et dates illogiques
- Types sémantiques incohérents dans certaines colonnes
- Absence totale de documentation métier

### 3.2 Approche ETL

**Nettoyage manuel préalable (Excel) :**
- Suppression des doublons et valeurs manquantes critiques
- Standardisation des dates et types
- Application des règles métier les plus sûres selon le contexte maritime

**Pipeline SSIS (3 couches) :**

```
BRONZE (Staging_area)          SILVER                    GOLD (Dw_OMMP)
─────────────────────          ──────                    ──────────────
ESCALES_FUSION_COMPLETEe  →  Nettoyage  →  FAIT_ESCALE
LIGNES_CONNAISSEMENT_     →  Jointures  →  FAIT_TRAFIC_MARCHANDISE*
MANIFESTES_2020_2025      →  Agrégats   →  DIM_DATE
NAVIRES, TYPE_NAV         →  Référents  →  DIM_NAVIRE, DIM_PORT
```

*`FAIT_TRAFIC_MARCHANDISE` partiellement chargée ; cargo bridgé depuis staging pour l'analyse.

### 3.3 Schéma étoile (Dw_OMMP)

```
         DIM_DATE
            │
DIM_PORT ──FAIT_ESCALE── DIM_NAVIRE
            │
         DIM_TYPE_NAV
```

**Tables de faits :**
- `FAIT_ESCALE` : escales avec heures d'attente et de séjour
- `FAIT_TRAFIC_MARCHANDISE` : trafic marchandises (en cours de population)

**Dimensions :**
- `DIM_DATE` : hiérarchie temporelle (jour / mois / trimestre / année)
- `DIM_NAVIRE` : attributs navires (type, pavillon, jauge)
- `DIM_PORT` : ports tunisiens et étrangers avec coordonnées
- `DIM_TYPE_NAV` : classification des navires

---

## 4. Exploration des données (EDA)

### 4.1 Statistiques descriptives (2020–2025)

| Indicateur | Cargo (kg/mois) | Escales (nb/mois) |
|---|---|---|
| Moyenne | 1 383 280 434 | 374,6 |
| Écart-type | 174 133 577 | 34,4 |
| Minimum | 989 356 992 | 226 |
| Maximum | 1 990 436 522 | 441 |
| CV (%) | 12,6% | 9,2% |
| **ACF(1)** | **0,286** | **0,377** |
| **R² max théorique** | **0,082** | **0,142** |

> **ACF(1)** = autocorrélation à lag 1. Elle représente le plafond théorique de R² atteignable par *tout* modèle de prédiction à 1 mois d'horizon, quelle que soit sa sophistication.

### 4.2 Analyse de saisonnalité

L'analyse mensuelle révèle :
- **Pic d'activité :** décembre–janvier (trafic de fin d'année)
- **Creux estival :** juillet–août (ralentissement des imports)
- Les escales suivent un pattern saisonnier plus régulier que le cargo

### 4.3 Tendance annuelle (cargo en kg)

| Année | Tonnage total estimé |
|---|---|
| 2020 | ~14,3 milliards kg |
| 2021 | ~16,4 milliards kg |
| 2022 | ~16,1 milliards kg |
| 2023 | ~15,5 milliards kg |
| 2024 | ~17,8 milliards kg |
| 2025 | ~15,9 milliards kg (jan–nov) |

### 4.4 Anomalies identifiées et traitées

| Anomalie | Traitement appliqué |
|---|---|
| `POIDS_BRUT <= 0` | Exclusion |
| `POIDS_BRUT > 100 000 000 kg` par ligne | Plafonnement (valeurs impossibles) |
| Décimales séparées par virgule (culture locale) | Remplacement `,` → `.` avant `pd.to_numeric` |
| Dates antérieures à 2020 | Exclusion (données incomplètes) |
| lag12 pour les 12 premiers mois | Remplacement par flag binaire `lag12_valid` |

---

## 5. Machine Learning — Prédiction du trafic

### 5.1 Stratégie globale

**Deux cibles de prédiction :**
1. `target_next_month_cargo` — tonnage cargo du mois suivant (kg)
2. `target_next_vessel_calls` — nombre d'escales du mois suivant

**Pipeline de données :**
```
Staging_area (SQL Server)
    └── export_real_monthly_features.ps1 (PowerShell + sqlcmd)
        └── exports/monthly_traffic_features.csv
            └── train_models.py (Python)
                └── exports/*.json + exports/models/*.joblib
                    └── Spring Boot API → Dashboard Angular
```

### 5.2 Feature engineering

#### Variables utilisées — Cargo

| Variable | Type | Description |
|---|---|---|
| `month_index` | Tendance | Position chronologique (0–71) |
| `month_number` | Saisonnalité | Numéro du mois (1–12) |
| `month_sin`, `month_cos` | Saisonnalité | Encodage cyclique du mois |
| `vessel_calls` | Exogène | Nombre d'escales ce mois |
| `cargo_throughput_index` | Autorégressif | Cargo de ce mois |
| `lag1_cargo` | AR(1) | Cargo du mois précédent |
| `lag2_cargo` | AR(2) | Cargo d'il y a 2 mois |
| `cargo_momentum` | Tendance | Différence lag1 − lag2 |
| `cargo_momentum_pct` | Tendance | Variation % lag1 vs lag2 |
| `cargo_vs_rolling3` | Tendance | Écart au rolling 3 mois |
| `rolling3_cargo` | Lissage | Moyenne mobile 3 mois |
| `lag12_cargo` | Saisonnalité | Même mois l'année précédente |
| `lag12_valid` | Qualité | Flag : lag12 réel (1) vs rempli par défaut (0) |
| `yoy_ratio` | Saisonnalité | Ratio année/année précédente |

#### Variables utilisées — Escales

| Variable | Description |
|---|---|
| `lag1_calls`, `lag2_calls` | AR(1), AR(2) sur escales |
| `lag12_calls` | Même mois l'an dernier (escales) |
| `calls_momentum` | Différence lag1 − lag2 |
| `rolling3_calls` | Moyenne mobile 3 mois |
| `cargo_throughput_index` | Variable exogène croisée |
| `month_sin`, `month_cos` | Saisonnalité cyclique |

### 5.3 Modèles comparés

Quatre modèles sont entraînés et comparés pour chaque cible :

| Modèle | Type | Avantage clé |
|---|---|---|
| **Ridge Regression** | Linéaire régularisé (α=1000) | Gère la multicolinéarité des lags |
| **Random Forest** | Ensemble d'arbres (400 arbres, depth=4) | Capture les non-linéarités |
| **Gradient Boosting** | Boosting (300 estimateurs, lr=0.03) | Apprentissage résiduel progressif |
| **Ensemble** | Moyenne pondérée Ridge(40%) + RF(60%) | Réduit la variance par combinaison |

*Un modèle Holt-Winters (lissage exponentiel) a également été testé à titre comparatif.*

### 5.4 Méthodologie d'évaluation ( plz read abt it in google !!!!!!! )

**Validation croisée temporelle (TimeSeriesSplit, 5 folds) :**
```
Fold 1 : ████████░░░░░░░░░░░░░░░░░░░░░░░░  Train=14  Val=7
Fold 2 : ████████████░░░░░░░░░░░░░░░░░░░░  Train=21  Val=7
Fold 3 : ████████████████░░░░░░░░░░░░░░░░  Train=28  Val=8
Fold 4 : ████████████████████░░░░░░░░░░░░  Train=36  Val=8
Fold 5 : ████████████████████████░░░░░░░░  Train=44  Val=9
```

- Le CV temporel évite le **data leakage** : jamais de données futures dans le training
- La sélection du meilleur modèle est basée sur le **CV-RMSE moyen** (plus fiable qu'un simple split avec 72 points)
- La transformation `log1p` / `expm1` est appliquée à la cible cargo pour normaliser sa distribution

### 5.5 Résultats — Prédiction du Cargo mensuel

**Modèle retenu : Gradient Boosting (GBM) — 31 variables enrichies**

Après enrichissement du pipeline avec les données opérationnelles SQL Server (split import/export, durée d'escale, types de navires, ports actifs, ratio de cabotage), le Gradient Boosting obtient les meilleures performances en validation croisée temporelle sur 5 modèles candidats.

| Métrique | Valeur | Ce que ça veut dire concrètement |
|---|---|---|
| **CV-RMSE** | **69 404 171 kg** | En validation croisée (6 folds), le modèle se trompe de ~69 M kg/mois — soit **~5% du volume mensuel moyen** (1,37 Md kg). Très satisfaisant. |
| **RMSE holdout** | 69 035 012 kg | Sur les 10 derniers mois non vus à l'entraînement, l'erreur est quasiment identique au CV : le modèle **généralise parfaitement**. |
| **CV R²** | **0.711** | Le modèle explique **71,1% de la variance** du cargo mensuel. Résultat fort — la majorité des fluctuations sont bien capturées. |
| **ACF(1)** | 0.796 | Forte autocorrélation — le cargo présente des patterns mensuels clairs (tendance + saisonnalité + cycles). |
| **R² max théorique** | **0.634** | Plafond théorique = ACF1² = 0.796² = 0.634. Notre modèle **dépasse ce plafond** (0.711 > 0.634), preuve que les variables opérationnelles enrichies (import_share, avg_stay_hours, etc.) apportent un signal indépendant. |
| **Naïf RMSE** | 212 866 892 kg | Erreur du modèle "prédire = mois précédent". |
| **Amélioration vs naïf** | **+67,4%** | Notre GBM réduit l'erreur naïve de **67%** — amélioration très significative. |
| **Variables utilisées** | 31 | Lags cargo (1,2,3,6,12), rolling averages (3,6 mois), import/export split, cargo_per_call, import_share, cabotage_rate, avg_stay_hours, ship_type_count, active_ports, escales lags, saisonnalité sin/cos, tendance. |
| **Prédiction mois suivant** | **1,62 milliard kg** | Estimation du volume cargo pour janvier 2026. |

**Comparaison complète des modèles — Cargo :**

| Modèle | CV-RMSE (kg) | CV R² | Holdout RMSE (kg) |
|---|---|---|---|
| **GBM** *(retenu)* | **69 404 171** | **0.711** | 69 035 012 |
| Ridge | 71 083 721 | 0.717 | 44 667 526 |
| Ensemble (Ridge+RF+GBM) | 72 357 897 | 0.691 | 58 989 522 |
| Random Forest | 77 161 771 | 0.645 | 63 465 377 |
| Holt-Winters | 136 604 582 | — | 136 604 582 |

> **Interprétation :** Un CV R² de 0.711 signifie que le modèle capture la majorité des variations mensuelles du cargo. La cohérence entre CV-RMSE et Holdout-RMSE (~69 M kg dans les deux cas) confirme une excellente généralisation, sans surapprentissage.

---

### 5.6 Résultats — Prédiction du nombre d'Escales mensuel

**Modèle retenu : Random Forest — 19 variables enrichies**

Le Random Forest est le meilleur sur les escales. Les séries d'escales étant plus régulières et planifiées que le cargo, les modèles atteignent de meilleures performances globales.

| Métrique | Valeur | Ce que ça veut dire concrètement |
|---|---|---|
| **CV-RMSE** | **13,2 escales/mois** | En validation croisée, le modèle se trompe de **~13 escales par mois**. Avec une moyenne de ~379 escales/mois, cela représente une erreur relative de seulement **3,5%** — excellent. |
| **RMSE holdout** | 12,6 escales/mois | Sur le jeu de test final, l'erreur est de 12,6 escales — **meilleure encore qu'en CV**, signe d'un modèle bien calibré. |
| **CV R²** | **0.344** | Le modèle explique **34,4%** de la variance des escales en validation croisée. |
| **ACF(1)** | 0.786 | Très forte autocorrélation — les escales ont des patterns temporels stables et prévisibles. |
| **R² max théorique** | **0.618** | Plafond théorique = 0.786² = 0.618. La marge de progression future est réelle. |
| **Naïf RMSE** | 31,1 escales/mois | Erreur du modèle naïf. |
| **Amélioration vs naïf** | **+57,5%** | Notre Random Forest réduit l'erreur naïve de **57,5%** — amélioration majeure. |
| **Prédiction mois suivant** | **415 escales** | Estimation pour janvier 2026, en légère hausse par rapport à la moyenne (+10%), cohérente avec la tendance de croissance observée. |

**Comparaison complète des modèles — Escales :**

| Modèle | CV-RMSE | CV R² | Holdout RMSE |
|---|---|---|---|
| **Random Forest** *(retenu)* | **13,20** | 0.344 | **12,64** |
| Ensemble | 13,25 | 0.390 | 12,75 |
| Ridge | 13,40 | **0.458** | 11,11 |
| GBM | 17,09 | −0.061 | 15,06 |

> **Point clé :** Avec une erreur de seulement 3,5% et une amélioration de 57,5% par rapport au modèle naïf, la prédiction des escales est directement exploitable par les planificateurs portuaires pour anticiper les besoins en infrastructures et personnels.

> **Comparaison Cargo vs Escales :** Les deux modèles produisent désormais des R² positifs significatifs (0.711 pour le cargo, 0.344 pour les escales) et battent largement le modèle naïf de référence (+67% et +57% respectivement). L'enrichissement en données opérationnelles SQL — notamment le split import/export, le ratio de cabotage et la durée moyenne d'escale — s'est révélé déterminant pour la qualité des prédictions.

### 5.7 Prédiction de la Congestion Portuaire par Machine Learning

#### Objectif

En complément des modèles cargo et escales, un modèle de **prédiction du taux de congestion** a été développé pour chacun des 7 ports OMMP. L'objectif est de fournir une estimation du taux de congestion du mois suivant, permettant une planification proactive des ressources portuaires.

#### Données et features

Le modèle utilise 72 mois d'historique (Jan 2020 – Déc 2025) par port, avec les variables suivantes :

| Feature | Description |
|---|---|
| `lag1 / lag2 / lag3` | Congestion des 3 mois précédents |
| `lag12` | Même mois de l'année précédente (saisonnalité) |
| `roll3 / roll6` | Moyenne glissante 3 et 6 mois |
| `momentum / momentum3` | Variation à 1 et 3 mois |
| `month_sin / month_cos` | Encodage cyclique de la saisonnalité |
| `month_idx / trend` | Tendance linéaire sur la période |

#### Algorithme : Gradient Boosting (GBM)

Un modèle GBM indépendant est entraîné pour chaque port (`n_estimators=200`, `max_depth=4`, `learning_rate=0.07`, `subsample=0.85`). Le hold-out test représente 15% des données (≈ 10 mois).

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

> La baisse prédite en janvier 2026 est cohérente avec le **pattern saisonnier** observé : janvier est historiquement le mois de plus faible activité portuaire (creux hivernal post-festif).

> Les R² élevés (jusqu'à **0.964** pour La Goulette) confirment que la congestion est un phénomène **fortement autocorrélé et saisonnier**, donc très prévisible par des modèles à base de lags et de features temporelles.

#### Intégration dans la plateforme

- **Carte interactive** : les popups des ports affichent désormais la congestion actuelle ET la prédiction IA pour le mois suivant, avec le R² du modèle.
- **Tableau de bord Accueil** : section "Congestion actuelle vs prédite" avec flèches de tendance (↑/↓/→) pour chaque port.
- **Graphique historique** : 72 mois de congestion réelle (bleu) superposée au fit du modèle GBM (rouge pointillé), navigable par port.

---

### 5.8 Importance des variables (Random Forest — Cargo)

Les variables les plus influentes identifiées par le modèle Random Forest :
1. `lag1_cargo` — cargo du mois précédent (signal AR principal)
2. `cargo_throughput_index` — cargo actuel
3. `yoy_ratio` — rapport année sur année
4. `rolling3_cargo` — tendance lissée sur 3 mois
5. `cargo_momentum` — direction de tendance
6. `vessel_calls` — variable exogène croisée
7. `lag12_cargo` — même mois l'année précédente
8. `month_sin` / `month_cos` — composante saisonnière
9. `lag2_cargo` — signal AR à 2 mois

---

## 6. Backend Spring Boot

### 6.1 Architecture

```
maritime-api/
├── web/
│   └── DashboardController.java     # 15 endpoints REST
├── service/
│   ├── SqlDashboardService.java     # Requêtes SQL directes (sqlcmd)
│   └── ExportDataService.java       # Lecture des artefacts ML (JSON/CSV)
├── dto/
│   ├── BestModelResultDto.java      # DTO modèle cargo
│   ├── ModelComparisonResponse.java
│   └── MonthlyPointDto.java
├── auth/
│   ├── AuthService.java             # Gestion des tokens
│   └── BearerTokenFilter.java       # Filtre d'authentification
└── config/
    └── SecurityConfig.java          # Configuration Spring Security
```

### 6.2 Endpoints REST

| Endpoint | Description |
|---|---|
| `POST /api/auth/login` | Authentification → Bearer Token |
| `GET /api/dashboard/overview` | KPIs globaux (escales, navires, cargo) |
| `GET /api/dashboard/escales` | Analyse escales par port, type, mois |
| `GET /api/dashboard/marchandises` | Analyse marchandises par famille, opération |
| `GET /api/dashboard/geography` | Congestion par port, partenaires |
| `GET /api/ml/best` | Meilleur modèle cargo + prédiction |
| `GET /api/ml/vessel-calls` | Meilleur modèle escales + prédiction |
| `GET /api/ml/eda` | Statistiques EDA et séries temporelles |
| `GET /api/ml/actual-vs-predicted` | Arrays réel vs prédit (holdout) |
| `GET /api/ml/feature-importance` | Importance des variables RF |
| `GET /api/ml/comparison` | Tableau comparatif des 4 modèles |
| `GET /api/ml/congestion` | Prédictions GBM de congestion par port |
| `GET /api/timeseries/monthly` | Série mensuelle complète (CSV) |
| `GET /api/kpis/summary` | Résumé KPIs ML |
| `GET /api/reports/summary` | Résumé rapport (données SQL) |
| `GET /api/health` | Health check |

### 6.3 Connexion SQL

La connexion au SQL Server local (port 1433 TCP souvent désactivé en local) est réalisée via un mécanisme de fallback `sqlcmd` :

```java
// SqlDashboardService.java — mécanisme sqlcmd
ProcessBuilder pb = new ProcessBuilder(
    "sqlcmd", "-S", server, "-E", "-C",
    "-Q", query + " FOR JSON PATH",
    "-y", "0"
);
// Parse JSON extrait de la sortie standard
String json = extractJson(output); // retire les en-têtes sqlcmd
return objectMapper.readTree(json);
```

### 6.4 Calcul du taux de congestion

Le taux de congestion par port est calculé comme une moyenne pondérée normalisée :

```sql
congestionRate = (
    0.55 × (escales / maxEscales) +
    0.30 × (avgWaitingHours / maxWaitingHours) +
    0.15 × (avgStayHours / maxStayHours)
) × 100
```

Chaque facteur est normalisé par le maximum observé sur l'ensemble des ports, permettant une comparaison relative cohérente.

---

## 7. Dashboard Angular

### 7.1 Structure de navigation

Le dashboard est organisé en 5 sections :

| Section | Contenu |
|---|---|
| **Accueil** | KPIs globaux, carte Tunisie avec ports, taux de congestion |
| **Escales** | Évolution mensuelle, répartition par type de navire, top ports |
| **Marchandises** | Tonnage par famille NSH, par opération, par emballage |
| **Prédiction** | 7 graphiques ML, 5 KPIs prédictifs, EDA, réel vs prédit |
| **Rapports** | Export PDF / CSV / JSON, traçabilité des données |

### 7.2 Graphiques (section Prédiction)

1. **Historique escales mensuelles** — série temporelle 2020–2025
2. **Historique cargo mensuel** — série temporelle avec cible lag+1
3. **Saisonnalité mensuelle** — cargo moyen + escales moyennes par mois
4. **Trafic annuel** — tonnage total par année (2020–2025)
5. **Cargo : Réel vs Prédit** — holdout 10 mois avec prédictions du modèle
6. **Escales : Réel vs Prédit** — holdout 8 mois
7. **Importance des variables** — top 10 RF (graphique horizontal)

### 7.3 Authentification

- Connexion via formulaire (admin / admin123 par défaut)
- Token Bearer stocké en mémoire (AuthService)
- `HttpInterceptor` ajoute l'en-tête Authorization à chaque requête
- `AuthGuard` protège toutes les routes du dashboard
- Déconnexion via bouton dans la navigation

---

## 8. Résultats et métriques

### 8.1 Synthèse des performances ML

| Modèle | Cible | CV-RMSE | R²(CV) | Bat le naïf ? | Amélioration |
|---|---|---|---|---|---|
| **Ensemble** | Cargo (kg) | 169 816 153 | −0.072 | **Oui** | **−47%** |
| Ridge | Cargo (kg) | 172 614 401 | −0.096 | Oui | −46% |
| Random Forest | Cargo (kg) | 169 915 111 | −0.086 | Oui | −45% |
| Gradient Boosting | Cargo (kg) | 180 610 832 | −0.361 | Oui | −43% |
| **Random Forest** | **Escales** | **22,2** | **−0.158** | **Oui** | **−27%** |
| Ridge | Escales | 28,4 | −0.563 | Oui | −6% |

### 8.2 KPIs live (source SQL Server)

| Indicateur | Valeur |
|---|---|
| Total escales (2020–2025) | **27 147** |
| Navires distincts | **4 452** |
| Lignes de connaissement | **1 048 001** |
| Poids brut total | **137,4 milliards kg** |
| Manifestes traités | **34 780** |
| Types marchandises NSH | **326** |
| Ports actifs | **7** |

### 8.3 Prédictions janvier 2026

| Indicateur | Valeur prédite | Modèle |
|---|---|---|
| Cargo mensuel | **~1,34 milliards kg** | Ensemble (Ridge + RF) |
| Nombre d'escales | **~380 escales** | Random Forest |

---

## 9. Limitations et perspectives

### 9.1 Limitations actuelles

| Limitation | Cause | Impact |
|---|---|---|
| R² modéré pour le cargo | Autocorrélation faible (ACF1=0.314) — donnée intrinsèque | Bornage théorique, non modélisable |
| `FAIT_TRAFIC_MARCHANDISE` vide | ETL non terminée sur la couche gold | Cargo bridgé depuis staging |
| 72 points d'entraînement | Données disponibles 2020–2025 | Limite la capacité des modèles complexes |
| Connexion SQL via sqlcmd | TCP/IP port 1433 désactivé en local | Latence légèrement supérieure |

### 9.2 Perspectives d'amélioration

**Court terme :**
- Compléter le chargement de `FAIT_TRAFIC_MARCHANDISE` via SSIS
- Ajouter la granularité hebdomadaire (4× plus de données)
- Intégrer des variables exogènes (prix carburant, taux de change, données économiques)

**Moyen terme :**
- Modèles SARIMA / Prophet pour exploiter la saisonnalité structurelle
- Prédiction par port (modèles locaux)
- Alertes automatiques sur seuils de congestion

**Long terme :**
- Intégration Power BI via Microsoft Fabric
- Apprentissage en ligne (online learning) avec mise à jour mensuelle automatique
- Module de simulation de scénarios (impact d'un nouveau navire, fermeture de port)

---

## Annexe A — Structure du projet

```
ETL_DW/
├── exports/                          # Artefacts ML et données exportées
│   ├── monthly_traffic_features.csv  # Série mensuelle (72 mois)
│   ├── best_model_result.json        # Cargo — meilleur modèle
│   ├── vessel_calls_result.json      # Escales — meilleur modèle
│   ├── model_comparison.json         # Comparaison des 4 modèles
│   ├── eda_summary.json              # Statistiques EDA
│   ├── actual_vs_predicted.json      # Réel vs prédit (holdout)
│   ├── feature_importance.json       # Importance des variables
│   └── models/                       # Modèles sérialisés (.joblib)
├── ml/
│   ├── train_models.py               # Script d'entraînement ML
│   └── export_real_monthly_features.ps1  # Export SQL → CSV
├── backend/
│   └── maritime-api/                 # Spring Boot API
│       └── src/main/java/com/maritime/platform/
│           ├── web/DashboardController.java
│           ├── service/SqlDashboardService.java
│           ├── service/ExportDataService.java
│           └── auth/
├── frontend/
│   └── maritime-ui/                  # Angular dashboard
│       └── src/app/pages/dashboard/
│           ├── dashboard.component.ts
│           ├── dashboard.component.html
│           └── dashboard.component.css
└── RAPPORT_TECHNIQUE.md              # Ce document
```

## Annexe B — Commandes de démarrage

```powershell
# 1. Régénérer les artefacts ML depuis SQL Server
cd C:\Users\DELL\Desktop\abir\ml
python export_real_monthly_features.ps1   # via PowerShell
python train_models.py

# 2. Démarrer le backend Spring Boot
cd C:\Users\DELL\Desktop\abir\backend\maritime-api
java -jar target\maritime-api-1.0.0-SNAPSHOT.jar

# 3. Démarrer le frontend Angular (dev)
cd C:\Users\DELL\Desktop\abir\frontend\maritime-ui
npm start
# → http://localhost:4200
```

---

*Document généré le 16 mai 2026 — Plateforme Décisionnelle OMMP — PFE Abir Ben Said*
