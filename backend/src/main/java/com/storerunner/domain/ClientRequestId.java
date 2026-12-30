package com.storerunner.domain;

import java.util.UUID;

/**
 * Clé d'idempotence générée par le téléphone. Une String validée, pas un UUID : Jackson et
 * {@link UUID#fromString} acceptent d'autres écritures (base64, « 1-1-1-1-1 »).
 */
public final class ClientRequestId {

    public static final String PATTERN = "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
    public static final String INVALID_MESSAGE = "UUID attendu (8-4-4-4-12)";

    private ClientRequestId() {}

    public static boolean isValid(String value) {
        return value.matches(PATTERN);
    }

    /** Forme en minuscules, telle que stockée et comparée. {@code value} doit être valide. */
    public static String normalize(String value) {
        return UUID.fromString(value).toString();
    }
}
