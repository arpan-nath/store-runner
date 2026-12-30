package com.storerunner.repository;

import com.storerunner.domain.CancelledClientRequest;
import org.springframework.data.jpa.repository.JpaRepository;

/** À n'utiliser que sous le verrou de la ligne {@code stores}, commun à la création et à l'annulation. */
public interface CancelledClientRequestRepository extends JpaRepository<CancelledClientRequest, Long> {

    boolean existsByStoreIdAndClientRequestId(long storeId, String clientRequestId);
}
