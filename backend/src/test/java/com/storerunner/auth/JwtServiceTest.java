package com.storerunner.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.storerunner.config.JwtProperties;
import com.storerunner.domain.StaffRole;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import org.jose4j.jws.JsonWebSignature;
import org.jose4j.jwt.JwtClaims;
import org.jose4j.keys.HmacKey;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** Émission et vérification des JWT HS256. */
@ExtendWith(OutputCaptureExtension.class)
class JwtServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-26T02:20:00.123Z");
    private static final String SECRET = "un-secret-de-test-d-au-moins-32-octets!";
    private static final AuthenticatedStaff ALEX = new AuthenticatedStaff(7, 1, "MTL-01", "Alex é", StaffRole.RUNNER);

    private static JwtService service(String secret, Instant now) {
        return new JwtService(new JwtProperties(secret, 12), Clock.fixed(now, ZoneOffset.UTC));
    }

    private static void assertRejected(JwtService service, String token) {
        assertThatThrownBy(() -> service.verify(token)).isInstanceOfSatisfying(
                ApiException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.UNAUTHORIZED));
    }

    @Test
    void issuedTokenCarriesTheContractClaims() throws Exception {
        JwtService.IssuedToken issued = service(SECRET, NOW).issue(ALEX);

        assertThat(issued.expiresAt()).isEqualTo(Instant.parse("2026-12-26T14:20:00Z"));
        String[] parts = issued.token().split("\\.");
        assertThat(decode(parts[0])).contains("\"alg\":\"HS256\"");
        JwtClaims claims = JwtClaims.parse(decode(parts[1]));
        assertThat(claims.getClaimNames())
                .containsExactlyInAnyOrder("sub", "storeId", "storeCode", "name", "role", "iat", "exp");
        assertThat(claims.getSubject()).isEqualTo("7");
        assertThat(claims.getClaimValue("storeId", Long.class)).isEqualTo(1);
        assertThat(claims.getIssuedAt().getValue()).isEqualTo(NOW.getEpochSecond());
        assertThat(service(SECRET, NOW).verify(issued.token())).isEqualTo(ALEX);
    }

    @Test
    void tokenExpiresExactlyAtExp() {
        JwtService.IssuedToken issued = service(SECRET, NOW).issue(ALEX);
        assertThat(service(SECRET, issued.expiresAt().minusSeconds(1)).verify(issued.token())).isEqualTo(ALEX);
        assertRejected(service(SECRET, issued.expiresAt()), issued.token());
        assertRejected(service(SECRET, NOW.plus(Duration.ofDays(30))), issued.token());
    }

    @Test
    void forgedTokensAreRejected() throws Exception {
        JwtService service = service(SECRET, NOW);
        assertRejected(service, service("un-autre-secret-de-plus-de-32-octets!!", NOW).issue(ALEX).token());

        String[] parts = service.issue(ALEX).token().split("\\.");
        String manager = encode(decode(parts[1]).replace("RUNNER", "MANAGER"));
        assertRejected(service, parts[0] + "." + manager + "." + parts[2]);
        assertRejected(service, encode("{\"alg\":\"none\"}") + "." + parts[1] + ".");
        for (String malformed : new String[] {"", "abc", "a.b.c", parts[0] + "." + parts[1]}) {
            assertRejected(service, malformed);
        }
    }

    /** Bien signé, mais claims manquants ou inexploitables : 401, jamais 500. */
    @ParameterizedTest
    @ValueSource(strings = {
        "{\"exp\":9999999999}",
        "{\"sub\":\"7\",\"storeId\":1,\"storeCode\":\"M\",\"name\":\"A\",\"role\":\"RUNNER\"}",
        "{\"sub\":\"x\",\"storeId\":1,\"storeCode\":\"M\",\"name\":\"A\",\"role\":\"RUNNER\",\"exp\":9999999999}",
        "{\"sub\":\"7\",\"storeId\":\"1\",\"storeCode\":\"M\",\"name\":\"A\",\"role\":\"RUNNER\",\"exp\":9999999999}",
        "{\"sub\":\"7\",\"storeId\":1,\"storeCode\":\"M\",\"name\":\"A\",\"role\":\"ADMIN\",\"exp\":9999999999}"
    })
    void signedTokensWithUnusableClaimsAreRejected(String claims) throws Exception {
        JsonWebSignature jws = new JsonWebSignature();
        jws.setAlgorithmHeaderValue("HS256");
        jws.setPayload(claims);
        jws.setKey(new HmacKey(SECRET.getBytes(StandardCharsets.UTF_8)));
        assertRejected(service(SECRET, NOW), jws.getCompactSerialization());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  ", JwtProperties.DEV_SECRET})
    void missingOrDefaultSecretFallsBackWithAWarning(String secret, CapturedOutput output) {
        JwtService service = service(secret, NOW);
        assertThat(output).contains("WARN").contains("JWT_SECRET");
        assertThat(service.verify(service.issue(ALEX).token())).isEqualTo(ALEX);
    }

    @Test
    void realSecretDoesNotWarnAndIsNeverPrinted(CapturedOutput output) {
        service(SECRET, NOW);
        assertThat(output).doesNotContain("JWT_SECRET");
        assertThat(new JwtProperties(SECRET, 12).toString()).doesNotContain(SECRET);
    }

    @Test
    void invalidConfigurationFailsAtStartup() {
        assertThatThrownBy(() -> new JwtProperties("trop-court", 12)).hasMessageContaining("JWT_SECRET");
        assertThatThrownBy(() -> new JwtProperties(SECRET, 0)).hasMessageContaining("JWT_EXPIRATION_HOURS");
    }

    private static String decode(String part) {
        return new String(Base64.getUrlDecoder().decode(part), StandardCharsets.UTF_8);
    }

    private static String encode(String json) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(json.getBytes(StandardCharsets.UTF_8));
    }
}
