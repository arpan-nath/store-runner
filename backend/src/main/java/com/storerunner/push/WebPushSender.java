package com.storerunner.push;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.storerunner.config.PushProperties;
import com.storerunner.domain.PushSubscription;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpResponse.BodyHandlers;
import java.security.GeneralSecurityException;
import java.security.Security;
import java.time.Duration;
import nl.martijndwars.webpush.AbstractPushService;
import nl.martijndwars.webpush.Encoding;
import nl.martijndwars.webpush.HttpRequest;
import nl.martijndwars.webpush.Notification;
import nl.martijndwars.webpush.Urgency;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.jose4j.lang.JoseException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Web Push signé VAPID. La bibliothèque chiffre et signe ; l'envoi utilise le client HTTP du JDK, car
 * son {@code PushService} ouvre un client par message et attend la réponse sans délai maximal.
 * L'endpoint est une URL secrète : seul l'identifiant de l'abonnement est loggé.
 */
@Component
public class WebPushSender implements PushSender {

    private static final Logger log = LoggerFactory.getLogger(WebPushSender.class);

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(10);
    /** Au-delà, une demande de ticket n'intéresse plus personne (28 jours par défaut dans la bibliothèque). */
    private static final int TTL_SECONDS = (int) Duration.ofHours(1).toSeconds();

    private final ObjectMapper mapper;
    private final PushEndpointValidator endpoints;
    /** {@code null} : Web Push non configuré, ou clés inutilisables. */
    private final RequestFactory requests;
    private final HttpClient http;

    public WebPushSender(PushProperties properties, ObjectMapper mapper, PushEndpointValidator endpoints) {
        this.mapper = mapper;
        this.endpoints = endpoints;
        this.requests = requestFactory(properties);
        this.http = requests == null ? null : HttpClient.newBuilder().connectTimeout(CONNECT_TIMEOUT).build();
    }

    private static RequestFactory requestFactory(PushProperties properties) {
        if (!properties.enabled()) {
            log.info("Web Push désactivé : clés VAPID absentes.");
            return null;
        }
        if (Security.getProvider(BouncyCastleProvider.PROVIDER_NAME) == null) {
            Security.addProvider(new BouncyCastleProvider());
        }
        try {
            return new RequestFactory(properties);
        } catch (GeneralSecurityException | RuntimeException e) {
            log.error("Clés VAPID invalides : aucune notification Web Push ne sera envoyée.", e);
            return null;
        }
    }

    @Override
    public PushSendResult send(PushSubscription subscription, PushNotificationPayload payload) {
        if (requests == null) {
            return PushSendResult.SKIPPED;
        }
        if (!endpoints.isAllowed(subscription.getEndpoint())) {
            log.warn("Endpoint non autorisé pour l'abonnement {} : aucun envoi", subscription.getId());
            return PushSendResult.FAILED;
        }
        try {
            int status = http.send(request(subscription, payload), BodyHandlers.discarding()).statusCode();
            if (status == 404 || status == 410) {
                return PushSendResult.GONE;
            }
            if (status / 100 == 2) {
                return PushSendResult.SENT;
            }
            log.warn("Notification refusée pour l'abonnement {} : HTTP {}", subscription.getId(), status);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.warn("Envoi interrompu pour l'abonnement {}", subscription.getId());
        } catch (IOException | GeneralSecurityException | JoseException | RuntimeException e) {
            log.warn("Échec d'envoi pour l'abonnement {}", subscription.getId(), e);
        }
        return PushSendResult.FAILED;
    }

    private java.net.http.HttpRequest request(PushSubscription subscription, PushNotificationPayload payload)
            throws IOException, GeneralSecurityException, JoseException {
        HttpRequest signed = requests.create(Notification.builder()
                .endpoint(subscription.getEndpoint())
                .userPublicKey(subscription.getP256dh())
                .userAuth(subscription.getAuth())
                .payload(mapper.writeValueAsBytes(payload))
                .ttl(TTL_SECONDS)
                .urgency(Urgency.HIGH)
                .build());
        java.net.http.HttpRequest.Builder request = java.net.http.HttpRequest.newBuilder(URI.create(signed.getUrl()))
                .timeout(REQUEST_TIMEOUT)
                .POST(java.net.http.HttpRequest.BodyPublishers.ofByteArray(signed.getBody()));
        signed.getHeaders().forEach(request::header);
        return request.build();
    }

    /** Donne accès à la préparation des requêtes, réservée aux sous-classes par la bibliothèque. */
    private static final class RequestFactory extends AbstractPushService<RequestFactory> {

        RequestFactory(PushProperties properties) throws GeneralSecurityException {
            super(properties.vapidPublicKey(), properties.vapidPrivateKey(), properties.vapidSubject());
        }

        HttpRequest create(Notification notification) throws IOException, GeneralSecurityException, JoseException {
            return prepareRequest(notification, Encoding.AES128GCM);
        }
    }
}
