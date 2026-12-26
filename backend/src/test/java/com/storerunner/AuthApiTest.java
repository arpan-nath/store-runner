package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.JwtService;
import com.storerunner.config.JwtProperties;
import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

/** Magasins publics, connexion par PIN, JWT et CORS. */
class AuthApiTest extends IntegrationTest {

    private static final String ISO_MILLIS = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z";

    @LocalServerPort private int port;
    private String code;

    @BeforeEach
    void readCode() {
        code = codeOf(storeId);
    }

    private void expectError(ResultActions result, int httpStatus, String errorCode) throws Exception {
        result.andExpect(status().is(httpStatus))
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$.code").value(errorCode))
                .andExpect(jsonPath("$.message").isNotEmpty())
                .andExpect(jsonPath("$.timestamp").value(matchesPattern(ISO_MILLIS)));
    }

    private ResultActions login(String json, String ip) throws Exception {
        return anonymous.perform(post("/api/v1/auth/pin-login").contentType(MediaType.APPLICATION_JSON).content(json)
                .with(request -> {
                    request.setRemoteAddr(ip);
                    return request;
                }));
    }

    private ResultActions login(String storeCode, String pin, String ip) throws Exception {
        return login("{\"storeCode\":\"" + storeCode + "\",\"pin\":\"" + pin + "\"}", ip);
    }

    private ResultActions me(String authorization) throws Exception {
        return anonymous.perform(get("/api/v1/auth/me").header("Authorization", authorization));
    }

    // --- magasins ---

    @Test
    void storesArePublicAndSortedByCode() throws Exception {
        String body = anonymous.perform(get("/api/v1/stores")).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$.items[0].length()").value(3))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        List<String> codes = new ArrayList<>();
        JsonNode items = mapper.readTree(body).get("items");
        items.forEach(store -> codes.add(store.get("code").asText()));

        assertThat(codes).contains("LAV-01", "MTL-01", code).isSorted();
        assertThat(items.get(codes.indexOf("LAV-01")).get("name").asText()).isEqualTo("Carrefour Laval");
        assertThat(items.get(codes.indexOf(code)).get("id").asLong()).isEqualTo(storeId);
    }

    // --- pin-login ---

    @ParameterizedTest
    @EnumSource(StaffRole.class)
    void everyRoleLogsInAndGetsAUsableToken(StaffRole role) throws Exception {
        long staff = newStaff(storeId, "Lou", role, "123456", true);
        newStaff(storeId, "Autre", StaffRole.RUNNER, "4321", true);

        String body = login("  " + code.toLowerCase() + " ", "123456", "10.0.0.1")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$.expiresAt").value(matchesPattern(ISO_MILLIS)))
                .andExpect(jsonPath("$.staff.length()").value(6))
                .andExpect(jsonPath("$.staff.id").value(staff))
                .andExpect(jsonPath("$.staff.storeId").value(storeId))
                .andExpect(jsonPath("$.staff.storeCode").value(code))
                .andExpect(jsonPath("$.staff.storeName").value("Magasin test"))
                .andExpect(jsonPath("$.staff.name").value("Lou"))
                .andExpect(jsonPath("$.staff.role").value(role.name()))
                .andReturn().getResponse().getContentAsString();

        JsonNode reply = mapper.readTree(body);
        assertThat(Duration.between(Instant.now(), Instant.parse(reply.get("expiresAt").asText())))
                .isBetween(Duration.ofHours(12).minusMinutes(1), Duration.ofHours(12));
        String me = me("Bearer " + reply.get("token").asText()).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(mapper.readTree(me)).isEqualTo(reply.get("staff"));
    }

    @ParameterizedTest
    @CsvSource({
        "MTL-01,1111,Camille,ASSOCIATE", "MTL-01,2222,Alex,RUNNER", "MTL-01,9999,Arpan,MANAGER",
        "LAV-01,1111,Lina,ASSOCIATE", "LAV-01,2222,Sam,RUNNER", "LAV-01,9999,Arpan,MANAGER"
    })
    void demoStaffCanLogIn(String store, String pin, String name, String role) throws Exception {
        login(store, pin, "10.1.0.1").andExpect(status().isOk())
                .andExpect(jsonPath("$.staff.storeCode").value(store))
                .andExpect(jsonPath("$.staff.name").value(name))
                .andExpect(jsonPath("$.staff.role").value(role));
    }

