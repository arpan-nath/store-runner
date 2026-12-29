package com.storerunner;

import static com.storerunner.domain.TicketStatus.ALTERNATIVE_ACCEPTED;
import static com.storerunner.domain.TicketStatus.ALTERNATIVE_DECLINED;
import static com.storerunner.domain.TicketStatus.ALTERNATIVE_PROPOSED;
import static com.storerunner.domain.TicketStatus.FOUND;
import static com.storerunner.domain.TicketStatus.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.PushSubscription;
import com.storerunner.domain.StaffRole;
import com.storerunner.push.PushNotificationPayload;
import com.storerunner.push.PushSendResult;
import com.storerunner.push.PushSender;
import com.storerunner.support.IntegrationTest;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Abonnements Web Push et déclenchement post-commit (§4.14 à §4.16, §7). L'envoi réel : WebPushSenderTest. */
class WebPushTest extends IntegrationTest {

    /** Délai au bout duquel on considère qu'aucun envoi supplémentaire n'arrivera. */
    private static final Duration QUIET = Duration.ofMillis(250);

    private record Sent(String to, PushNotificationPayload payload) {}

    @MockitoBean private PushSender sender;

    private final List<Sent> sent = new CopyOnWriteArrayList<>();
    /** Comportement par abonné ; {@code SENT} par défaut. */
    private final Map<String, Supplier<PushSendResult>> behaviours = new ConcurrentHashMap<>();

    @BeforeEach
    void recordSends() {
        doAnswer(call -> {
            PushSubscription to = call.getArgument(0);
            if (to.getStoreId() != storeId) {
                return PushSendResult.SENT;
            }
            String name = to.getEndpoint().substring(to.getEndpoint().lastIndexOf('/') + 1);
            sent.add(new Sent(name, call.getArgument(1)));
            return behaviours.getOrDefault(name, () -> PushSendResult.SENT).get();
        }).when(sender).send(any(), any());
    }

    // --- outils ---

    private String endpoint(String name) {
        return "https://fcm.googleapis.com/fcm/send/" + storeId + "/" + name;
    }

    private String endpointOfLength(int length) {
        return endpoint("x".repeat(length - endpoint("").length()));
    }

    private static String subscription(Object store, String role, String subscriberJson, String endpoint) {
        return """
                {"storeId":%s,"role":"%s","subscriberName":%s,"endpoint":"%s","keys":{"p256dh":"cle","auth":"secret"}}"""
                .formatted(store, role, subscriberJson, endpoint);
    }

    private ResultActions subscribe(String json) throws Exception {
        return subscribe(json, request -> request);
    }

    private ResultActions subscribe(String json, RequestPostProcessor auth) throws Exception {
        return mvc.perform(
                post("/api/v1/push/subscribe").contentType(MediaType.APPLICATION_JSON).content(json).with(auth));
    }

