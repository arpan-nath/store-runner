package com.storerunner.support;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessageHandler;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessageType;
import org.springframework.messaging.simp.broker.SimpleBrokerMessageHandler;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.support.ExecutorChannelInterceptor;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketTransportRegistration;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.handler.WebSocketSessionDecorator;

/** Points de synchronisation côté serveur pour les tests STOMP. Inerte pour les tests qui ne s'en servent pas. */
@TestComponent
public class StompProbe implements WebSocketMessageBrokerConfigurer {

    /** En-tête de handshake : l'envoi de CONNECTED ne se termine qu'une fois le SUBSCRIBE suivant traité. */
    public static final String HOLD_CONNECTED = "X-Test-Hold-Connected";

    private final Map<String, CompletableFuture<Void>> subscriptions = new ConcurrentHashMap<>();

    /** À appeler avant le SUBSCRIBE. Terminé quand le broker a enregistré la souscription. */
    public CompletableFuture<Void> subscriptionTo(String destination) {
        return subscriptions.computeIfAbsent(destination, d -> new CompletableFuture<>());
    }

    /**
     * SessionSubscribeEvent ne suffit pas : il est publié dès la remise au pool d'exécution, donc
     * potentiellement avant l'enregistrement. On attend le retour du broker lui-même.
     */
    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new ExecutorChannelInterceptor() {
            @Override
            public void afterMessageHandled(
                    Message<?> message, MessageChannel channel, MessageHandler handler, Exception ex) {
                if (!(handler instanceof SimpleBrokerMessageHandler)
                        || SimpMessageHeaderAccessor.getMessageType(message.getHeaders()) != SimpMessageType.SUBSCRIBE) {
                    return;
                }
                var waiting = subscriptions.remove(SimpMessageHeaderAccessor.getDestination(message.getHeaders()));
                if (waiting != null && ex == null) {
                    waiting.complete(null);
                } else if (waiting != null) {
                    waiting.completeExceptionally(ex);
                }
            }
        });
    }

    @Override
    public void configureWebSocketTransport(WebSocketTransportRegistration registration) {
        registration.addDecoratorFactory(HoldingHandler::new);
    }

    private static final class HoldingHandler extends WebSocketHandlerDecorator {

        HoldingHandler(WebSocketHandler delegate) {
            super(delegate);
        }

        @Override
        public void afterConnectionEstablished(WebSocketSession session) throws Exception {
            if (session.getHandshakeHeaders().containsKey(HOLD_CONNECTED)) {
                CountDownLatch subscribeHandled = new CountDownLatch(1);
                session.getAttributes().put(HOLD_CONNECTED, subscribeHandled);
                session = new HoldingSession(session, subscribeHandled);
            }
            super.afterConnectionEstablished(session);
        }

        @Override
        public void handleMessage(WebSocketSession session, WebSocketMessage<?> message) throws Exception {
            try {
                super.handleMessage(session, message);
            } finally {
                if (session.getAttributes().get(HOLD_CONNECTED) instanceof CountDownLatch subscribeHandled
                        && isFrame(message, "SUBSCRIBE")) {
                    subscribeHandled.countDown();
                }
            }
        }
    }

    /** Le client a reçu CONNECTED, mais le thread d'envoi du serveur tient encore le verrou d'envoi de Spring. */
    private static final class HoldingSession extends WebSocketSessionDecorator {

        private final CountDownLatch subscribeHandled;

        HoldingSession(WebSocketSession delegate, CountDownLatch subscribeHandled) {
            super(delegate);
            this.subscribeHandled = subscribeHandled;
        }

        @Override
        public void sendMessage(WebSocketMessage<?> message) throws IOException {
            super.sendMessage(message);
            if (isFrame(message, "CONNECTED")) {
                try {
                    if (!subscribeHandled.await(5, TimeUnit.SECONDS)) {
                        throw new IOException("SUBSCRIBE attendu pendant l'envoi de CONNECTED");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        }
    }

    private static boolean isFrame(WebSocketMessage<?> message, String command) {
        return message.getPayload() instanceof String text && text.startsWith(command + "\n");
    }
}
