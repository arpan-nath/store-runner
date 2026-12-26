package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.config.PushProperties;
import com.storerunner.domain.PushRole;
import com.storerunner.domain.PushSubscription;
import com.storerunner.push.PushNotificationPayload;
import com.storerunner.push.PushSendResult;
import com.storerunner.push.WebPushSender;
import com.storerunner.support.IntegrationTest;
import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * VAPID activé et envoi réel vers un faux service push local. Le message est déchiffré avec la seule
 * cryptographie du JDK (RFC 8291), indépendamment de la bibliothèque d'envoi.
 */
class WebPushSenderTest extends IntegrationTest {

    private static final KeyPair VAPID = p256();
    private static final String PUBLIC_KEY = base64(raw(VAPID.getPublic()));
    private static final String PRIVATE_KEY = base64(fixed(((ECPrivateKey) VAPID.getPrivate()).getS()));
    private static final PushNotificationPayload PAYLOAD =
            new PushNotificationPayload("Titre", "Corps", "/runner", 1L, "ticket-1");

    private record Received(Headers headers, byte[] body) {}

    @DynamicPropertySource
    static void vapid(DynamicPropertyRegistry registry) {
        registry.add("app.push.vapid-public-key", () -> "  " + PUBLIC_KEY + " ");
        registry.add("app.push.vapid-private-key", () -> PRIVATE_KEY);
        registry.add("app.push.vapid-subject", () -> "mailto:test@storerunner.local");
    }

    @Autowired private WebPushSender sender;

    private final KeyPair browser = p256();
    private final byte[] authSecret = "0123456789abcdef".getBytes(StandardCharsets.US_ASCII);
    private final BlockingQueue<Received> received = new LinkedBlockingQueue<>();
    private HttpServer pushService;
    private volatile int answer = 201;

    @BeforeEach
    void startPushService() throws Exception {
        pushService = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        pushService.createContext("/", exchange -> {
            received.add(new Received(exchange.getRequestHeaders(), exchange.getRequestBody().readAllBytes()));
            exchange.sendResponseHeaders(answer, -1);
            exchange.close();
        });
        pushService.start();
    }

    @AfterEach
    void stopPushService() {
        pushService.stop(0);
    }

    private String origin() {
        return "http://localhost:" + pushService.getAddress().getPort();
    }

    private PushSubscription subscription(String endpoint, String p256dh) {
        return new PushSubscription(storeId, PushRole.RUNNER, null, endpoint, p256dh, base64(authSecret), Instant.now());
    }

    private PushSubscription subscription() {
        return subscription(origin() + "/abonne", base64(raw(browser.getPublic())));
    }

