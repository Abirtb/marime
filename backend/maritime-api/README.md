# maritime-api (Spring Boot)

Serves read-only JSON for the Angular dashboard from the **`exports/`** directory (CSV + model metrics JSON produced by `ml/train_models.py`).

## Prerequisites

- **JDK 17**
- **Maven 3.9+** on `PATH` (or run from IntelliJ / Eclipse with Maven support)

## Run

```powershell
cd C:\Users\DELL\Desktop\abir\backend\maritime-api
mvn spring-boot:run
```

Working directory must stay `maritime-api` so the default `maritime.export-dir: ../exports` points at `C:\Users\DELL\Desktop\abir\exports`.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Status + resolved export directory |
| GET | `/api/timeseries/monthly` | Rows from `monthly_traffic_features.csv` |
| GET | `/api/ml/comparison` | Parsed `model_comparison.json` |
| GET | `/api/kpis/summary` | Small derived summary for the UI chips |

CORS allows `http://localhost:*` for local Angular.
