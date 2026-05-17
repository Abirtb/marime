import json
from pathlib import Path

EXPORT = Path(__file__).parent.parent / "exports"

data = json.loads((EXPORT / "model_comparison.json").read_text(encoding="utf-8"))
cargo = sorted([x for x in data if x.get("label") == "cargo"], key=lambda x: x["cv_rmse"])
calls = sorted([x for x in data if x.get("label") == "vessel_calls"], key=lambda x: x["cv_rmse"])

print("=" * 65)
print("CARGO MODEL COMPARISON (sorted by CV-RMSE)")
print("=" * 65)
for x in cargo:
    print(f"  {x['model']:12}  cv_rmse={x['cv_rmse']:>16,.0f}  cv_r2={x['cv_r2']:>8.3f}  holdout={x['holdout_rmse']:>16,.0f}")

print()
print("=" * 65)
print("VESSEL CALLS MODEL COMPARISON (sorted by CV-RMSE)")
print("=" * 65)
for x in calls:
    print(f"  {x['model']:12}  cv_rmse={x['cv_rmse']:>8.2f}  cv_r2={x['cv_r2']:>8.3f}  holdout={x['holdout_rmse']:>8.2f}")