    @Test
    void publicKeyIsExposedWhenConfigured() throws Exception {
        mvc.perform(get("/api/v1/push/vapid-public-key"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$.enabled").value(true))
                .andExpect(jsonPath("$.publicKey").value(PUBLIC_KEY));
    }

    @Test
    void ticketReachesTheBrowserEncryptedAndSignedThenGoneEndpointIsPurged() throws Exception {
        String endpoint = origin() + "/" + storeId;
        mvc.perform(post("/api/v1/push/subscribe").contentType(MediaType.APPLICATION_JSON).content("""
                        {"storeId":%d,"role":"RUNNER","endpoint":"%s","keys":{"p256dh":"%s","auth":"%s"}}"""
                        .formatted(storeId, endpoint, base64(raw(browser.getPublic())), base64(authSecret))))
                .andExpect(status().isCreated());

        long ticket = createTicket(storeId, requested).body().get("id").asLong();

        Received push = received.poll(10, TimeUnit.SECONDS);
        assertThat(push).as("requête reçue par le service push").isNotNull();
        assertThat(push.headers().getFirst("Content-Encoding")).isEqualTo("aes128gcm");
        assertThat(push.headers().getFirst("Urgency")).isEqualTo("high");
        assertThat(Integer.parseInt(push.headers().getFirst("TTL"))).isPositive();
        assertVapid(push.headers().getFirst("Authorization"));
        JsonNode payload = mapper.readTree(decrypt(push.body()));
        assertThat(payload).isEqualTo(mapper.readTree("""
                {"title":"Nouveau ticket #1","body":"Air Max 90 · 8 · Noir (A-12)","url":"/runner",
                 "ticketId":%d,"tag":"ticket-1"}""".formatted(ticket)));

        answer = 410;
        createTicket(storeId, requested);
        await().atMost(Duration.ofSeconds(10)).until(() -> jdbc.queryForObject(
                "SELECT COUNT(*) FROM push_subscriptions WHERE endpoint = ?", Integer.class, endpoint) == 0);
    }

    @ParameterizedTest
    @CsvSource({"200,SENT", "201,SENT", "202,SENT", "404,GONE", "410,GONE", "400,FAILED", "403,FAILED", "413,FAILED",
        "429,FAILED", "500,FAILED"})
    void httpStatusIsTranslated(int httpStatus, PushSendResult expected) {
        answer = httpStatus;
        assertThat(sender.send(subscription(), PAYLOAD)).isEqualTo(expected);
    }

    @Test
    void unusableSubscriptionsFailWithoutThrowing() {
        String key = base64(raw(browser.getPublic()));
        assertThat(sender.send(subscription(origin(), "pas-une-cle"), PAYLOAD)).isEqualTo(PushSendResult.FAILED);
        assertThat(sender.send(subscription("pas une url", key), PAYLOAD)).isEqualTo(PushSendResult.FAILED);
        pushService.stop(0);
        assertThat(sender.send(subscription(), PAYLOAD)).isEqualTo(PushSendResult.FAILED);
    }

    @Test
    void missingOrInvalidVapidKeysNeverCrash() {
        for (PushProperties disabled : new PushProperties[] {
            new PushProperties(null, null, null),
            new PushProperties("", "  ", ""),
            new PushProperties(PUBLIC_KEY, " ", null),
            new PushProperties(" ", PRIVATE_KEY, null)}) {
            assertThat(disabled.enabled()).isFalse();
            assertThat(new WebPushSender(disabled, mapper).send(subscription(), PAYLOAD)).isEqualTo(PushSendResult.SKIPPED);
        }
        PushProperties invalid = new PushProperties("abc", "def", null);
        assertThat(new WebPushSender(invalid, mapper).send(subscription(), PAYLOAD)).isEqualTo(PushSendResult.SKIPPED);
        assertThat(received).isEmpty();
    }

    // --- vérification indépendante : VAPID (RFC 8292) et aes128gcm (RFC 8188, RFC 8291) ---

    private void assertVapid(String authorization) throws Exception {
        assertThat(authorization).startsWith("vapid t=").endsWith("k=" + PUBLIC_KEY);
        String jwt = authorization.substring("vapid t=".length(), authorization.indexOf(','));
        String[] parts = jwt.split("\\.");
        Signature signature = Signature.getInstance("SHA256withECDSAinP1363Format");
        signature.initVerify(VAPID.getPublic());
        signature.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
        assertThat(signature.verify(Base64.getUrlDecoder().decode(parts[2]))).isTrue();
        JsonNode claims = mapper.readTree(Base64.getUrlDecoder().decode(parts[1]));
        // web-push omet le port de l'origine, ce qui est sans effet pour les services réels (443).
        assertThat(claims.get("aud").asText()).isEqualTo("http://localhost");
        assertThat(claims.get("sub").asText()).isEqualTo("mailto:test@storerunner.local");
        assertThat(Instant.ofEpochSecond(claims.get("exp").asLong())).isBetween(
                Instant.now(), Instant.now().plus(Duration.ofHours(24)));
    }

    /** En-tête : sel (16), taille d'enregistrement (4), longueur de clé (1), clé publique éphémère (65). */
    private byte[] decrypt(byte[] message) throws Exception {
        byte[] salt = Arrays.copyOfRange(message, 0, 16);
        byte[] serverKey = Arrays.copyOfRange(message, 21, 21 + message[20]);
        byte[] cipherText = Arrays.copyOfRange(message, 21 + message[20], message.length);

        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(browser.getPrivate());
        agreement.doPhase(publicKey(serverKey), true);
        byte[] info = concat("WebPush: info\0".getBytes(StandardCharsets.US_ASCII), raw(browser.getPublic()), serverKey);
        byte[] keyMaterial = hkdf(authSecret, agreement.generateSecret(), info, 32);
        byte[] key = hkdf(salt, keyMaterial, "Content-Encoding: aes128gcm\0".getBytes(StandardCharsets.US_ASCII), 16);
        byte[] nonce = hkdf(salt, keyMaterial, "Content-Encoding: nonce\0".getBytes(StandardCharsets.US_ASCII), 12);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        byte[] padded = cipher.doFinal(cipherText);
        int end = padded.length - 1;
        while (padded[end] == 0) {
            end--;
        }
        assertThat(padded[end]).as("délimiteur du dernier enregistrement").isEqualTo((byte) 2);
        return Arrays.copyOf(padded, end);
    }

    private static byte[] hkdf(byte[] salt, byte[] input, byte[] info, int length) throws Exception {
        byte[] pseudoRandomKey = hmac(salt, input);
        return Arrays.copyOf(hmac(pseudoRandomKey, concat(info, new byte[] {1})), length);
    }

    private static byte[] hmac(byte[] key, byte[] data) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data);
    }

    private static PublicKey publicKey(byte[] raw) throws Exception {
        ECPoint point = new ECPoint(new BigInteger(1, Arrays.copyOfRange(raw, 1, 33)),
                new BigInteger(1, Arrays.copyOfRange(raw, 33, 65)));
        return KeyFactory.getInstance("EC").generatePublic(
                new ECPublicKeySpec(point, ((ECPublicKey) VAPID.getPublic()).getParams()));
    }

    private static KeyPair p256() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            return generator.generateKeyPair();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Point non compressé : 0x04, X, Y. */
    private static byte[] raw(PublicKey key) {
        ECPoint point = ((ECPublicKey) key).getW();
        return concat(new byte[] {4}, fixed(point.getAffineX()), fixed(point.getAffineY()));
    }

    private static byte[] fixed(BigInteger value) {
        byte[] bytes = value.toByteArray();
        byte[] result = new byte[32];
        int length = Math.min(bytes.length, 32);
        System.arraycopy(bytes, bytes.length - length, result, 32 - length, length);
        return result;
    }

    private static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            out.writeBytes(part);
        }
        return out.toByteArray();
    }

    private static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
