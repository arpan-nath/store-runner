package com.storerunner.push;

import com.storerunner.config.PushProperties;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Garde-fou SSRF : l'endpoint est fourni par le client et le serveur y envoie des requêtes. Seuls les
 * services Web Push des navigateurs sont acceptés, en HTTPS sur le port standard.
 */
@Component
public class PushEndpointValidator {

    private static final int HTTPS_PORT = 443;
    private static final String FCM_HOST = "fcm.googleapis.com";
    /** Le point initial impose un sous-domaine et écarte les hôtes du type {@code evilpush.apple.com}. */
    private static final List<String> HOST_SUFFIXES =
            List.of(".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com");
    private static final Set<String> LOCAL_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");

    private final boolean allowInsecureEndpoints;

    public PushEndpointValidator(PushProperties properties) {
        this.allowInsecureEndpoints = properties.allowInsecureEndpoints();
    }

    /** Attend la valeur telle que persistée, sans espaces de bord. */
    public boolean isAllowed(String endpoint) {
        if (endpoint == null) {
            return false;
        }
        URI uri;
        try {
            uri = new URI(endpoint);
        } catch (URISyntaxException e) {
            return false;
        }
        // getHost() est null si l'autorité n'est pas un hôte bien formé (ex. IP en notation décimale ou hexadécimale).
        if (uri.getScheme() == null || uri.getHost() == null || uri.getRawUserInfo() != null) {
            return false;
        }
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (allowInsecureEndpoints && LOCAL_HOSTS.contains(host)) {
            return scheme.equals("http") || scheme.equals("https");
        }
        return scheme.equals("https")
                && (uri.getPort() == -1 || uri.getPort() == HTTPS_PORT)
                && !isInternal(host)
                && isPushService(host);
    }

    /** Déjà exclus par la liste d'hôtes ; le refus explicite reste valable si elle est un jour élargie. */
    private static boolean isInternal(String host) {
        boolean ipLiteral = host.startsWith("[") || host.matches("[0-9.]+");
        return ipLiteral || host.endsWith(".") || host.equals("localhost") || host.endsWith(".localhost")
                || host.endsWith(".internal") || host.endsWith(".local");
    }

    private static boolean isPushService(String host) {
        return host.equals(FCM_HOST) || HOST_SUFFIXES.stream().anyMatch(host::endsWith);
    }
}
