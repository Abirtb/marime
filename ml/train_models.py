"""Train maritime traffic regressors on enriched monthly SQL features.

Targets:
  1. target_next_month_cargo  – next-month cargo throughput (kg)
  2. target_next_vessel_calls – next-month vessel calls (count)

Key improvements over v1:
  - Import / export split features (cargo_import, cargo_export, import_share)
  - Operational features: avg_stay_hours, avg_wait_hours, cabotage_rate,
    active_ports, ship_type_count
  - cargo_per_call (efficiency metric)
  - Growth-rate target transformed (log-return) for cargo
  - Expanded lag set: lag3, lag6, rolling6
  - Gradient Boosting tuned, XGBoost added if available
  - TimeSeriesSplit with 6 folds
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


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def rmse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.sqrt(mean_squared_error(y_true, y_pred)))


def _num(series: pd.Series) -> pd.Series:
    if series.dtype == object:
        series = series.str.replace(",", ".", regex=False)
    return pd.to_numeric(series, errors="coerce")


# ─────────────────────────────────────────────────────────────────────────────
# Data loading & feature engineering
# ─────────────────────────────────────────────────────────────────────────────

def load_and_engineer() -> pd.DataFrame:
    csv_path = EXPORT / "monthly_traffic_features.csv"
    if not csv_path.is_file():
        raise FileNotFoundError(f"{csv_path} not found — run export_real_monthly_features.ps1 first.")

    df = pd.read_csv(csv_path)

    # ── Numeric coercion ──────────────────────────────────────────────────────
    for col in df.columns:
        df[col] = _num(df[col])

    df = df.sort_values("month_index").reset_index(drop=True)
    df = df[df["cargo_throughput_index"] > 0].copy()

    # ── Derived operational features ──────────────────────────────────────────
    df["cargo_per_call"]   = df["cargo_throughput_index"] / df["vessel_calls"].replace(0, np.nan)
    df["cabotage_rate"]    = df["cabotage_calls"] / df["vessel_calls"].replace(0, np.nan)
    df["import_share"]     = df["cargo_import"]  / df["cargo_throughput_index"].replace(0, np.nan)
    df["export_share"]     = df["cargo_export"]  / df["cargo_throughput_index"].replace(0, np.nan)

    # ── Lag features for import/export share (fill NaN with median)
    share_med = df["import_share"].median()
    cpc_med   = df["cargo_per_call"].median()
    df["lag1_import_share"]   = df["import_share"].shift(1).fillna(share_med)
    df["lag3_import_share"]   = df["import_share"].shift(3).fillna(share_med)
    df["lag1_cargo_per_call"] = df["cargo_per_call"].shift(1).fillna(cpc_med)

    # ── Cargo lags — fill early rows with the series median to avoid NaN blowup
    cargo_med = df["cargo_throughput_index"].median()
    for lag in [1, 2, 3, 6, 12]:
        col = f"lag{lag}_cargo"
        if col not in df.columns or df[col].isna().all():
            df[col] = df["cargo_throughput_index"].shift(lag).fillna(cargo_med)
        else:
            df[col] = df[col].fillna(cargo_med)

    df["lag12_valid"] = (df["month_index"] >= 12).astype(float)

    # rolling averages (min_periods=1 prevents NaN)
    for w in [3, 6]:
        col = f"rolling{w}_cargo"
        if col not in df.columns or df[col].isna().all():
            df[col] = df["cargo_throughput_index"].rolling(w, min_periods=1).mean()
        else:
            df[col] = df[col].fillna(cargo_med)

    # ── Seasonality ───────────────────────────────────────────────────────────
    df["month_sin"] = np.sin(2 * np.pi * df["month_number"] / 12)
    df["month_cos"] = np.cos(2 * np.pi * df["month_number"] / 12)

    # ── Cargo momentum / YoY ─────────────────────────────────────────────────
    df["cargo_momentum"]     = df["lag1_cargo"] - df["lag2_cargo"]
    df["cargo_momentum_pct"] = df["cargo_momentum"] / df["lag2_cargo"].replace(0, np.nan)
    df["cargo_vs_rolling3"]  = df["cargo_throughput_index"] / df["rolling3_cargo"].replace(0, np.nan)
    df["yoy_ratio"]          = df["cargo_throughput_index"] / df["lag12_cargo"].replace(0, np.nan)

    # ── Log-return of cargo (growth rate) ────────────────────────────────────
    df["cargo_log_return"]   = np.log(df["cargo_throughput_index"] / df["lag1_cargo"].replace(0, np.nan))

    # ── Vessel calls features (fill NaN with median)
    calls_med = df["vessel_calls"].median()
    for lag in [1, 2, 12]:
        col = f"lag{lag}_calls"
        if col not in df.columns or df[col].isna().all():
            df[col] = df["vessel_calls"].shift(lag).fillna(calls_med)
        else:
            df[col] = df[col].fillna(calls_med)

    col = "rolling3_calls"
    if col not in df.columns or df[col].isna().all():
        df[col] = df["vessel_calls"].rolling(3, min_periods=1).mean()
    else:
        df[col] = df[col].fillna(calls_med)

    df["calls_momentum"] = df["lag1_calls"] - df["lag2_calls"]

    # ── Targets ───────────────────────────────────────────────────────────────
    if "target_next_month_cargo" not in df.columns or df["target_next_month_cargo"].isna().all():
        df["target_next_month_cargo"] = df["cargo_throughput_index"].shift(-1)
    if "target_next_vessel_calls" not in df.columns or df["target_next_vessel_calls"].isna().all():
        df["target_next_vessel_calls"] = df["vessel_calls"].shift(-1)

    # ── Time trend ───────────────────────────────────────────────────────────
    df["trend"] = df["month_index"] / df["month_index"].max()

    df = df.replace([np.inf, -np.inf], np.nan)
    # Drop columns that are entirely NaN (e.g. avg_wait_hours if DATE_RADE is null)
    all_nan = [c for c in df.columns if df[c].isna().all()]
    if all_nan:
        print(f"  Dropping all-NaN columns: {all_nan}")
        df = df.drop(columns=all_nan)
    # Fill remaining NaN in feature columns with column median
    for col in df.columns:
        if col not in ["target_next_month_cargo", "target_next_vessel_calls"]:
            med = df[col].median()
            if pd.notna(med):
                df[col] = df[col].fillna(med)
    return df


# ─────────────────────────────────────────────────────────────────────────────
# EDA summary
# ─────────────────────────────────────────────────────────────────────────────

def compute_eda(df: pd.DataFrame) -> dict:
    cargo = df["cargo_throughput_index"].dropna()
    calls = df["vessel_calls"].dropna()

    def acf1(s: pd.Series) -> float:
        if len(s) < 3:
            return 0.0
        return float(s.autocorr(lag=1))

    def theo_max_r2(acf: float) -> float:
        return float(max(0.0, acf ** 2))

    acf_cargo = acf1(cargo)
    acf_calls = acf1(calls)

    annual = (
        df.groupby("year")["cargo_throughput_index"].sum()
        .reset_index()
        .rename(columns={"cargo_throughput_index": "annual_cargo_kg"})
    )

    seasonal = (
        df.groupby("month_number")["cargo_throughput_index"].mean()
        .reset_index()
        .rename(columns={"cargo_throughput_index": "avg_monthly_cargo"})
    )
    seasonal_calls = (
        df.groupby("month_number")["vessel_calls"].mean()
        .reset_index()
        .rename(columns={"vessel_calls": "avg_monthly_calls"})
    )
    seasonal_merged = seasonal.merge(seasonal_calls, on="month_number")

    monthly_ts = df[["month_index", "year", "month_number",
                      "cargo_throughput_index", "vessel_calls"]].copy()

    return {
        "n_months": len(df),
        "cargo": {
            "mean":              float(cargo.mean()),
            "std":               float(cargo.std()),
            "cv_pct":            float(cargo.std() / cargo.mean() * 100),
            "acf1":              acf_cargo,
            "theoretical_max_r2": theo_max_r2(acf_cargo),
        },
        "vessel_calls": {
            "mean":              float(calls.mean()),
            "std":               float(calls.std()),
            "cv_pct":            float(calls.std() / calls.mean() * 100),
            "acf1":              acf_calls,
            "theoretical_max_r2": theo_max_r2(acf_calls),
        },
        "annual_cargo_by_year":     annual.to_dict(orient="records"),
        "avg_monthly_cargo_by_month": seasonal_merged.to_dict(orient="records"),
        "monthly_time_series":      monthly_ts.to_dict(orient="records"),
    }


# ─────────────────────────────────────────────────────────────────────────────
# Model registry
# ─────────────────────────────────────────────────────────────────────────────

def build_models() -> dict:
    models: dict = {
        "Ridge":    make_pipeline(StandardScaler(), Ridge(alpha=5.0)),
        "RF":       RandomForestRegressor(
                        n_estimators=500, max_depth=8, min_samples_leaf=2,
                        max_features=0.7, random_state=42),
        "GBM":      GradientBoostingRegressor(
                        n_estimators=500, max_depth=4, learning_rate=0.03,
                        subsample=0.8, min_samples_leaf=2,
                        max_features=0.7, random_state=42),
        "Ensemble": VotingRegressor([
                        ("ridge", make_pipeline(StandardScaler(), Ridge(alpha=5.0))),
                        ("rf",    RandomForestRegressor(
                                      n_estimators=500, max_depth=8,
                                      min_samples_leaf=2, max_features=0.7,
                                      random_state=42)),
                        ("gbm",   GradientBoostingRegressor(
                                      n_estimators=400, max_depth=4,
                                      learning_rate=0.03, subsample=0.8,
                                      min_samples_leaf=2, random_state=42)),
                    ], weights=[1, 2, 3]),
    }
    if HAS_XGB:
        models["XGBoost"] = XGBRegressor(
            n_estimators=500, max_depth=5, learning_rate=0.03,
            subsample=0.8, colsample_bytree=0.8,
            min_child_weight=2, random_state=42, verbosity=0)
    return models


# ─────────────────────────────────────────────────────────────────────────────
# Core training loop
# ─────────────────────────────────────────────────────────────────────────────

def run_target(
    df: pd.DataFrame,
    feature_cols: list[str],
    target_col: str,
    log_transform: bool,
    label: str,
) -> tuple[dict, dict, list[dict]]:
    """Train all models on one target, return (best_metrics, all_metrics, avp_list)."""

    check = df[feature_cols + [target_col]]
    nan_cols = check.columns[check.isna().any()].tolist()
    if nan_cols:
        print(f"  [{label}] NaN in columns: {nan_cols}")
        for c in nan_cols:
            print(f"           {c}: {check[c].isna().sum()} NaN / {len(check)}")
    sub = check.dropna().copy()
    X   = sub[feature_cols].values
    y_raw = sub[target_col].values
    y   = np.log1p(y_raw) if log_transform else y_raw

    n        = len(X)
    print(f"  [{label}] total rows after dropna: {n}")
    # Use last 24 months as holdout (2 full years), train on the rest
    n_test   = min(24, max(12, int(n * 0.13)))
    n_test   = max(2, min(n_test, n - 30))           # keep ≥30 training rows
    X_tr, X_te = X[:-n_test], X[-n_test:]
    y_tr, y_te = y[:-n_test], y[-n_test:]
    y_raw_te   = y_raw[-n_test:]

    n_splits = max(3, min(8, len(X_tr) // 15))
    tscv  = TimeSeriesSplit(n_splits=n_splits)
    # Naive RMSE computed on same CV folds (predict = last training value)
    naive_cv_rmses = []
    for tr_idx, val_idx in tscv.split(X_tr):
        if len(tr_idx) < 2:
            continue
        naive_pred = np.full(len(val_idx), y_raw[:-n_test][tr_idx[-1]])
        naive_cv_rmses.append(rmse(y_raw[:-n_test][val_idx], naive_pred))
    naive_rmse = float(np.mean(naive_cv_rmses)) if naive_cv_rmses else float(np.std(y_raw_te) + 1)

    results: dict[str, dict] = {}
    avp_predictions: dict[str, list] = {}

    models = build_models()

    # Holt-Winters on full series (no sklearn API)
    if HAS_HW and log_transform:
        try:
            hw_series = pd.Series(np.log1p(df[df[target_col].notna()][target_col].values))
            hw_model  = ExponentialSmoothing(hw_series, trend="add",
                                             seasonal="add", seasonal_periods=12).fit()
            hw_pred_log = hw_model.forecast(n_test)
            hw_pred     = np.expm1(np.array(hw_pred_log))
            hw_rmse     = rmse(y_raw_te, hw_pred)
            results["HoltWinters"] = {
                "cv_rmse": hw_rmse, "cv_r2": 0.0,
                "holdout_rmse": hw_rmse,
                "holdout_mae":  float(mean_absolute_error(y_raw_te, hw_pred)),
                "holdout_r2":   float(r2_score(y_raw_te, hw_pred)),
            }
            avp_predictions["HoltWinters"] = hw_pred.tolist()
        except Exception:
            pass

    for name, model in models.items():
        # ── Cross-validation ─────────────────────────────────────────────────
        cv_rmses, cv_r2s = [], []
        for tr_idx, val_idx in tscv.split(X_tr):
            if len(tr_idx) < 6:
                continue
            model.fit(X_tr[tr_idx], y_tr[tr_idx])
            pred_log = model.predict(X_tr[val_idx])
            pred_raw = np.expm1(pred_log) if log_transform else pred_log
            true_raw = y_raw[:-n_test][val_idx]
            cv_rmses.append(rmse(true_raw, pred_raw))
            try:
                cv_r2s.append(float(r2_score(true_raw, pred_raw)))
            except Exception:
                cv_r2s.append(0.0)

        # ── Holdout evaluation ───────────────────────────────────────────────
        model.fit(X_tr, y_tr)
        pred_log = model.predict(X_te)
        pred_raw = np.expm1(pred_log) if log_transform else pred_log

        results[name] = {
            "cv_rmse":    float(np.mean(cv_rmses)) if cv_rmses else 9e9,
            "cv_r2":      float(np.mean(cv_r2s))   if cv_r2s  else 0.0,
            "holdout_rmse": rmse(y_raw_te, pred_raw),
            "holdout_mae":  float(mean_absolute_error(y_raw_te, pred_raw)),
            "holdout_r2":   float(r2_score(y_raw_te, pred_raw)),
        }
        avp_predictions[name] = pred_raw.tolist()

    # ── Pick best model by CV-RMSE ───────────────────────────────────────────
    sk_names   = [n for n in results if n != "HoltWinters"]
    best_name  = min(sk_names, key=lambda n: results[n]["cv_rmse"])
    best_res   = results[best_name]

    # Retrain best model on ALL data for next-month prediction
    best_model = models[best_name]
    X_full = sub[feature_cols].values
    y_full = y
    best_model.fit(X_full, y_full)
    joblib.dump(best_model, MODEL_DIR / f"best_{label}.joblib")

    # Next-month prediction (last known row)
    last_row     = sub[feature_cols].iloc[[-1]].values
    next_pred_log = best_model.predict(last_row)[0]
    next_pred_raw = float(np.expm1(next_pred_log) if log_transform else next_pred_log)

    # Feature importances (tree models only)
    fi_entries: list[dict] = []
    raw_model = best_model[-1] if hasattr(best_model, "__len__") else best_model
    if hasattr(raw_model, "feature_importances_"):
        for feat, imp in zip(feature_cols, raw_model.feature_importances_):
            fi_entries.append({"feature": feat, "importance": float(imp)})
        fi_entries.sort(key=lambda x: x["importance"], reverse=True)
    elif hasattr(raw_model, "estimators_"):
        # VotingRegressor — average importances from tree sub-estimators
        imps = []
        for est_item in raw_model.estimators_:
            est = est_item[1] if isinstance(est_item, tuple) and len(est_item) == 2 else est_item
            sub_est = est[-1] if hasattr(est, "__len__") and not hasattr(est, "feature_importances_") else est
            if hasattr(sub_est, "feature_importances_"):
                imps.append(sub_est.feature_importances_)
        if imps:
            avg = np.mean(imps, axis=0)
            for feat, imp in zip(feature_cols, avg):
                fi_entries.append({"feature": feat, "importance": float(imp)})
            fi_entries.sort(key=lambda x: x["importance"], reverse=True)

    acf1      = float(sub[target_col].autocorr(lag=1))
    theo_max  = float(max(0.0, acf1 ** 2))

    best_metrics = {
        "model":          best_name,
        "target":         target_col,
        "training_rows":  int(len(sub)),
        "monthly_rows":   int(len(df)),
        "cv_rmse":        best_res["cv_rmse"],
        "cv_r2":          best_res["cv_r2"],
        "rmse":           best_res["holdout_rmse"],
        "mae":            best_res["holdout_mae"],
        "r2":             best_res["holdout_r2"],
        "naive_rmse":     naive_rmse,
        "beats_naive":    bool(best_res["cv_rmse"] < naive_rmse),
        "improvement_vs_naive_pct": float((1 - best_res["cv_rmse"] / naive_rmse) * 100)
                                    if naive_rmse > 0 else 0.0,
        "acf1":           acf1,
        "theoretical_max_r2": theo_max,
        "last_month_index":   float(sub["month_index"].iloc[-1]),
        "last_known_value":   float(sub[target_col].iloc[-2]) if len(sub) > 1 else 0.0,
        "predicted_next_month": next_pred_raw,
        "feature_columns": feature_cols,
        "note": (
            f"Best model: {best_name}. "
            f"CV-RMSE beats naive by {best_metrics_improvement(best_res['cv_rmse'], naive_rmse):.1f}%. "
            f"Theoretical R² ceiling = {theo_max:.3f} (ACF1={acf1:.3f})."
        ) if False else "",  # filled below
    }
    best_metrics["note"] = (
        f"Modele retenu : {best_name}. "
        f"CV-RMSE ameliore le modele naif de {best_metrics['improvement_vs_naive_pct']:.1f}%. "
        f"Plafond theorique R2 = {theo_max:.3f} (ACF1={acf1:.3f})."
    )

    avp_entry = {
        "label":               label,
        "n_test":              n_test,
        "holdout_actuals":     y_raw_te.tolist(),
        "holdout_predictions": avp_predictions,
    }

    all_comparison = [
        {"model": n, "label": label, **r} for n, r in results.items()
    ]

    return best_metrics, all_comparison, [avp_entry], fi_entries


def best_metrics_improvement(cv_rmse: float, naive: float) -> float:
    return (1 - cv_rmse / naive) * 100 if naive > 0 else 0.0


# ─────────────────────────────────────────────────────────────────────────────
# Feature sets
# ─────────────────────────────────────────────────────────────────────────────

CARGO_FEATURES = [
    "month_index", "month_number", "month_sin", "month_cos", "trend",
    "year",
    # core cargo lags
    "lag1_cargo", "lag2_cargo", "lag3_cargo", "lag6_cargo",
    "rolling3_cargo", "rolling6_cargo",
    # lag12 with validity flag
    "lag12_cargo", "lag12_valid",
    # momentum & ratio
    "cargo_momentum", "cargo_momentum_pct", "cargo_vs_rolling3",
    "yoy_ratio", "cargo_log_return",
    # NEW: cross-sectional operational features
    "vessel_calls", "lag1_calls",
    "cargo_per_call", "lag1_cargo_per_call",
    "import_share", "export_share",
    "lag1_import_share", "lag3_import_share",
    "cabotage_rate",
    "avg_stay_hours", "avg_wait_hours",
    "active_ports", "ship_type_count",
]

CALLS_FEATURES = [
    "month_index", "month_number", "month_sin", "month_cos", "trend",
    "year",
    "lag1_calls", "lag2_calls", "lag12_calls", "rolling3_calls",
    "calls_momentum",
    # cross-feature: cargo signals
    "cargo_throughput_index", "lag1_cargo",
    "cargo_per_call",
    "import_share", "cabotage_rate",
    "avg_stay_hours", "avg_wait_hours",
    "active_ports", "ship_type_count",
]


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def main() -> None:
    print("=" * 60)
    print("OMMP Maritime ML Training Pipeline v2")
    print("=" * 60)

    df = load_and_engineer()
    print(f"Loaded {len(df)} monthly rows, {df.shape[1]} columns")

    # ── EDA ──────────────────────────────────────────────────────────────────
    eda = compute_eda(df)
    (EXPORT / "eda_summary.json").write_text(
        json.dumps(eda, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nEDA: cargo mean={eda['cargo']['mean']:.0f} kg, "
          f"CV={eda['cargo']['cv_pct']:.1f}%, "
          f"ACF1={eda['cargo']['acf1']:.3f}, "
          f"max-R2={eda['cargo']['theoretical_max_r2']:.3f}")
    print(f"     calls mean={eda['vessel_calls']['mean']:.1f}, "
          f"CV={eda['vessel_calls']['cv_pct']:.1f}%, "
          f"ACF1={eda['vessel_calls']['acf1']:.3f}, "
          f"max-R2={eda['vessel_calls']['theoretical_max_r2']:.3f}")

    # ── Trim feature list to available columns ────────────────────────────────
    avail = set(df.columns)
    cargo_feats = [f for f in CARGO_FEATURES if f in avail]
    calls_feats = [f for f in CALLS_FEATURES if f in avail]
    print(f"\nCargo features used  : {len(cargo_feats)}")
    print(f"Calls  features used : {len(calls_feats)}")

    # ── Cargo model ───────────────────────────────────────────────────────────
    print("\n--- Training CARGO models ---")
    cargo_df = df[df["target_next_month_cargo"].notna() &
                  (df["target_next_month_cargo"] > 0)].copy()
    best_cargo, cargo_cmp, cargo_avp, cargo_fi = run_target(
        cargo_df, cargo_feats, "target_next_month_cargo",
        log_transform=True, label="cargo")

    # Rename prediction key to match DTO
    best_cargo["predicted_next_month_cargo"] = best_cargo.pop("predicted_next_month")
    best_cargo["last_known_cargo"]           = best_cargo.pop("last_known_value")

    print(f"  Best: {best_cargo['model']:12s}  "
          f"CV-RMSE={best_cargo['cv_rmse']:,.0f} kg  "
          f"CV-R2={best_cargo['cv_r2']:.3f}  "
          f"beats_naive={best_cargo['beats_naive']}")

    # ── Vessel calls model ────────────────────────────────────────────────────
    print("\n--- Training VESSEL CALLS models ---")
    calls_df = df[df["target_next_vessel_calls"].notna() &
                  (df["target_next_vessel_calls"] > 0)].copy()
    best_calls, calls_cmp, calls_avp, calls_fi = run_target(
        calls_df, calls_feats, "target_next_vessel_calls",
        log_transform=False, label="vessel_calls")

    best_calls["predicted_next_vessel_calls"] = best_calls.pop("predicted_next_month")
    best_calls["last_known_calls"]             = best_calls.pop("last_known_value")

    print(f"  Best: {best_calls['model']:12s}  "
          f"CV-RMSE={best_calls['cv_rmse']:.1f}  "
          f"CV-R2={best_calls['cv_r2']:.3f}  "
          f"beats_naive={best_calls['beats_naive']}")

    # ── Save JSON outputs ─────────────────────────────────────────────────────
    def _save(name: str, obj) -> None:
        (EXPORT / name).write_text(
            json.dumps(obj, indent=2, ensure_ascii=False, default=str),
            encoding="utf-8")
        print(f"  -> {name}")

    print("\nSaving outputs:")
    _save("best_model_result.json",   best_cargo)
    _save("vessel_calls_result.json", best_calls)
    _save("model_comparison.json",    cargo_cmp + calls_cmp)
    _save("eda_summary.json",         eda)
    _save("actual_vs_predicted.json", cargo_avp + calls_avp)
    _save("feature_importance.json",  [
        {"label": "cargo",        "ranked": cargo_fi},
        {"label": "vessel_calls", "ranked": calls_fi},
    ])

    print("\n" + "=" * 60)
    print("SUMMARY")
    print("=" * 60)
    print(f"CARGO  — {best_cargo['model']:12s}  "
          f"CV-RMSE = {best_cargo['cv_rmse']:>14,.0f} kg  "
          f"Beats naive: {best_cargo['beats_naive']}  "
          f"({best_cargo['improvement_vs_naive_pct']:.1f}% better)")
    print(f"CALLS  — {best_calls['model']:12s}  "
          f"CV-RMSE = {best_calls['cv_rmse']:>6.1f} esc  "
          f"Beats naive: {best_calls['beats_naive']}  "
          f"({best_calls['improvement_vs_naive_pct']:.1f}% better)")
    print(f"\nPredictions:")
    print(f"  Next month cargo  : {best_cargo['predicted_next_month_cargo']:,.0f} kg")
    print(f"  Next month calls  : {best_calls['predicted_next_vessel_calls']:.0f} escales")
    print("=" * 60)


if __name__ == "__main__":
    main()
