package com.storerunner.realtime;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.TokenAuthenticator;
import com.storerunner.error.ApiException;
import org.springframework.http.HttpHeaders;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.stereotype.Component;

/**
 * Trames client (§5.1) : JWT exigé au CONNECT, SUBSCRIBE limité aux deux topics du magasin du membre.
 * Une exception produit une trame ERROR et ferme la connexion.
 */
@Component
public class StompAuthInterceptor implements ChannelInterceptor {

    private final TokenAuthenticator authenticator;

    public StompAuthInterceptor(TokenAuthenticator authenticator) {
        this.authenticator = authenticator;
    }

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (accessor == null || accessor.getMessageType() == null) {
            return message;
        }
        return switch (accessor.getMessageType()) {
            case CONNECT -> {
                // Spring associe ce Principal à toutes les trames suivantes de la session.
                accessor.setUser(authenticator.authenticate(
                        accessor.getFirstNativeHeader(HttpHeaders.AUTHORIZATION)));
                yield message;
            }
            case SUBSCRIBE -> {
                requireOwnTopic(accessor);
                yield message;
            }
            // Aucun message client n'est prévu en v1 ; un SEND vers /topic serait sinon rediffusé à tous.
            case MESSAGE -> null;
            default -> message;
        };
    }

    /** Égalité stricte : le simple broker interpréterait un motif comme {@code /topic/stores/*}{@code /tickets}. */
    private static void requireOwnTopic(StompHeaderAccessor accessor) {
        if (!(accessor.getUser() instanceof AuthenticatedStaff staff)) {
            throw ApiException.unauthorized();
        }
        String destination = accessor.getDestination();
        String own = "/topic/stores/" + staff.storeId();
        if (!(own + "/tickets").equals(destination) && !(own + "/inventory").equals(destination)) {
            throw ApiException.forbidden("Abonnement non autorisé pour ce magasin.");
        }
    }
}
