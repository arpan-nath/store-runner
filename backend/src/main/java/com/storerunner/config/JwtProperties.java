package com.storerunner.config;

import java.nio.charset.StandardCharsets;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** Signature HS256 des jetons. Un secret absent ou vide est remplacé par celui de développement. */
@ConfigurationProperties("app.jwt")
public record JwtProperties(String secret, @DefaultValue("12") int expirationHours) {

    /** Public : quiconque lit ce dépôt peut signer un jeton accepté par une instance qui l'utilise. */
    public static final String DEV_SECRET = "store-runner-dev-secret-ne-pas-utiliser-en-production";

    private static final int MIN_SECRET_BYTES = 32;

    public JwtProperties {
        secret = secret == null || secret.isBlank() ? DEV_SECRET : secret.strip();
        if (secret.getBytes(StandardCharsets.UTF_8).length < MIN_SECRET_BYTES) {
            throw new IllegalArgumentException("JWT_SECRET doit faire au moins " + MIN_SECRET_BYTES + " octets.");
        }
        if (expirationHours < 1) {
            throw new IllegalArgumentException("JWT_EXPIRATION_HOURS doit être supérieur ou égal à 1.");
        }
    }

    public boolean usesDevSecret() {
        return DEV_SECRET.equals(secret);
    }

    /** Le secret ne doit pas apparaître dans les logs. */
    @Override
    public String toString() {
        return "JwtProperties[expirationHours=" + expirationHours + "]";
    }
}
