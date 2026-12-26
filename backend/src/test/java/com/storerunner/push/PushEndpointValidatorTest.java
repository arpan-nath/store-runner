package com.storerunner.push;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.config.PushProperties;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

public class PushEndpointValidatorTest {

    private final PushEndpointValidator strict = validator(false);
    private final PushEndpointValidator insecure = validator(true);

    private static PushEndpointValidator validator(boolean allowInsecureEndpoints) {
        return new PushEndpointValidator(new PushProperties(null, null, null, allowInsecureEndpoints));
    }

    /** Partagé avec WebPushTest. */
    public static Stream<String> allowedEndpoints() {
        return Stream.of(
                "https://fcm.googleapis.com/fcm/send/abc:DEF-1_2",
                "https://updates.push.services.mozilla.com/wpush/v2/abc",
                "https://web.push.apple.com/abc",
                "https://api.push.apple.com/abc",
                "https://wns2-bl2p.notify.windows.com/w/?token=abc%2bd",
                "HTTPS://fcm.googleapis.com/fcm/send/abc",
                "https://FCM.GoogleApis.com/fcm/send/abc",
                "https://fcm.googleapis.com:443/fcm/send/abc");
    }

    /** Partagé avec WebPushTest et WebPushSenderTest. */
    public static Stream<String> rejectedEndpoints() {
        return Stream.of(
                // schéma
                "http://fcm.googleapis.com/fcm/send/abc",
                "ftp://fcm.googleapis.com/abc",
                "file:///etc/passwd",
                "//fcm.googleapis.com/abc",
                "https:fcm.googleapis.com/abc",
                "https:///abc",
                "pas une url",
                // hôtes internes
                "https://127.0.0.1/abc",
                "https://10.0.0.1/abc",
                "https://192.168.1.1/abc",
                "http://169.254.169.254/latest/meta-data/",
                "https://169.254.169.254/latest/meta-data/",
                "https://2130706433/abc",
                "https://0x7f.0.0.1/abc",
                "https://[::1]/abc",
                "https://[::ffff:127.0.0.1]/abc",
                "https://localhost/abc",
                "https://localhost:8443/abc",
                "https://backend.railway.internal/abc",
                "https://foo.local/abc",
                // autorité trompeuse
                "https://user:pass@fcm.googleapis.com/abc",
                "https://user@fcm.googleapis.com/abc",
                "https://@fcm.googleapis.com/abc",
                "https://fcm.googleapis.com@evil.example.com/abc",
                "https://fcm.googleapis.com./abc",
                "https://fcm.googleapis.com:8443/abc",
                "https://fcm.googleapis.com:80/abc",
                // hors liste
                "https://evil.example.com/abc",
                "https://evil.example.com/fcm.googleapis.com",
                "https://evilfcm.googleapis.com/abc",
                "https://sub.fcm.googleapis.com/abc",
                "https://fcm.googleapis.com.evil.com/abc",
                "https://web.push.apple.com.evil.com/abc",
                "https://evilpush.apple.com/abc",
                "https://push.services.mozilla.com/abc",
                "https://push.apple.com/abc",
                "https://notify.windows.com/abc");
    }

    @ParameterizedTest
    @MethodSource("allowedEndpoints")
    void acceptsKnownPushServices(String endpoint) {
        assertThat(strict.isAllowed(endpoint)).isTrue();
        assertThat(insecure.isAllowed(endpoint)).isTrue();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @MethodSource("rejectedEndpoints")
    void rejectsEverythingElse(String endpoint) {
        assertThat(strict.isAllowed(endpoint)).isFalse();
    }

    /** L'appelant valide la valeur persistée, déjà débarrassée de ses espaces de bord. */
    @Test
    void doesNotTrimSilently() {
        assertThat(strict.isAllowed(" https://fcm.googleapis.com/abc ")).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://localhost:8081/abc", "https://localhost/abc", "http://127.0.0.1:1/abc",
        "https://127.0.0.1:8443/abc", "http://[::1]:8081/abc"})
    void insecureModeAddsTheLocalMachine(String endpoint) {
        assertThat(insecure.isAllowed(endpoint)).isTrue();
        assertThat(strict.isAllowed(endpoint)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://fcm.googleapis.com/abc", "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/abc", "http://127.0.0.2/abc", "http://backend.railway.internal/abc", "http://foo.local/abc",
        "http://user:pass@localhost/abc", "http://localhost.evil.com/abc", "ftp://localhost/abc",
        "https://evil.example.com/abc"})
    void insecureModeOpensNothingElse(String endpoint) {
        assertThat(insecure.isAllowed(endpoint)).isFalse();
    }
}