    private ResultActions unsubscribe(String json) throws Exception {
        return mvc.perform(delete("/api/v1/push/subscribe").contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private void runnerDevice(String name) throws Exception {
        subscribe(subscription(storeId, "RUNNER", "null", endpoint(name))).andExpect(status().isCreated());
    }

    private void associateDevice(String name, String subscriberName) throws Exception {
        String json = subscriberName == null ? "null" : "\"" + subscriberName + "\"";
        subscribe(subscription(storeId, "ASSOCIATE", json, endpoint(name))).andExpect(status().isCreated());
    }

    private int subscriptionCount(String name) {
        return jdbc.queryForObject(
                "SELECT COUNT(*) FROM push_subscriptions WHERE endpoint = ?", Integer.class, endpoint(name));
    }

    /** Attend exactement ces destinataires, puis vérifie qu'aucun autre ne s'ajoute. */
    private void expectSentTo(String... names) {
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> assertThat(sent).hasSizeGreaterThanOrEqualTo(names.length));
        await().during(QUIET).atMost(Duration.ofSeconds(5)).untilAsserted(
                () -> assertThat(sent).extracting(Sent::to).containsExactlyInAnyOrder(names));
    }

    private void expectError(ResultActions result, int httpStatus, String code) throws Exception {
        result.andExpect(status().is(httpStatus))
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$.code").value(code));
    }

    private static <T> T call(Callable<T> callable) {
        try {
            return callable.call();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    // --- clé publique ---

    @Test
    void pushIsDisabledWithoutVapidKeys() throws Exception {
        mvc.perform(get("/api/v1/push/vapid-public-key"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.publicKey").value(nullValue()));
    }

    // --- abonnement ---

    @Test
    void subscribeCreatesThenUpdatesByEndpoint() throws Exception {
        String body = subscribe(subscription(storeId, "RUNNER", "\"  Alex \"", endpoint("a")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.length()").value(4))
                .andExpect(jsonPath("$.storeId").value(storeId))
                .andExpect(jsonPath("$.role").value("RUNNER"))
                .andExpect(jsonPath("$.endpoint").value(endpoint("a")))
                .andReturn().getResponse().getContentAsString();
        long id = mapper.readTree(body).get("id").asLong();
        assertThat(row(id)).containsEntry("role", "RUNNER").containsEntry("subscriber_name", "Alex")
                .containsEntry("p256dh", "cle").containsEntry("auth", "secret");
        jdbc.update("UPDATE push_subscriptions SET created_at = '2020-01-01 00:00:00', updated_at = '2020-01-01 00:00:00' "
                + "WHERE id = ?", id);

        long otherStore = newStore();
        subscribe("""
                {"storeId":%d,"role":"ASSOCIATE","subscriberName":"  ","endpoint":"%s",
                 "keys":{"p256dh":"cle2","auth":"secret2"}}""".formatted(otherStore, endpoint("a")),
                as(token(otherStore, StaffRole.MANAGER)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id))
                .andExpect(jsonPath("$.storeId").value(otherStore))
                .andExpect(jsonPath("$.role").value("ASSOCIATE"));

        assertThat(subscriptionCount("a")).isEqualTo(1);
        Map<String, Object> row = row(id);
        assertThat(row).containsEntry("role", "ASSOCIATE").containsEntry("subscriber_name", null)
                .containsEntry("p256dh", "cle2").containsEntry("auth", "secret2");
        assertThat(((Number) row.get("store_id")).longValue()).isEqualTo(otherStore);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM push_subscriptions WHERE id = ? "
                + "AND created_at = '2020-01-01 00:00:00' AND updated_at > '2020-01-01 00:00:00'", Integer.class, id))
                .as("createdAt conservé, updatedAt avancé").isEqualTo(1);
    }

    private Map<String, Object> row(long id) {
        return jdbc.queryForMap("SELECT * FROM push_subscriptions WHERE id = ?", id);
    }

    @Test
    void subscriberNameIsOptional() throws Exception {
        subscribe("""
                {"storeId":%d,"role":"RUNNER","endpoint":"%s","keys":{"p256dh":"k","auth":"a"}}"""
                .formatted(storeId, endpoint("a"))).andExpect(status().isCreated());
        assertThat(subscriptionCount("a")).isEqualTo(1);
    }

    /** Deux onglets s'abonnent en même temps : la violation d'unicité devient une mise à jour. */
    @RepeatedTest(5)
    void concurrentSubscriptionsToTheSameEndpointBothSucceed() throws Exception {
        CyclicBarrier start = new CyclicBarrier(2);
        Callable<Integer> attempt = () -> {
            start.await(5, TimeUnit.SECONDS);
            return subscribe(subscription(storeId, "RUNNER", "null", endpoint("a"))).andReturn().getResponse().getStatus();
        };
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            Future<Integer> first = pool.submit(attempt);
            Future<Integer> second = pool.submit(attempt);
            assertThat(List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 201);
        }
        assertThat(subscriptionCount("a")).isEqualTo(1);
    }

    @Test
    void subscribeValidation() throws Exception {
        String template = "{\"storeId\":%s,\"role\":%s,\"subscriberName\":%s,\"endpoint\":%s,\"keys\":%s}";
        String store = "" + storeId;
        String url = "\"" + endpoint("a") + "\"";
        String keys = "{\"p256dh\":\"k\",\"auth\":\"a\"}";
        String keyTemplate = "{\"p256dh\":\"%s\",\"auth\":\"%s\"}";
        for (String json : List.of(
                "", "{}", "[]",
                template.formatted("null", "\"RUNNER\"", "null", url, keys),
                template.formatted("\"1\"", "\"RUNNER\"", "null", url, keys),
                template.formatted(store, "null", "null", url, keys),
                template.formatted(store, "\"ADMIN\"", "null", url, keys),
                template.formatted(store, "0", "null", url, keys),
                template.formatted(store, "\"RUNNER\"", "\"" + "x".repeat(81) + "\"", url, keys),
                template.formatted(store, "\"RUNNER\"", "null", "null", keys),
                template.formatted(store, "\"RUNNER\"", "null", "\"  \"", keys),
                template.formatted(store, "\"RUNNER\"", "null", "\"" + endpointOfLength(513) + "\"", keys),
                template.formatted(store, "\"RUNNER\"", "null", url, "null"),
                template.formatted(store, "\"RUNNER\"", "null", url, "{}"),
                template.formatted(store, "\"RUNNER\"", "null", url, "{\"p256dh\":\"k\"}"),
                template.formatted(store, "\"RUNNER\"", "null", url, "{\"auth\":\"a\"}"),
                template.formatted(store, "\"RUNNER\"", "null", url, keyTemplate.formatted(" ", "a")),
                template.formatted(store, "\"RUNNER\"", "null", url, keyTemplate.formatted("k", " ")),
                template.formatted(store, "\"RUNNER\"", "null", url, keyTemplate.formatted("x".repeat(256), "a")),
                template.formatted(store, "\"RUNNER\"", "null", url, keyTemplate.formatted("k", "x".repeat(256))))) {
            expectError(subscribe(json), 400, "VALIDATION_ERROR");
        }
        assertThat(subscriptionCount("a")).isZero();
    }

    @Test
    void subscribeAcceptsTheMaximumLengths() throws Exception {
        subscribe("""
                {"storeId":%d,"role":"RUNNER","subscriberName":"  %s  ","endpoint":"%s",
                 "keys":{"p256dh":"%s","auth":"%s"}}"""
                .formatted(storeId, "x".repeat(80), "  " + endpointOfLength(512) + "  ", "k".repeat(255), "a".repeat(255)))
                .andExpect(status().isCreated());
    }

    @Test
    void subscribeToAnUnknownStore() throws Exception {
        expectError(subscribe(subscription(999999999, "RUNNER", "null", endpoint("a"))), 404, "STORE_NOT_FOUND");
        assertThat(subscriptionCount("a")).isZero();
    }

    // --- garde-fou SSRF (règles détaillées : PushEndpointValidatorTest) ---

    @ParameterizedTest
    @MethodSource("com.storerunner.push.PushEndpointValidatorTest#allowedEndpoints")
    void subscribeAcceptsKnownPushServices(String url) throws Exception {
        String unique = url + storeId;
        subscribe(subscription(storeId, "RUNNER", "null", unique))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.endpoint").value(unique));
    }

    @ParameterizedTest
    @MethodSource("com.storerunner.push.PushEndpointValidatorTest#rejectedEndpoints")
    void subscribeRejectsOtherEndpoints(String url) throws Exception {
        expectError(subscribe(subscription(storeId, "RUNNER", "null", url)), 400, "VALIDATION_ERROR");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM push_subscriptions WHERE store_id = ?", Integer.class, storeId)).isZero();
    }

    @Test
    void endpointIsTrimmedOnSubscribeAndUnsubscribe() throws Exception {
        String padded = "  " + endpoint("a") + "  ";
        subscribe(subscription(storeId, "RUNNER", "null", padded))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.endpoint").value(endpoint("a")));
        assertThat(subscriptionCount("a")).isEqualTo(1);
        subscribe(subscription(storeId, "RUNNER", "null", endpoint("a"))).andExpect(status().isOk());

        unsubscribe("{\"endpoint\":\"" + padded + "\"}").andExpect(status().isNoContent());
        assertThat(subscriptionCount("a")).isZero();
    }

    // --- désabonnement ---

    @Test
    void unsubscribeIsIdempotent() throws Exception {
        runnerDevice("a");
        runnerDevice("b");
        String json = "{\"endpoint\":\"" + endpoint("a") + "\"}";

        unsubscribe(json).andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(subscriptionCount("a")).isZero();
        assertThat(subscriptionCount("b")).isEqualTo(1);
        unsubscribe(json).andExpect(status().isNoContent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{}", "{\"endpoint\":null}", "{\"endpoint\":\"  \"}"})
    void unsubscribeValidation(String json) throws Exception {
        expectError(unsubscribe(json), 400, "VALIDATION_ERROR");
    }

    // --- création de ticket : runners ---

    @Test
    void newTicketNotifiesEveryRunnerOfTheStore() throws Exception {
        runnerDevice("r1");
        subscribe(subscription(storeId, "RUNNER", "\"Alex\"", endpoint("r2"))).andExpect(status().isCreated());
        associateDevice("associe", null);
        long otherStore = newStore();
        subscribe(subscription(otherStore, "RUNNER", "null", endpoint("autre-magasin")),
                as(token(otherStore, StaffRole.MANAGER))).andExpect(status().isCreated());

        JsonNode ticket = createTicket(storeId, requested).body();

        expectSentTo("r1", "r2");
        assertThat(sent).extracting(Sent::payload).containsOnly(new PushNotificationPayload(
                "Nouveau ticket #1", "Air Max 90 · 8 · Noir (A-12)", "/runner", ticket.get("id").asLong(), "ticket-1"));
    }

    @Test
    void replayedCreationIsNotNotifiedAgain() throws Exception {
        runnerDevice("r");
        String json = """
                {"storeId":%d,"requestedVariantId":%d,"zoneLabel":"Femme","clientRequestId":"%s"}"""
                .formatted(storeId, requested, UUID.randomUUID());

        assertThat(postJson("/tickets", json).status()).isEqualTo(201);
        assertThat(postJson("/tickets", json).status()).isEqualTo(200);

        expectSentTo("r");
    }

    @Test
    void locationIsOmittedWhenMissingOrBlank() throws Exception {
        runnerDevice("r");
        jdbc.update("UPDATE product_variants SET location_code = NULL WHERE id = ?", requested);
        jdbc.update("UPDATE product_variants SET location_code = ' ' WHERE id = ?", alternative);

        createTicket(storeId, requested);
        createTicket(storeId, alternative);

        expectSentTo("r", "r");
        assertThat(sent).extracting(s -> s.payload().body())
                .containsExactlyInAnyOrder("Air Max 90 · 8 · Noir", "Air Max 90 · 8.5 · Noir");
    }

    // --- actions du runner : associés ---

    @Test
    void associateIsMatchedByNameIgnoringCaseOrByAnonymousSubscription() throws Exception {
        associateDevice("camille", "cAMILLE");
        associateDevice("anonyme", null);
        associateDevice("lina", "Lina");
        runnerDevice("runner");
        long ticket = ticketIn(PENDING);

        action(ticket, "found", runner("Alex"));

        expectSentTo("camille", "anonyme");
        assertThat(sent).extracting(Sent::payload).containsOnly(new PushNotificationPayload(
                "Ticket #1 trouvé", "Air Max 90 · 8 · Noir est prêt", "/floor", ticket, "ticket-1"));
    }

    @Test
    void outOfStockNotifiesTheAssociate() throws Exception {
        associateDevice("camille", "Camille");
        associateDevice("lina", "Lina");
        long ticket = ticketIn(PENDING);

        action(ticket, "out-of-stock", runner("Alex"));

        expectSentTo("camille");
        assertThat(sent.getFirst().payload()).isEqualTo(new PushNotificationPayload("Ticket #1 en rupture",
                "Air Max 90 · 8 · Noir est en rupture de stock", "/floor", ticket, "ticket-1"));
    }

    @Test
    void proposalNotifiesTheAssociateWithTheAlternative() throws Exception {
        associateDevice("camille", "Camille");
        associateDevice("lina", "Lina");
        long ticket = ticketIn(PENDING);

        action(ticket, "propose-alternative", propose(alternative));

        expectSentTo("camille");
        assertThat(sent.getFirst().payload()).isEqualTo(new PushNotificationPayload("Alternative proposée (#1)",
                "Air Max 90 · 8.5 · Noir proposée", "/floor", ticket, "ticket-1"));
    }

    /** Après acceptation, c'est l'alternative qui est trouvée ou en rupture ; après refus, l'article d'origine. */
    @Test
    void bodyNamesTheVariantActuallyHandled() throws Exception {
        associateDevice("camille", "Camille");

        action(ticketIn(ALTERNATIVE_ACCEPTED), "found", runner("Alex"));
        action(ticketIn(ALTERNATIVE_DECLINED), "found", runner("Alex"));
        action(ticketIn(ALTERNATIVE_ACCEPTED), "out-of-stock", runner("Alex"));
        action(ticketIn(ALTERNATIVE_DECLINED), "out-of-stock", runner("Alex"));

        expectSentTo("camille", "camille", "camille", "camille");
        assertThat(sent).extracting(s -> s.payload().body()).containsExactlyInAnyOrder(
                "Air Max 90 · 8.5 · Noir est prêt",
                "Air Max 90 · 8 · Noir est prêt",
                "Air Max 90 · 8.5 · Noir est en rupture de stock",
                "Air Max 90 · 8 · Noir est en rupture de stock");
    }

    @ParameterizedTest
    @ValueSource(strings = {"found", "out-of-stock", "propose-alternative"})
    void replayDoesNotNotifyAgain(String path) throws Exception {
        associateDevice("camille", "Camille");
        long ticket = ticketIn(PENDING);
        String body = path.equals("propose-alternative") ? propose(alternative) : runner("Alex");

        assertThat(action(ticket, path, body).status()).isEqualTo(200);
        assertThat(action(ticket, path, body).status()).isEqualTo(200);

        expectSentTo("camille");
    }

    @Test
    void rejectedOrUnrelatedActionsDoNotNotify() throws Exception {
        associateDevice("camille", "Camille");
        runnerDevice("runner");
        long proposed = ticketIn(ALTERNATIVE_PROPOSED);
        long found = ticketIn(FOUND);

        assertThat(action(proposed, "found", runner("Alex")).status()).isEqualTo(409);
        assertThat(action(proposed, "alternative-response", accepted(true)).status()).isEqualTo(200);
        assertThat(action(found, "complete", null).status()).isEqualTo(200);
        assertThat(action(ticketIn(PENDING), "cancel", null).status()).isEqualTo(200);

        expectSentTo();
    }

    // --- post-commit, asynchrone, tolérant aux pannes ---

    @Test
    void nothingIsSentBeforeCommit() throws Exception {
        runnerDevice("r");
        associateDevice("camille", "Camille");
        long ticket = ticketIn(PENDING);

        tx.executeWithoutResult(status -> {
            assertThat(call(() -> createTicket(storeId, requested)).status()).isEqualTo(201);
            assertThat(call(() -> action(ticket, "found", runner("Alex"))).status()).isEqualTo(200);
            expectSentTo();
        });

        expectSentTo("r", "camille");
    }

    @Test
    void nothingIsSentOnRollback() throws Exception {
        runnerDevice("r");
        associateDevice("camille", "Camille");
        long ticket = ticketIn(PENDING);

        tx.executeWithoutResult(status -> {
            assertThat(call(() -> createTicket(storeId, requested)).status()).isEqualTo(201);
            assertThat(call(() -> action(ticket, "found", runner("Alex"))).status()).isEqualTo(200);
            status.setRollbackOnly();
        });

        expectSentTo();
    }

    @Test
    void goneSubscriptionsArePurged() throws Exception {
        runnerDevice("parti");
        runnerDevice("vivant");
        runnerDevice("en-echec");
        behaviours.put("parti", () -> PushSendResult.GONE);
        behaviours.put("en-echec", () -> PushSendResult.FAILED);

        createTicket(storeId, requested);

        expectSentTo("parti", "vivant", "en-echec");
        await().atMost(Duration.ofSeconds(5)).until(() -> subscriptionCount("parti") == 0);
        assertThat(subscriptionCount("vivant")).isEqualTo(1);
        assertThat(subscriptionCount("en-echec")).isEqualTo(1);
    }

    @Test
    void aFailingSenderAffectsNeitherTheRequestNorTheOthers() throws Exception {
        runnerDevice("casse");
        runnerDevice("ok");
        behaviours.put("casse", () -> {
            throw new IllegalStateException("panne simulée");
        });

        assertThat(createTicket(storeId, requested).status()).isEqualTo(201);

        expectSentTo("casse", "ok");
        assertThat(subscriptionCount("casse")).isEqualTo(1);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
    }

    @Test
    void aSlowSubscriberBlocksNeitherTheRequestNorTheOthers() throws Exception {
        runnerDevice("lent");
        runnerDevice("ok");
        CountDownLatch release = new CountDownLatch(1);
        behaviours.put("lent", () -> {
            call(() -> release.await(20, TimeUnit.SECONDS));
            return PushSendResult.SENT;
        });

        try {
            // La réponse arrive alors que l'envoi « lent » est toujours en cours.
            assertThat(createTicket(storeId, requested).status()).isEqualTo(201);
            expectSentTo("lent", "ok");
        } finally {
            release.countDown();
        }
    }
}
