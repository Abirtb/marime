package com.maritime.platform.dto;

import java.util.List;

public record BestModelResultDto(
        String model,
        double mae,
        double rmse,
        double r2,
        double cvRmse,
        double cvR2,
        double naiveRmse,
        boolean beatsNaive,
        List<String> featureColumns,
        String target,
        int trainingRows,
        int monthlyRows,
        double lastMonthIndex,
        double lastKnownCargo,
        double predictedNextMonthCargo,
        String note
) {}
