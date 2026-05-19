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

/**
 * Queries the dw_OMMP_OP data warehouse (star schema).
 * Schema: dw.FAIT_ESCALE, dw.FAIT_TRAFIC_MARCHANDISE and associated DIM_* tables.
 */
@Service
public class SqlDashboardService {

    private static final TypeReference<List<Map<String, Object>>> LIST_OF_MAPS = new TypeReference<>() {};
    private static final String DB = "dw_OMMP_OP";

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
        out.put("source", "dw_OMMP_OP (star schema)");
        out.put("mode", sqlMode);
        return out;
    }

    public Map<String, Object> overview() {
        Map<String, Object> out = queryForMap("""
                SELECT
                    (SELECT COUNT_BIG(*) FROM dw_OMMP_OP.dw.FAIT_ESCALE)                       AS totalEscales,
                    (SELECT COUNT_BIG(DISTINCT sk_navire)
                     FROM dw_OMMP_OP.dw.FAIT_ESCALE)                                            AS trackedNavires,
                    (SELECT COUNT_BIG(*) FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE)           AS merchandiseLines,
                    (SELECT COUNT_BIG(DISTINCT sk_marchandise)
                     FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE)                               AS merchandiseTypes,
                    (SELECT SUM(poids_brut_kg)
                     FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE)                               AS grossWeightKg,
                    (SELECT COUNT(DISTINCT sk_port)
                     FROM dw_OMMP_OP.dw.DIM_PORT_OMMP
                     WHERE sk_port != 8)                                                         AS activePorts
                """);
        out.put("source", "live-sql");
        return out;
    }

    public Map<String, Object> escales() {
        Map<String, Object> kpis = queryForMap("""
                SELECT
                    COUNT_BIG(*)                                         AS totalEscales,
                    COUNT_BIG(DISTINCT sk_navire)                        AS totalNavires,
                    AVG(CAST(duree_escale_h  AS float))                  AS avgEscaleHours,
                    AVG(CAST(duree_attente_rade_h AS float))             AS avgWaitingHours,
                    100.0 * SUM(CAST(flag_cabotage_entree AS INT))
                        / NULLIF(COUNT_BIG(*), 0)                        AS cabotageRate
                FROM dw_OMMP_OP.dw.FAIT_ESCALE
                """);

        List<Map<String, Object>> byPort = queryForList("""
                SELECT p.nom_port_fr AS portName,
                       COUNT_BIG(*)  AS escales
                FROM dw_OMMP_OP.dw.FAIT_ESCALE f
                JOIN dw_OMMP_OP.dw.DIM_PORT_OMMP p ON p.sk_port = f.sk_port
                WHERE p.sk_port != 8
                GROUP BY p.nom_port_fr
                ORDER BY escales DESC
                """);

        List<Map<String, Object>> byTypeNavire = queryForList("""
                SELECT TOP 10
                    COALESCE(n.libelle_type_stat, 'Non communiqué') AS typeNavire,
                    COUNT_BIG(*) AS escales
                FROM dw_OMMP_OP.dw.FAIT_ESCALE f
                JOIN dw_OMMP_OP.dw.DIM_NAVIRE n ON n.sk_navire = f.sk_navire
                GROUP BY n.libelle_type_stat
                ORDER BY escales DESC
                """);

        List<Map<String, Object>> monthly = queryForList("""
                SELECT d.annee, d.mois, COUNT_BIG(*) AS escales
                FROM dw_OMMP_OP.dw.FAIT_ESCALE f
                JOIN dw_OMMP_OP.dw.DIM_DATE d ON d.sk_date = f.sk_date_entree
                GROUP BY d.annee, d.mois
                ORDER BY d.annee, d.mois
                """);

        // KPI 5 — Taux d'occupation estimé des postes à quai (%)
        // Formula: Σ(duree_escale_h) / (24h × nb_jours_période × nb_postes) × 100
        List<Map<String, Object>> tauxOccupation = queryForList("""
                SELECT
                    p.nom_port_fr AS portName,
                    CAST(
                        SUM(f.duree_escale_h) /
                        NULLIF(24.0 * DATEDIFF(DAY, MIN(f.dt_entree), MAX(f.dt_entree))
                               * COUNT(DISTINCT f.sk_poste_quai), 0)
                        * 100 AS decimal(6,2))                          AS tauxOccupationPct,
                    COUNT(DISTINCT f.sk_poste_quai)                     AS nbPostes
                FROM dw_OMMP_OP.dw.FAIT_ESCALE f
                JOIN dw_OMMP_OP.dw.DIM_PORT_OMMP p ON p.sk_port = f.sk_port
                WHERE p.sk_port != 8
                GROUP BY p.nom_port_fr
                ORDER BY tauxOccupationPct DESC
                """);

        // KPI 14 — Répartition hub : cabotage vs international
        Map<String, Object> hubRepartition = queryForMap("""
                SELECT
                    SUM(CASE WHEN flag_cabotage_entree=1 OR flag_cabotage_sortie=1
                             THEN 1 ELSE 0 END)                         AS hubCabotage,
                    SUM(CASE WHEN flag_cabotage_entree=0 AND flag_cabotage_sortie=0
                             THEN 1 ELSE 0 END)                         AS hubInternational,
                    COUNT(*)                                             AS totalEscales
                FROM dw_OMMP_OP.dw.FAIT_ESCALE
                """);

        Map<String, Object> result = new HashMap<>();
        result.put("source", "live-sql");
        result.put("kpis", kpis);
        result.put("byPort", byPort);
        result.put("byTypeNavire", byTypeNavire);
        result.put("monthly", monthly);
        result.put("tauxOccupation", tauxOccupation);
        result.put("hubRepartition", hubRepartition);
        return result;
    }

    public Map<String, Object> marchandises() {
        Map<String, Object> kpis = queryForMap("""
                SELECT
                    SUM(poids_brut_kg)                                   AS totalTonnageKg,
                    SUM(CAST(nombre_colis AS bigint))                    AS totalColis,
                    COUNT_BIG(*)                                         AS lignesConnaissement,
                    AVG(CAST(duree_manutention_jours AS float))          AS avgManutentionJours
                FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE
                """);

        List<Map<String, Object>> byOperation = queryForList("""
                SELECT
                    t.libelle_type_op                 AS operation,
                    SUM(f.poids_brut_kg)              AS tonnageKg,
                    COUNT_BIG(*)                      AS lignes
                FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
                JOIN dw_OMMP_OP.dw.DIM_TYPE_OPERATION t ON t.sk_type_op = f.sk_type_op
                GROUP BY t.libelle_type_op
                ORDER BY tonnageKg DESC
                """);

        List<Map<String, Object>> topFamilles = queryForList("""
                SELECT TOP 10
                    COALESCE(m.libelle_famille, 'Non communiqué') AS famille,
                    SUM(f.poids_brut_kg)                          AS tonnageKg,
                    COUNT_BIG(*)                                   AS lignes
                FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
                JOIN dw_OMMP_OP.dw.DIM_MARCHANDISE m ON m.sk_marchandise = f.sk_marchandise
                GROUP BY m.libelle_famille
                ORDER BY tonnageKg DESC
                """);

        List<Map<String, Object>> byEmballage = queryForList("""
                SELECT TOP 10
                    COALESCE(e.libelle_emballage, 'Non communiqué') AS emballage,
                    SUM(f.poids_brut_kg)                            AS tonnageKg,
                    COUNT_BIG(*)                                     AS lignes
                FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
                JOIN dw_OMMP_OP.dw.DIM_EMBALLAGE e ON e.sk_emballage = f.sk_emballage
                GROUP BY e.libelle_emballage
                ORDER BY tonnageKg DESC
                """);

        return Map.of("source", "live-sql",
                      "kpis", kpis,
                      "byOperation", byOperation,
                      "topFamilles", topFamilles,
                      "byEmballage", byEmballage);
    }

    public Map<String, Object> geography() {
        List<Map<String, Object>> congestion = queryForList("""
                WITH port_activity AS (
                    SELECT
                        p.sk_port,
                        p.nom_port_fr                                      AS portName,
                        COUNT(f.sk_fait_escale)                            AS escales,
                        AVG(CAST(f.duree_escale_h        AS float))        AS avgStayHours,
                        AVG(CAST(f.duree_attente_rade_h  AS float))        AS avgWaitingHours
                    FROM dw_OMMP_OP.dw.DIM_PORT_OMMP p
                    LEFT JOIN dw_OMMP_OP.dw.FAIT_ESCALE f ON f.sk_port = p.sk_port
                    WHERE p.sk_port != 8
                    GROUP BY p.sk_port, p.nom_port_fr
                ),
                scored AS (
                    SELECT *,
                        MAX(escales)                               OVER () AS maxEscales,
                        MAX(COALESCE(avgWaitingHours, 0))          OVER () AS maxWaitingHours,
                        MAX(COALESCE(avgStayHours, 0))             OVER () AS maxStayHours
                    FROM port_activity
                )
                SELECT
                    sk_port     AS portCode,
                    portName,
                    escales,
                    COALESCE(avgStayHours, 0)    AS avgStayHours,
                    COALESCE(avgWaitingHours, 0) AS avgWaitingHours,
                    CAST(CASE WHEN maxEscales = 0 THEN 0
                         ELSE (
                            (0.55 * escales / NULLIF(maxEscales, 0)) +
                            (0.30 * COALESCE(avgWaitingHours,0) / NULLIF(maxWaitingHours, 0)) +
                            (0.15 * COALESCE(avgStayHours,0)   / NULLIF(maxStayHours,   0))
                         ) * 100
                         END AS decimal(6,2))    AS congestionRate
                FROM scored
                ORDER BY congestionRate DESC
                """);

        // KPI 6 — Trafic par port : escales + tonnage marchandises
        List<Map<String, Object>> trafficByPort = queryForList("""
                SELECT
                    p.nom_port_fr                                        AS portName,
                    COUNT(DISTINCT f.sk_fait_escale)                     AS nbEscales,
                    COALESCE(
                        (SELECT SUM(m.poids_brut_kg)
                         FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE m
                         WHERE m.sk_port = p.sk_port), 0)                AS tonnageKg
                FROM dw_OMMP_OP.dw.DIM_PORT_OMMP p
                LEFT JOIN dw_OMMP_OP.dw.FAIT_ESCALE f ON f.sk_port = p.sk_port
                WHERE p.sk_port != 8
                GROUP BY p.nom_port_fr, p.sk_port
                ORDER BY nbEscales DESC
                """);

        // KPI 13 — Trafic par pays partenaire
        List<Map<String, Object>> trafficByPays = queryForList("""
                SELECT TOP 15
                    COALESCE(pp.libelle_pays, 'Non communiqué')  AS pays,
                    SUM(f.poids_brut_kg)                         AS tonnageKg,
                    COUNT_BIG(*)                                  AS nbOperations
                FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
                JOIN dw_OMMP_OP.dw.DIM_PORT_PARTENAIRE pp
                    ON pp.sk_port_partenaire = f.sk_port_partenaire
                WHERE pp.libelle_pays IS NOT NULL AND pp.libelle_pays != ''
                GROUP BY pp.libelle_pays
                ORDER BY tonnageKg DESC
                """);

        List<Map<String, Object>> topPartnerPorts = queryForList("""
                SELECT TOP 10
                    COALESCE(pp.libelle_port, 'Non communiqué') AS portPartenaire,
                    COALESCE(pp.libelle_pays, '')               AS pays,
                    COUNT_BIG(*)                                AS nbOp
                FROM dw_OMMP_OP.dw.FAIT_TRAFIC_MARCHANDISE f
                JOIN dw_OMMP_OP.dw.DIM_PORT_PARTENAIRE pp ON pp.sk_port_partenaire = f.sk_port_partenaire
                GROUP BY pp.libelle_port, pp.libelle_pays
                ORDER BY nbOp DESC
                """);

        Map<String, Object> result = new HashMap<>();
        result.put("source", "live-sql");
        result.put("portCongestion", congestion);
        result.put("trafficByPort", trafficByPort);
        result.put("trafficByPays", trafficByPays);
        result.put("topPartnerPorts", topPartnerPorts);
        return result;
    }

    public Map<String, Object> reportSummary() {
        return Map.of(
                "source", "live-sql",
                "overview", overview(),
                "escales", escales(),
                "marchandises", marchandises(),
                "geography", geography());
    }

    // ─── Infrastructure ────────────────────────────────────────────────────────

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
            boolean finished = process.waitFor(90, TimeUnit.SECONDS);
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
        int arrayStart  = output.indexOf('[');
        int objectStart = output.indexOf('{');
        int start;
        if (arrayStart == -1)       start = objectStart;
        else if (objectStart == -1) start = arrayStart;
        else                        start = Math.min(arrayStart, objectStart);
        int end = Math.max(output.lastIndexOf(']'), output.lastIndexOf('}'));
        if (start == -1 || end < start) return output.trim();
        return output.substring(start, end + 1).replace("\r", "").replace("\n", "");
    }
}
