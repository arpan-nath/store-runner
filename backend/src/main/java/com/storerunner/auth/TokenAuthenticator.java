package com.storerunner.auth;

import com.storerunner.error.ApiException;
import com.storerunner.repository.StaffMemberRepository;
import org.springframework.stereotype.Component;

/**
 * Authentification commune à REST et à STOMP. Le jeton est refusé dès que le membre est désactivé ou
 * change de rôle, sans attendre son expiration : cela coûte une lecture par clé primaire.
 */
@Component
public class TokenAuthenticator {

    private static final String SCHEME = "Bearer ";

    private final JwtService jwt;
    private final StaffMemberRepository staffMembers;

    public TokenAuthenticator(JwtService jwt, StaffMemberRepository staffMembers) {
        this.jwt = jwt;
        this.staffMembers = staffMembers;
    }

    /** {@code authorization} : valeur de l'en-tête, éventuellement absente. */
    public AuthenticatedStaff authenticate(String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, SCHEME, 0, SCHEME.length())) {
            throw ApiException.unauthorized();
        }
        AuthenticatedStaff staff = jwt.verify(authorization.substring(SCHEME.length()).strip());
        if (!staffMembers.existsByIdAndStoreIdAndRoleAndActiveTrue(staff.id(), staff.storeId(), staff.role())) {
            throw ApiException.unauthorized();
        }
        return staff;
    }
}
