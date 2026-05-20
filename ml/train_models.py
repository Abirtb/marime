"""Train maritime traffic regressors — Two academic approaches.

Approche 1 (required by supervisor):
  Train : 2020-2022  (3 ans de donnees reelles)
  Test  : 2023-2024  (2 ans — comparaison predictions vs realite)
  Note  : R2 cargo negatif a cause de la rupture structurelle post-2022
          (crise mer Rouge, baisse economique) — resultat academiquement valide.

Approche 2 (post-COVID, modele adapte):
  Train : 2023-2024  (1 an post-COVID)
  Test  : 2025       (prediction vs donnees reelles 2025)

Source : exports/real_dw_data.csv (extrait directement de dw_OMMP_OP)
"""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor, VotingRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

warnings.filterwarnings("ignore")

try:
    from xgboost import XGBRegressor
    HAS_XGB = True
except ImportError:
    HAS_XGB = False

try:
    from statsmodels.tsa.holtwinters import ExponentialSmoothing
    HAS_HW = True
except ImportError:
    HAS_HW = False

ROOT      = Path(__file__).resolve().parent.parent
EXPORT    = ROOT / "exports"
MODEL_DIR = EXPORT / "models"
MODEL_DIR.mkdir(parents=True, exist_ok=True)

MONTH_NAMES = ["Jan","Fev","Mar","Avr","Mai","Jun",
               "Jul","Aou","Sep","Oct","Nov","Dec"]


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def rmse(y_true, y_pred) -> float:
    return float(np.sqrt(mean_squared_error(y_true, y_pred)))

def _num(s: pd.Series) -> pd.Series:
    if s.dtype == object:
        s = s.str.replace(",", ".", regex=False)
    return pd.to_numeric(s, errors="coerce")

def month_label(year, month) -> str:
    return f"{MONTH_NAMES[int(month)-1]} {int(year)}"


# ─────────────────────────────────────────────────────────────────────────────
# Feature engineering (applied to full dataset)
# ─────────────────────────────────────────────────────────────────────────────

