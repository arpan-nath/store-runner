package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import com.storerunner.support.StompProbe;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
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
import org.springframework.web.socket.client.WebSocketClient;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.socket.sockjs.client.SockJsClient;
import org.springframework.web.socket.sockjs.client.WebSocketTransport;

/** Authentification STOMP au CONNECT et cloisonnement des SUBSCRIBE, sur des trames brutes. */
class StompAuthTest extends IntegrationTest {

    @LocalServerPort private int port;
    @Autowired private SimpMessagingTemplate messaging;
    @Autowired private StompProbe probe;

    /** Trames, erreurs de transport et fermeture dans l'ordre d'arrivée : une fermeture inattendue échoue aussitôt. */
    private final BlockingQueue<String> received = new LinkedBlockingQueue<>();
    private WebSocketSession session;

    private void open() throws Exception {
        open(false, new WebSocketHttpHeaders());
    }

    /** Le handshake HTTP reste public : seule la trame CONNECT porte le jeton. */
    private void open(boolean sockJs, WebSocketHttpHeaders handshake) throws Exception {
        WebSocketClient client = new StandardWebSocketClient();
        if (sockJs) {
            client = new SockJsClient(List.of(new WebSocketTransport(client)));
        }
        session = client.execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession source, TextMessage message) {
                if (!message.getPayload().isBlank()) {
                    received.add(message.getPayload());
                }
            }

            @Override
            public void handleTransportError(WebSocketSession source, Throwable error) {
                received.add("(erreur de transport) " + error);
            }

            @Override
            public void afterConnectionClosed(WebSocketSession source, CloseStatus status) {
                received.add("(fermeture) " + status.getCode());
            }
        }, handshake, URI.create((sockJs ? "http" : "ws") + "://localhost:" + port + "/ws")).get(10, TimeUnit.SECONDS);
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
        sendConnect(command, authorization);
    }

    private void sendConnect(String command, String authorization) throws Exception {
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
        String event = received.poll(5, TimeUnit.SECONDS);
        assertThat(event).as("trame STOMP ou fermeture attendue").isNotNull();
        return event;
    }

    private void assertRejected(String code) throws Exception {
        String error = next();
        assertThat(error).startsWith("ERROR").contains("message:" + code);
        var body = mapper.readTree(error.substring(error.indexOf("\n\n") + 2, error.indexOf('\0')));
        assertThat(body).hasSize(3);
        assertThat(body.get("code").asText()).isEqualTo(code);
        assertThat(next()).isEqualTo("(fermeture) 1002");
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
        var registered = probe.subscriptionTo(destination);
        subscribe(destination);
        registered.get(5, TimeUnit.SECONDS);

        messaging.convertAndSend(destination, Map.of("type", "SONDE"));
        assertThat(next()).startsWith("MESSAGE").contains("SONDE");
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

    /** Le refus arrive pendant que le serveur termine l'envoi de CONNECTED : ERROR ne doit pas être perdue. */
    @ParameterizedTest(name = "sockJs={0}")
    @ValueSource(booleans = {false, true})
    void forbiddenSubscribeDuringTheConnectedSendStillGetsItsError(boolean sockJs) throws Exception {
        WebSocketHttpHeaders handshake = new WebSocketHttpHeaders();
        handshake.set(StompProbe.HOLD_CONNECTED, "true");
        open(sockJs, handshake);
        sendConnect("CONNECT", "Bearer " + token(storeId, StaffRole.MANAGER));
        assertThat(next()).startsWith("CONNECTED");
        subscribe("/topic/autre");
        assertRejected("FORBIDDEN");
    }

    @Test
    void subscribingBeforeConnectIsRejected() throws Exception {
        open();
        subscribe("/topic/stores/" + storeId + "/tickets");
        assertRejected("UNAUTHORIZED");
    }
}
