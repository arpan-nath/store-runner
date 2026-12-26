package com.storerunner.service;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.StoreAccess;
import com.storerunner.domain.StaffMember;
import com.storerunner.domain.StaffRole;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import com.storerunner.repository.StaffMemberRepository;
import com.storerunner.repository.StoreRepository;
import com.storerunner.repository.UniqueConstraints;
import com.storerunner.web.dto.CreateStaffRequest;
import com.storerunner.web.dto.StaffListResponse;
import com.storerunner.web.dto.StaffResponse;
import com.storerunner.web.dto.UpdateStaffRequest;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Équipe d'un magasin (§4.20). Les contrôles d'unicité et du dernier manager se font sous le verrou de la
 * ligne {@code stores}.
 *
 * <p>Deux hashes BCrypt ne sont pas comparables entre eux : à la réactivation d'un membre sans nouveau
 * PIN, rien ne dirait si son PIN a été repris. D'où cet invariant : dans un magasin, un même PIN est
 * toujours stocké avec le même hash. Choisir le PIN d'un membre inactif réutilise donc son hash, et la
 * réactivation se contente de comparer les hashes.
 */
@Service
public class StaffService {

    private final StoreAccess access;
    private final StoreRepository stores;
    private final StaffMemberRepository staffMembers;
    private final PasswordEncoder pinEncoder;
    private final Clock clock;
    private final TransactionTemplate transaction;

    public StaffService(StoreAccess access, StoreRepository stores, StaffMemberRepository staffMembers,
            PasswordEncoder pinEncoder, Clock clock, PlatformTransactionManager transactionManager) {
        this.access = access;
        this.stores = stores;
        this.staffMembers = staffMembers;
        this.pinEncoder = pinEncoder;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    public StaffListResponse list(long storeId) {
        return new StaffListResponse(
                storeId, staffMembers.findByStore(storeId).stream().map(StaffResponse::from).toList());
    }

    public StaffResponse create(long storeId, CreateStaffRequest request) {
        NewPin pin = new NewPin(storeId, request.pin());
        return underStoreLock(storeId, () -> {
            List<StaffMember> members = staffMembers.findByStore(storeId);
            requireNameAvailable(members, request.name());
            String pinHash = pin.hashAmong(members);
            requirePinAvailable(members, pinHash);
            return staffMembers.saveAndFlush(
                    new StaffMember(storeId, request.name(), request.role(), pinHash, clock.instant()));
        });
    }

    public StaffResponse update(AuthenticatedStaff manager, long staffId, UpdateStaffRequest request) {
        if (request.isEmpty()) {
            throw ApiException.validation("Au moins un champ requis : name, role, pin ou isActive.");
        }
        long storeId = manager.storeId();
        NewPin pin = request.pin() == null ? null : new NewPin(storeId, request.pin());
        return underStoreLock(storeId, () -> {
            StaffMember member =
                    staffMembers.findById(staffId).orElseThrow(() -> ApiException.staffNotFound(staffId));
            access.requireOwned(manager, member.getStoreId());

            List<StaffMember> members = staffMembers.findByStore(storeId);
            List<StaffMember> others = members.stream().filter(m -> m.getId() != staffId).toList();
            String name = request.name() == null ? member.getName() : request.name();
            StaffRole role = request.role() == null ? member.getRole() : request.role();
            boolean active = request.isActive() == null ? member.isActive() : request.isActive();
            String pinHash = pin == null ? member.getPinHash() : pin.hashAmong(members);

            requireNameAvailable(others, name);
            if (active && (pin != null || !member.isActive())) {
                requirePinAvailable(others, pinHash);
            }
            boolean staysManager = active && role == StaffRole.MANAGER;
            if (member.isActiveManager() && !staysManager && others.stream().noneMatch(StaffMember::isActiveManager)) {
                throw new ApiException(ErrorCode.LAST_MANAGER_REQUIRED,
                        "Le magasin doit garder au moins un MANAGER actif.");
            }
            member.update(name, role, pinHash, active, clock.instant());
            return staffMembers.saveAndFlush(member);
        });
    }

    private StaffResponse underStoreLock(long storeId, Supplier<StaffMember> change) {
        try {
            return transaction.execute(status -> {
                stores.findByIdForUpdate(storeId).orElseThrow(() -> ApiException.storeNotFound(storeId));
                return StaffResponse.from(change.get());
            });
        } catch (DataIntegrityViolationException e) {
            throw UniqueConstraints.isViolated(e, "uk_staff_store_name") ? nameExists() : e;
        }
    }

    private static void requireNameAvailable(List<StaffMember> others, String name) {
        if (others.stream().anyMatch(m -> m.getName().equalsIgnoreCase(name))) {
            throw nameExists();
        }
    }

    private static ApiException nameExists() {
        return new ApiException(ErrorCode.STAFF_NAME_EXISTS, "Ce nom est déjà utilisé dans le magasin.");
    }

    private static void requirePinAvailable(List<StaffMember> others, String pinHash) {
        if (others.stream().anyMatch(m -> m.isActive() && m.getPinHash().equals(pinHash))) {
            throw new ApiException(ErrorCode.PIN_ALREADY_IN_USE, "Ce PIN est déjà utilisé par un membre actif.");
        }
    }

    /**
     * PIN choisi par le manager. Les calculs BCrypt sont faits à la construction, avant le verrou du magasin
     * dont dépend aussi la création de tickets ; sous le verrou, seuls les hashes apparus depuis sont vérifiés.
     */
    private final class NewPin {
        private final String raw;
        private final String freshHash;
        private final Map<String, Boolean> checked = new HashMap<>();

        NewPin(long storeId, String raw) {
            this.raw = raw;
            this.freshHash = pinEncoder.encode(raw);
            staffMembers.findByStore(storeId).forEach(m -> matches(m.getPinHash()));
        }

        private boolean matches(String hash) {
            return checked.computeIfAbsent(hash, h -> pinEncoder.matches(raw, h));
        }

        /** Hash déjà associé à ce PIN dans le magasin (membre actif de préférence), sinon un nouveau. */
        String hashAmong(List<StaffMember> members) {
            return members.stream()
                    .filter(m -> matches(m.getPinHash()))
                    .sorted((a, b) -> Boolean.compare(b.isActive(), a.isActive()))
                    .map(StaffMember::getPinHash)
                    .findFirst()
                    .orElse(freshHash);
        }
    }
}
