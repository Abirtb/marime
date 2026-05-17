# Maritime decision-support workspace (`abir`)

This folder is your **full project workspace**: cleaned and raw Excel sources, SQL Server backups, SSIS ETL, **machine learning**, **Spring Boot API**, and **Angular** UI.

## Layout

| Path | Role |
|------|------|
| **`Final/`** | Cleaned tables ready for import into **staging** |
| **`XLS_principales/`** | Large operational extracts |
| **`XLS_reference/`** | Reference data |
| **`Staging_area.bak`**, **`Dw_OMMP.bak`** | SQL Server backups |
| **`ETL_DW/`** | SSIS (`DIM.dtsx`, `Fact.dtsx`) + `sql/data_quality_checks.sql` |
| **`ml/`** | Python: trains **3 models** → writes `exports/` |
| **`exports/`** | `monthly_traffic_features.csv`, `model_comparison.json`, `models/*.joblib` |
| **`backend/maritime-api/`** | Spring Boot REST API reading `exports/` |
| **`frontend/maritime-ui/`** | Angular 19 dashboard (Chart.js) |

## How to run and test everything

Start here: **`RUN_AND_TEST.md`** — prerequisites, order (ETL → ML → API → Angular), and **how you know each part works** (URLs, SSMS checks, SSIS green run).

Also see **`DELIVERY.md`** for the web + ML slice and defense notes.

## Quick start (dashboard + ML slice)

Short version:

1. `cd ml` → venv → `pip install -r requirements.txt` → `python train_models.py`
2. `cd backend/maritime-api` → `mvn spring-boot:run` (install Maven if needed)
3. `cd frontend/maritime-ui` → `npm start` → open `http://localhost:4200`

## Data / ETL flow

1. Restore backups (or rebuild schemas), import `Final/` Excel into staging names expected by SSIS.
2. Run **`ETL_DW/DIM.dtsx`** then **`ETL_DW/Fact.dtsx`** in Visual Studio.
3. Export aggregates for ML (replace synthetic CSV) and rerun `train_models.py`.

## Git vs disk

`ETL_DW/` may track [Abirbnsaid/ETL_DW](https://github.com/Abirbnsaid/ETL_DW). Large data (`.bak`, full Excel) usually stay **outside git**; use root **`.gitignore`** if you initialize a repo here.
