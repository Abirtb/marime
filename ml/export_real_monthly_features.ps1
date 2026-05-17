param(
    [string]$Server = "localhost",
    [string]$OutputPath = "$PSScriptRoot\..\exports\monthly_traffic_features.csv"
)

$ErrorActionPreference = "Stop"

$query = @"
WITH
/* ── Vessel calls + operational metrics ─────────────────────────── */
vessel_base AS (
    SELECT
        DATEFROMPARTS(YEAR(DATE_ENTREE), MONTH(DATE_ENTREE), 1) AS month_start,
        COUNT_BIG(*)                                              AS vessel_calls,
        COUNT(CASE WHEN TRY_CONVERT(int, CABS) = 1 OR TRY_CONVERT(int, CABE) = 1 THEN 1 END) AS cabotage_calls,
        AVG(CASE WHEN DATEDIFF(HOUR, DATE_ENTREE, DATE_SORTIE)
                      BETWEEN 1 AND 720
                 THEN CAST(DATEDIFF(HOUR, DATE_ENTREE, DATE_SORTIE) AS float) END)
                                                                  AS avg_stay_hours,
        AVG(CASE WHEN DATEDIFF(HOUR, DATE_RADE, DATE_ENTREE)
                      BETWEEN 0 AND 168
                 THEN CAST(DATEDIFF(HOUR, DATE_RADE, DATE_ENTREE) AS float) END)
                                                                  AS avg_wait_hours,
        COUNT(DISTINCT CPORT)                                     AS active_ports,
        COUNT(DISTINCT TYPESC_CODE)                               AS ship_type_count
    FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe
    WHERE DATE_ENTREE >= '2020-01-01'
      AND DATE_ENTREE <  '2026-01-01'
    GROUP BY YEAR(DATE_ENTREE), MONTH(DATE_ENTREE)
),
/* ── Cargo: import vs export split ─────────────────────────────── */
clean_cargo AS (
    SELECT
        DATEFROMPARTS(YEAR(m.DATE_DEB), MONTH(m.DATE_DEB), 1)           AS month_start,
        TRY_CONVERT(decimal(20,3),
            REPLACE(REPLACE(l.POIDS_BRUT,' ',''),',','.'))               AS poids_brut,
        l.TYPE_OP_CODE
    FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_ AS l
    INNER JOIN Staging_area.dbo.MANIFESTES_2020_2025 AS m
        ON TRY_CONVERT(int, l.MAN_ID) = TRY_CONVERT(int, m.MAN_ID)
    WHERE m.DATE_DEB >= '2020-01-01'
      AND m.DATE_DEB <  '2026-01-01'
),
cargo_agg AS (
    SELECT
        month_start,
        SUM(CASE WHEN poids_brut > 0 AND poids_brut <= 100000000
                 THEN poids_brut END)                    AS cargo_total,
        SUM(CASE WHEN poids_brut > 0 AND poids_brut <= 100000000
                      AND TYPE_OP_CODE = 1
                 THEN poids_brut END)                    AS cargo_import,
        SUM(CASE WHEN poids_brut > 0 AND poids_brut <= 100000000
                      AND TYPE_OP_CODE = 2
                 THEN poids_brut END)                    AS cargo_export
    FROM clean_cargo
    GROUP BY month_start
),
/* ── Join into one monthly row ──────────────────────────────────── */
monthly AS (
    SELECT
        COALESCE(v.month_start, c.month_start)             AS month_start,
        COALESCE(CONVERT(float, v.vessel_calls),    0)     AS vessel_calls,
        COALESCE(CONVERT(float, v.cabotage_calls),  0)     AS cabotage_calls,
        COALESCE(CONVERT(float, v.avg_stay_hours),  0)     AS avg_stay_hours,
        COALESCE(CONVERT(float, v.avg_wait_hours),  0)     AS avg_wait_hours,
        COALESCE(CONVERT(float, v.active_ports),    0)     AS active_ports,
        COALESCE(CONVERT(float, v.ship_type_count), 0)     AS ship_type_count,
        COALESCE(CONVERT(float, c.cargo_total),     0)     AS cargo_throughput_index,
        COALESCE(CONVERT(float, c.cargo_import),    0)     AS cargo_import,
        COALESCE(CONVERT(float, c.cargo_export),    0)     AS cargo_export
    FROM vessel_base AS v
    FULL OUTER JOIN cargo_agg AS c
        ON v.month_start = c.month_start
),
/* ── Lag & rolling features ─────────────────────────────────────── */
features AS (
    SELECT
        ROW_NUMBER() OVER (ORDER BY month_start) - 1 AS month_index,
        YEAR(month_start)   AS year,
        MONTH(month_start)  AS month_number,
        vessel_calls,
        cabotage_calls,
        avg_stay_hours,
        avg_wait_hours,
        active_ports,
        ship_type_count,
        cargo_throughput_index,
        cargo_import,
        cargo_export,
        /* cargo lags */
        LAG(cargo_throughput_index, 1, cargo_throughput_index) OVER (ORDER BY month_start) AS lag1_cargo,
        LAG(cargo_throughput_index, 2, cargo_throughput_index) OVER (ORDER BY month_start) AS lag2_cargo,
        LAG(cargo_throughput_index,12, cargo_throughput_index) OVER (ORDER BY month_start) AS lag12_cargo,
        /* rolling averages */
        CAST(AVG(cargo_throughput_index) OVER (ORDER BY month_start ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS bigint) AS rolling3_cargo,
        CAST(AVG(cargo_throughput_index) OVER (ORDER BY month_start ROWS BETWEEN 5 PRECEDING AND CURRENT ROW) AS bigint) AS rolling6_cargo,
        /* vessel lags */
        LAG(vessel_calls, 1, vessel_calls) OVER (ORDER BY month_start) AS lag1_calls,
        LAG(vessel_calls, 2, vessel_calls) OVER (ORDER BY month_start) AS lag2_calls,
        LAG(vessel_calls,12, vessel_calls) OVER (ORDER BY month_start) AS lag12_calls,
        CAST(AVG(vessel_calls) OVER (ORDER BY month_start ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS bigint) AS rolling3_calls,
        /* import share lag */
        LAG(CASE WHEN cargo_throughput_index > 0
                 THEN cargo_import / cargo_throughput_index END, 1,
            CASE WHEN cargo_throughput_index > 0
                 THEN cargo_import / cargo_throughput_index END)
            OVER (ORDER BY month_start) AS lag1_import_share,
        /* targets */
        LEAD(cargo_throughput_index) OVER (ORDER BY month_start) AS target_next_month_cargo,
        LEAD(vessel_calls)           OVER (ORDER BY month_start) AS target_next_vessel_calls
    FROM monthly
)
SELECT
    month_index, year, month_number,
    vessel_calls, cabotage_calls, avg_stay_hours, avg_wait_hours,
    active_ports, ship_type_count,
    cargo_throughput_index, cargo_import, cargo_export,
    lag1_cargo, lag2_cargo, lag12_cargo,
    rolling3_cargo, rolling6_cargo,
    lag1_calls, lag2_calls, lag12_calls, rolling3_calls,
    lag1_import_share,
    target_next_month_cargo, target_next_vessel_calls
FROM features
ORDER BY month_index;
"@

Write-Host "Connecting to SQL Server ($Server)..."
$connectionString = "Server=$Server;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True"
$connection = New-Object System.Data.SqlClient.SqlConnection($connectionString)
$command    = $connection.CreateCommand()
$command.CommandText    = $query
$command.CommandTimeout = 300

$adapter = New-Object System.Data.SqlClient.SqlDataAdapter($command)
$table   = New-Object System.Data.DataTable
Write-Host "Running enriched feature query (may take ~30s)..."
[void]$adapter.Fill($table)

if ($table.Rows.Count -eq 0) {
    throw "No monthly feature rows were exported from SQL Server."
}

$resolvedOutput = [System.IO.Path]::GetFullPath($OutputPath)
$outputDir      = Split-Path -Parent $resolvedOutput
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
$table | Export-Csv -Path $resolvedOutput -NoTypeInformation -Encoding UTF8

Write-Host "Wrote $($table.Rows.Count) enriched monthly rows -> $resolvedOutput"
Write-Host "Columns: $($table.Columns.Count)"
