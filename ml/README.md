# Machine learning (three models)

This folder trains **three regressors** on monthly features to predict **next-month cargo throughput** (proxy KPI):

1. **Linear regression** — simple baseline  
2. **Random forest** — non-linear, robust  
3. **Gradient boosting** — strong tabular performer  

## Setup

```powershell
cd C:\Users\DELL\Desktop\abir\ml
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python train_models.py
```

Outputs (used by the Spring API and Angular UI):

- `../exports/monthly_traffic_features.csv`
- `../exports/model_comparison.json`
- `../exports/models/*.joblib`

## Using your real warehouse data

1. In SQL Server, export **one row per month** with numeric features and a target (for example next month’s tonnage or manifest count).  
2. Replace `monthly_traffic_features.csv` (keep the same column names as in `train_models.py`, or adjust `feature_cols` in the script).  
3. Rerun `python train_models.py`.