    @Test
    void invalidCredentials() throws Exception {
        newStaff(storeId, "Parti", StaffRole.MANAGER, "5555", false);
        long otherStore = newStore();
        newStaff(otherStore, "Ailleurs", StaffRole.RUNNER, "6666", true);

        expectError(login(code, "0000", "10.0.0.1"), 401, "INVALID_CREDENTIALS");
        expectError(login(code, "5555", "10.0.0.1"), 401, "INVALID_CREDENTIALS");
        expectError(login(code, "6666", "10.0.0.1"), 401, "INVALID_CREDENTIALS");
        expectError(login("INCONNU-" + storeId, "6666", "10.0.0.1"), 401, "INVALID_CREDENTIALS");
    }

    @Test
    void loginValidation() throws Exception {
        String valid = "\"storeCode\":\"" + code + "\"";
        for (String json : List.of("", "{}", "[]", "{" + valid + "}", "{\"pin\":\"1234\"}",
                "{\"storeCode\":\"  \",\"pin\":\"1234\"}", "{\"storeCode\":null,\"pin\":\"1234\"}",
                "{" + valid + ",\"pin\":\"123\"}", "{" + valid + ",\"pin\":\"1234567\"}",
                "{" + valid + ",\"pin\":\"12a4\"}", "{" + valid + ",\"pin\":\" 1234\"}",
                "{" + valid + ",\"pin\":\"1234\\n\"}", "{" + valid + ",\"pin\":1234}")) {
            expectError(login(json, "10.0.0.1"), 400, "VALIDATION_ERROR");
        }
    }

    // --- limitation des tentatives ---

    @Test
    void tenFailuresBlockTheStoreAndIpPair() throws Exception {
        newStaff(storeId, "Lou", StaffRole.RUNNER, "1234", true);
        long otherStore = newStore();
        newStaff(otherStore, "Zoe", StaffRole.RUNNER, "1234", true);
        for (int i = 0; i < 10; i++) {
            expectError(login(code, "0000", "10.0.0.1"), 401, "INVALID_CREDENTIALS");
        }

        expectError(login(code, "0000", "10.0.0.1"), 429, "RATE_LIMITED");
        // Même le bon PIN est refusé, quelle que soit l'écriture du code magasin.
        expectError(login(" " + code.toLowerCase(), "1234", "10.0.0.1"), 429, "RATE_LIMITED");

        login(code, "1234", "10.0.0.2").andExpect(status().isOk());
        login(codeOf(otherStore), "1234", "10.0.0.1").andExpect(status().isOk());
    }

    @Test
    void successResetsTheCounterAndInvalidRequestsDoNotCount() throws Exception {
        newStaff(storeId, "Lou", StaffRole.RUNNER, "1234", true);
        for (int round = 0; round < 2; round++) {
            for (int i = 0; i < 9; i++) {
                expectError(login(code, "0000", "10.0.0.1"), 401, "INVALID_CREDENTIALS");
                expectError(login(code, "0", "10.0.0.1"), 400, "VALIDATION_ERROR");
            }
            login(code, "1234", "10.0.0.1").andExpect(status().isOk());
        }
    }

    // --- JWT ---

    @Test
    void missingExpiredForgedOrMalformedTokensAreUnauthorized() throws Exception {
        AuthenticatedStaff staff = new AuthenticatedStaff(
                newStaff(storeId, "Lou", StaffRole.RUNNER, "1234", true), storeId, code, "Lou", StaffRole.RUNNER);
        Clock yesterday = Clock.fixed(Instant.now().minus(Duration.ofDays(1)), ZoneOffset.UTC);
        String expired = new JwtService(new JwtProperties(null, 12), yesterday).issue(staff).token();
        String forged = new JwtService(new JwtProperties("x".repeat(32), 12), Clock.systemUTC()).issue(staff).token();
        String valid = jwt.issue(staff).token();

        me("Bearer " + valid).andExpect(status().isOk()).andExpect(jsonPath("$.name").value("Lou"));
        me("bearer " + valid).andExpect(status().isOk());
        expectError(anonymous.perform(get("/api/v1/auth/me")), 401, "UNAUTHORIZED");
        for (String header : List.of("Bearer " + expired, "Bearer " + forged, "Bearer abc", "Bearer ", "Bearer",
                "Basic " + valid, valid, "")) {
            expectError(me(header), 401, "UNAUTHORIZED");
        }
    }

