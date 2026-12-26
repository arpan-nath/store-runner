package com.storerunner.repository;

import com.storerunner.domain.Store;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface StoreRepository extends JpaRepository<Store, Long> {

    List<Store> findAllByOrderByCodeAsc();

    Optional<Store> findByCode(String code);

    /**
     * SELECT ... FOR UPDATE : sérialise l'attribution des ticketNumber du magasin (§2.4) et les contrôles
     * d'unicité de l'administration (§4.20, §4.21).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from Store s where s.id = :id")
    Optional<Store> findByIdForUpdate(long id);
}
