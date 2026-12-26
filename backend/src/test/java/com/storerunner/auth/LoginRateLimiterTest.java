package com.storerunner.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** Fenêtre glissante de 10 échecs / 5 min par (storeCode, ip). */
class LoginRateLimiterTest {

    private static final class MutableClock extends Clock {
        private Instant now = Instant.parse("2026-12-26T02:20:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    private final MutableClock clock = new MutableClock();
    private final LoginRateLimiter limiter = new LoginRateLimiter(clock);

    private void fail(int times) {
        for (int i = 0; i < times; i++) {
            limiter.acquire("MTL-01", "10.0.0.1");
        }
    }

    private void assertBlocked() {
        assertThatThrownBy(() -> limiter.acquire("MTL-01", "10.0.0.1"))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.RATE_LIMITED));
    }

    @Test
    void theEleventhAttemptIsBlockedForThatKeyOnly() {
        fail(10);
        assertBlocked();
        assertThatCode(() -> limiter.acquire("LAV-01", "10.0.0.1")).doesNotThrowAnyException();
        assertThatCode(() -> limiter.acquire("MTL-01", "10.0.0.2")).doesNotThrowAnyException();
    }

    @Test
    void theWindowSlides() {
        fail(5);
        clock.advance(Duration.ofMinutes(3));
        fail(5);
        assertBlocked();

        // Les cinq premiers échecs sortent de la fenêtre, pas les suivants.
        clock.advance(Duration.ofMinutes(2));
        fail(5);
        assertBlocked();
    }

    @Test
    void blockedAttemptsDoNotExtendTheBlock() {
        fail(10);
        clock.advance(Duration.ofMinutes(4));
        assertBlocked();
        clock.advance(Duration.ofMinutes(1));
        fail(10);
    }

    @Test
    void successResetsAndCancelGivesBackOneAttempt() {
        fail(9);
        limiter.reset("MTL-01", "10.0.0.1");
        fail(9);
        limiter.acquire("MTL-01", "10.0.0.1").cancel();
        fail(1);
        assertBlocked();
    }

    /** Les tentatives simultanées ne contournent pas la limite pendant la vérification BCrypt. */
    @Test
    void concurrentAttemptsCannotExceedTheLimit() {
        AtomicInteger allowed = new AtomicInteger();
        try (ExecutorService pool = Executors.newFixedThreadPool(8)) {
            for (int i = 0; i < 200; i++) {
                pool.submit(() -> {
                    limiter.acquire("MTL-01", "10.0.0.1");
                    allowed.incrementAndGet();
                });
            }
        }
        assertThat(allowed).hasValue(10);
    }

    @Test
    void expiredKeysAreForgotten() {
        for (int i = 0; i < 50; i++) {
            limiter.acquire("INCONNU-" + i, "10.0.0.1");
        }
        assertThat(limiter.trackedKeys()).isEqualTo(50);
        clock.advance(Duration.ofMinutes(5));
        limiter.acquire("MTL-01", "10.0.0.1");
        assertThat(limiter.trackedKeys()).isEqualTo(1);
    }
}
