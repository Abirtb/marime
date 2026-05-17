param(
    [string]$Server = "localhost",
    [string]$OutputDir = "$PSScriptRoot\..\exports"
)

$ErrorActionPreference = "Stop"

function Invoke-TableQuery {
    param([string]$Query)

    $connectionString = "Server=$Server;Database=master;Integrated Security=True;Encrypt=True;TrustServerCertificate=True"
    $connection = New-Object System.Data.SqlClient.SqlConnection($connectionString)
    $command = $connection.CreateCommand()
    $command.CommandText = $Query
    $command.CommandTimeout = 180
    $adapter = New-Object System.Data.SqlClient.SqlDataAdapter($command)
    $table = New-Object System.Data.DataTable
    [void]$adapter.Fill($table)
    return ,$table
}

function To-Objects {
    param([System.Data.DataTable]$Table)

    foreach ($row in $Table.Rows) {
        $item = [ordered]@{}
        foreach ($column in $Table.Columns) {
            $value = $row[$column.ColumnName]
            $item[$column.ColumnName] = if ($value -is [System.DBNull]) { $null } else { $value }
        }
        [pscustomobject]$item
    }
}

$resolvedOutputDir = [System.IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Force -Path $resolvedOutputDir | Out-Null

$kpiQuery = @"
SELECT
    (SELECT COUNT_BIG(*) FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe) AS totalEscales,
    (SELECT COUNT_BIG(DISTINCT TRY_CONVERT(bigint, IMO_NUMBER)) FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe WHERE TRY_CONVERT(bigint, IMO_NUMBER) IS NOT NULL) AS trackedNavires,
    (SELECT COUNT_BIG(*) FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_) AS merchandiseLines,
    (SELECT COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CODE_NSH)), '')) FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_) AS merchandiseTypes,
    (SELECT SUM(TRY_CONVERT(decimal(20, 3), REPLACE(REPLACE(POIDS_BRUT, ' ', ''), ',', '.'))) FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_) AS grossWeightKg,
    (SELECT COUNT_BIG(*) FROM Staging_area.dbo.MANIFESTES_2020_2025) AS manifestes,
    (SELECT COUNT(*) FROM Staging_area.dbo.PORT_OMMP WHERE ID > 0) AS activePorts;
"@

$portsQuery = @"
WITH port_activity AS (
    SELECT
        p.ID AS portCode,
        p.NOM_FR AS portName,
        COUNT(e.PR_CODE) AS escales,
        AVG(CASE
            WHEN DATEDIFF(HOUR, e.DATE_ENTREE, e.DATE_SORTIE) BETWEEN 0 AND 720
            THEN CAST(DATEDIFF(HOUR, e.DATE_ENTREE, e.DATE_SORTIE) AS float)
        END) AS avgStayHours,
        AVG(CASE
            WHEN DATEDIFF(HOUR, e.DATE_RADE, e.DATE_ENTREE) BETWEEN 0 AND 168
            THEN CAST(DATEDIFF(HOUR, e.DATE_RADE, e.DATE_ENTREE) AS float)
        END) AS avgWaitingHours
    FROM Staging_area.dbo.PORT_OMMP AS p
    LEFT JOIN Staging_area.dbo.ESCALES_FUSION_COMPLETEe AS e
        ON e.CPORT = p.ID
    WHERE p.ID > 0
    GROUP BY p.ID, p.NOM_FR
),
scored AS (
    SELECT
        portCode,
        portName,
        escales,
        COALESCE(avgStayHours, 0) AS avgStayHours,
        COALESCE(avgWaitingHours, 0) AS avgWaitingHours,
        MAX(escales) OVER () AS maxEscales
    FROM port_activity
)
SELECT
    portCode,
    portName,
    escales,
    avgStayHours,
    avgWaitingHours,
    CAST(
        CASE
            WHEN maxEscales = 0 THEN 0
            ELSE ((0.7 * escales / maxEscales) + (0.3 * IIF(COALESCE(avgWaitingHours, 0) > 24, 1, COALESCE(avgWaitingHours, 0) / 24))) * 100
        END
        AS decimal(6, 2)
    ) AS congestionRate,
    CASE portCode
        WHEN 1 THEN 54
        WHEN 3 THEN 49
        WHEN 4 THEN 58
        WHEN 5 THEN 61
        WHEN 6 THEN 66
        WHEN 7 THEN 55
        WHEN 8 THEN 72
        ELSE 58
    END AS mapX,
    CASE portCode
        WHEN 1 THEN 22
        WHEN 3 THEN 13
        WHEN 4 THEN 39
        WHEN 5 THEN 57
        WHEN 6 THEN 75
        WHEN 7 THEN 25
        WHEN 8 THEN 89
        ELSE 50
    END AS mapY
FROM scored
ORDER BY congestionRate DESC, escales DESC;
"@

$kpiTable = Invoke-TableQuery $kpiQuery
$portTable = Invoke-TableQuery $portsQuery
$kpis = To-Objects -Table $kpiTable | Select-Object -First 1
$ports = @(To-Objects -Table $portTable)

$payload = [ordered]@{
    generatedAt = (Get-Date).ToString("s")
    source = "SQL Server: Staging_area + Dw_OMMP restored local data"
    kpis = $kpis
}

$payload | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $resolvedOutputDir "operational_kpis.json") -Encoding UTF8
$ports | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $resolvedOutputDir "port_congestion.json") -Encoding UTF8

Write-Host "Wrote operational KPIs to $(Join-Path $resolvedOutputDir 'operational_kpis.json')"
Write-Host "Wrote $($ports.Count) port congestion rows to $(Join-Path $resolvedOutputDir 'port_congestion.json')"
