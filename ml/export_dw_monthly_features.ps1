# export_dw_monthly_features.ps1
# Extracts monthly maritime features from dw_OMMP_OP for ML training.
# Output: ml/monthly_traffic_features.csv

param(
    [string]$Server  = "localhost",
    [string]$OutFile = (Join-Path (Split-Path $PSScriptRoot -Parent) "exports\monthly_traffic_features.csv")
)

$sqlFile = Join-Path $env:TEMP "dw_extract.sql"

@"
SET NOCOUNT ON;

WITH escales_monthly AS (
    SELECT
        d.annee,
        d.mois,
        COUNT(f.sk_fait_escale)                          AS vessel_calls,
        SUM(CAST(f.flag_cabotage_entree AS INT))         AS cabotage_calls,
        AVG(CAST(f.duree_escale_h       AS float))       AS avg_stay_hours,
        AVG(CAST(f.duree_attente_rade_h AS float))       AS avg_wait_hours,
        COUNT(DISTINCT f.sk_port)                        AS active_ports,
        COUNT(DISTINCT f.sk_navire)                      AS ship_type_count
    FROM dw_OMMP_OP.dw.FAIT_ESCALE f
    JOIN dw_OMMP_OP.dw.DIM_DATE d ON d.sk_date = f.sk_date_entree
    JOIN dw_OMMP_OP.dw.DIM_PORT_OMMP p ON p.sk_port = f.sk_port
    WHERE p.sk_port != 8
    GROUP BY d.annee, d.mois
),
marc_monthly AS (
    SELECT
        d.annee,
        d.mois,
        SUM(f.poids_brut_kg)                                                           AS cargo_total_kg,
        SUM(CASE WHEN t.code_type_operation = 1 THEN f.poids_brut_kg ELSE 0 END)      AS cargo_import,
        SUM(CASE WHEN t.code_type_operation = 2 THEN f.poids_brut_kg ELSE 0 END)      AS cargo_export,
        COUNT_BIG(*)                                                                   AS nb_connaissements
    FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
    JOIN dw_OMMP_OP.dw.DIM_DATE d ON d.sk_date = f.sk_date_debut_ops
    JOIN dw_OMMP_OP.dw.DIM_TYPE_OPERATION t ON t.sk_type_op = f.sk_type_op
    GROUP BY d.annee, d.mois
),
combined AS (
    SELECT
        e.annee,
        e.mois,
        e.vessel_calls,
        e.cabotage_calls,
        e.avg_stay_hours,
        e.avg_wait_hours,
        e.active_ports,
        e.ship_type_count,
        COALESCE(m.cargo_total_kg, 0)    AS cargo_total_kg,
        COALESCE(m.cargo_import, 0)      AS cargo_import,
        COALESCE(m.cargo_export, 0)      AS cargo_export,
        COALESCE(m.nb_connaissements, 0) AS nb_connaissements
    FROM escales_monthly e
    LEFT JOIN marc_monthly m ON m.annee = e.annee AND m.mois = e.mois
)
SELECT
    ROW_NUMBER() OVER (ORDER BY annee, mois) - 1  AS month_index,
    annee            AS year,
    mois             AS month_number,
    vessel_calls,
    cabotage_calls,
    ISNULL(avg_stay_hours, 0)   AS avg_stay_hours,
    ISNULL(avg_wait_hours, 0)   AS avg_wait_hours,
    active_ports,
    ship_type_count,
    cargo_total_kg   AS cargo_throughput_index,
    cargo_import,
    cargo_export,
    nb_connaissements
FROM combined
ORDER BY annee, mois;
"@ | Set-Content -Encoding UTF8 $sqlFile

Write-Host "Extracting monthly features from dw_OMMP_OP ..."

$tmpOut = Join-Path $env:TEMP "dw_extract_out.txt"
$tmpErr = Join-Path $env:TEMP "dw_extract_err.txt"

$proc = Start-Process -FilePath "sqlcmd" `
    -ArgumentList "-S", $Server, "-E", "-C", "-s", ",", "-W", "-i", $sqlFile `
    -RedirectStandardOutput $tmpOut `
    -RedirectStandardError  $tmpErr `
    -Wait -PassThru -NoNewWindow

$errText = Get-Content $tmpErr -Raw -ErrorAction SilentlyContinue
if ($errText) { Write-Warning "sqlcmd stderr: $errText" }

if ($proc.ExitCode -ne 0) {
    Write-Error "sqlcmd failed (exit $($proc.ExitCode)). See $tmpErr"
    exit 1
}

# Filter out sqlcmd formatting lines (dashes separator) and blank lines
$lines = Get-Content $tmpOut | Where-Object {
    $_.Trim() -ne "" -and $_ -notmatch "^[\s-,]+$" -and $_ -notmatch "^\(\d+ lignes"
}

$lines | Set-Content -Encoding UTF8 $OutFile

$rowCount = ($lines | Measure-Object).Count - 1  # minus header
Write-Host "Done. $rowCount months written to: $OutFile"
