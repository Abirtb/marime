package com.maritime.platform.dto;

import java.util.List;

public record ModelComparisonResponse(
        List<String> featureColumns,
        String target,
        List<ModelMetricDto> metrics,
        String note
) {}
