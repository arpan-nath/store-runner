package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Réessai sans doublon de POST /tickets grâce à clientRequestId (§4.6). Push : WebPushTest. */
class IdempotentTicketCreateTest extends IntegrationTest {

    private static final int PARALLEL = 100;

    private final ExecutorService pool = Executors.newFixedThreadPool(PARALLEL);
    private final String key = UUID.randomUUID().toString();

    @AfterEach
    void stopPool() {
        pool.shutdownNow();
    }

    // --- outils ---

    private static String quoted(String value) {
        return value == null ? "null" : "\"" + value + "\"";
    }

    private static String body(long store, long variant, String associate, String zone, String keyJson) {
        return """
                {"storeId":%d,"requestedVariantId":%d,"associateName":%s,"zoneLabel":"%s","clientRequestId":%s}"""
                .formatted(store, variant, quoted(associate), zone, keyJson);
    }

    private Reply send(long variant, String associate, String zone, String requestId) throws Exception {
        return postJson("/tickets", body(storeId, variant, associate, zone, quoted(requestId)));
    }

    private Reply send() throws Exception {
        return send(requested, "Camille", "Femme", key);
    }

    private static long idOf(Reply reply) {
        return reply.body().get("id").asLong();
    }

    private void assertReplayOf(Reply first, Reply replay) {
        assertThat(replay.status()).isEqualTo(200);
        assertThat(replay.body()).isEqualTo(first.body());
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
    }

    private List<Reply> race(List<Callable<Reply>> calls) throws Exception {
        CyclicBarrier start = new CyclicBarrier(calls.size());
        List<Future<Reply>> futures = calls.stream()
                .map(call -> pool.submit(() -> {
                    start.await(10, TimeUnit.SECONDS);
                    return call.call();
                }))
                .toList();
        List<Reply> replies = new ArrayList<>();
        for (Future<Reply> future : futures) {
            replies.add(future.get(30, TimeUnit.SECONDS));
        }
        return replies;
    }

    // --- rejeu ---

    @Test
    void replayReturnsTheSameTicketWithoutNewEvent() throws Exception {
        Reply first = send();
        assertThat(first.status()).isEqualTo(201);
        assertThat(first.body().get("status").asText()).isEqualTo("PENDING");

        assertReplayOf(first, send());
        assertThat(jdbc.queryForObject("SELECT client_request_id FROM tickets WHERE id = ?", String.class, idOf(first)))
                .isEqualTo(key);
    }

    @Test
    void omittedAssociateNameEqualsExplicitTokenName() throws Exception {
        Reply first = send(requested, null, "Femme", key);
        assertThat(first.status()).isEqualTo(201);
        assertThat(first.body().get("associateName").asText()).isEqualTo(MANAGER_NAME);

        assertReplayOf(first, send(requested, MANAGER_NAME, "Femme", key));
        assertReplayOf(first, send(requested, " ", "Femme", key));
    }

    @Test
    void explicitTokenNameEqualsOmittedAssociateName() throws Exception {
        Reply first = send(requested, MANAGER_NAME, "Femme", key);
        assertThat(first.status()).isEqualTo(201);

        assertReplayOf(first, send(requested, null, "Femme", key));
    }

    @Test
    void keyIsCaseInsensitive() throws Exception {
        Reply first = send(requested, "Camille", "Femme", key.toUpperCase(Locale.ROOT));
        assertThat(first.status()).isEqualTo(201);

        assertReplayOf(first, send());
        assertThat(jdbc.queryForObject("SELECT client_request_id FROM tickets WHERE id = ?", String.class, idOf(first)))
                .isEqualTo(key);
    }

    @Test
    void replaySkipsTheStockGuard() throws Exception {
        Reply first = send();
        assertThat(first.status()).isEqualTo(201);
        setStock(requested, 0, false);

        assertThat(createTicket(storeId, requested).code()).isEqualTo("VARIANT_OUT_OF_STOCK");
        Reply replay = send();

        assertThat(replay.status()).isEqualTo(200);
        assertThat(idOf(replay)).isEqualTo(idOf(first));
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
    }

