package com.maritime.platform.dto;

public record MonthlyPointDto(
        double monthIndex,
        double vesselCalls,
        double cargoThroughputIndex,
        double lag1Cargo,
        Double targetNextMonthCargo
) {}
