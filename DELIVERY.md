# Delivery runbook — full stack

**Step-by-step run + test (all parts):** see **`RUN_AND_TEST.md`** in this folder.

This document summarizes the **web + ML** slice and how it connects to ETL.

## What counts as “delivered”

| Track | Status |
|-------|--------|
| **Data & ETL** | Your Excel + `.bak` + `ETL_DW` SSIS (existing work) |
| **ML — 3 models** | `ml/train_models.py` trains **linear regression**, **random forest**, **gradient boosting**; metrics in `exports/model_comparison.json` |
| **API** | `backend/maritime-api` serves JSON from `exports/` (no DB required for the demo UI) |
| **Angular UI** | `frontend/maritime-ui` — charts + model comparison table |

## One-time setup

1. **JDK 17+** and **Apache Maven 3.9+** (Maven was not detected on this machine; install from [Apache Maven](https://maven.apache.org/install.html) or use IntelliJ IDEA’s bundled Maven).
2. **Python 3.10+** with `pip install -r ml/requirements.txt`.
3. **Node.js 18+** (already used for Angular CLI).

## Regenerate ML artifacts and exports

```powershell
cd C:\Users\DELL\Desktop\abir\ml
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python train_models.py
```

This refreshes `exports/monthly_traffic_features.csv`, `exports/model_comparison.json`, and `exports/models/*.joblib`.

## Run the API

From `backend/maritime-api` (so `../exports` resolves correctly):

```powershell
cd C:\Users\DELL\Desktop\abir\backend\maritime-api
mvn spring-boot:run
```

Check [http://localhost:8080/api/health](http://localhost:8080/api/health).

Override export path (absolute or relative to `maritime-api`):

```powershell
$env:MARITIME_EXPORT_DIR = "C:\Users\DELL\Desktop\abir\exports"
cd C:\Users\DELL\Desktop\abir\backend\maritime-api
mvn spring-boot:run
```

`application.yml` uses `maritime.export-dir: ${MARITIME_EXPORT_DIR:../exports}`.

## Run the Angular app

```powershell
cd C:\Users\DELL\Desktop\abir\frontend\maritime-ui
npm start
```

Open [http://localhost:4200](http://localhost:4200). The dev server **proxies** `/api` to `http://localhost:8080` (`proxy.conf.json`).

## Connect to your real warehouse (defense story)

1. In SQL Server, aggregate facts to **one row per month** (or week) with numeric features aligned with your business rules.
2. Export to CSV with the same columns as in `ml/train_models.py` (`feature_cols`), or adjust the script.
3. Rerun `python train_models.py`.
4. Keep using the same Spring + Angular flow: they only read `exports/`.

## SSIS reminder

Continue loading **staging → `dw`** with `ETL_DW`; the web + ML layer is an **analytical slice** on top of exports, not a replacement for the warehouse.
