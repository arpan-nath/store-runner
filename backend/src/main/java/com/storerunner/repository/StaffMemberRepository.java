package com.storerunner.repository;

import com.storerunner.domain.StaffMember;
import com.storerunner.domain.StaffRole;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface StaffMemberRepository extends JpaRepository<StaffMember, Long> {

    @Query("select m from StaffMember m where m.storeId = :storeId order by lower(m.name), m.id")
    List<StaffMember> findByStore(long storeId);

    List<StaffMember> findByStoreIdAndActiveTrueOrderByIdAsc(long storeId);

    boolean existsByIdAndStoreIdAndRoleAndActiveTrue(long id, long storeId, StaffRole role);
}
