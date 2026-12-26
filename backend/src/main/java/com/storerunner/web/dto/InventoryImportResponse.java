package com.storerunner.web.dto;

import java.util.List;

/** {@code applied} faux : rien n'a été écrit (dryRun, ou au moins une ligne en erreur). */
public record InventoryImportResponse(
        boolean applied,
        boolean dryRun,
        ImportMode mode,
        int totalRows,
        int productsCreated,
        int variantsCreated,
        int variantsUpdated,
        int skipped,
        List<RowError> errors) {

    /** {@code row} commence à 1. {@code variantSku} est {@code null} s'il manque sur la ligne. */
    public record RowError(int row, String variantSku, String code, String message) {}
}
