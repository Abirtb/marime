# How to run everything and test that it works

Use this as a **checklist**. You do **not** have to finish ETL before testing the web stack: Parts **B–D** work with the `exports/` folder alone. Part **A** is your SQL Server + SSIS track.

---

## Fast path — numbered steps

### Track 1 — Make the website + ML work first (no SSIS required)

1. Install **Python 3.10+**, **Node.js 18+**, **JDK 17**, and **Maven** (or use IntelliJ to run Java).  
2. Open **PowerShell**.  
3. `cd C:\Users\DELL\Desktop\abir\ml`  
4. `python -m venv .venv`  
5. `.\.venv\Scripts\Activate.ps1`  
6. `pip install -r requirements.txt`  
7. `python train_models.py` — wait until it prints that it wrote files under `exports\`.  
8. Open a **new** PowerShell window.  
9. `cd C:\Users\DELL\Desktop\abir\backend\maritime-api`  
10. `mvn spring-boot:run` — wait until you see Tomcat started on port **8080**. Leave this window open.  
11. In a **browser**, open `http://localhost:8080/api/health` — you should see JSON with `"status":"UP"`.  
12. Open a **third** PowerShell window.  
13. `cd C:\Users\DELL\Desktop\abir\frontend\maritime-ui`  
14. `npm install` (only needed the first time or after pulling changes).  
15. `npm start` — wait until it says **Local:** `http://localhost:4200/`.  
16. Open `http://localhost:4200` — you should see **charts** and a **three-model** table.  

If step 10 fails (`mvn` not recognized): install Maven, or open `backend\maritime-api` in **IntelliJ IDEA** and run **`MaritimePlatformApplication`**.

If step 16 shows an API error: ensure step 10 is still running and try `http://localhost:8080/api/health` again.

### Track 2 — ETL (SQL Server + SSIS), after or alongside Track 1