    @Test
    void everyOtherApiRouteRequiresAToken() throws Exception {
        for (String path : List.of("/products?storeId=" + storeId, "/tickets?storeId=" + storeId,
                "/stores/" + storeId + "/stats/today", "/push/vapid-public-key", "/admin/staff", "/inconnu",
                "/auth/pin-login", "/health/", "/stores/")) {
            expectError(anonymous.perform(get("/api/v1" + path)), 401, "UNAUTHORIZED");
        }
        expectError(anonymous.perform(delete("/api/v1/tickets")), 401, "UNAUTHORIZED");
        expectError(anonymous.perform(post("/api/v1/tickets").contentType(MediaType.APPLICATION_JSON).content("{}")),
                401, "UNAUTHORIZED");
        // Un jeton invalide ne gêne pas les routes publiques.
        anonymous.perform(get("/api/v1/health").header("Authorization", "Bearer abc")).andExpect(status().isOk());
    }

    /** Sur le vrai conteneur : aucune écriture détournée de l'URL ne contourne le filtre. */
    @ParameterizedTest
    @ValueSource(strings = {"/api/v1/admin/staff", "/api/v1/admin/staff;x=1", "/api;x=1/v1/admin/staff",
        "//api/v1/admin/staff", "/api//v1/admin/staff", "/%61pi/v1/admin/staff", "/api/v1/health/../admin/staff",
        "/api/v1/health/%2e%2e/admin/staff", "/ws/../api/v1/admin/staff", "/API/v1/admin/staff"})
    void disguisedUrlsNeverReachAProtectedEndpoint(String path) throws Exception {
        try (Socket socket = new Socket("localhost", port)) {
            socket.setSoTimeout(5000);
            socket.getOutputStream().write(("GET " + path + " HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
                    .getBytes(StandardCharsets.US_ASCII));
            String response = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            assertThat(response).matches("(?s)HTTP/1\\.1 (400|401|404) .*").doesNotContain("\"items\"");
        }
    }

    @Test
    void tokenStopsWorkingWhenTheMemberIsDeactivatedOrChangesRole() throws Exception {
        String deactivated = token(storeId, StaffRole.RUNNER, "Parti");
        String promoted = token(storeId, StaffRole.RUNNER, "Promu");
        me("Bearer " + deactivated).andExpect(status().isOk());
        me("Bearer " + promoted).andExpect(status().isOk());

        jdbc.update("UPDATE staff_members SET is_active = FALSE WHERE store_id = ? AND name = 'Parti'", storeId);
        jdbc.update("UPDATE staff_members SET role = 'ASSOCIATE' WHERE store_id = ? AND name = 'Promu'", storeId);

        expectError(me("Bearer " + deactivated), 401, "UNAUTHORIZED");
        expectError(me("Bearer " + promoted), 401, "UNAUTHORIZED");
    }

    // --- CORS ---

    @ParameterizedTest
    @ValueSource(strings = {"GET", "POST", "PATCH", "DELETE"})
    void preflightAllowsTheAuthorizationHeaderWithoutAToken(String method) throws Exception {
        anonymous.perform(options("/api/v1/admin/staff").header("Origin", "http://localhost:3000")
                        .header("Access-Control-Request-Method", method)
                        .header("Access-Control-Request-Headers", "authorization, content-type"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:3000"))
                .andExpect(header().string("Access-Control-Allow-Methods", containsString(method)))
                .andExpect(header().string("Access-Control-Allow-Headers", containsString("authorization")));
    }

    /** Sans en-tête CORS, le navigateur masquerait le 401 au frontend. */
    @Test
    void unauthorizedResponsesAreReadableCrossOrigin() throws Exception {
        expectError(anonymous.perform(get("/api/v1/auth/me").header("Origin", "http://localhost:3000"))
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:3000")),
                401, "UNAUTHORIZED");
    }
}
