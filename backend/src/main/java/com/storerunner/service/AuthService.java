package com.storerunner.service;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.JwtService;
import com.storerunner.auth.LoginRateLimiter;
import com.storerunner.domain.Store;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import com.storerunner.repository.StaffMemberRepository;
import com.storerunner.repository.StoreRepository;
import com.storerunner.web.dto.AuthenticatedStaffResponse;
import com.storerunner.web.dto.PinLoginRequest;
import com.storerunner.web.dto.PinLoginResponse;
import java.util.Optional;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

/** Connexion par PIN (§4.19). Sans transaction : BCrypt, lent par conception, ne retient aucune connexion SQL. */
@Service
public class AuthService {

    private record Match(Store store, AuthenticatedStaff staff) {}

    private final StoreRepository stores;
    private final StaffMemberRepository staffMembers;
    private final PasswordEncoder pinEncoder;
    private final LoginRateLimiter limiter;
    private final JwtService jwt;

    public AuthService(StoreRepository stores, StaffMemberRepository staffMembers, PasswordEncoder pinEncoder,
            LoginRateLimiter limiter, JwtService jwt) {
        this.stores = stores;
        this.staffMembers = staffMembers;
        this.pinEncoder = pinEncoder;
        this.limiter = limiter;
        this.jwt = jwt;
    }

    public PinLoginResponse login(PinLoginRequest request, String ip) {
        LoginRateLimiter.Attempt attempt = limiter.acquire(request.storeCode(), ip);
        Match match;
        try {
            match = find(request.storeCode(), request.pin()).orElse(null);
        } catch (RuntimeException e) {
            // Panne technique : ce n'est pas un échec de l'utilisateur.
            attempt.cancel();
            throw e;
        }
        if (match == null) {
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS, "Magasin ou PIN incorrect.");
        }
        limiter.reset(request.storeCode(), ip);
        JwtService.IssuedToken issued = jwt.issue(match.staff());
        return new PinLoginResponse(issued.token(), issued.expiresAt(),
                AuthenticatedStaffResponse.from(match.staff(), match.store().getName()));
    }

    /** Le PIN identifie le membre : il est unique parmi les actifs du magasin. */
    private Optional<Match> find(String storeCode, String pin) {
        return stores.findByCode(storeCode).flatMap(store ->
                staffMembers.findByStoreIdAndActiveTrueOrderByIdAsc(store.getId()).stream()
                        .filter(member -> pinEncoder.matches(pin, member.getPinHash()))
                        .findFirst()
                        .map(member -> new Match(store, new AuthenticatedStaff(
                                member.getId(), store.getId(), store.getCode(), member.getName(), member.getRole()))));
    }

    public AuthenticatedStaffResponse describe(AuthenticatedStaff staff) {
        Store store = stores.findById(staff.storeId())
                .orElseThrow(() -> ApiException.storeNotFound(staff.storeId()));
        return AuthenticatedStaffResponse.from(staff, store.getName());
    }
}