    @Test
    void replayReturnsTheCurrentStateOfTheTicket() throws Exception {
        Reply first = send();
        assertThat(action(idOf(first), "out-of-stock", runner("Alex")).status()).isEqualTo(200);
        events.clear();

        Reply replay = send();

        assertThat(replay.status()).isEqualTo(200);
        assertThat(idOf(replay)).isEqualTo(idOf(first));
        assertThat(replay.body().get("ticketNumber")).isEqualTo(first.body().get("ticketNumber"));
        assertThat(replay.body().get("status").asText()).isEqualTo("OUT_OF_STOCK");
        assertThat(replay.body().get("runnerName").asText()).isEqualTo("Alex");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    /** Un refus n'est pas mémorisé : la clé reste utilisable une fois la variante de nouveau en stock. */
    @Test
    void rejectedRequestDoesNotConsumeTheKey() throws Exception {
        setStock(requested, 0, false);
        assertThat(send().code()).isEqualTo("VARIANT_OUT_OF_STOCK");
        setStock(requested, 2, true);

        assertThat(send().status()).isEqualTo(201);
        assertThat(ticketCount()).isEqualTo(1);
    }

    // --- clé réutilisée ---

    @Test
    void sameKeyWithDifferentContentIsRejected() throws Exception {
        Reply first = send();
        assertThat(first.status()).isEqualTo(201);

        for (Reply reused : List.of(
                send(alternative, "Camille", "Femme", key),
                send(requested, "Lina", "Femme", key),
                send(requested, null, "Femme", key),
                send(requested, "Camille", "Homme", key))) {
            assertThat(reused.status()).isEqualTo(409);
            assertThat(reused.code()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
        }
        assertReplayOf(first, send());
    }

    @Test
    void sameKeyInAnotherStoreIsIndependent() throws Exception {
        long otherStore = newStore();
        long otherVariant = newVariant(newProduct(otherStore, "Samba", "Adidas", "chaussures"), "8", "Noir", 1, true);
        RequestPostProcessor other = as(token(otherStore, StaffRole.ASSOCIATE));
        String otherBody = body(otherStore, otherVariant, "Camille", "Femme", quoted(key));
        Reply first = send();

        Reply created = postJson("/tickets", otherBody, other);

        assertThat(List.of(first.status(), created.status())).containsExactly(201, 201);
        assertThat(idOf(created)).isNotEqualTo(idOf(first));
        assertThat(created.body().get("storeId").asLong()).isEqualTo(otherStore);
        assertThat(postJson("/tickets", otherBody, other)).isEqualTo(new Reply(200, created.body()));
        assertThat(postJson("/tickets", body(storeId, requested, "Camille", "Femme", quoted(key)), other).code())
                .isEqualTo("FORBIDDEN");
    }

    // --- sans clé, clé invalide ---

    @Test
    void withoutKeyEveryRequestCreatesATicket() throws Exception {
        List<Reply> replies = List.of(createTicket(storeId, requested), createTicket(storeId, requested),
                send(requested, "Camille", "Femme", null), send(requested, "Camille", "Femme", null));

        assertThat(replies).extracting(Reply::status).containsOnly(201);
        assertThat(replies).extracting(IdempotentTicketCreateTest::idOf).doesNotHaveDuplicates();
        assertThat(ticketCount()).isEqualTo(4);
        assertThat(events.typesForStore(storeId)).hasSize(4).containsOnly("TICKET_CREATED");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "\"\"", "\" \"", "\"pas-un-uuid\"", "\"1-1-1-1-1\"", "\"123e4567e89b12d3a456426614174000\"",
        "\"{123e4567-e89b-12d3-a456-426614174000}\"", "\"123e4567-e89b-12d3-a456-42661417400g\"",
        "\"123e4567-e89b-12d3-a456-426614174000 \"", "\"123e4567-e89b-12d3-a456-426614174000\\n\"",
        "42", "1.5", "true", "[]", "{}"})
    void invalidKeyIsRejected(String keyJson) throws Exception {
        Reply reply = postJson("/tickets", body(storeId, requested, "Camille", "Femme", keyJson));

        assertThat(reply.status()).isEqualTo(400);
        assertThat(reply.code()).isEqualTo("VALIDATION_ERROR");
        assertThat(ticketCount()).isZero();
    }

    // --- concurrence ---

    @RepeatedTest(5)
    void parallelRetriesCreateExactlyOneTicket() throws Exception {
        List<Reply> replies = race(IntStream.range(0, PARALLEL)
                .<Callable<Reply>>mapToObj(i -> this::send)
                .toList());

        assertThat(replies).filteredOn(r -> r.status() == 201).hasSize(1);
        assertThat(replies).filteredOn(r -> r.status() == 200).hasSize(PARALLEL - 1);
        assertThat(replies).extracting(Reply::body).containsOnly(replies.getFirst().body());
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
    }

    @RepeatedTest(5)
    void parallelRequestsWithMixedContentsCreateExactlyOneTicket() throws Exception {
        List<String> zones = IntStream.range(0, PARALLEL).mapToObj(i -> i % 2 == 0 ? "Femme" : "Homme").toList();

        List<Reply> replies = race(zones.stream()
                .<Callable<Reply>>map(zone -> () -> send(requested, "Camille", zone, key))
                .toList());

        Reply winner = replies.stream().filter(r -> r.status() == 201).findFirst().orElseThrow();
        String winningZone = winner.body().get("zoneLabel").asText();
        assertThat(replies).filteredOn(r -> r.status() == 201).hasSize(1);
        for (int i = 0; i < PARALLEL; i++) {
            Reply reply = replies.get(i);
            if (zones.get(i).equals(winningZone)) {
                assertThat(reply.status()).isIn(200, 201);
                assertThat(reply.body()).isEqualTo(winner.body());
            } else {
                assertThat(reply.status()).isEqualTo(409);
                assertThat(reply.code()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
            }
        }
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
    }

    /**
     * Dernier recours : un écrivain qui ignore le verrou du magasin insère la même clé entre notre recherche
     * et notre insert. La contrainte unique refuse, la transaction est annulée (sans événement), puis une
     * nouvelle transaction relit le ticket du gagnant.
     */
    @Test
    void uniqueConstraintViolationIsReplayedInANewTransaction() throws Exception {
        insertBehindTheStoreLock("Femme");

        Reply reply = send();

        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().get("ticketNumber").asInt()).isEqualTo(1);
        // Le perdant avait bien atteint l'insert ; la relecture n'alloue pas de numéro.
        verify(numberAllocator, times(1)).next(storeId);
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void uniqueConstraintViolationWithDifferentContentIsRejected() throws Exception {
        insertBehindTheStoreLock("Homme");

        Reply reply = send();

        assertThat(reply.status()).isEqualTo(409);
        assertThat(reply.code()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
        verify(numberAllocator, times(1)).next(storeId);
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    /** FOREIGN_KEY_CHECKS = 0 : sinon, sur MySQL, l'insert attendrait les verrous que tient la requête testée. */
    private void insertBehindTheStoreLock(String zone) {
        doAnswer(call -> {
            pool.submit(() -> tx.executeWithoutResult(status -> {
                jdbc.execute("SET FOREIGN_KEY_CHECKS = 0");
                try {
                    jdbc.update("""
                            INSERT INTO tickets (store_id, ticket_number, requested_variant_id, associate_name,
                                                 zone_label, client_request_id)
                            VALUES (?, 1, ?, 'Camille', ?, ?)""", storeId, requested, zone, key);
                } finally {
                    jdbc.execute("SET FOREIGN_KEY_CHECKS = 1");
                }
            })).get(10, TimeUnit.SECONDS);
            return call.callRealMethod();
        }).when(numberAllocator).next(anyLong());
    }
}
