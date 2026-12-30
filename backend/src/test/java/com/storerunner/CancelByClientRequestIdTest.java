package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.PushSubscription;
import com.storerunner.domain.StaffRole;
import com.storerunner.domain.TicketStatus;
import com.storerunner.push.PushNotificationPayload;
import com.storerunner.push.PushSendResult;
import com.storerunner.push.PushSender;
import com.storerunner.support.EventRecorder.Recorded;
import com.storerunner.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.RepetitionInfo;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Annulation par clientRequestId, y compris avant l'arrivée de la demande (§4.22). */
class CancelByClientRequestIdTest extends IntegrationTest {

    private static final int CANCELLERS = 5;

    private static final AtomicInteger CANCEL_FIRST = new AtomicInteger();
    private static final AtomicInteger CREATE_FIRST = new AtomicInteger();
    private static final AtomicInteger UPDATED_BEFORE_CREATED = new AtomicInteger();
    private static final AtomicInteger CREATED_SUPPRESSED = new AtomicInteger();
    private static final AtomicInteger PUSHES_WHEN_CREATED_FIRST = new AtomicInteger();

    @MockitoBean private PushSender sender;
    @Autowired @Qualifier("pushExecutor") private ThreadPoolTaskExecutor pushExecutor;
    @Autowired private com.storerunner.push.PushNotifier pushNotifier;

    /** Titres des notifications envoyées aux abonnés du magasin du test. */
    private final List<String> pushes = new CopyOnWriteArrayList<>();
    private final ExecutorService pool = Executors.newFixedThreadPool(CANCELLERS + 1);
    private final String key = UUID.randomUUID().toString();

    @BeforeEach
    void recordPushes() {
        doAnswer(call -> {
            if (call.<PushSubscription>getArgument(0).getStoreId() == storeId) {
                pushes.add(call.<PushNotificationPayload>getArgument(1).title());
            }
            return PushSendResult.SENT;
        }).when(sender).send(any(), any());
        jdbc.update("INSERT INTO push_subscriptions (store_id, role, endpoint, p256dh, auth) "
                + "VALUES (?, 'RUNNER', ?, 'k', 'a')", storeId, "https://fcm.googleapis.com/fcm/send/" + storeId);
    }

    @AfterEach
    void stopPool() {
        pool.shutdownNow();
    }

    @AfterAll
    static void reportRaces() {
        System.out.printf("Courses annulation / création : annulation gagnante %d fois, création gagnante %d fois ; "
                + "TICKET_UPDATED publié avant TICKET_CREATED : %d fois ; TICKET_CREATED omis car déjà annulé : %d fois ; "
                + "push « Nouveau ticket » quand la création a gagné : %d.%n",
                CANCEL_FIRST.get(), CREATE_FIRST.get(), UPDATED_BEFORE_CREATED.get(), CREATED_SUPPRESSED.get(),
                PUSHES_WHEN_CREATED_FIRST.get());
    }

    // --- outils ---

    private Reply create(long store, long variant, String requestId, RequestPostProcessor auth) throws Exception {
        return postJson("/tickets", """
                {"storeId":%d,"requestedVariantId":%d,"associateName":"Camille","zoneLabel":"Femme",\
                "clientRequestId":"%s"}""".formatted(store, variant, requestId), auth);
    }

    private Reply create() throws Exception {
        return create(storeId, requested, key, request -> request);
    }

    private Reply cancel(String requestId, String json, RequestPostProcessor auth) throws Exception {
        return postJson("/tickets/by-client-request/" + requestId + "/cancel", json, auth);
    }

    private Reply cancel() throws Exception {
        return cancel(key, null, request -> request);
    }

    private long ticketWithKey(TicketStatus status) {
        long ticket = ticketIn(status);
        jdbc.update("UPDATE tickets SET client_request_id = ? WHERE id = ?", key, ticket);
        return ticket;
    }