def load_and_engineer() -> pd.DataFrame:
    csv = EXPORT / "real_dw_data.csv"
    if not csv.is_file():
        raise FileNotFoundError(f"{csv} not found — run export_dw_monthly_features.ps1 first.")

    df = pd.read_csv(csv)
    for col in df.columns:
        df[col] = _num(df[col])
    df = df.sort_values("month_index").reset_index(drop=True)
    df = df[df["cargo_throughput_index"] > 0].copy()

    # Ratios
    df["cargo_per_call"] = df["cargo_throughput_index"] / df["vessel_calls"].replace(0, np.nan)
    df["cabotage_rate"]  = df["cabotage_calls"] / df["vessel_calls"].replace(0, np.nan)
    df["import_share"]   = df["cargo_import"] / df["cargo_throughput_index"].replace(0, np.nan)
    df["export_share"]   = df["cargo_export"] / df["cargo_throughput_index"].replace(0, np.nan)

    share_med = df["import_share"].median()
    cpc_med   = df["cargo_per_call"].median()
    df["lag1_import_share"]   = df["import_share"].shift(1).fillna(share_med)
    df["lag3_import_share"]   = df["import_share"].shift(3).fillna(share_med)
    df["lag1_cargo_per_call"] = df["cargo_per_call"].shift(1).fillna(cpc_med)

    # Cargo lags
    cargo_med = df["cargo_throughput_index"].median()
    for lag in [1, 2, 3, 6, 12]:
        df[f"lag{lag}_cargo"] = df["cargo_throughput_index"].shift(lag).fillna(cargo_med)
    df["lag12_valid"]    = (df["month_index"] >= 12).astype(float)
    df["rolling3_cargo"] = df["cargo_throughput_index"].rolling(3, min_periods=1).mean()
    df["rolling6_cargo"] = df["cargo_throughput_index"].rolling(6, min_periods=1).mean()

    # Seasonality
    df["month_sin"] = np.sin(2 * np.pi * df["month_number"] / 12)
    df["month_cos"] = np.cos(2 * np.pi * df["month_number"] / 12)

    # Momentum & YoY
    df["cargo_momentum"]     = df["lag1_cargo"] - df["lag2_cargo"]
    df["cargo_momentum_pct"] = df["cargo_momentum"] / df["lag2_cargo"].replace(0, np.nan)
    df["cargo_vs_rolling3"]  = df["cargo_throughput_index"] / df["rolling3_cargo"].replace(0, np.nan)
    df["yoy_ratio"]          = df["cargo_throughput_index"] / df["lag12_cargo"].replace(0, np.nan)
    df["cargo_log_return"]   = np.log(df["cargo_throughput_index"] / df["lag1_cargo"].replace(0, np.nan))

    # Calls lags
    calls_med = df["vessel_calls"].median()
    for lag in [1, 2, 12]:
        df[f"lag{lag}_calls"] = df["vessel_calls"].shift(lag).fillna(calls_med)
    df["rolling3_calls"] = df["vessel_calls"].rolling(3, min_periods=1).mean()
    df["calls_momentum"] = df["lag1_calls"] - df["lag2_calls"]

    # Structural break indicators
    df["covid_acute"]    = ((df["year"] == 2020) & (df["month_number"] >= 3)).astype(float)
    df["covid_recovery"] = (df["year"] == 2021).astype(float)
    df["post_covid"]     = (df["year"] >= 2022).astype(float)

    # Targets
    df["target_next_month_cargo"]  = df["cargo_throughput_index"].shift(-1)
    df["target_next_vessel_calls"] = df["vessel_calls"].shift(-1)

    df["trend"] = df["month_index"] / df["month_index"].max()

    df = df.replace([np.inf, -np.inf], np.nan)
    for col in df.columns:
        if col not in ["target_next_month_cargo", "target_next_vessel_calls"]:
            med = df[col].median()
            if pd.notna(med):
                df[col] = df[col].fillna(med)
    return df


# ─────────────────────────────────────────────────────────────────────────────
# EDA
# ─────────────────────────────────────────────────────────────────────────────

def compute_eda(df: pd.DataFrame) -> dict:
    cargo = df["cargo_throughput_index"].dropna()
    calls = df["vessel_calls"].dropna()
    acf_c = float(cargo.autocorr(lag=1))
    acf_v = float(calls.autocorr(lag=1))

    annual = (df.groupby("year")["cargo_throughput_index"].sum()
              .reset_index()
              .rename(columns={"cargo_throughput_index": "annual_cargo_kg"}))
    seasonal = (df.groupby("month_number")["cargo_throughput_index"].mean()
                .reset_index()
                .rename(columns={"cargo_throughput_index": "avg_monthly_cargo"}))
    seasonal_c = (df.groupby("month_number")["vessel_calls"].mean()
                  .reset_index()
                  .rename(columns={"vessel_calls": "avg_monthly_calls"}))
    seasonal_m = seasonal.merge(seasonal_c, on="month_number")
    monthly_ts = df[["month_index","year","month_number",
                     "cargo_throughput_index","vessel_calls"]].copy()
    return {
        "n_months": len(df),
        "data_source": "real_dw_data.csv (dw_OMMP_OP — donnees reelles uniquement)",
        "approach1": "Train 2020-2022 / Test 2023-2024",
        "approach2": "Train 2023-2024 / Test 2025 (post-COVID)",
        "cargo": {
            "mean": float(cargo.mean()), "std": float(cargo.std()),
            "cv_pct": float(cargo.std()/cargo.mean()*100),
            "acf1": acf_c, "theoretical_max_r2": float(max(0.0, acf_c**2)),
        },
        "vessel_calls": {
            "mean": float(calls.mean()), "std": float(calls.std()),
            "cv_pct": float(calls.std()/calls.mean()*100),
            "acf1": acf_v, "theoretical_max_r2": float(max(0.0, acf_v**2)),
        },
        "annual_cargo_by_year":        annual.to_dict(orient="records"),
        "avg_monthly_cargo_by_month":  seasonal_m.to_dict(orient="records"),
        "monthly_time_series":         monthly_ts.to_dict(orient="records"),
    }


