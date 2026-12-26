package com.storerunner;

import static com.storerunner.domain.TicketStatus.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.lang.reflect.Type;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.client.WebSocketClient;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.messaging.WebSocketStompClient;
import org.springframework.web.socket.sockjs.client.SockJsClient;
import org.springframework.web.socket.sockjs.client.WebSocketTransport;

/** Publication post-commit et transport STOMP réel (§5). */
class StompEventsTest extends IntegrationTest {

    @LocalServerPort private int port;
    @Autowired private SimpMessagingTemplate messaging;

    private final ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();

    @BeforeEach
    void startScheduler() {
        scheduler.initialize();
    }

    @AfterEach
    void stopScheduler() {
        scheduler.shutdown();
    }

    // --- post-commit ---

    @Test
    void nothingIsPublishedBeforeCommit() {
        long ticket = ticketIn(PENDING);

        tx.executeWithoutResult(status -> {
            assertThat(call(() -> action(ticket, "out-of-stock", runner("Alex"))).status()).isEqualTo(200);
            assertThat(call(() -> createTicket(storeId, alternative)).status()).isEqualTo(201);
            assertThat(events.forStore(storeId)).isEmpty();
        });

        assertThat(events.typesForStore(storeId))
                .containsExactly("TICKET_UPDATED", "INVENTORY_UPDATED", "TICKET_CREATED");
    }

    @Test
    void nothingIsPublishedOnRollback() {
        long ticket = ticketIn(PENDING);

        tx.executeWithoutResult(status -> {
            assertThat(call(() -> action(ticket, "out-of-stock", runner("Alex"))).status()).isEqualTo(200);
            assertThat(call(() -> createTicket(storeId, alternative)).status()).isEqualTo(201);
            status.setRollbackOnly();
        });

        assertThat(statusOf(ticket)).isEqualTo("PENDING");
        assertThat(stockOf(requested)).isEqualTo(2);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    private static <T> T call(Callable<T> callable) {
        try {
            return callable.call();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    // --- transport ---

    private static final class Session extends StompSessionHandlerAdapter {
        final CompletableFuture<StompHeaders> connected = new CompletableFuture<>();
        final BlockingQueue<byte[]> frames = new LinkedBlockingQueue<>();

        @Override
        public void afterConnected(StompSession session, StompHeaders headers) {
            connected.complete(headers);
        }

        @Override
        public Type getPayloadType(StompHeaders headers) {
            return byte[].class;
        }

        @Override
        public void handleFrame(StompHeaders headers, Object payload) {
            if (payload != null) {
                frames.add((byte[]) payload);
            }
        }
    }

    private StompSession connect(boolean sockJs, String origin, Session handler) throws Exception {
        WebSocketClient transport = new StandardWebSocketClient();
        if (sockJs) {
            transport = new SockJsClient(List.of(new WebSocketTransport(transport)));
        }
        WebSocketStompClient client = new WebSocketStompClient(transport);
        client.setTaskScheduler(scheduler);
        client.setDefaultHeartbeat(new long[] {10000, 10000});
        WebSocketHttpHeaders handshake = new WebSocketHttpHeaders();
        handshake.setOrigin(origin);
        String url = (sockJs ? "http" : "ws") + "://localhost:" + port + "/ws";
        StompHeaders connect = new StompHeaders();
        connect.set("Authorization", "Bearer " + token(storeId, StaffRole.RUNNER));
        return client.connectAsync(url, handshake, connect, handler).get(10, TimeUnit.SECONDS);
    }

    @ParameterizedTest(name = "sockJs={0}")
    @ValueSource(booleans = {false, true})
    void clientReceivesEventsInOrderWithNegotiatedHeartbeat(boolean sockJs) throws Exception {
        Session handler = new Session();
        StompSession session = connect(sockJs, "http://localhost:3000", handler);
        assertThat(handler.connected.get(5, TimeUnit.SECONDS).getHeartbeat()).containsExactly(10000, 10000);
        session.subscribe("/topic/stores/" + storeId + "/tickets", handler);
        session.subscribe("/topic/stores/" + storeId + "/inventory", handler);
        awaitSubscribed(handler);

        long ticket = createTicket(storeId, requested).body().get("id").asLong();
        action(ticket, "out-of-stock", runner("Alex"));

        JsonNode created = next(handler);
        assertThat(created.get("type").asText()).isEqualTo("TICKET_CREATED");
        assertThat(created.get("storeId").asLong()).isEqualTo(storeId);
        assertThat(created.get("occurredAt").asText()).matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z");
        assertThat(created.at("/payload/requestedVariant/isAvailable").asBoolean()).isTrue();
        assertThat(created.at("/payload/requestedVariant/product/brand").asText()).isEqualTo("Nike");
        assertThat(next(handler).get("type").asText()).isEqualTo("TICKET_UPDATED");
        JsonNode inventory = next(handler);
        assertThat(inventory.get("type").asText()).isEqualTo("INVENTORY_UPDATED");
        assertThat(inventory.at("/payload/id").asLong()).isEqualTo(requested);
        session.disconnect();
    }

    @Test
    void clientsCannotPublishOnTopics() throws Exception {
        Session handler = new Session();
        StompSession session = connect(false, "http://localhost:3000", handler);
        session.subscribe("/topic/stores/" + storeId + "/tickets", handler);
        session.subscribe("/topic/stores/" + storeId + "/inventory", handler);
        awaitSubscribed(handler);

        session.send("/topic/stores/" + storeId + "/tickets", "{\"type\":\"FAUX\"}".getBytes());

        assertThat(handler.frames.poll(500, TimeUnit.MILLISECONDS)).isNull();
        session.disconnect();
    }

    @Test
    void unknownOriginIsRejected() {
        assertThatThrownBy(() -> connect(false, "http://evil.example", new Session()))
                .hasStackTraceContaining("403");
    }

    /** Le simple broker n'accuse pas réception des SUBSCRIBE : on sonde jusqu'à recevoir sur les deux topics. */
    private void awaitSubscribed(Session handler) throws Exception {
        for (String topic : List.of("tickets", "inventory")) {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            byte[] probe = null;
            while (probe == null && System.nanoTime() < deadline) {
                messaging.convertAndSend("/topic/stores/" + storeId + "/" + topic, Map.of("type", "SONDE"));
                probe = handler.frames.poll(100, TimeUnit.MILLISECONDS);
            }
            assertThat(probe).as("abonnement à %s", topic).isNotNull();
        }
        while (handler.frames.poll(200, TimeUnit.MILLISECONDS) != null) {
            // vide les sondes restantes
        }
    }

    private JsonNode next(Session handler) throws Exception {
        byte[] frame = handler.frames.poll(5, TimeUnit.SECONDS);
        assertThat(frame).as("trame STOMP attendue").isNotNull();
        return mapper.readTree(frame);
    }
}
