package com.storerunner.error;

/** Erreur métier traduite telle quelle en réponse HTTP. Non vérifiée : elle annule la transaction. */
public class ApiException extends RuntimeException {

    private final ErrorCode code;

    public ApiException(ErrorCode code, String message) {
        super(message);
        this.code = code;
    }

    public ErrorCode code() {
        return code;
    }

    public static ApiException validation(String message) {
        return new ApiException(ErrorCode.VALIDATION_ERROR, message);
    }

    public static ApiException unauthorized() {
        return new ApiException(ErrorCode.UNAUTHORIZED, "Authentification requise : jeton absent, invalide ou expiré.");
    }

    public static ApiException forbidden(String message) {
        return new ApiException(ErrorCode.FORBIDDEN, message);
    }

    public static ApiException storeNotFound(long id) {
        return new ApiException(ErrorCode.STORE_NOT_FOUND, "Magasin " + id + " introuvable.");
    }

    public static ApiException productNotFound(long id) {
        return new ApiException(ErrorCode.PRODUCT_NOT_FOUND, "Produit " + id + " introuvable.");
    }

    public static ApiException productCodeNotFound(String code) {
        return new ApiException(ErrorCode.PRODUCT_NOT_FOUND, "Aucun produit pour le code " + code + ".");
    }

    public static ApiException variantNotFound(long id) {
        return new ApiException(ErrorCode.VARIANT_NOT_FOUND, "Variante " + id + " introuvable.");
    }

    public static ApiException ticketNotFound(long id) {
        return new ApiException(ErrorCode.TICKET_NOT_FOUND, "Ticket " + id + " introuvable.");
    }

    public static ApiException staffNotFound(long id) {
        return new ApiException(ErrorCode.STAFF_NOT_FOUND, "Membre " + id + " introuvable.");
    }

    public static ApiException ticketConflict(String message) {
        return new ApiException(ErrorCode.TICKET_CONFLICT, message);
    }

    public static ApiException outOfStock(long variantId) {
        return new ApiException(ErrorCode.VARIANT_OUT_OF_STOCK, "La variante " + variantId + " n'est pas en stock.");
    }
}
