package com.storerunner.repository;

import com.storerunner.domain.PushRole;
import com.storerunner.domain.PushSubscription;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

public interface PushSubscriptionRepository extends JpaRepository<PushSubscription, Long> {

    Optional<PushSubscription> findByEndpoint(String endpoint);

    List<PushSubscription> findByStoreIdAndRole(long storeId, PushRole role);

    /** Appareils de l'associé, et appareils associés anonymes. */
    @Query("""
            select s from PushSubscription s
            where s.storeId = :storeId and s.role = com.storerunner.domain.PushRole.ASSOCIATE
              and (s.subscriberName is null or lower(s.subscriberName) = lower(:associateName))""")
    List<PushSubscription> findForAssociate(long storeId, String associateName);

    @Query("select s.storeId from PushSubscription s where s.endpoint = :endpoint")
    Optional<Long> findStoreId(String endpoint);

    /** Sans effet si l'abonnement n'existe plus. Ouvre sa propre transaction si nécessaire. */
    @Transactional
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PushSubscription s where s.endpoint = :endpoint")
    int deleteByEndpoint(String endpoint);
}
