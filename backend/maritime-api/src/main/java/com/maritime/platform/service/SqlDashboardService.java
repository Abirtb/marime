package com.maritime.platform.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.Charset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class SqlDashboardService {

    private static final TypeReference<List<Map<String, Object>>> LIST_OF_MAPS = new TypeReference<>() {};

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JdbcTemplate jdbcTemplate;
    private final String sqlMode;
    private final String sqlcmdServer;

    public SqlDashboardService(
            JdbcTemplate jdbcTemplate,
            @Value("${maritime.sql.mode:sqlcmd}") String sqlMode,
            @Value("${maritime.sql.server:localhost}") String sqlcmdServer) {
        this.jdbcTemplate = jdbcTemplate;
        this.sqlMode = sqlMode;
        this.sqlcmdServer = sqlcmdServer;
    }

    public Map<String, Object> health() {
        Map<String, Object> out = new HashMap<>();
        out.put("sqlStatus", queryForMap("SELECT 'UP' AS status").get("status"));
        out.put("source", "Direct SQL Server: Dw_OMMP + Staging_area");
        out.put("mode", sqlMode);
        return out;
    }

    public Map<String, Object> overview() {
        Map<String, Object> out = queryForMap("""
                SELECT
                    (SELECT COUNT_BIG(*) FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe) AS totalEscales,
                    (SELECT COUNT_BIG(DISTINCT TRY_CONVERT(bigint, IMO_NUMBER))
                     FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe
                     WHERE TRY_CONVERT(bigint, IMO_NUMBER) IS NOT NULL) AS trackedNavires,
                    (SELECT COUNT_BIG(*) FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_) AS merchandiseLines,
                    (SELECT COUNT_BIG(DISTINCT NULLIF(LTRIM(RTRIM(CODE_NSH)), ''))
                     FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_) AS merchandiseTypes,
                    (SELECT SUM(TRY_CONVERT(decimal(20, 3), REPLACE(REPLACE(POIDS_BRUT, ' ', ''), ',', '.')))
                     FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_) AS grossWeightKg,
                    (SELECT COUNT_BIG(*) FROM Staging_area.dbo.MANIFESTES_2020_2025) AS manifestes,
                    (SELECT COUNT(*) FROM Staging_area.dbo.PORT_OMMP WHERE ID > 0) AS activePorts
                """);
        out.put("source", "live-sql");
        return out;
    }

    public Map<String, Object> escales() {
        Map<String, Object> kpis = queryForMap("""
                SELECT
                    COUNT_BIG(*) AS totalEscales,
                    COUNT_BIG(DISTINCT TRY_CONVERT(bigint, IMO_NUMBER)) AS totalNavires,
                    AVG(CASE WHEN DATEDIFF(HOUR, DATE_ENTREE, DATE_SORTIE) BETWEEN 0 AND 720
                             THEN CAST(DATEDIFF(HOUR, DATE_ENTREE, DATE_SORTIE) AS float) END) AS avgEscaleHours,
                    AVG(CASE WHEN DATEDIFF(HOUR, DATE_RADE, DATE_ENTREE) BETWEEN 0 AND 168
                             THEN CAST(DATEDIFF(HOUR, DATE_RADE, DATE_ENTREE) AS float) END) AS avgWaitingHours,
                    100.0 * SUM(CASE WHEN CABS = 'O' OR CABE = 'O' THEN 1 ELSE 0 END) / NULLIF(COUNT_BIG(*), 0) AS cabotageRate
                FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe
                """);
        List<Map<String, Object>> byPort = queryForList("""
                SELECT TOP 10 p.ID AS portCode, p.NOM_FR AS portName, COUNT_BIG(*) AS escales
                FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe e
                LEFT JOIN Staging_area.dbo.PORT_OMMP p ON p.ID = e.CPORT
                WHERE p.ID IS NOT NULL
                GROUP BY p.ID, p.NOM_FR
                ORDER BY escales DESC
                """);
        List<Map<String, Object>> byTypeNavire = queryForList("""
                SELECT TOP 10
                    COALESCE(t.NOM, CONCAT('Type ', e.TYPESC_CODE), 'Non communique') AS typeNavire,
                    COUNT_BIG(*) AS escales
                FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe e
                LEFT JOIN Staging_area.dbo.ESC_TYPE_NAV t
                    ON TRY_CONVERT(int, e.TYPESC_CODE) = TRY_CONVERT(int, t.CODE)
                GROUP BY COALESCE(t.NOM, CONCAT('Type ', e.TYPESC_CODE), 'Non communique')
                ORDER BY escales DESC
                """);
        List<Map<String, Object>> monthly = queryForList("""
                SELECT
                    YEAR(DATE_ENTREE) AS annee,
                    MONTH(DATE_ENTREE) AS mois,
                    COUNT_BIG(*) AS escales
                FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe
                WHERE DATE_ENTREE IS NOT NULL
                GROUP BY YEAR(DATE_ENTREE), MONTH(DATE_ENTREE)
                ORDER BY annee, mois
                """);
        return Map.of("source", "live-sql", "kpis", kpis, "byPort", byPort, "byTypeNavire", byTypeNavire, "monthly", monthly);
    }

    public Map<String, Object> marchandises() {
        Map<String, Object> kpis = queryForMap("""
                SELECT
                    SUM(TRY_CONVERT(decimal(20, 3), REPLACE(REPLACE(POIDS_BRUT, ' ', ''), ',', '.'))) AS totalTonnageKg,
                    SUM(TRY_CONVERT(bigint, NBR_COLIS)) AS totalColis,
                    COUNT_BIG(*) AS lignesConnaissement
                FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_
                """);
        List<Map<String, Object>> byOperation = queryForList("""
                SELECT
                    op.LIBELLE AS operation,
                    SUM(TRY_CONVERT(decimal(20, 3), REPLACE(REPLACE(l.POIDS_BRUT, ' ', ''), ',', '.'))) AS tonnageKg,
                    COUNT_BIG(*) AS lignes
                FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_ l
                INNER JOIN Staging_area.dbo.TYPE_OP op
                    ON TRY_CONVERT(int, l.TYPE_OP_CODE) = op.CODE
                WHERE op.LIBELLE IS NOT NULL
                GROUP BY op.LIBELLE
                ORDER BY tonnageKg DESC
                """);
        List<Map<String, Object>> topFamilles = queryForList("""
                SELECT TOP 10
                    COALESCE(f.LIBELLE, CONCAT('Famille ', l.CODE_FAM_NSH), 'Non communique') AS famille,
                    SUM(TRY_CONVERT(decimal(20, 3), REPLACE(REPLACE(l.POIDS_BRUT, ' ', ''), ',', '.'))) AS tonnageKg,
                    COUNT_BIG(*) AS lignes
                FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_ l
                LEFT JOIN Staging_area.dbo.FAMILLE_NSH f
                    ON TRY_CONVERT(int, l.CODE_FAM_NSH) = f.CODE
                GROUP BY COALESCE(f.LIBELLE, CONCAT('Famille ', l.CODE_FAM_NSH), 'Non communique')
                ORDER BY tonnageKg DESC
                """);
        List<Map<String, Object>> byEmballage = queryForList("""
                SELECT TOP 10
                    COALESCE(e.LIBELLE, CONCAT('Emballage ', l.TYPE_MAR), 'Non communique') AS emballage,
                    SUM(TRY_CONVERT(decimal(20, 3), REPLACE(REPLACE(l.POIDS_BRUT, ' ', ''), ',', '.'))) AS tonnageKg,
                    COUNT_BIG(*) AS lignes
                FROM Staging_area.dbo.LIGNES_CONNAISSEMENT_ l
                LEFT JOIN Staging_area.dbo.EMBALLAGE e
                    ON TRY_CONVERT(int, l.TYPE_MAR) = e.CODE
                GROUP BY COALESCE(e.LIBELLE, CONCAT('Emballage ', l.TYPE_MAR), 'Non communique')
                ORDER BY tonnageKg DESC
                """);
        return Map.of("source", "live-sql", "kpis", kpis, "byOperation", byOperation, "topFamilles", topFamilles, "byEmballage", byEmballage);
    }

    public Map<String, Object> geography() {
        List<Map<String, Object>> congestion = queryForList("""
                WITH port_activity AS (
                    SELECT
                        p.ID AS portCode,
                        p.NOM_FR AS portName,
                        COUNT(e.PR_CODE) AS escales,
                        AVG(CASE WHEN DATEDIFF(HOUR, e.DATE_ENTREE, e.DATE_SORTIE) BETWEEN 0 AND 720
                                 THEN CAST(DATEDIFF(HOUR, e.DATE_ENTREE, e.DATE_SORTIE) AS float) END) AS avgStayHours,
                        AVG(CASE WHEN DATEDIFF(HOUR, e.DATE_RADE, e.DATE_ENTREE) BETWEEN 0 AND 168
                                 THEN CAST(DATEDIFF(HOUR, e.DATE_RADE, e.DATE_ENTREE) AS float) END) AS avgWaitingHours
                    FROM Staging_area.dbo.PORT_OMMP p
                    LEFT JOIN Staging_area.dbo.ESCALES_FUSION_COMPLETEe e ON e.CPORT = p.ID
                    WHERE p.ID > 0
                    GROUP BY p.ID, p.NOM_FR
                ),
                scored AS (
                    SELECT *,
                        MAX(escales) OVER () AS maxEscales,
                        MAX(COALESCE(avgWaitingHours, 0)) OVER () AS maxWaitingHours,
                        MAX(COALESCE(avgStayHours, 0)) OVER () AS maxStayHours
                    FROM port_activity
                )
                SELECT
                    portCode,
                    portName,
                    escales,
                    COALESCE(avgStayHours, 0) AS avgStayHours,
                    COALESCE(avgWaitingHours, 0) AS avgWaitingHours,
                    CAST(CASE WHEN maxEscales = 0 THEN 0
                         ELSE (
                            (0.55 * escales / NULLIF(maxEscales, 0)) +
                            (0.30 * COALESCE(avgWaitingHours, 0) / NULLIF(maxWaitingHours, 0)) +
                            (0.15 * COALESCE(avgStayHours, 0) / NULLIF(maxStayHours, 0))
                         ) * 100
                         END AS decimal(6, 2)) AS congestionRate,
                    CASE portCode WHEN 1 THEN 54 WHEN 3 THEN 49 WHEN 4 THEN 58 WHEN 5 THEN 61 WHEN 6 THEN 66 WHEN 7 THEN 55 WHEN 8 THEN 72 ELSE 58 END AS mapX,
                    CASE portCode WHEN 1 THEN 22 WHEN 3 THEN 13 WHEN 4 THEN 39 WHEN 5 THEN 57 WHEN 6 THEN 75 WHEN 7 THEN 25 WHEN 8 THEN 89 ELSE 50 END AS mapY
                FROM scored
                ORDER BY congestionRate DESC, escales DESC
                """);
        List<Map<String, Object>> topPartnerPorts = queryForList("""
                SELECT TOP 10
                    COALESCE(pe.LIBELLE, e.PORT_NUM_PROVENANCE, 'Non communique') AS portPartenaire,
                    COUNT_BIG(*) AS escales
                FROM Staging_area.dbo.ESCALES_FUSION_COMPLETEe e
                LEFT JOIN Staging_area.dbo.PORT_ETRANGER pe
                    ON TRY_CONVERT(int, e.PORT_NUM_PROVENANCE) = TRY_CONVERT(int, pe.NUM)
                GROUP BY COALESCE(pe.LIBELLE, e.PORT_NUM_PROVENANCE, 'Non communique')
                ORDER BY escales DESC
                """);
        return Map.of("source", "live-sql", "portCongestion", congestion, "topPartnerPorts", topPartnerPorts);
    }

    public Map<String, Object> reportSummary() {
        return Map.of(
                "source", "live-sql",
                "overview", overview(),
                "escales", escales(),
                "marchandises", marchandises(),
                "geography", geography());
    }

    private Map<String, Object> queryForMap(String sql) {
        if (useJdbc()) {
            return jdbcTemplate.queryForMap(sql);
        }
        List<Map<String, Object>> rows = queryForList(sql);
        return rows.isEmpty() ? Map.of() : rows.get(0);
    }

    private List<Map<String, Object>> queryForList(String sql) {
        if (useJdbc()) {
            return jdbcTemplate.queryForList(sql);
        }
        String jsonSql = "SET NOCOUNT ON; " + stripTrailingSemicolon(sql) + " FOR JSON PATH";
        String output = runSqlcmd(jsonSql).trim();
        if (output.isBlank()) {
            return List.of();
        }
        try {
            JsonNode root = objectMapper.readTree(output);
            if (!root.isArray()) {
                return List.of(objectMapper.convertValue(root, new TypeReference<Map<String, Object>>() {}));
            }
            return objectMapper.convertValue(root, LIST_OF_MAPS);
        } catch (IOException ex) {
            throw new IllegalStateException("SQL Server returned non-JSON output: " + output, ex);
        }
    }

    private boolean useJdbc() {
        return "jdbc".equalsIgnoreCase(sqlMode);
    }

    private String runSqlcmd(String sql) {
        ProcessBuilder builder = new ProcessBuilder(
                "sqlcmd",
                "-S", sqlcmdServer,
                "-E",
                "-C",
                "-y", "0",
                "-Q", sql);
        builder.redirectErrorStream(true);
        try {
            Process process = builder.start();
            boolean finished = process.waitFor(60, TimeUnit.SECONDS);
            String output = new String(process.getInputStream().readAllBytes(), Charset.defaultCharset());
            if (!finished) {
                process.destroyForcibly();
                throw new IllegalStateException("sqlcmd timed out while querying SQL Server.");
            }
            if (process.exitValue() != 0) {
                throw new IllegalStateException("sqlcmd failed: " + output);
            }
            return extractJson(output);
        } catch (IOException ex) {
            throw new IllegalStateException("Could not start sqlcmd. Make sure SQL Server command line tools are installed.", ex);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while querying SQL Server.", ex);
        }
    }

    private static String stripTrailingSemicolon(String sql) {
        String out = sql.trim();
        while (out.endsWith(";")) {
            out = out.substring(0, out.length() - 1).trim();
        }
        return out;
    }

    private static String extractJson(String output) {
        int arrayStart = output.indexOf('[');
        int objectStart = output.indexOf('{');
        int start;
        if (arrayStart == -1) {
            start = objectStart;
        } else if (objectStart == -1) {
            start = arrayStart;
        } else {
            start = Math.min(arrayStart, objectStart);
        }
        int end = Math.max(output.lastIndexOf(']'), output.lastIndexOf('}'));
        if (start == -1 || end < start) {
            return output.trim();
        }
        return output.substring(start, end + 1).replace("\r", "").replace("\n", "");
    }
}
