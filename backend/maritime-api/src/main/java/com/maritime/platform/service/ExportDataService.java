package com.maritime.platform.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maritime.platform.dto.BestModelResultDto;
import com.maritime.platform.dto.ModelComparisonResponse;
import com.maritime.platform.dto.ModelMetricDto;
import com.maritime.platform.dto.MonthlyPointDto;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class ExportDataService {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final Path exportDir;

    public ExportDataService(@Value("${maritime.export-dir:../exports}") String exportDirProp) {
        Path raw = Paths.get(exportDirProp);
        this.exportDir = raw.isAbsolute() ? raw.normalize() : Paths.get(System.getProperty("user.dir")).resolve(raw).normalize();
    }

    public Path exportDirectory() {
        return exportDir;
    }

    public List<MonthlyPointDto> readMonthlySeries() throws IOException {
        Path csv = exportDir.resolve("monthly_traffic_features.csv");
        if (!Files.isRegularFile(csv)) {
            return List.of();
        }
        List<String> lines = Files.readAllLines(csv, StandardCharsets.UTF_8);
        if (lines.size() <= 1) {
            return List.of();
        }
        // Parse header to find column indices by name (robust to column reordering)
        String[] headers = lines.get(0).split(",");
        java.util.Map<String, Integer> colIdx = new java.util.HashMap<>();
        for (int c = 0; c < headers.length; c++) {
            colIdx.put(headers[c].trim(), c);
        }
        int idxMonthIndex  = colIdx.getOrDefault("month_index",              0);
        int idxCalls       = colIdx.getOrDefault("vessel_calls",             3);
        int idxCargo       = colIdx.getOrDefault("cargo_throughput_index",   9);
        int idxLag1        = colIdx.getOrDefault("lag1_cargo",              12);
        int idxTarget      = colIdx.getOrDefault("target_next_month_cargo", -1);

        List<MonthlyPointDto> out = new ArrayList<>();
        for (int i = 1; i < lines.size(); i++) {
            String[] p = lines.get(i).split(",");
            if (p.length < 4) continue;
            try {
                double monthIndex  = safeDouble(p, idxMonthIndex,  0);
                double vesselCalls = safeDouble(p, idxCalls,        0);
                double cargo       = safeDouble(p, idxCargo,        0);
                double lag1        = safeDouble(p, idxLag1,         0);
                Double target      = null;
                if (idxTarget >= 0 && idxTarget < p.length) {
                    String t = cleanCsvValue(p[idxTarget]);
                    if (!t.isEmpty() && !t.equalsIgnoreCase("nan")) {
                        target = Double.parseDouble(t);
                    }
                }
                out.add(new MonthlyPointDto(monthIndex, vesselCalls, cargo, lag1, target));
            } catch (NumberFormatException ignored) {}
        }
        return out;
    }

    private double safeDouble(String[] parts, int idx, double fallback) {
        if (idx < 0 || idx >= parts.length) return fallback;
        String v = cleanCsvValue(parts[idx]);
        if (v.isEmpty() || v.equalsIgnoreCase("nan")) return fallback;
        try { return Double.parseDouble(v); } catch (NumberFormatException e) { return fallback; }
    }

    public ModelComparisonResponse readModelComparison() throws IOException {
        Path json = exportDir.resolve("model_comparison.json");
        if (!Files.isRegularFile(json)) {
            return new ModelComparisonResponse(List.of(), "", List.of(), "model_comparison.json not found under " + exportDir);
        }
        JsonNode root = objectMapper.readTree(json.toFile());
        List<String> features = new ArrayList<>();
        if (root.has("feature_columns") && root.get("feature_columns").isArray()) {
            for (JsonNode n : root.get("feature_columns")) {
                features.add(n.asText());
            }
        }
        String target = root.path("target").asText("");
        String note = root.path("note").asText("");
        List<ModelMetricDto> metrics = new ArrayList<>();
        if (root.has("metrics") && root.get("metrics").isArray()) {
            for (JsonNode m : root.get("metrics")) {
                metrics.add(
                        new ModelMetricDto(
                                m.path("model").asText(),
                                m.path("mae").asDouble(),
                                m.path("rmse").asDouble(),
                                m.path("r2").asDouble()));
            }
        }
        return new ModelComparisonResponse(features, target, metrics, note);
    }

    public BestModelResultDto readBestModelResult() throws IOException {
        Path json = exportDir.resolve("best_model_result.json");
        if (!Files.isRegularFile(json)) {
            return new BestModelResultDto("", 0, 0, 0, 0, 0, 0, false, List.of(), "", 0, 0, 0, 0, 0,
                    "best_model_result.json not found under " + exportDir);
        }

        JsonNode root = objectMapper.readTree(json.toFile());
        List<String> features = new ArrayList<>();
        if (root.has("feature_columns") && root.get("feature_columns").isArray()) {
            for (JsonNode n : root.get("feature_columns")) {
                features.add(n.asText());
            }
        }

        return new BestModelResultDto(
                root.path("model").asText(""),
                root.path("mae").asDouble(),
                root.path("rmse").asDouble(),
                root.path("r2").asDouble(),
                root.path("cv_rmse").asDouble(),
                root.path("cv_r2").asDouble(),
                root.path("naive_rmse").asDouble(),
                root.path("beats_naive").asBoolean(false),
                features,
                root.path("target").asText(""),
                root.path("training_rows").asInt(),
                root.path("monthly_rows").asInt(),
                root.path("last_month_index").asDouble(),
                root.path("last_known_cargo").asDouble(),
                root.path("predicted_next_month_cargo").asDouble(),
                root.path("note").asText(""));
    }

    public JsonNode readVesselCallsResult() throws IOException {
        return readJsonExport("vessel_calls_result.json");
    }

    public JsonNode readEdaSummary() throws IOException {
        return readJsonExport("eda_summary.json");
    }

    public JsonNode readActualVsPredicted() throws IOException {
        return readJsonExport("actual_vs_predicted.json");
    }

    public JsonNode readFeatureImportance() throws IOException {
        return readJsonExport("feature_importance.json");
    }

    public JsonNode readOperationalKpis() throws IOException {
        return readJsonExport("operational_kpis.json");
    }

    public JsonNode readPortCongestion() throws IOException {
        return readJsonExport("port_congestion.json");
    }

    public JsonNode readCongestionPredictions() throws IOException {
        return readJsonExport("congestion_predictions.json");
    }

    private JsonNode readJsonExport(String fileName) throws IOException {
        Path json = exportDir.resolve(fileName);
        if (!Files.isRegularFile(json)) {
            return objectMapper.createObjectNode()
                    .put("error", fileName + " not found under " + exportDir);
        }
        return objectMapper.readTree(json.toFile());
    }

    private static String cleanCsvValue(String value) {
        String out = value.trim();
        if (out.length() >= 2 && out.startsWith("\"") && out.endsWith("\"")) {
            out = out.substring(1, out.length() - 1);
        }
        return out;
    }
}
