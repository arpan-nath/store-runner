package com.storerunner.auth;

import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * 10 échecs par fenêtre glissante de 5 minutes et par (storeCode, ip), en mémoire de cette instance.
 *
 * <p>Une tentative compte comme un échec dès {@link #acquire}, avant la vérification BCrypt : des requêtes
 * simultanées ne peuvent donc pas dépasser la limite. Le succès remet le compteur à zéro.
 */
@Component
public class LoginRateLimiter {

    static final int MAX_FAILURES = 10;
    static final Duration WINDOW = Duration.ofMinutes(5);
    private static final Duration PURGE_INTERVAL = Duration.ofMinutes(1);

    private record Key(String storeCode, String ip) {}

    /** Tentative comptée ; {@link #cancel()} la retire si elle n'a pas pu être évaluée. */
    public final class Attempt {
        private final Key key;
        private final Instant at;

        private Attempt(Key key, Instant at) {
            this.key = key;
            this.at = at;
        }

        public void cancel() {
            synchronized (LoginRateLimiter.this) {
                Deque<Attempt> attempts = failures.get(key);
                if (attempts != null) {
                    attempts.remove(this);
                }
            }
        }
    }

    private final Clock clock;
    private final Map<Key, Deque<Attempt>> failures = new HashMap<>();
    private Instant lastPurge;

    public LoginRateLimiter(Clock clock) {
        this.clock = clock;
        this.lastPurge = clock.instant();
    }

    /** Refuse la tentative (429) si la limite est atteinte ; un refus ne prolonge pas le blocage. */
    public synchronized Attempt acquire(String storeCode, String ip) {
        Instant now = clock.instant();
        purge(now);
        Key key = new Key(storeCode, ip);
        Deque<Attempt> attempts = failures.computeIfAbsent(key, ignored -> new ArrayDeque<>());
        dropExpired(attempts, now);
        if (attempts.size() >= MAX_FAILURES) {
            throw new ApiException(ErrorCode.RATE_LIMITED, "Trop de tentatives échouées. Réessayer plus tard.");
        }
        Attempt attempt = new Attempt(key, now);
        attempts.addLast(attempt);
        return attempt;
    }

    public synchronized void reset(String storeCode, String ip) {
        failures.remove(new Key(storeCode, ip));
    }

    synchronized int trackedKeys() {
        return failures.size();
    }

    /** Des codes magasin arbitraires ne doivent pas faire grossir la table indéfiniment. */
    private void purge(Instant now) {
        if (now.isBefore(lastPurge.plus(PURGE_INTERVAL))) {
            return;
        }
        lastPurge = now;
        failures.values().removeIf(attempts -> {
            dropExpired(attempts, now);
            return attempts.isEmpty();
        });
    }

    private static void dropExpired(Deque<Attempt> attempts, Instant now) {
        while (!attempts.isEmpty() && !attempts.getFirst().at.plus(WINDOW).isAfter(now)) {
            attempts.removeFirst();
        }
    }
}
