package com.storerunner.web.dto;

import java.time.LocalDate;
import java.util.List;

/** {@code avgResponseSeconds} null : aucun ticket du jour n'est résolu. */
public record StoreStatsResponse(
        long storeId,
        LocalDate date,
        long totalTickets,
        long activeTickets,
        long foundCount,
        long completedCount,
        long outOfStockCount,
        long alternativeProposedCount,
        long alternativeAcceptedCount,
        long cancelledCount,
        Double avgResponseSeconds,
        double outOfStockRate,
        List<OutOfStockVariant> topOutOfStockVariants) {

    public record OutOfStockVariant(
            long variantId, String productName, String size, String color, String variantSku, long count) {}
}