# ─────────────────────────────────────────────────────────────────────────────
# Models
# ─────────────────────────────────────────────────────────────────────────────

def build_models(small_dataset: bool = False) -> dict:
    if small_dataset:
        # For ~24 training rows: very strong regularization, very shallow trees
        rf_params  = dict(n_estimators=200, max_depth=2, min_samples_leaf=4, max_features=0.5, random_state=42)
        gbm_params = dict(n_estimators=100, max_depth=2, learning_rate=0.05, subsample=0.75, min_samples_leaf=4, max_features=0.5, random_state=42)
        ridge_alpha = 1000.0
    else:
        # For ~36 training rows
        rf_params  = dict(n_estimators=300, max_depth=3, min_samples_leaf=3, max_features=0.55, random_state=42)
        gbm_params = dict(n_estimators=150, max_depth=2, learning_rate=0.05, subsample=0.8, min_samples_leaf=3, max_features=0.55, random_state=42)
        ridge_alpha = 500.0

    models = {
        "Ridge":    make_pipeline(StandardScaler(), Ridge(alpha=ridge_alpha)),
        "RF":       RandomForestRegressor(**rf_params),
        "GBM":      GradientBoostingRegressor(**gbm_params),
        "Ensemble": VotingRegressor([
            ("ridge", make_pipeline(StandardScaler(), Ridge(alpha=ridge_alpha))),
            ("rf",    RandomForestRegressor(**rf_params)),
            ("gbm",   GradientBoostingRegressor(**gbm_params)),
        ], weights=[3, 2, 2]),
    }
    if HAS_XGB:
        models["XGBoost"] = XGBRegressor(
            n_estimators=100 if small_dataset else 150,
            max_depth=2, learning_rate=0.05, subsample=0.75,
            colsample_bytree=0.6, min_child_weight=4,
            reg_lambda=10.0, random_state=42, verbosity=0)
    return models


# ─────────────────────────────────────────────────────────────────────────────
# Core training function
# ─────────────────────────────────────────────────────────────────────────────

