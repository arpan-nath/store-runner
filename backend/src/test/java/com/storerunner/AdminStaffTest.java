package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.bcrypt.BCrypt;

/** Gestion de l'équipe par un MANAGER. Le magasin de test a déjà un manager actif : {@code Morgan}. */
class AdminStaffTest extends IntegrationTest {

    private Reply list() throws Exception {
        var response = mvc.perform(get("/api/v1/admin/staff")).andReturn().getResponse();
        return new Reply(response.getStatus(), mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8)));
    }

    private Reply create(String name, String role, String pin) throws Exception {
        return postJson("/admin/staff",
                "{\"name\":\"" + name + "\",\"role\":\"" + role + "\",\"pin\":\"" + pin + "\"}");
    }

    private Reply update(long id, String json) throws Exception {
        var response = mvc.perform(patch("/api/v1/admin/staff/" + id)
                .contentType(MediaType.APPLICATION_JSON).content(json)).andReturn().getResponse();
        return new Reply(response.getStatus(), mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8)));
    }

    private static void assertError(Reply reply, int status, String code) {
        assertThat(reply.status()).isEqualTo(status);
        assertThat(reply.code()).isEqualTo(code);
        assertThat(reply.body()).hasSize(3);
    }

    private long morgan() {
        return jdbc.queryForObject("SELECT id FROM staff_members WHERE store_id = ? AND name = ?",
                Long.class, storeId, MANAGER_NAME);
    }

    private int staffCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM staff_members WHERE store_id = ?", Integer.class, storeId);
    }

    private String hashOf(long id) {
        return jdbc.queryForObject("SELECT pin_hash FROM staff_members WHERE id = ?", String.class, id);
    }

    private static List<String> fields(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }

    @Test
    void listIsScopedSortedAndNeverExposesTheHash() throws Exception {
        newStaff(storeId, "zoe", StaffRole.RUNNER, "1234", true);
        newStaff(storeId, "Alex", StaffRole.ASSOCIATE, "4321", false);
        newStaff(newStore(), "Ailleurs", StaffRole.RUNNER, "1234", true);

        Reply reply = list();

        assertThat(reply.status()).isEqualTo(200);
        assertThat(fields(reply.body())).containsExactly("storeId", "items");
        assertThat(reply.body().get("storeId").asLong()).isEqualTo(storeId);
        List<String> names = new ArrayList<>();
        reply.body().get("items").forEach(s -> names.add(s.get("name").asText() + ":" + s.get("isActive")));
        assertThat(names).containsExactly("Alex:false", "Morgan:true", "zoe:true");
        assertThat(fields(reply.body().at("/items/0")))
                .containsExactly("id", "storeId", "name", "role", "isActive", "createdAt", "updatedAt");
        assertThat(reply.body().toString()).doesNotContain("$2a$").doesNotContainIgnoringCase("pin");
    }

    @Test
    void createdMemberIsReturnedStoredHashedAndListed() throws Exception {
        Reply reply = create("  Lou ", "RUNNER", "123456");

        assertThat(reply.status()).isEqualTo(201);
        assertThat(fields(reply.body()))
                .containsExactly("id", "storeId", "name", "role", "isActive", "createdAt", "updatedAt");
        assertThat(reply.body().get("name").asText()).isEqualTo("Lou");
        assertThat(reply.body().get("role").asText()).isEqualTo("RUNNER");
        assertThat(reply.body().get("isActive").asBoolean()).isTrue();
        assertThat(BCrypt.checkpw("123456", hashOf(reply.body().get("id").asLong()))).isTrue();
        assertThat(list().body().at("/items/0")).isEqualTo(reply.body());
        assertThat(postJson("/auth/pin-login", "{\"storeCode\":\"%s\",\"pin\":\"123456\"}".formatted(codeOf(storeId)))
                .body().at("/staff/name").asText()).isEqualTo("Lou");
    }

    @Test
    void nameIsUniqueInTheStoreIgnoringCaseEvenForInactiveMembers() throws Exception {
        newStaff(storeId, "Lou", StaffRole.RUNNER, "1234", false);
        newStaff(newStore(), "Sam", StaffRole.RUNNER, "1234", true);

        assertError(create(" lOU ", "RUNNER", "5678"), 409, "STAFF_NAME_EXISTS");
        assertThat(create("Sam", "RUNNER", "5678").status()).isEqualTo(201);
    }

    @Test
    void pinIsUniqueAmongActiveMembersOfTheStore() throws Exception {
        newStaff(storeId, "Actif", StaffRole.RUNNER, "1234", true);
        newStaff(storeId, "Inactif", StaffRole.RUNNER, "5678", false);
        newStaff(newStore(), "Ailleurs", StaffRole.RUNNER, "2468", true);

        assertError(create("A", "RUNNER", "1234"), 409, "PIN_ALREADY_IN_USE");
        assertThat(create("B", "RUNNER", "5678").status()).isEqualTo(201);
        assertThat(create("C", "RUNNER", "2468").status()).isEqualTo(201);
    }

    @Test
    void createValidation() throws Exception {
        String template = "{\"name\":%s,\"role\":%s,\"pin\":%s}";
        for (String json : List.of("", "{}", "[]",
                template.formatted("null", "\"RUNNER\"", "\"1234\""),
                template.formatted("\"  \"", "\"RUNNER\"", "\"1234\""),
                template.formatted("\"" + "x".repeat(81) + "\"", "\"RUNNER\"", "\"1234\""),
                template.formatted("\"A\"", "null", "\"1234\""),
                template.formatted("\"A\"", "\"ADMIN\"", "\"1234\""),
                template.formatted("\"A\"", "0", "\"1234\""),
                template.formatted("\"A\"", "\"RUNNER\"", "null"),
                template.formatted("\"A\"", "\"RUNNER\"", "\"123\""),
                template.formatted("\"A\"", "\"RUNNER\"", "\"1234567\""),
                template.formatted("\"A\"", "\"RUNNER\"", "\"12 34\""),
                template.formatted("\"A\"", "\"RUNNER\"", "1234"))) {
            assertError(postJson("/admin/staff", json), 400, "VALIDATION_ERROR");
        }
        assertThat(staffCount()).isEqualTo(1);
        assertThat(create("x".repeat(80), "RUNNER", "1234").status()).isEqualTo(201);
    }

    @Test
    void partialUpdateOnlyTouchesTheGivenFields() throws Exception {
        long lou = newStaff(storeId, "Lou", StaffRole.RUNNER, "1234", true);
        String hash = hashOf(lou);

        JsonNode renamed = update(lou, "{\"name\":\" Louise \"}").body();
        assertThat(renamed.get("name").asText()).isEqualTo("Louise");
        assertThat(renamed.get("role").asText()).isEqualTo("RUNNER");
        assertThat(renamed.get("isActive").asBoolean()).isTrue();
        assertThat(fields(renamed)).doesNotContain("pin", "pinHash");
        assertThat(hashOf(lou)).isEqualTo(hash);

        assertThat(update(lou, "{\"role\":\"ASSOCIATE\",\"isActive\":false}").body().get("isActive").asBoolean(true))
                .isFalse();
        JsonNode body = update(lou, "{\"pin\":\"4321\",\"isActive\":true}").body();
        assertThat(body.get("role").asText()).isEqualTo("ASSOCIATE");
        assertThat(body.get("name").asText()).isEqualTo("Louise");
        assertThat(BCrypt.checkpw("4321", hashOf(lou))).isTrue();
    }

    /** Garder son propre nom (autre casse) ou son propre PIN n'est pas un conflit. */
    @Test
    void aMemberDoesNotConflictWithItself() throws Exception {
        long lou = newStaff(storeId, "Lou", StaffRole.RUNNER, "1234", true);
        assertThat(update(lou, "{\"name\":\"LOU\",\"pin\":\"1234\",\"isActive\":true}").status()).isEqualTo(200);
    }

    @Test
    void updateConflicts() throws Exception {
        newStaff(storeId, "Sam", StaffRole.RUNNER, "1234", true);
        long lou = newStaff(storeId, "Lou", StaffRole.RUNNER, "5678", true);

        assertError(update(lou, "{\"name\":\"SAM\"}"), 409, "STAFF_NAME_EXISTS");
        assertError(update(lou, "{\"pin\":\"1234\"}"), 409, "PIN_ALREADY_IN_USE");
        assertThat(BCrypt.checkpw("5678", hashOf(lou))).isTrue();
    }

    @Test
    void updateErrors() throws Exception {
        long foreign = newStaff(newStore(), "Ailleurs", StaffRole.RUNNER, "1234", true);
        assertError(update(foreign, "{\"name\":\"X\"}"), 403, "FORBIDDEN");
        assertError(update(999999999, "{\"name\":\"X\"}"), 404, "STAFF_NOT_FOUND");
        for (String json : List.of("", "{}", "{\"name\":\" \"}", "{\"name\":\"" + "x".repeat(81) + "\"}",
                "{\"role\":\"ADMIN\"}", "{\"pin\":\"12\"}", "{\"isActive\":\"oui\"}")) {
            assertError(update(morgan(), json), 400, "VALIDATION_ERROR");
        }
    }

    // --- réactivation ---

    /** Le PIN d'un membre inactif peut être repris : le réactiver tel quel créerait un doublon. */
    @Test
    void reactivationWithATakenPinIsAConflict() throws Exception {
        long first = create("Premier", "RUNNER", "1234").body().get("id").asLong();
        assertThat(update(first, "{\"isActive\":false}").status()).isEqualTo(200);
        long second = create("Second", "RUNNER", "1234").body().get("id").asLong();

        assertError(update(first, "{\"isActive\":true}"), 409, "PIN_ALREADY_IN_USE");
        assertError(update(first, "{\"isActive\":true,\"pin\":\"1234\"}"), 409, "PIN_ALREADY_IN_USE");
        assertThat(update(first, "{\"isActive\":true,\"pin\":\"5678\"}").status()).isEqualTo(200);

        // Même chose quand le PIN a été repris par une modification, ou choisi pendant l'inactivité.
        update(first, "{\"isActive\":false}");
        assertThat(update(second, "{\"pin\":\"5678\"}").status()).isEqualTo(200);
        assertError(update(first, "{\"isActive\":true}"), 409, "PIN_ALREADY_IN_USE");
        long third = create("Troisieme", "RUNNER", "2468").body().get("id").asLong();
        update(third, "{\"isActive\":false}");
        assertThat(update(third, "{\"pin\":\"5678\"}").status()).isEqualTo(200);
        assertError(update(third, "{\"isActive\":true}"), 409, "PIN_ALREADY_IN_USE");

        update(second, "{\"isActive\":false}");
        assertThat(update(first, "{\"isActive\":true}").status()).isEqualTo(200);
    }

    // --- dernier manager ---

    @ParameterizedTest
    @ValueSource(strings = {"{\"isActive\":false}", "{\"role\":\"RUNNER\"}", "{\"role\":\"ASSOCIATE\",\"isActive\":false}"})
    void theLastActiveManagerCannotLeave(String json) throws Exception {
        newStaff(storeId, "Inactif", StaffRole.MANAGER, "1234", false);
        newStaff(newStore(), "Ailleurs", StaffRole.MANAGER, "1234", true);

        assertError(update(morgan(), json), 409, "LAST_MANAGER_REQUIRED");

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM staff_members WHERE id = ? AND role = 'MANAGER' "
                + "AND is_active = TRUE", Integer.class, morgan())).isEqualTo(1);
        assertThat(update(morgan(), "{\"name\":\"Morgane\",\"role\":\"MANAGER\",\"isActive\":true}").status())
                .isEqualTo(200);
    }

    @Test
    void aManagerCanLeaveWhenAnotherIsActive() throws Exception {
        long second = newStaff(storeId, "Second", StaffRole.MANAGER, "1234", true);
        assertThat(update(second, "{\"role\":\"RUNNER\"}").status()).isEqualTo(200);
        assertError(update(morgan(), "{\"isActive\":false}"), 409, "LAST_MANAGER_REQUIRED");
    }

    // --- concurrence ---

    private List<Reply> race(Callable<Reply> left, Callable<Reply> right) throws Exception {
        CyclicBarrier start = new CyclicBarrier(2);
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            List<Future<Reply>> futures = new ArrayList<>();
            for (Callable<Reply> call : List.of(left, right)) {
                futures.add(pool.submit(() -> {
                    start.await(5, TimeUnit.SECONDS);
                    return call.call();
                }));
            }
            return List.of(futures.get(0).get(20, TimeUnit.SECONDS), futures.get(1).get(20, TimeUnit.SECONDS));
        }
    }

    @RepeatedTest(5)
    void concurrentCreationsCannotShareAPin() throws Exception {
        assertThat(race(() -> create("A", "RUNNER", "1234"), () -> create("B", "RUNNER", "1234")))
                .extracting(Reply::status).containsExactlyInAnyOrder(201, 409);
    }

    @RepeatedTest(5)
    void concurrentDemotionsLeaveOneManager() throws Exception {
        long second = newStaff(storeId, "Second", StaffRole.MANAGER, "1234", true);
        long first = morgan();

        List<Reply> replies = race(
                () -> update(first, "{\"isActive\":false}"), () -> update(second, "{\"isActive\":false}"));

        // Le jeton utilisé est celui de Morgan : si sa désactivation gagne, la seconde requête peut aussi finir en 401.
        assertThat(replies).extracting(Reply::status).containsOnlyOnce(200);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM staff_members WHERE store_id = ? "
                + "AND role = 'MANAGER' AND is_active = TRUE", Integer.class, storeId)).isEqualTo(1);
    }
}
