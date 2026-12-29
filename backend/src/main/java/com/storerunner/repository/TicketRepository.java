package com.storerunner.repository;

import com.storerunner.domain.Ticket;
import com.storerunner.domain.TicketStatus;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

/**
 * Les UPDATE conditionnels (§3.3) renvoient 0 si un autre acteur a gagné la course. Ils vident le
 * contexte de persistance pour que la relecture parte de la base.
 */
public interface TicketRepository extends JpaRepository<Ticket, Long> {

    List<Ticket> findByStoreIdAndStatusInOrderByCreatedAtAscIdAsc(long storeId, Collection<TicketStatus> statuses);

    /** Ticket déjà créé par cette demande (§4.6). À n'appeler que sous le verrou de la ligne {@code stores}. */
    Optional<Ticket> findByStoreIdAndClientRequestId(long storeId, String clientRequestId);

    /** Tickets créés dans [{@code from}, {@code to}[. */
    @Query("select t from Ticket t where t.storeId = :storeId and t.createdAt >= :from and t.createdAt < :to")
    List<Ticket> findCreatedBetween(long storeId, Instant from, Instant to);

    /** Relecture verrouillante : attend la fin du commit concurrent et lit l'état courant, pas un snapshot. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from Ticket t where t.id = :id")
    Optional<Ticket> findByIdForUpdate(long id);

    @Query("select coalesce(max(t.ticketNumber), 0) from Ticket t where t.storeId = :storeId")
    int findMaxTicketNumber(long storeId);

    /** {@code runnerName} null (annulation) : la valeur présente est conservée. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            update Ticket t
            set t.status = :to, t.runnerName = coalesce(:runnerName, t.runnerName),
                t.resolvedAt = :resolvedAt, t.updatedAt = :now
            where t.id = :id and t.status = :from""")
    int transition(long id, TicketStatus from, TicketStatus to, String runnerName, Instant resolvedAt, Instant now);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            update Ticket t
            set t.status = com.storerunner.domain.TicketStatus.ALTERNATIVE_PROPOSED,
                t.alternativeVariantId = :alternativeVariantId, t.runnerName = :runnerName, t.updatedAt = :now
            where t.id = :id and t.status = :from""")
    int proposeAlternative(long id, TicketStatus from, long alternativeVariantId, String runnerName, Instant now);

    /**
     * La condition porte aussi sur l'alternative : entre lecture et écriture, le ticket a pu être
     * refusé puis reproposé avec une autre variante, dont le stock n'aurait pas été contrôlé.
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            update Ticket t
            set t.status = :to, t.updatedAt = :now
            where t.id = :id and t.alternativeVariantId = :alternativeVariantId
              and t.status = com.storerunner.domain.TicketStatus.ALTERNATIVE_PROPOSED""")
    int respondToAlternative(long id, long alternativeVariantId, TicketStatus to, Instant now);
}
