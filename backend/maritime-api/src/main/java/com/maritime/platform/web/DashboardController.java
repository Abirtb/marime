package com.maritime.platform.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.maritime.platform.dto.BestModelResultDto;
import com.maritime.platform.dto.ModelComparisonResponse;
import com.maritime.platform.dto.MonthlyPointDto;
import com.maritime.platform.service.ExportDataService;
import com.maritime.platform.service.SqlDashboardService;
import java.io.IOException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class DashboardController {

    private final ExportDataService exportDataService;
    private final SqlDashboardService sqlDashboardService;

    public DashboardController(ExportDataService exportDataService, SqlDashboardService sqlDashboardService) {
        this.exportDataService = exportDataService;
        this.sqlDashboardService = sqlDashboardService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> body = new HashMap<>();
        body.put("status", "UP");
        body.put("exportDir", exportDataService.exportDirectory().toString());
        body.put("sql", sqlDashboardService.health());
        return body;
    }

    @GetMapping("/timeseries/monthly")
    public ResponseEntity<List<MonthlyPointDto>> monthly() throws IOException {
        List<MonthlyPointDto> rows = exportDataService.readMonthlySeries();
        rows.sort(Comparator.comparingDouble(MonthlyPointDto::monthIndex));
        return ResponseEntity.ok(rows);
    }

    @GetMapping("/ml/comparison")
    public ResponseEntity<ModelComparisonResponse> comparison() throws IOException {
        return ResponseEntity.ok(exportDataService.readModelComparison());
    }

    @GetMapping("/ml/best")
    public ResponseEntity<BestModelResultDto> bestModel() throws IOException {
        return ResponseEntity.ok(exportDataService.readBestModelResult());
    }

    @GetMapping("/kpis/summary")
    public Map<String, Object> summary() throws IOException {
        List<MonthlyPointDto> rows = exportDataService.readMonthlySeries();
        BestModelResultDto best = exportDataService.readBestModelResult();
        Map<String, Object> out = new HashMap<>();
        out.put("monthlyRows", rows.size());
        out.put("bestModelByRmse", best.model());
        out.put("bestRmse", best.rmse());
        out.put("bestCvRmse", best.cvRmse());
        out.put("bestCvR2", best.cvR2());
        out.put("beatsNaive", best.beatsNaive());
        out.put("naiveRmse", best.naiveRmse());
        out.put("predictedNextMonthCargo", best.predictedNextMonthCargo());
        out.put("trainingRows", best.trainingRows());
        return out;
    }

    @GetMapping("/ml/vessel-calls")
    public ResponseEntity<JsonNode> vesselCallsResult() throws IOException {
        return ResponseEntity.ok(exportDataService.readVesselCallsResult());
    }

    @GetMapping("/ml/eda")
    public ResponseEntity<JsonNode> edaSummary() throws IOException {
        return ResponseEntity.ok(exportDataService.readEdaSummary());
    }

    @GetMapping("/ml/actual-vs-predicted")
    public ResponseEntity<JsonNode> actualVsPredicted() throws IOException {
        return ResponseEntity.ok(exportDataService.readActualVsPredicted());
    }

    @GetMapping("/ml/feature-importance")
    public ResponseEntity<JsonNode> featureImportance() throws IOException {
        return ResponseEntity.ok(exportDataService.readFeatureImportance());
    }

    @GetMapping("/kpis/operations")
    public ResponseEntity<JsonNode> operationalKpis() throws IOException {
        return ResponseEntity.ok(exportDataService.readOperationalKpis());
    }

    @GetMapping("/ports/congestion")
    public ResponseEntity<JsonNode> portCongestion() throws IOException {
        return ResponseEntity.ok(exportDataService.readPortCongestion());
    }

    @GetMapping("/dashboard/overview")
    public Map<String, Object> sqlOverview() {
        return sqlDashboardService.overview();
    }

    @GetMapping("/dashboard/escales")
    public Map<String, Object> sqlEscales() {
        return sqlDashboardService.escales();
    }

    @GetMapping("/dashboard/marchandises")
    public Map<String, Object> sqlMarchandises() {
        return sqlDashboardService.marchandises();
    }

    @GetMapping("/dashboard/geography")
    public Map<String, Object> sqlGeography() {
        return sqlDashboardService.geography();
    }

    @GetMapping("/reports/summary")
    public Map<String, Object> sqlReportSummary() {
        return sqlDashboardService.reportSummary();
    }

    @GetMapping("/ml/congestion")
    public ResponseEntity<JsonNode> congestionPredictions() throws IOException {
        return ResponseEntity.ok(exportDataService.readCongestionPredictions());
    }
}