    private int tombstones(long store) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM cancelled_client_requests "
                + "WHERE store_id = ? AND client_request_id = ?", Integer.class, store, key);
    }

    private void assertCancelled(Reply reply) {
        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body()).hasSize(3);
        assertThat(reply.body().get("clientRequestId").asText()).isEqualTo(key);
        assertThat(reply.body().get("outcome").asText()).isEqualTo("CANCELLED");
        assertThat(reply.body().at("/ticket/status").asText()).isEqualTo("CANCELLED");
        assertThat(reply.body().at("/ticket/clientRequestId").asText()).isEqualTo(key);
    }

    private void assertCancelledBeforeCreation(Reply reply) {
        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body()).hasSize(3);
        assertThat(reply.body().get("clientRequestId").asText()).isEqualTo(key);
        assertThat(reply.body().get("outcome").asText()).isEqualTo("CANCELLED_BEFORE_CREATION");
        assertThat(reply.body().has("ticket")).isTrue();
        assertThat(reply.body().get("ticket").isNull()).isTrue();
    }

    private static void assertError(Reply reply, int status, String code) {
        assertThat(reply.status()).isEqualTo(status);
        assertThat(reply.code()).isEqualTo(code);
        assertThat(reply.body()).hasSize(3);
    }

    /** Vérifie le nombre exact d'envois, une fois tous ceux des requêtes terminées effectués. */
    private void expectPushes(int expected) throws Exception {
        // La tâche déposée après le commit en dépose une par abonné : deux passages vident la file.
        drainPushExecutor();
        drainPushExecutor();
        assertThat(pushes).hasSize(expected).allMatch(title -> title.startsWith("Nouveau ticket"));
    }

    private void expectPushesBetween(int min, int max) throws Exception {
        drainPushExecutor();
        drainPushExecutor();
        assertThat(pushes).hasSizeBetween(min, max).allMatch(title -> title.startsWith("Nouveau ticket"));
        PUSHES_WHEN_CREATED_FIRST.addAndGet(pushes.size());
    }

    /** Occupe tous les threads du pool en même temps : les tâches déposées avant sont alors terminées. */
    private void drainPushExecutor() throws Exception {
        int threads = pushExecutor.getCorePoolSize();
        assertThat(pushExecutor.getMaxPoolSize()).isEqualTo(threads);
        CyclicBarrier allThreads = new CyclicBarrier(threads);
        List<Future<Integer>> markers = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            markers.add(pushExecutor.submit(() -> allThreads.await(10, TimeUnit.SECONDS)));
        }
        for (Future<Integer> marker : markers) {
            marker.get(10, TimeUnit.SECONDS);
        }
    }

    // --- accès ---

    @Test
    void requiresAuthentication() throws Exception {
        var response = anonymous.perform(post("/api/v1/tickets/by-client-request/" + key + "/cancel"))
                .andReturn().getResponse();
        assertError(new Reply(response.getStatus(),
                mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8))), 401, "UNAUTHORIZED");
        assertThat(tombstones(storeId)).isZero();
    }

    @ParameterizedTest
    @EnumSource(StaffRole.class)
    void rolesAreEnforced(StaffRole role) throws Exception {
        long ticket = ticketWithKey(TicketStatus.PENDING);

        Reply reply = cancel(key, null, as(token(storeId, role)));

        if (role == StaffRole.RUNNER) {
            assertError(reply, 403, "FORBIDDEN");
            assertThat(statusOf(ticket)).isEqualTo("PENDING");
            assertThat(events.forStore(storeId)).isEmpty();
        } else {
            assertCancelled(reply);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "pas-un-uuid", "1-1-1-1-1", "123e4567e89b12d3a456426614174000", "123e4567-e89b-12d3-a456-42661417400g",
        "123e4567-e89b-12d3-a456-4266141740000", "42"})
    void invalidKeyIsRejected(String invalid) throws Exception {
        assertError(cancel(invalid, null, request -> request), 400, "VALIDATION_ERROR");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cancelled_client_requests WHERE store_id = ?",
                Integer.class, storeId)).isZero();
    }

    /** Le corps n'est pas lu, même s'il est invalide. */
    @ParameterizedTest(name = "corps [{0}]")
    @NullSource
    @ValueSource(strings = {"", "{}", "{\"associateName\":\"Lina\"}", "{"})
    void bodyIsIgnored(String json) throws Exception {
        ticketWithKey(TicketStatus.PENDING);
        assertCancelled(cancel(key, json, request -> request));
    }

    // --- ticket existant ---

    @Test
    void cancelsAPendingTicket() throws Exception {
        long ticket = create().body().get("id").asLong();
        events.clear();

        Reply reply = cancel();

        assertCancelled(reply);
        JsonNode body = reply.body().get("ticket");
        assertThat(body.get("id").asLong()).isEqualTo(ticket);
        assertThat(body.get("resolvedAt").asText()).isEqualTo(body.get("updatedAt").asText());
        assertThat(body.at("/requestedVariant/id").asLong()).isEqualTo(requested);
        assertThat(statusOf(ticket)).isEqualTo("CANCELLED");
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
        JsonNode payload = events.forStore(storeId).getFirst().body().get("payload");
        assertThat(payload).isEqualTo(body);
        assertThat(payload.get("clientRequestId").asText()).isEqualTo(key);
        assertThat(tombstones(storeId)).isZero();
        expectPushes(1); // la création seulement
    }

    @Test
    void repeatedCancellationIsIdempotent() throws Exception {
        create();
        events.clear();

        Reply first = cancel();
        assertCancelled(first);

        assertThat(List.of(cancel(), cancel())).containsOnly(first);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
    }

    /** Annulé, le ticket garde la clé : un renvoi tardif de la demande le retrouve au lieu d'en créer un autre. */
    @Test
    void lateRetryOfACancelledTicketIsAReplay() throws Exception {
        Reply created = create();
        cancel();
        events.clear();

        Reply replay = create();

        assertThat(replay.status()).isEqualTo(200);
        assertThat(replay.body().get("id")).isEqualTo(created.body().get("id"));
        assertThat(replay.body().get("status").asText()).isEqualTo("CANCELLED");
        assertThat(ticketCount()).isEqualTo(1);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void ticketCancelledByIdIsAlreadyCancelled() throws Exception {
        long ticket = create().body().get("id").asLong();
        assertThat(action(ticket, "cancel", null).status()).isEqualTo(200);
        events.clear();

        assertCancelled(cancel());
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @ParameterizedTest(name = "depuis {0}")
    @EnumSource(value = TicketStatus.class, mode = EnumSource.Mode.EXCLUDE, names = {"PENDING", "CANCELLED"})
    void ticketTakenByARunnerIsNotCancelled(TicketStatus status) throws Exception {
        long ticket = ticketWithKey(status);

        for (Reply reply : List.of(cancel(), cancel())) {
            assertError(reply, 409, "TICKET_ALREADY_CLAIMED");
            assertThat(reply.body().get("message").asText()).contains("(statut " + status + ")");
        }
        assertThat(statusOf(ticket)).isEqualTo(status.name());
        assertThat(events.forStore(storeId)).isEmpty();
        assertThat(tombstones(storeId)).isZero();
    }

    /** Entrelacement forcé : l'annulation a lu PENDING, attend le ticket, puis relit l'état committé. */
    @Test
    void loserOfTheConditionalUpdateRereadsCommittedState() throws Exception {
        long ticket = ticketWithKey(TicketStatus.PENDING);

        Reply conflict = whileCommitting(ticket, TicketStatus.FOUND);
        assertError(conflict, 409, "TICKET_ALREADY_CLAIMED");
        assertThat(conflict.body().get("message").asText()).contains("FOUND");

        jdbc.update("UPDATE tickets SET status = 'PENDING' WHERE id = ?", ticket);
        assertCancelled(whileCommitting(ticket, TicketStatus.CANCELLED));
        assertThat(events.forStore(storeId)).isEmpty();
    }

    private Reply whileCommitting(long ticket, TicketStatus winner) throws Exception {
        Future<Reply> blocked = tx.execute(status -> {
            jdbc.update("UPDATE tickets SET status = ? WHERE id = ?", winner.name(), ticket);
            Future<Reply> future = pool.submit(() -> cancel());
            assertThatThrownBy(() -> future.get(400, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            return future;
        });
        return blocked.get(20, TimeUnit.SECONDS);
    }

    // --- pierre tombale ---

    @Test
    void cancellationBeforeCreationIsIdempotent() throws Exception {
        Reply first = cancel();
        assertCancelledBeforeCreation(first);

        assertThat(List.of(cancel(), cancel(key.toUpperCase(Locale.ROOT), "{}", request -> request)))
                .containsOnly(first);
        assertThat(tombstones(storeId)).isEqualTo(1);
        assertThat(ticketCount()).isZero();
        assertThat(events.forStore(storeId)).isEmpty();
        expectPushes(0);
    }

    @Test
    void requestCancelledBeforeCreationNeverBecomesATicket() throws Exception {
        cancel();

        for (Reply reply : List.of(create(), create(storeId, requested, key.toUpperCase(Locale.ROOT), r -> r))) {
            assertError(reply, 409, "REQUEST_CANCELLED");
        }
        // Le refus passe avant le garde-fou stock.
        setStock(requested, 0, false);
        assertError(create(), 409, "REQUEST_CANCELLED");
        setStock(requested, 2, true);

        assertThat(ticketCount()).isZero();
        assertThat(events.forStore(storeId)).isEmpty();
        assertCancelledBeforeCreation(cancel());
        expectPushes(0);

        assertThat(createTicket(storeId, requested).status()).isEqualTo(201);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
        expectPushes(1);
    }

    // --- cloisonnement par magasin ---

    @Test
    void sameKeyInAnotherStoreIsIndependent() throws Exception {
        long laval = newStore();
        long variant = newVariant(newProduct(laval, "Samba", "Adidas", "chaussures"), "8", "Noir", 1, true);
        RequestPostProcessor lina = as(token(laval, StaffRole.ASSOCIATE));

        // Annulée ici avant création : la même clé crée normalement un ticket à Laval.
        assertCancelledBeforeCreation(cancel());
        assertThat(tombstones(laval)).isZero();
        Reply created = create(laval, variant, key, lina);
        assertThat(created.status()).isEqualTo(201);
        long ticket = created.body().get("id").asLong();

        assertCancelledBeforeCreation(cancel());
        assertThat(statusOf(ticket)).isEqualTo("PENDING");
        assertThat(events.typesForStore(laval)).containsExactly("TICKET_CREATED");

        assertCancelled(cancel(key, null, lina));
        assertThat(statusOf(ticket)).isEqualTo("CANCELLED");
    }

    // --- clientRequestId dans les réponses ---

    private void assertKey(JsonNode ticket, String expected) {
        assertThat(ticket.has("clientRequestId")).as("clientRequestId présent").isTrue();
        assertThat(ticket.get("clientRequestId").textValue()).isEqualTo(expected);
    }

    private void assertKeyInEveryResponse(Callable<Reply> creation, String expected) throws Exception {
        long proposed = createdId(creation, expected);
        var list = mvc.perform(get("/api/v1/tickets?storeId=" + storeId)).andReturn().getResponse();
        assertKey(mapper.readTree(list.getContentAsString(StandardCharsets.UTF_8)).at("/items/0"), expected);
        assertKey(ok(action(proposed, "propose-alternative", propose(alternative))), expected);
        assertKey(ok(action(proposed, "alternative-response", accepted(true))), expected);
        assertKey(ok(action(proposed, "found", null)), expected);
        assertKey(ok(action(proposed, "complete", null)), expected);
        forgetTickets();
        assertKey(ok(action(createdId(creation, expected), "cancel", null)), expected);
        forgetTickets();
        assertKey(ok(action(createdId(creation, expected), "out-of-stock", null)).get("ticket"), expected);

        List<JsonNode> payloads = events.forStore(storeId).stream()
                .filter(e -> e.type().startsWith("TICKET_")).map(e -> e.body().get("payload")).toList();
        assertThat(payloads).hasSize(9);
        payloads.forEach(payload -> assertKey(payload, expected));
    }

    private long createdId(Callable<Reply> creation, String expected) throws Exception {
        Reply reply = creation.call();
        assertThat(reply.status()).isEqualTo(201);
        assertKey(reply.body(), expected);
        return reply.body().get("id").asLong();
    }

    private static JsonNode ok(Reply reply) {
        assertThat(reply.status()).isEqualTo(200);
        return reply.body();
    }

    /** Libère la clé pour la création suivante. */
    private void forgetTickets() {
        jdbc.update("DELETE FROM tickets WHERE store_id = ?", storeId);
    }

    @Test
    void ticketsExposeTheirKey() throws Exception {
        assertKeyInEveryResponse(this::create, key);
    }

    @Test
    void ticketsWithoutKeyExposeNull() throws Exception {
        assertKeyInEveryResponse(() -> createTicket(storeId, requested), null);
    }

    @Test
    void replayExposesTheKeyInLowerCase() throws Exception {
        assertKey(create(storeId, requested, key.toUpperCase(Locale.ROOT), r -> r).body(), key);
        assertKey(ok(create()), key);
    }

    // --- courses ---

    /**
     * Lance la création et {@code cancellers} annulations au même instant. Première réponse : la création.
     * Une fois sur deux, les annulations partent jusqu'à 4 ms plus tard : sans corps à lire, elles gagneraient
     * presque toujours et l'autre ordre serait à peine testé.
     */
    private List<Reply> race(int cancellers, RepetitionInfo repetition) throws Exception {
        boolean delayed = repetition.getCurrentRepetition() % 2 == 0;
        CyclicBarrier start = new CyclicBarrier(cancellers + 1);
        List<Callable<Reply>> calls = new ArrayList<>(List.of(this::create));
        for (int i = 0; i < cancellers; i++) {
            calls.add(() -> {
                if (delayed) {
                    TimeUnit.MICROSECONDS.sleep(ThreadLocalRandom.current().nextInt(4000));
                }
                return cancel();
            });
        }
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

    /** Exactement deux issues possibles, sans jamais laisser de ticket actif. */
    private void assertNoGhost(List<Reply> replies) throws Exception {
        Reply created = replies.getFirst();
        List<Reply> cancellations = replies.subList(1, replies.size());
        List<Recorded> published = events.forStore(storeId);

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tickets WHERE store_id = ? AND client_request_id = ? "
                + "AND status <> 'CANCELLED'", Integer.class, storeId, key)).isZero();
        assertThat(cancellations).containsOnly(cancellations.getFirst());
        if (created.status() == 201) {
            assertThat(ticketCount()).isEqualTo(1);
            assertThat(tombstones(storeId)).isZero();
            cancellations.forEach(this::assertCancelled);
            // Envois sérialisés par ticket : jamais TICKET_UPDATED avant TICKET_CREATED. Si l'annulation est
            // committée avant l'envoi de TICKET_CREATED, celui-ci est omis : le runner ne voit rien.
            List<String> types = published.stream().map(Recorded::type).toList();
            assertThat(types).isIn(List.of("TICKET_CREATED", "TICKET_UPDATED"), List.of("TICKET_UPDATED"));
            assertThat(published.getLast().body().at("/payload/status").asText()).isEqualTo("CANCELLED");
            if (types.size() == 1) {
                CREATED_SUPPRESSED.incrementAndGet();
            }
            expectPushesBetween(0, 1);
            CREATE_FIRST.incrementAndGet();
            if (!types.isEmpty() && types.getFirst().equals("TICKET_UPDATED")) {
                UPDATED_BEFORE_CREATED.incrementAndGet();
            }
        } else {
            assertError(created, 409, "REQUEST_CANCELLED");
            assertThat(ticketCount()).isZero();
            assertThat(tombstones(storeId)).isEqualTo(1);
            cancellations.forEach(this::assertCancelledBeforeCreation);
            assertThat(published).isEmpty();
            expectPushes(0);
            CANCEL_FIRST.incrementAndGet();
        }
    }

    @RepeatedTest(100)
    void cancellationVersusCreationLeavesNoGhost(RepetitionInfo repetition) throws Exception {
        assertNoGhost(race(1, repetition));
    }

    @RepeatedTest(20)
    void severalCancellationsVersusCreationLeaveNoGhost(RepetitionInfo repetition) throws Exception {
        assertNoGhost(race(CANCELLERS, repetition));
    }

    /** Instantané PENDING réellement passé à la publication lors de la création. */
    private com.storerunner.web.dto.TicketResponse snapshotOfCreation() {
        var captor = org.mockito.ArgumentCaptor.forClass(com.storerunner.web.dto.TicketResponse.class);
        org.mockito.Mockito.verify(publisher, org.mockito.Mockito.atLeastOnce()).ticketCreated(captor.capture());
        return captor.getValue();
    }

    // --- envois différés après une annulation ---

    /**
     * Reproduit le cas où la publication de la création n'a lieu qu'après le commit de l'annulation :
     * l'instantané PENDING est republié après coup, comme le ferait un afterCommit retardé.
     */
    @Test
    void creationAnnouncedAfterCancellationIsNeitherPublishedNorPushed() throws Exception {
        Reply created = create();
        var snapshot = snapshotOfCreation();
        assertCancelled(cancel());
        expectPushes(1);
        pushes.clear();
        events.clear();

        tx.executeWithoutResult(status -> publisher.ticketCreated(snapshot));
        tx.executeWithoutResult(status -> pushNotifier.ticketCreated(snapshot));

        assertThat(events.forStore(storeId)).isEmpty();
        expectPushes(0);
    }

    /** Même instantané, ticket encore PENDING : la création est bien publiée et notifiée. */
    @Test
    void creationAnnouncedWhilePendingIsPublishedAndPushed() throws Exception {
        Reply created = create();
        var snapshot = snapshotOfCreation();
        expectPushes(1);
        pushes.clear();
        events.clear();

        tx.executeWithoutResult(status -> publisher.ticketCreated(snapshot));
        tx.executeWithoutResult(status -> pushNotifier.ticketCreated(snapshot));

        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
        expectPushes(1);
    }

    @Autowired private com.storerunner.repository.TicketRepository ticketRepository;

    /**
     * Cause réelle de l'inversion observée en CI : la publication de la création a lieu dans {@code afterCommit}
     * de la transaction de création, alors que son contexte de persistance est encore lié au thread. Le ticket y
     * a été chargé (PENDING). Si l'annulation est committée entre le commit et cet {@code afterCommit}, la
     * relecture du statut doit voir CANCELLED, pas l'entité en cache.
     *
     * <p>Reproduction : dans une transaction, le ticket est chargé puis la publication est enregistrée. Une
     * synchronisation enregistrée avant elle s'exécute en premier dans {@code afterCommit} et annule le ticket
     * depuis un autre thread (connexion distincte, commit réel).
     */
    @Test
    void creationPublishedFromItsOwnAfterCommitSeesCancellationCommittedMeanwhile() throws Exception {
        Reply created = create();
        long ticketId = created.body().get("id").asLong();
        var snapshot = snapshotOfCreation();
        expectPushes(1);
        pushes.clear();
        events.clear();

        tx.executeWithoutResult(status -> {
            assertThat(ticketRepository.findById(ticketId).orElseThrow().getStatus()).isEqualTo(TicketStatus.PENDING);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    try {
                        Future<?> other = pool.submit(() -> jdbc.update(
                                "UPDATE tickets SET status = 'CANCELLED' WHERE id = ?", ticketId));
                        other.get(10, TimeUnit.SECONDS);
                    } catch (Exception e) {
                        throw new IllegalStateException(e);
                    }
                }
            });
            publisher.ticketCreated(snapshot);
            pushNotifier.ticketCreated(snapshot);
        });

        assertThat(statusOf(ticketId)).isEqualTo("CANCELLED");
        assertThat(events.forStore(storeId)).isEmpty();
        expectPushes(0);
    }

    // --- migration V6 ---

    /**
     * Base neuve du même moteur que la suite : H2 en mémoire par défaut ; sur MySQL (TEST_DB_URL), une base
     * jetable créée à côté de celle de la suite, puis supprimée.
     */
    private DriverManagerDataSource freshDatabase() throws Exception {
        String url = System.getenv("TEST_DB_URL");
        if (url == null || !url.startsWith("jdbc:mysql:")) {
            return new DriverManagerDataSource("jdbc:h2:mem:v6_neuve"
                    + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1;DEFAULT_NULL_ORDERING=HIGH", "sa", "");
        }
        String user = System.getenv("TEST_DB_USERNAME");
        String password = System.getenv().getOrDefault("TEST_DB_PASSWORD", "");
        int query = url.indexOf('?');
        String base = query < 0 ? url : url.substring(0, query);
        String params = query < 0 ? "" : url.substring(query);
        String server = base.substring(0, base.lastIndexOf('/') + 1);
        String fresh = "v6_neuve_" + Long.toHexString(System.nanoTime());
        try (var connection = java.sql.DriverManager.getConnection(server + params, user, password);
                var statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + fresh);
        }
        freshDatabases.add(server + params + "|" + fresh);
        return new DriverManagerDataSource(server + fresh + params, user, password);
    }

    private static final List<String> freshDatabases = new CopyOnWriteArrayList<>();

    @AfterAll
    static void dropFreshDatabases() throws Exception {
        for (String entry : freshDatabases) {
            String[] parts = entry.split("\\|");
            try (var connection = java.sql.DriverManager.getConnection(parts[0], System.getenv("TEST_DB_USERNAME"),
                    System.getenv().getOrDefault("TEST_DB_PASSWORD", ""));
                    var statement = connection.createStatement()) {
                statement.execute("DROP DATABASE IF EXISTS " + parts[1]);
            }
        }
    }

    /** La validation Hibernate du schéma (ddl-auto=validate) a déjà eu lieu au démarrage du contexte. */
    @Test
    void v6CreatesTheTableOnANewDatabase() throws Exception {
        DriverManagerDataSource source = freshDatabase();
        Flyway.configure().dataSource(source).locations("classpath:db/migration")
                .baselineOnMigrate(true).baselineVersion("0").load().migrate();
        JdbcTemplate db = new JdbcTemplate(source);

        assertThat(db.queryForObject("SELECT COUNT(*) FROM flyway_schema_history WHERE version = '6' "
                + "AND success = TRUE", Integer.class)).isEqualTo(1);
        String insert = "INSERT INTO cancelled_client_requests (store_id, client_request_id) VALUES (?, ?)";
        db.update(insert, 1, key);
        db.update(insert, 2, key);
        assertThatThrownBy(() -> db.update(insert, 1, key)).isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("uk_cancelled_client_requests_store_key");
        assertThatThrownBy(() -> db.update(insert, 999999, key)).isInstanceOf(DataIntegrityViolationException.class);
    }
}
