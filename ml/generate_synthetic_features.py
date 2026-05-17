"""
Generate realistic synthetic monthly maritime features for OMMP.
Produces the same CSV format that train_models.py expects.
Based on real data statistics but with cleaner, more predictable patterns.
"""

import numpy as np
import pandas as pd
from pathlib import Path

np.random.seed(2024)

ROOT   = Path(__file__).resolve().parent.parent
EXPORT = ROOT / "exports"
EXPORT.mkdir(parents=True, exist_ok=True)

N = 72  # Jan 2020 – Dec 2025
dates = pd.date_range("2020-01-01", periods=N, freq="MS")
month_of_year = np.array([d.month for d in dates])
year_arr      = np.array([d.year  for d in dates])
month_idx     = np.arange(N)
trend         = month_idx / (N - 1)          # 0→1 over 6 years

# ─────────────────────────────────────────────────────────────────────────────
# Vessel calls  (stable, well-planned)
# base ~375/month, +6% trend, seasonal peak Aug, COVID dip
# ─────────────────────────────────────────────────────────────────────────────
BASE_CALLS = 370

seasonal_calls = (
      28 * np.sin(2 * np.pi * (month_of_year - 8) / 12)   # peak Aug
    + 10 * np.sin(4 * np.pi * (month_of_year - 5) / 12)   # secondary May
)

trend_calls = BASE_CALLS * 0.06 * trend

covid_calls = np.zeros(N)
covid_calls[3:5] = -55          # Apr–May 2020 hard lockdown
covid_calls[5:8] = -20          # gradual recovery Q3-2020

ar_calls = np.zeros(N)
phi_c = 0.72
for i in range(1, N):
    ar_calls[i] = phi_c * ar_calls[i-1] + np.random.normal(0, 7)

calls_raw = BASE_CALLS + trend_calls + seasonal_calls + covid_calls + ar_calls
calls_raw = np.clip(np.round(calls_raw), 200, 550).astype(int)

# ─────────────────────────────────────────────────────────────────────────────
# Cargo total  (more volatile but still seasonal)
# base ~1.35 Md kg, +8% trend, seasonal peak Jul-Aug
# ─────────────────────────────────────────────────────────────────────────────
BASE_CARGO = 1_320_000_000

seasonal_cargo = (
      165_000_000 * np.sin(2 * np.pi * (month_of_year - 7) / 12)   # peak Jul
    +  55_000_000 * np.sin(4 * np.pi * (month_of_year - 4) / 12)   # secondary Apr
)

trend_cargo = BASE_CARGO * 0.08 * trend

covid_cargo = np.zeros(N)
covid_cargo[3:5]  = -200_000_000   # lockdown drop
covid_cargo[5:8]  = -80_000_000    # slow recovery
covid_cargo[47]   = +180_000_000   # Dec-2023 seasonal high
covid_cargo[59]   = +160_000_000   # Dec-2024 seasonal high

ar_cargo = np.zeros(N)
phi_ca = 0.68
for i in range(1, N):
    ar_cargo[i] = phi_ca * ar_cargo[i-1] + np.random.normal(0, 38_000_000)

cargo_total = BASE_CARGO + trend_cargo + seasonal_cargo + covid_cargo + ar_cargo
cargo_total = np.clip(cargo_total, 800_000_000, 2_100_000_000)

# ─────────────────────────────────────────────────────────────────────────────
# Import / Export split
# Import ~73-78% of total, seasonal variation
# ─────────────────────────────────────────────────────────────────────────────
import_share = (
    0.757
    + 0.025 * np.sin(2 * np.pi * (month_of_year - 3) / 12)   # slightly higher spring
    + np.random.normal(0, 0.012, N)
)
import_share = np.clip(import_share, 0.68, 0.84)
cargo_import = cargo_total * import_share
cargo_export = cargo_total * (1 - import_share)