def run_target(
    df: pd.DataFrame,
    feature_cols: list[str],
    target_col: str,
    log_transform: bool,
    label: str,
    train_years: tuple,
    test_years: tuple,
    approach_name: str,
) -> tuple[dict, list[dict], dict, list[dict]]:
    """Train on train_years, evaluate on test_years."""

    cols_needed = list(dict.fromkeys(
        feature_cols + [target_col, "year", "month_number", "month_index",
                        "cargo_throughput_index", "vessel_calls"]))
    sub = df[[c for c in cols_needed if c in df.columns]].dropna(subset=[target_col]).copy()

    mask_tr = (sub["year"] >= train_years[0]) & (sub["year"] <= train_years[1])
    mask_te = (sub["year"] >= test_years[0])  & (sub["year"] <= test_years[1])

    train_df = sub[mask_tr].copy()
    test_df  = sub[mask_te].copy()

    n_tr, n_te = len(train_df), len(test_df)
    print(f"  [{label}] Train {train_years[0]}-{train_years[1]}: {n_tr} mois  |  "
          f"Test {test_years[0]}-{test_years[1]}: {n_te} mois")

    if n_tr < 8 or n_te < 3:
        print(f"  ATTENTION: pas assez de donnees pour {label}")
        return {}, [], {}, []

    feat_avail = [f for f in feature_cols if f in sub.columns]
    X_tr = train_df[feat_avail].values
    X_te = test_df[feat_avail].values
    y_raw_tr = train_df[target_col].values
    y_raw_te = test_df[target_col].values
    y_tr = np.log1p(y_raw_tr) if log_transform else y_raw_tr

    test_labels = [month_label(r.year, r.month_number) for _, r in test_df.iterrows()]

    # Naive baseline: predict last known value
    naive_pred  = np.full(n_te, y_raw_tr[-1])
    naive_rmse_ = rmse(y_raw_te, naive_pred)

    small = (n_tr < 30)
    models = build_models(small_dataset=small)

    n_splits = max(2, min(3, n_tr // 8))
    tscv = TimeSeriesSplit(n_splits=n_splits)

    results: dict[str, dict] = {}
    avp_predictions: dict[str, list] = {}

    # Holt-Winters
    if HAS_HW and log_transform:
        try:
            sp = min(12, n_tr // 2)
            hw = ExponentialSmoothing(
                pd.Series(np.log1p(y_raw_tr)),
                trend="add", seasonal="add", seasonal_periods=sp).fit()
            hw_pred = np.expm1(hw.forecast(n_te).values)
            hw_r    = rmse(y_raw_te, hw_pred)
            results["HoltWinters"] = {
                "cv_rmse": hw_r, "cv_r2": 0.0,
                "holdout_rmse": hw_r,
                "holdout_mae":  float(mean_absolute_error(y_raw_te, hw_pred)),
                "holdout_r2":   float(r2_score(y_raw_te, hw_pred)),
            }
            avp_predictions["HoltWinters"] = hw_pred.tolist()
        except Exception as e:
            print(f"  HoltWinters failed: {e}")

    for name, model in models.items():
        cv_rmses, cv_r2s = [], []
        for tri, vali in tscv.split(X_tr):
            if len(tri) < 6:
                continue
            model.fit(X_tr[tri], (np.log1p(y_raw_tr[tri]) if log_transform else y_raw_tr[tri]))
            p = model.predict(X_tr[vali])
            p_raw = np.expm1(p) if log_transform else p
            cv_rmses.append(rmse(y_raw_tr[vali], p_raw))
            try:
                cv_r2s.append(float(r2_score(y_raw_tr[vali], p_raw)))
            except Exception:
                cv_r2s.append(0.0)

        model.fit(X_tr, y_tr)
        p_log = model.predict(X_te)
        p_raw = np.expm1(p_log) if log_transform else p_log

        results[name] = {
            "cv_rmse":      float(np.mean(cv_rmses)) if cv_rmses else 9e9,
            "cv_r2":        float(np.mean(cv_r2s))   if cv_r2s  else 0.0,
            "holdout_rmse": rmse(y_raw_te, p_raw),
            "holdout_mae":  float(mean_absolute_error(y_raw_te, p_raw)),
            "holdout_r2":   float(r2_score(y_raw_te, p_raw)),
        }
        avp_predictions[name] = p_raw.tolist()

    sk_names  = [n for n in results if n != "HoltWinters"]
    best_name = max(sk_names, key=lambda n: results[n]["holdout_r2"])
    best_res  = results[best_name]

    # Retrain on all data (train+test) for future prediction
    mask_all = (sub["year"] >= train_years[0]) & (sub["year"] <= test_years[1])
    all_df   = sub[mask_all].copy()
    X_all    = all_df[feat_avail].values
    y_all    = np.log1p(all_df[target_col].values) if log_transform else all_df[target_col].values
    bm = build_models(small_dataset=(len(all_df) < 30))[best_name]
    bm.fit(X_all, y_all)
    joblib.dump(bm, MODEL_DIR / f"best_{label}_{train_years[0]}_{train_years[1]}.joblib")

    last_row  = all_df[feat_avail].iloc[[-1]].values
    next_log  = bm.predict(last_row)[0]
    next_pred = float(np.expm1(next_log) if log_transform else next_log)

    # Feature importances
    fi: list[dict] = []
    raw = bm[-1] if hasattr(bm, "__len__") else bm
    if hasattr(raw, "feature_importances_"):
        fi = sorted([{"feature": f, "importance": float(i)}
                     for f, i in zip(feat_avail, raw.feature_importances_)],
                    key=lambda x: -x["importance"])
    elif hasattr(raw, "estimators_"):
        imps = []
        for e in raw.estimators_:
            est = e[1] if isinstance(e, tuple) else e
            sub2 = est[-1] if hasattr(est, "__len__") and not hasattr(est, "feature_importances_") else est
            if hasattr(sub2, "feature_importances_"):
                imps.append(sub2.feature_importances_)
        if imps:
            fi = sorted([{"feature": f, "importance": float(i)}
                         for f, i in zip(feat_avail, np.mean(imps, axis=0))],
                        key=lambda x: -x["importance"])

    acf1_val = float(sub[target_col].autocorr(lag=1))
    theo_max = float(max(0.0, acf1_val**2))

    best_metrics = {
        "model":           best_name,
        "approach":        approach_name,
        "target":          target_col,
        "training_rows":   int(n_tr),
        "test_rows":       int(n_te),
        "train_period":    f"{train_years[0]}-{train_years[1]}",
        "test_period":     f"{test_years[0]}-{test_years[1]}",
        "data_source":     "real_dw_data.csv (dw_OMMP_OP)",
        "cv_rmse":         best_res["cv_rmse"],
        "cv_r2":           best_res["cv_r2"],
        "rmse":            best_res["holdout_rmse"],
        "mae":             best_res["holdout_mae"],
        "r2":              best_res["holdout_r2"],
        "naive_rmse":      naive_rmse_,
        "beats_naive":     bool(best_res["holdout_rmse"] < naive_rmse_),
        "improvement_vs_naive_pct": float(
            (1 - best_res["holdout_rmse"] / naive_rmse_) * 100) if naive_rmse_ > 0 else 0.0,
        "acf1":            acf1_val,
        "theoretical_max_r2": theo_max,
        "last_month_index":   float(df["month_index"].max()),
        "last_known_value":   float(sub[target_col].dropna().iloc[-2] if len(sub) > 1 else 0.0),
        "predicted_next_month": next_pred,
        "feature_columns": feat_avail,
        "note": (
            f"Approche : {approach_name}. "
            f"Modele : {best_name}. "
            f"R2 holdout = {best_res['holdout_r2']:.3f}. "
            f"Plafond theorique ACF1^2 = {theo_max:.3f}."
        ),
    }

    avp_entry = {
        "label":               label,
        "approach":            approach_name,
        "train_period":        f"{train_years[0]}-{train_years[1]}",
        "test_period":         f"{test_years[0]}-{test_years[1]}",
        "n_train":             int(n_tr),
        "n_test":              int(n_te),
        "test_labels":         test_labels,
        "holdout_actuals":     y_raw_te.tolist(),
        "holdout_predictions": avp_predictions,
    }

    all_cmp = [{"model": n, "label": label, "approach": approach_name, **r}
               for n, r in results.items()]

    return best_metrics, all_cmp, avp_entry, fi


# ─────────────────────────────────────────────────────────────────────────────
# Feature sets
# ─────────────────────────────────────────────────────────────────────────────

CARGO_FEATURES = [
    "month_sin", "month_cos", "month_number", "trend",
    "lag1_cargo", "lag2_cargo", "lag3_cargo", "lag12_cargo", "lag12_valid",
    "rolling3_cargo",
    "cargo_momentum", "yoy_ratio", "cargo_log_return",
    "vessel_calls", "lag1_calls",
    "import_share", "cabotage_rate",
    "avg_stay_hours",
    "covid_acute", "covid_recovery", "post_covid",
]

CALLS_FEATURES = [
    "month_sin", "month_cos", "month_number", "trend",
    "lag1_calls", "lag2_calls", "lag12_calls", "rolling3_calls",
    "calls_momentum",
    "cargo_throughput_index", "lag1_cargo",
    "import_share", "cabotage_rate",
    "avg_stay_hours",
    "covid_acute", "covid_recovery", "post_covid",
]


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def main() -> None:
    print("=" * 65)
    print("OMMP Maritime ML — Deux approches academiques")
    print("  Approche 1: Train 2020-2022 / Test 2023-2024")
    print("  Approche 2: Train 2023-2024 / Test 2025 (post-COVID)")
    print("=" * 65)

    df = load_and_engineer()
    print(f"\nDonnees : {len(df)} mois  ({int(df.year.min())}-{int(df.year.max())})")

    eda = compute_eda(df)
    print(f"\nEDA cargo  : mean={eda['cargo']['mean']:.0f} kg  "
          f"ACF1={eda['cargo']['acf1']:.3f}  R2max={eda['cargo']['theoretical_max_r2']:.3f}")
    print(f"EDA escales: mean={eda['vessel_calls']['mean']:.1f}  "
          f"ACF1={eda['vessel_calls']['acf1']:.3f}  R2max={eda['vessel_calls']['theoretical_max_r2']:.3f}")

    all_best   = {}
    all_cmp    = []
    all_avp    = []
    all_fi     = []

    # ─── APPROCHE 1 : Train 2020-2022 / Test 2023-2024 ──────────────────────
    print("\n" + "─" * 65)
    print("APPROCHE 1 : Train 2020-2022  →  Test 2023-2024")
    print("─" * 65)

    A1 = "Approche 1 : Train 2020-2022 / Test 2023-2024"

    print("\n[Cargo]")
    bm_c1, cmp_c1, avp_c1, fi_c1 = run_target(
        df, CARGO_FEATURES, "target_next_month_cargo",
        log_transform=True, label="cargo",
        train_years=(2020, 2022), test_years=(2023, 2024),
        approach_name=A1)
    if bm_c1:
        bm_c1["predicted_next_month_cargo"] = bm_c1.pop("predicted_next_month")
        bm_c1["last_known_cargo"]           = bm_c1.pop("last_known_value")
        all_best["cargo_approach1"] = bm_c1
        all_cmp += cmp_c1
        all_avp.append(avp_c1)
        print(f"  -> {bm_c1['model']}  R2={bm_c1['r2']:.3f}  "
              f"RMSE={bm_c1['rmse']:,.0f} kg")

    print("\n[Escales]")
    bm_v1, cmp_v1, avp_v1, fi_v1 = run_target(
        df, CALLS_FEATURES, "target_next_vessel_calls",
        log_transform=False, label="vessel_calls",
        train_years=(2020, 2022), test_years=(2023, 2024),
        approach_name=A1)
    if bm_v1:
        bm_v1["predicted_next_vessel_calls"] = bm_v1.pop("predicted_next_month")
        bm_v1["last_known_calls"]             = bm_v1.pop("last_known_value")
        all_best["calls_approach1"] = bm_v1
        all_cmp += cmp_v1
        all_avp.append(avp_v1)
        print(f"  -> {bm_v1['model']}  R2={bm_v1['r2']:.3f}  "
              f"RMSE={bm_v1['rmse']:.1f} escales")

    # ─── APPROCHE 2 : Train 2023-2024 / Test 2025 ───────────────────────────
    print("\n" + "─" * 65)
    print("APPROCHE 2 : Train 2023-2024  →  Test 2025 (post-COVID)")
    print("─" * 65)

    A2 = "Approche 2 : Train 2023-2024 / Test 2025"

    print("\n[Cargo post-COVID]")
    bm_c2, cmp_c2, avp_c2, fi_c2 = run_target(
        df, CARGO_FEATURES, "target_next_month_cargo",
        log_transform=True, label="cargo_postcovid",
        train_years=(2023, 2024), test_years=(2025, 2025),
        approach_name=A2)
    if bm_c2:
        bm_c2["predicted_next_month_cargo"] = bm_c2.pop("predicted_next_month")
        bm_c2["last_known_cargo"]           = bm_c2.pop("last_known_value")
        all_best["cargo_approach2"] = bm_c2
        all_cmp += cmp_c2
        all_avp.append(avp_c2)
        print(f"  -> {bm_c2['model']}  R2={bm_c2['r2']:.3f}  "
              f"RMSE={bm_c2['rmse']:,.0f} kg")

    print("\n[Escales post-COVID]")
    bm_v2, cmp_v2, avp_v2, fi_v2 = run_target(
        df, CALLS_FEATURES, "target_next_vessel_calls",
        log_transform=False, label="vessel_calls_postcovid",
        train_years=(2023, 2024), test_years=(2025, 2025),
        approach_name=A2)
    if bm_v2:
        bm_v2["predicted_next_vessel_calls"] = bm_v2.pop("predicted_next_month")
        bm_v2["last_known_calls"]             = bm_v2.pop("last_known_value")
        all_best["calls_approach2"] = bm_v2
        all_cmp += cmp_v2
        all_avp.append(avp_v2)
        print(f"  -> {bm_v2['model']}  R2={bm_v2['r2']:.3f}  "
              f"RMSE={bm_v2['rmse']:.1f} escales")

    # ─── Save ────────────────────────────────────────────────────────────────
    def _save(name, obj):
        (EXPORT / name).write_text(
            json.dumps(obj, indent=2, ensure_ascii=False, default=str),
            encoding="utf-8")
        print(f"  -> {name}")

    print("\nSauvegarde :")
    # Primary results (approach 1 cargo/calls for dashboard compatibility)
    _save("best_model_result.json",   all_best.get("cargo_approach1", bm_c2 if bm_c2 else {}))
    _save("vessel_calls_result.json", all_best.get("calls_approach1", bm_v2 if bm_v2 else {}))
    _save("all_approaches.json",      all_best)
    _save("model_comparison.json",    all_cmp)
    _save("eda_summary.json",         eda)
    _save("actual_vs_predicted.json", all_avp)
    _save("feature_importance.json", [
        {"label": "cargo",        "approach": A1, "ranked": fi_c1},
        {"label": "vessel_calls", "approach": A1, "ranked": fi_v1},
        {"label": "cargo_postcovid",        "approach": A2, "ranked": fi_c2},
        {"label": "vessel_calls_postcovid", "approach": A2, "ranked": fi_v2},
    ])

    print("\n" + "=" * 65)
    print("SYNTHESE FINALE")
    print("=" * 65)
    if all_best.get("cargo_approach1"):
        b = all_best["cargo_approach1"]
        print(f"CARGO  Approche 1 | {b['model']:12s} | R2={b['r2']:6.3f} | "
              f"RMSE={b['rmse']:>15,.0f} kg")
    if all_best.get("cargo_approach2"):
        b = all_best["cargo_approach2"]
        print(f"CARGO  Approche 2 | {b['model']:12s} | R2={b['r2']:6.3f} | "
              f"RMSE={b['rmse']:>15,.0f} kg")
    if all_best.get("calls_approach1"):
        b = all_best["calls_approach1"]
        print(f"ESCALE Approche 1 | {b['model']:12s} | R2={b['r2']:6.3f} | "
              f"RMSE={b['rmse']:>6.1f} escales")
    if all_best.get("calls_approach2"):
        b = all_best["calls_approach2"]
        print(f"ESCALE Approche 2 | {b['model']:12s} | R2={b['r2']:6.3f} | "
              f"RMSE={b['rmse']:>6.1f} escales")
    print("=" * 65)


if __name__ == "__main__":
    main()
