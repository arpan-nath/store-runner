package com.storerunner.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Clés VAPID en base64url. Une clé absente ou vide vaut {@code null} et désactive Web Push.
 * {@code allowInsecureEndpoints} ouvre l'envoi vers la machine locale : réservé aux tests.
 */
@ConfigurationProperties("app.push")
public record PushProperties(
        String vapidPublicKey, String vapidPrivateKey, String vapidSubject, boolean allowInsecureEndpoints) {

    private static final String DEFAULT_SUBJECT = "mailto:admin@storerunner.local";

    public PushProperties {
        vapidPublicKey = blankToNull(vapidPublicKey);
        vapidPrivateKey = blankToNull(vapidPrivateKey);
        vapidSubject = blankToNull(vapidSubject) == null ? DEFAULT_SUBJECT : vapidSubject.strip();
    }

    public boolean enabled() {
        return vapidPublicKey != null && vapidPrivateKey != null;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    /** La clé privée ne doit pas apparaître dans les logs. */
    @Override
    public String toString() {
        return "PushProperties[enabled=" + enabled() + "]";
    }
}
