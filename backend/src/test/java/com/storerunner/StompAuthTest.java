package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.net.URI;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;

/** Authentification STOMP au CONNECT et cloisonnement des SUBSCRIBE, sur des trames brutes. */
class StompAuthTest extends IntegrationTest {

    @LocalServerPort private int port;
    @Autowired private SimpMessagingTemplate messaging;

    private final BlockingQueue<String> frames = new LinkedBlockingQueue<>();
    private final CountDownLatch closed = new CountDownLatch(1);
    private WebSocketSession session;

    /** Le handshake HTTP reste public : seule la trame CONNECT porte le jeton. */
    private void open() throws Exception {
        session = new StandardWebSocketClient().execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession source, TextMessage message) {
                if (!message.getPayload().isBlank()) {
                    frames.add(message.getPayload());
                }
            }

            @Override
            public void afterConnectionClosed(WebSocketSession source, CloseStatus status) {
                closed.countDown();
            }
        }, new WebSocketHttpHeaders(), URI.create("ws://localhost:" + port + "/ws")).get(10, TimeUnit.SECONDS);
    }

    @AfterEach
    void close() throws Exception {
        if (session != null) {
            session.close();
        }
    }

    private void send(String frame) throws Exception {
        session.sendMessage(new TextMessage(frame + "\0"));
    }

    private void connect(String command, String authorization) throws Exception {
        open();
        send(command + "\naccept-version:1.2\nheart-beat:0,0\n"
                + (authorization == null ? "" : "Authorization:" + authorization + "\n") + "\n");
    }

    private void connectAs(StaffRole role) throws Exception {
        connect("CONNECT", "Bearer " + token(storeId, role));
        assertThat(next()).startsWith("CONNECTED");
    }

    private void subscribe(String destination) throws Exception {
        send("SUBSCRIBE\nid:s\ndestination:" + destination + "\n\n");
    }

    private String next() throws Exception {
        String frame = frames.poll(5, TimeUnit.SECONDS);
        assertThat(frame).as("trame STOMP attendue").isNotNull();
        return frame;
    }

    private void assertRejected(String code) throws Exception {
        String error = next();
        assertThat(error).startsWith("ERROR").contains("message:" + code);
        var body = mapper.readTree(error.substring(error.indexOf("\n\n") + 2, error.indexOf('\0')));
        assertThat(body).hasSize(3);
        assertThat(body.get("code").asText()).isEqualTo(code);
        assertThat(closed.await(5, TimeUnit.SECONDS)).as("connexion fermée").isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"CONNECT", "STOMP"})
    void connectWithoutTokenIsRejected(String command) throws Exception {
        connect(command, null);
        assertRejected("UNAUTHORIZED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"Bearer abc", "Basic abc", "Bearer"})
    void connectWithAnInvalidTokenIsRejected(String authorization) throws Exception {
        connect("CONNECT", authorization);
        assertRejected("UNAUTHORIZED");
    }

    @Test
    void connectOfADeactivatedMemberIsRejected() throws Exception {
        String token = token(storeId, StaffRole.RUNNER, "Parti");
        jdbc.update("UPDATE staff_members SET is_active = FALSE WHERE store_id = ? AND name = 'Parti'", storeId);
        connect("CONNECT", "Bearer " + token);
        assertRejected("UNAUTHORIZED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"tickets", "inventory"})
    void subscribingToOnesOwnStoreIsAccepted(String topic) throws Exception {
        connectAs(StaffRole.ASSOCIATE);
        String destination = "/topic/stores/" + storeId + "/" + topic;
        subscribe(destination);

        // Le simple broker n'accuse pas réception : on sonde jusqu'à recevoir.
        String received = null;
        for (int i = 0; i < 50 && received == null; i++) {
            messaging.convertAndSend(destination, Map.of("type", "SONDE"));
            received = frames.poll(100, TimeUnit.MILLISECONDS);
        }
        assertThat(received).startsWith("MESSAGE").contains("SONDE");
    }

    @ParameterizedTest
    @ValueSource(strings = {"tickets", "inventory"})
    void subscribingToAnotherStoreIsForbiddenEvenForAManager(String topic) throws Exception {
        connectAs(StaffRole.MANAGER);
        subscribe("/topic/stores/" + newStore() + "/" + topic);
        assertRejected("FORBIDDEN");
    }

    /** Le simple broker accepte les motifs Ant : un joker écouterait tous les magasins. */
    @ParameterizedTest
    @ValueSource(strings = {"/topic/stores/*/tickets", "/topic/**", "/topic/stores/{id}/tickets", "/topic/stores/{s}/**",
        "/topic/stores/{s}/autre", "/topic/stores/{s}", "/topic/stores/{s}/tickets/", "/topic/stores/0{s}/tickets",
        "/topic/autre", "/queue/x", "/user/queue/x"})
    void anyOtherDestinationIsForbidden(String destination) throws Exception {
        connectAs(StaffRole.MANAGER);
        subscribe(destination.replace("{s}", "" + storeId));
        assertRejected("FORBIDDEN");
    }

    @Test
    void subscribingBeforeConnectIsRejected() throws Exception {
        open();
        subscribe("/topic/stores/" + storeId + "/tickets");
        assertRejected("UNAUTHORIZED");
    }
}
