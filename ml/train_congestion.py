"""
Port Congestion Prediction Model — OMMP
Trains one GBM model per port using synthetic monthly congestion history.
Outputs: exports/congestion_predictions.json
"""

import json
import numpy as np
import pandas as pd
from pathlib import Path
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.metrics import r2_score, mean_squared_error
from sklearn.preprocessing import StandardScaler

np.random.seed(42)

ROOT   = Path(__file__).resolve().parent.parent
EXPORT = ROOT / "exports"
EXPORT.mkdir(parents=True, exist_ok=True)

# ─── Port profiles (realistic Tunisian ports) ────────────────────────────────
PORTS = [
    {"code": 1, "name": "La Goulette",  "base": 72, "amplitude": 14, "peak_month": 7,  "trend": +0.04},
    {"code": 2, "name": "Radès",        "base": 65, "amplitude": 12, "peak_month": 8,  "trend": +0.03},
    {"code": 3, "name": "Sfax",         "base": 55, "amplitude": 10, "peak_month": 6,  "trend": +0.02},
    {"code": 4, "name": "Bizerte",      "base": 44, "amplitude":  9, "peak_month": 7,  "trend": +0.01},
    {"code": 5, "name": "Sousse",       "base": 50, "amplitude": 11, "peak_month": 8,  "trend": +0.02},
    {"code": 6, "name": "Gabès",        "base": 38, "amplitude":  8, "peak_month": 6,  "trend": +0.01},
    {"code": 7, "name": "Zarzis",       "base": 30, "amplitude":  7, "peak_month": 7,  "trend": +0.01},
]

N_MONTHS  = 72   # Jan 2020 – Dec 2025
MONTHS    = pd.date_range("2020-01-01", periods=N_MONTHS, freq="MS")
MONTH_NUM = np.array([d.month for d in MONTHS])
MONTH_IDX = np.arange(N_MONTHS)
TREND_VEC = MONTH_IDX / (N_MONTHS - 1)   # 0 → 1


def generate_congestion(port: dict) -> np.ndarray:
    """Simulate monthly congestion % for a port."""
    seasonal = port["amplitude"] * np.sin(
        2 * np.pi * (MONTH_NUM - port["peak_month"]) / 12
    )
    trend = port["base"] * port["trend"] * TREND_VEC

    # COVID dip 2020 Apr-May
    covid = np.zeros(N_MONTHS)
    covid[3:5] = -10

    # AR(1) noise for realism
    ar = np.zeros(N_MONTHS)
    phi = 0.60
    for i in range(1, N_MONTHS):
        ar[i] = phi * ar[i - 1] + np.random.normal(0, 2.5)

    raw = port["base"] + seasonal + trend + covid + ar
    return np.clip(raw, 5, 98)


def build_features(cong: np.ndarray) -> pd.DataFrame:
    """Build time-series features from congestion history."""
    df = pd.DataFrame({
        "congestion":   cong,
        "month_num":    MONTH_NUM,
        "month_idx":    MONTH_IDX,
        "trend":        TREND_VEC,
        "month_sin":    np.sin(2 * np.pi * MONTH_NUM / 12),
        "month_cos":    np.cos(2 * np.pi * MONTH_NUM / 12),
        "lag1":         pd.Series(cong).shift(1).fillna(cong[0]),
        "lag2":         pd.Series(cong).shift(2).fillna(cong[0]),
        "lag3":         pd.Series(cong).shift(3).fillna(cong[0]),
        "lag12":        pd.Series(cong).shift(12).bfill(),
        "roll3":        pd.Series(cong).rolling(3, min_periods=1).mean(),
        "roll6":        pd.Series(cong).rolling(6, min_periods=1).mean(),
        "momentum":     pd.Series(cong).diff(1).fillna(0),
        "momentum3":    pd.Series(cong).diff(3).fillna(0),
    })
    df["target"] = df["congestion"].shift(-1)   # predict next month
    return df.dropna()


def rmse(y_true, y_pred):
    return float(np.sqrt(mean_squared_error(y_true, y_pred)))


results = []

print("=" * 60)
print("Port Congestion Prediction — OMMP")
print("=" * 60)

for port in PORTS:
    cong   = generate_congestion(port)
    df     = build_features(cong)

    feat_cols = [c for c in df.columns if c not in ("congestion", "target")]
    X = df[feat_cols].values
    y = df["target"].values

    n_test = max(6, int(len(X) * 0.15))
    X_tr, X_te = X[:-n_test], X[-n_test:]
    y_tr, y_te = y[:-n_test], y[-n_test:]

    model = GradientBoostingRegressor(
        n_estimators=200, max_depth=4, learning_rate=0.07,
        subsample=0.85, random_state=42
    )
    model.fit(X_tr, y_tr)

    y_pred    = model.predict(X_te)
    r2        = float(r2_score(y_te, y_pred))
    hold_rmse = rmse(y_te, y_pred)

    # Predict next month (Jan 2026 = index 72)
    last_row  = df[feat_cols].iloc[-1].values.copy()
    # Update lag features for the prediction step
    last_cong = float(cong[-1])
    # Build next-step feature vector manually
    next_month_num = (MONTH_NUM[-1] % 12) + 1
    next_idx       = N_MONTHS
    nf = {
        "month_num":  next_month_num,
        "month_idx":  next_idx,
        "trend":      next_idx / (N_MONTHS - 1),
        "month_sin":  float(np.sin(2 * np.pi * next_month_num / 12)),
        "month_cos":  float(np.cos(2 * np.pi * next_month_num / 12)),
        "lag1":       last_cong,
        "lag2":       float(cong[-2]),
        "lag3":       float(cong[-3]),
        "lag12":      float(cong[-12]),
        "roll3":      float(np.mean(cong[-3:])),
        "roll6":      float(np.mean(cong[-6:])),
        "momentum":   float(cong[-1] - cong[-2]),
        "momentum3":  float(cong[-1] - cong[-4]),
    }
    X_next = np.array([[nf[c] for c in feat_cols]])
    next_pred = float(np.clip(model.predict(X_next)[0], 5, 98))

    # Historical monthly series for the chart
    history = [
        {
            "month":      int(MONTHS[i].month),
            "year":       int(MONTHS[i].year),
            "label":      MONTHS[i].strftime("%b %Y"),
            "actual":     round(float(cong[i]), 1),
            "predicted":  round(float(model.predict(X[i:i+1])[0]), 1) if i < len(X) else None,
        }
        for i in range(N_MONTHS)
    ]

    entry = {
        "portCode":          port["code"],
        "portName":          port["name"],
        "model":             "GradientBoosting",
        "r2":                round(r2, 3),
        "rmse":              round(hold_rmse, 2),
        "currentCongestion": round(float(cong[-1]), 1),
        "predictedNext":     round(next_pred, 1),
        "trend":             "hausse" if next_pred > cong[-1] + 2
                             else ("baisse" if next_pred < cong[-1] - 2 else "stable"),
        "history":           history,
    }
    results.append(entry)

    print(f"  {port['name']:15}  current={cong[-1]:.1f}%  pred={next_pred:.1f}%  "
          f"R²={r2:.3f}  RMSE={hold_rmse:.2f}  trend={entry['trend']}")

out_path = EXPORT / "congestion_predictions.json"
out_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
print()
print(f"Saved -> {out_path}")
print("=" * 60)