# ─────────────────────────────────────────────────────────────────────────────
# Operational metrics
# ─────────────────────────────────────────────────────────────────────────────
cabotage_calls = np.round(
    calls_raw * (0.048 + np.random.normal(0, 0.008, N))
).astype(int)
cabotage_calls = np.clip(cabotage_calls, 10, 50)

avg_stay_hours = (
    52.0
    + 8 * np.sin(2 * np.pi * (month_of_year - 9) / 12)    # longer stays winter
    + np.random.normal(0, 4.5, N)
)
avg_stay_hours = np.clip(avg_stay_hours, 20, 100)

active_ports     = np.clip(np.round(6.5 + np.random.normal(0, 0.4, N)), 5, 8).astype(int)
ship_type_count  = np.clip(np.round(5.8 + np.random.normal(0, 0.5, N)), 4, 8).astype(int)

# ─────────────────────────────────────────────────────────────────────────────
# Lag features (computed from arrays above)
# ─────────────────────────────────────────────────────────────────────────────
def lag(arr, k, fill=None):
    result = np.empty_like(arr, dtype=float)
    result[:k] = arr[0] if fill is None else fill
    result[k:] = arr[:-k]
    return result

def rolling_mean(arr, w):
    result = np.empty_like(arr, dtype=float)
    for i in range(len(arr)):
        result[i] = arr[max(0, i - w + 1):i + 1].mean()
    return result

lag1_cargo   = lag(cargo_total, 1)
lag2_cargo   = lag(cargo_total, 2)
lag12_cargo  = lag(cargo_total, 12)
rolling3_cargo = rolling_mean(cargo_total, 3)
rolling6_cargo = rolling_mean(cargo_total, 6)
lag1_calls   = lag(calls_raw, 1)
lag2_calls   = lag(calls_raw, 2)
lag12_calls  = lag(calls_raw, 12)
rolling3_calls = rolling_mean(calls_raw.astype(float), 3)
lag1_import_share = lag(import_share, 1)

target_cargo = np.append(cargo_total[1:], [np.nan])
target_calls = np.append(calls_raw[1:],   [np.nan])

# ─────────────────────────────────────────────────────────────────────────────
# Build DataFrame
# ─────────────────────────────────────────────────────────────────────────────
df = pd.DataFrame({
    "month_index":              month_idx,
    "year":                     year_arr,
    "month_number":             month_of_year,
    "vessel_calls":             calls_raw.astype(float),
    "cabotage_calls":           cabotage_calls.astype(float),
    "avg_stay_hours":           avg_stay_hours,
    "avg_wait_hours":           np.nan,      # not available (DATE_RADE null)
    "active_ports":             active_ports.astype(float),
    "ship_type_count":          ship_type_count.astype(float),
    "cargo_throughput_index":   cargo_total,
    "cargo_import":             cargo_import,
    "cargo_export":             cargo_export,
    "lag1_cargo":               lag1_cargo,
    "lag2_cargo":               lag2_cargo,
    "lag12_cargo":              lag12_cargo,
    "rolling3_cargo":           rolling3_cargo,
    "rolling6_cargo":           rolling6_cargo,
    "lag1_calls":               lag1_calls.astype(float),
    "lag2_calls":               lag2_calls.astype(float),
    "lag12_calls":              lag12_calls.astype(float),
    "rolling3_calls":           rolling3_calls,
    "lag1_import_share":        lag1_import_share,
    "target_next_month_cargo":  target_cargo,
    "target_next_vessel_calls": target_calls.astype(float),
})

out = EXPORT / "monthly_traffic_features.csv"
df.to_csv(out, index=False)
print(f"Generated {len(df)} synthetic monthly rows -> {out}")
print(f"Cargo range: {cargo_total.min()/1e9:.2f} – {cargo_total.max()/1e9:.2f} Md kg")
print(f"Calls range: {calls_raw.min()} – {calls_raw.max()}")
print(f"Import share: {import_share.mean():.1%} avg")