17. Install **SQL Server** and **SQL Server Management Studio (SSMS)**.  
18. In SSMS, **restore** `Staging_area.bak` and `Dw_OMMP.bak` from your `abir` folder (or import `Final\` Excel into staging with table names from `ETL_DW\README.md`).  
19. Install **Visual Studio** with **Data Tools** + **Integration Services** workload.  
20. Open `C:\Users\DELL\Desktop\abir\ETL_DW\ETL_DW.dtproj`.  
21. Fix **Connection Managers** (bottom) so server + database names match step 18 — **Test connection** on each.  
22. Start **`DIM.dtsx`** and wait until it finishes **successfully**.  
23. Start **`Fact.dtsx`** and wait until it finishes **successfully**.  
24. In SSMS, run `ETL_DW\sql\data_quality_checks.sql` on your **staging** database.  
25. In SSMS, run `SELECT TOP 5 * FROM dw.FAIT_ESCALE;` on your **warehouse** database — you should see rows.

---

## What you need installed

| Tool | Used for | How to check |
|------|-----------|----------------|
| **SQL Server** (Express or full) + **SSMS** | Staging + warehouse + running checks | Open SSMS, connect to `localhost` or your instance |
| **Visual Studio** + **SQL Server Data Tools** + **Integration Services** workload | Open `ETL_DW`, run `DIM.dtsx` / `Fact.dtsx` | File → Open → `ETL_DW.dtproj` opens without errors |
| **Python 3.10+** | ML training | `python --version` in PowerShell |
| **Node.js 18+** | Angular | `node --version` |
| **JDK 17** | Spring Boot | `java -version` |
| **Maven 3.9+** | Build/run API | `mvn -version` (if missing, install Maven or use **IntelliJ IDEA** to run the Spring project) |

---

## Part A — ETL (database + SSIS)

### A1. Prepare SQL Server

Pick **one** path:

- **Restore backups:** In SSMS, restore `Staging_area.bak` and `Dw_OMMP.bak` from the `abir` folder (Right-click **Databases** → **Restore**).  
- **Or** create empty databases and **import** Excel from `Final/` into staging tables whose names match `ETL_DW/README.md` (e.g. `ESCALES_FUSION_COMPLETEe`, `LIGNES_CONNAISSEMENT_`, …).

### A2. Point SSIS at your server

1. Open **`ETL_DW\ETL_DW.dtproj`** in Visual Studio.  
2. Open each package (`DIM.dtsx`, `Fact.dtsx`) → **Connection Managers** (bottom).  
3. Edit the OLE DB connections so **server name** and **database names** match your machine (`Staging_area`, warehouse DB).

**Test:** In SSIS, right-click a connection → **Test connection** → must succeed.

### A3. Run packages (order matters)

1. Run **`DIM.dtsx`** (dimensions first).  
2. Then run **`Fact.dtsx`** (facts).

**Test:** Execution finishes **green**. If red, open **Progress** / **Error List** and read the **first** error (truncation, conversion, duplicate key, missing column).

### A4. SQL checks on staging

In SSMS, open and run (adjust database name if yours differs):

`ETL_DW\sql\data_quality_checks.sql`

**Test:** Queries return **counts**; you want **manifest lines without escale** and **bad dates** as low as possible after you fix data or mappings.

### A5. Quick check on warehouse

In SSMS, on your warehouse database:

```sql
SELECT TOP 5 * FROM dw.DIM_NAVIRE;
SELECT TOP 5 * FROM dw.FAIT_ESCALE;
```

**Test:** Rows return (after a successful load). If empty, ETL did not load or wrong database.

---

## Part B — Machine learning (exports)

```powershell
cd C:\Users\DELL\Desktop\abir\ml
python -m venv .venv
pip install -r requirements.txt
.\.venv\Scripts\Activate.ps1
python train_models.py
```

**Test:**

- Console prints: `Wrote ...\exports\monthly_traffic_features.csv` and `model_comparison.json`.  
- Folder **`exports\models`** contains three `.joblib` files.

---

## Part C — Spring Boot API

Open a **new** PowerShell window:

```powershell
cd C:\Users\DELL\Desktop\abir\backend\maritime-api
mvn spring-boot:run
```

Leave this window **open**.

**Test in the browser:**

- [http://localhost:8080/api/health](http://localhost:8080/api/health) → JSON with `"status":"UP"` and an `exportDir` path.  
- [http://localhost:8080/api/timeseries/monthly](http://localhost:8080/api/timeseries/monthly) → JSON **array** (many objects).  
- [http://localhost:8080/api/ml/comparison](http://localhost:8080/api/ml/comparison) → JSON with **`metrics`** (three models).

If `mvn` is not found: install **Maven** or open this folder in **IntelliJ** → Maven tool window → **Run** `MaritimePlatformApplication`.

---

## Part D — Angular dashboard

Open **another** PowerShell window (API must still be running):

```powershell
cd C:\Users\DELL\Desktop\abir\frontend\maritime-ui
npm start
```

**Test:** Open [http://localhost:4200](http://localhost:4200)

- You should see **two charts** and a **table** with three models.  
- If you see **“Could not reach the API”**: Part C is not running, or port **8080** is blocked — start Spring first, refresh.

---

## Order for a full demo (jury day)

1. **SQL + SSIS (A)** — show data in `dw`.  
2. **Optional:** export a monthly CSV from SQL → replace / extend `ml` input → **(B)**.  
3. **(C) + (D)** — show API JSON in browser + Angular UI.

---

## If something fails (where to look)

| Symptom | Likely cause |
|---------|----------------|
| SSIS: conversion / truncation | Source column type or length vs SSIS data type; fix Excel/staging or widen SSIS column |
| SSIS: duplicate key | Reload strategy (truncate vs merge); duplicate natural keys in source |
| Many manifests “without escale” | Keys `REF_ESC` / `ANNEE_ESC` / `N_PORT` do not match escales table (see `ETL_DW/README.md`) |
| API 404 / empty | Wrong working directory for Maven; set `$env:MARITIME_EXPORT_DIR` to `C:\Users\DELL\Desktop\abir\exports` |
| Angular cannot load | API not on 8080; run `npm start` (uses `proxy.conf.json`) |

More detail on the web + ML slice: **`DELIVERY.md`**. ETL tables and joins: **`ETL_DW/README.md`**.
