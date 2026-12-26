package com.storerunner.web.dto;

public enum ImportMode {
    /** Met à jour les variantes connues, crée les autres (et leur produit au besoin). */
    UPSERT,
    /** Met à jour les variantes connues, ignore les autres. */
    STOCK_ONLY
}
