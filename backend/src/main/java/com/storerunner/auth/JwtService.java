package com.storerunner.auth;

import com.storerunner.config.JwtProperties;
import com.storerunner.domain.StaffRole;
import com.storerunner.error.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import org.jose4j.jwa.AlgorithmConstraints.ConstraintType;
import org.jose4j.jws.AlgorithmIdentifiers;
import org.jose4j.jws.JsonWebSignature;
import org.jose4j.jwt.JwtClaims;
import org.jose4j.jwt.MalformedClaimException;
import org.jose4j.jwt.NumericDate;
import org.jose4j.jwt.consumer.InvalidJwtException;
import org.jose4j.jwt.consumer.JwtConsumerBuilder;
import org.jose4j.keys.HmacKey;
import org.jose4j.lang.JoseException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/** Émission et vérification des JWT HS256. Ne consulte pas la base : voir {@link TokenAuthenticator}. */
@Service
public class JwtService {

    public record IssuedToken(String token, Instant expiresAt) {}

    private static final Logger log = LoggerFactory.getLogger(JwtService.class);

    private final Key key;
    private final Duration lifetime;
    private final Clock clock;

    public JwtService(JwtProperties properties, Clock clock) {
        if (properties.usesDevSecret()) {
            log.warn("JWT_SECRET absent ou égal au secret de développement : les jetons sont falsifiables. "
                    + "Définir un secret aléatoire d'au moins 32 octets en production.");
        }
        this.key = new HmacKey(properties.secret().getBytes(StandardCharsets.UTF_8));
        this.lifetime = Duration.ofHours(properties.expirationHours());
        this.clock = clock;
    }

    public IssuedToken issue(AuthenticatedStaff staff) {
        // Les dates JWT sont en secondes : expiresAt doit être exactement exp.
        Instant issuedAt = clock.instant().truncatedTo(ChronoUnit.SECONDS);
        Instant expiresAt = issuedAt.plus(lifetime);
        JwtClaims claims = new JwtClaims();
        claims.setSubject(Long.toString(staff.id()));
        claims.setClaim("storeId", staff.storeId());
        claims.setClaim("storeCode", staff.storeCode());
        claims.setClaim("name", staff.name());
        claims.setClaim("role", staff.role().name());
        claims.setIssuedAt(NumericDate.fromSeconds(issuedAt.getEpochSecond()));
        claims.setExpirationTime(NumericDate.fromSeconds(expiresAt.getEpochSecond()));

        JsonWebSignature jws = new JsonWebSignature();
        jws.setAlgorithmHeaderValue(AlgorithmIdentifiers.HMAC_SHA256);
        jws.setPayload(claims.toJson());
        jws.setKey(key);
        try {
            return new IssuedToken(jws.getCompactSerialization(), expiresAt);
        } catch (JoseException e) {
            throw new IllegalStateException("Signature du JWT impossible", e);
        }
    }

    /** Seul HS256 est accepté : ni {@code none}, ni un autre algorithme choisi par l'en-tête du jeton. */
    public AuthenticatedStaff verify(String token) {
        try {
            JwtClaims claims = new JwtConsumerBuilder()
                    .setVerificationKey(key)
                    .setJwsAlgorithmConstraints(ConstraintType.PERMIT, AlgorithmIdentifiers.HMAC_SHA256)
                    .setRequireSubject()
                    .setRequireExpirationTime()
                    .setEvaluationTime(NumericDate.fromMilliseconds(clock.millis()))
                    .build()
                    .processToClaims(token);
            return new AuthenticatedStaff(
                    Long.parseLong(claims.getSubject()),
                    Objects.requireNonNull(claims.getClaimValue("storeId", Long.class)),
                    Objects.requireNonNull(claims.getStringClaimValue("storeCode")),
                    Objects.requireNonNull(claims.getStringClaimValue("name")),
                    StaffRole.valueOf(claims.getStringClaimValue("role")));
        } catch (InvalidJwtException | MalformedClaimException | IllegalArgumentException | NullPointerException e) {
            throw ApiException.unauthorized();
        }
    }
}
