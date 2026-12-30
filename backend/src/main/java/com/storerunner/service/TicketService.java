package com.storerunner.service;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.StoreAccess;
import com.storerunner.domain.CancelledClientRequest;
import com.storerunner.domain.ClientRequestId;
import com.storerunner.domain.ProductVariant;
import com.storerunner.domain.Ticket;
import com.storerunner.domain.TicketAction;
import com.storerunner.domain.TicketAction.Decision;
import com.storerunner.domain.TicketStatus;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import com.storerunner.push.PushNotifier;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.repository.CancelledClientRequestRepository;
import com.storerunner.repository.ProductVariantRepository;
import com.storerunner.repository.StoreRepository;
import com.storerunner.repository.TicketRepository;
import com.storerunner.repository.UniqueConstraints;
import com.storerunner.web.dto.ClientRequestCancellationResponse;
import com.storerunner.web.dto.CreateTicketRequest;
import com.storerunner.web.dto.OutOfStockResponse;
import com.storerunner.web.dto.TicketListResponse;
import com.storerunner.web.dto.TicketResponse;
import com.storerunner.web.dto.TicketSummary;
import com.storerunner.web.dto.TicketVariantResponse;
import com.storerunner.web.dto.VariantResponse;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Cycle de vie des tickets. Ordre des verrous, identique partout pour éviter les interblocages :
 * magasin, puis variante, puis ticket. L'isolation READ COMMITTED (application.yml) garantit que les
 * lectures faites après l'attente d'un verrou voient ce que le gagnant vient de committer.
 */
@Service
public class TicketService {

    private static final String ACTIVE = "ACTIVE";
    private static final int MAX_CREATE_ATTEMPTS = 5;

    private final StoreAccess access;
    private final StoreRepository stores;
    private final ProductVariantRepository variants;
    private final TicketRepository tickets;
    private final CancelledClientRequestRepository cancelledRequests;
    private final TicketNumberAllocator numbers;
    private final StoreEventPublisher events;
    private final PushNotifier push;
    private final Clock clock;
    private final TransactionTemplate transaction;

    public TicketService(StoreAccess access, StoreRepository stores, ProductVariantRepository variants,
            TicketRepository tickets, CancelledClientRequestRepository cancelledRequests,
            TicketNumberAllocator numbers, StoreEventPublisher events, PushNotifier push, Clock clock,
            PlatformTransactionManager transactionManager) {
        this.access = access;
        this.stores = stores;
        this.variants = variants;
        this.tickets = tickets;
        this.cancelledRequests = cancelledRequests;
        this.numbers = numbers;
        this.events = events;
        this.push = push;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    // --- lecture ---

    @Transactional(readOnly = true)
    public TicketListResponse list(AuthenticatedStaff staff, long storeId, String status) {
        Set<TicketStatus> statuses = parseStatus(status);
        access.requireStore(staff, storeId);
        return new TicketListResponse(storeId, status,
                toResponses(tickets.findByStoreIdAndStatusInOrderByCreatedAtAscIdAsc(storeId, statuses)));
    }

    private static Set<TicketStatus> parseStatus(String status) {
        if (ACTIVE.equals(status)) {
            return TicketStatus.ACTIVE;
        }
        try {
            return Set.of(TicketStatus.valueOf(status));
        } catch (IllegalArgumentException e) {
            throw ApiException.validation("Statut inconnu : " + status + ".");
        }
    }

    // --- création ---

    /** {@code replayed} : la demande avait déjà été acceptée, {@code ticket} est l'état actuel de son ticket. */
    public record Creation(TicketResponse ticket, boolean replayed) {}

    /**
     * Chaque tentative a sa propre transaction : une violation d'unicité condamne la transaction en cours.
     * Si elle porte sur la clé d'idempotence, la tentative suivante trouve le ticket du gagnant.
     */
    public Creation create(AuthenticatedStaff staff, CreateTicketRequest request) {
        access.requireStore(staff, request.storeId());
        for (int attempt = 1; ; attempt++) {
            try {
                return transaction.execute(status -> createOnce(staff, request));
            } catch (DataIntegrityViolationException e) {
                if (attempt == MAX_CREATE_ATTEMPTS || !(isTicketNumberCollision(e) || isClientRequestCollision(e))) {
                    throw e;
                }
            }
        }
    }

    /**
     * La recherche du rejeu vient après le verrou du magasin, pour voir le commit d'un envoi simultané, et
     * avant la variante : une demande déjà acceptée ne repasse pas le garde-fou stock. Même verrou que
     * {@link #cancelByClientRequestId} : une demande annulée avant son arrivée ne devient jamais un ticket.
     */
    private Creation createOnce(AuthenticatedStaff staff, CreateTicketRequest request) {
        long storeId = request.storeId();
        String associateName = staff.nameUnless(request.associateName());
        String clientRequestId = request.normalizedClientRequestId();
        stores.findByIdForUpdate(storeId).orElseThrow(() -> ApiException.storeNotFound(storeId));
        if (clientRequestId != null) {
            Optional<Ticket> existing = tickets.findByStoreIdAndClientRequestId(storeId, clientRequestId);
            if (existing.isPresent()) {
                return replayedCreation(existing.get(), request, associateName);
            }
            if (cancelledRequests.existsByStoreIdAndClientRequestId(storeId, clientRequestId)) {
                throw new ApiException(ErrorCode.REQUEST_CANCELLED, "Cette demande a été annulée avant son arrivée.");
            }
        }
        ProductVariant variant = lockVariantOfStore(request.requestedVariantId(), storeId);
        requireRequestable(variant);

        Ticket ticket = tickets.saveAndFlush(new Ticket(storeId, numbers.next(storeId), variant.getId(),
                associateName, request.zoneLabel(), clientRequestId, clock.instant()));
        TicketResponse response = toResponse(ticket);
        events.ticketCreated(response);
        push.ticketCreated(response);
        return new Creation(response, false);
    }

    private Creation replayedCreation(Ticket existing, CreateTicketRequest request, String associateName) {
        if (!existing.hasSameRequest(request.requestedVariantId(), associateName, request.zoneLabel())) {
            throw new ApiException(ErrorCode.IDEMPOTENCY_KEY_REUSED,
                    "Ce clientRequestId a déjà servi pour une demande différente.");
        }
        return new Creation(toResponse(existing), true);
    }

    private static boolean isTicketNumberCollision(DataIntegrityViolationException e) {
        return UniqueConstraints.isViolated(e, "uk_tickets_store_number");
    }

    private static boolean isClientRequestCollision(DataIntegrityViolationException e) {
        return UniqueConstraints.isViolated(e, "uk_tickets_store_client_request");
    }

    // --- actions ---

    @Transactional
    public TicketResponse found(AuthenticatedStaff staff, long ticketId, String runnerName) {
        return simpleTransition(staff, ticketId, TicketAction.FOUND, staff.nameUnless(runnerName));
    }

    /** Annulation 1 tap par l'associé, uniquement tant qu'aucun runner n'a répondu. */
    @Transactional
    public TicketResponse cancel(AuthenticatedStaff staff, long ticketId) {
        return simpleTransition(staff, ticketId, TicketAction.CANCEL, null);
    }

    /**
     * Annulation d'une demande peut-être encore en file sur le téléphone (§4.22). Le verrou du magasin la
     * sérialise avec {@link #createOnce} : soit elle trouve le ticket, soit la création trouvera la pierre
     * tombale.
     */
    @Transactional
    public ClientRequestCancellationResponse cancelByClientRequestId(AuthenticatedStaff staff, String rawKey) {
        if (!ClientRequestId.isValid(rawKey)) {
            throw ApiException.validation("clientRequestId : " + ClientRequestId.INVALID_MESSAGE);
        }
        long storeId = staff.storeId();
        String clientRequestId = ClientRequestId.normalize(rawKey);
        stores.findByIdForUpdate(storeId).orElseThrow(() -> ApiException.storeNotFound(storeId));

        Optional<Ticket> existing = tickets.findByStoreIdAndClientRequestId(storeId, clientRequestId);
        if (existing.isPresent()) {
            return ClientRequestCancellationResponse.cancelled(clientRequestId, cancelUnlessClaimed(existing.get()));
        }
        if (!cancelledRequests.existsByStoreIdAndClientRequestId(storeId, clientRequestId)) {
            cancelledRequests.save(new CancelledClientRequest(storeId, clientRequestId, clock.instant()));
        }
        return ClientRequestCancellationResponse.beforeCreation(clientRequestId);
    }

    private TicketResponse cancelUnlessClaimed(Ticket ticket) {
        Ticket current = ticket;
        if (current.getStatus() == TicketStatus.PENDING) {
            Instant now = clock.instant();
            if (tickets.transition(
                    ticket.getId(), TicketStatus.PENDING, TicketStatus.CANCELLED, null, now, now) == 1) {
                return publishUpdated(ticket.getId());
            }
            // Course perdue contre un runner ou /cancel : aucun statut ne ramène à PENDING, une relecture suffit.
            current = tickets.findByIdForUpdate(ticket.getId())
                    .orElseThrow(() -> ApiException.ticketNotFound(ticket.getId()));
        }
        if (current.getStatus() != TicketStatus.CANCELLED) {
            throw new ApiException(ErrorCode.TICKET_ALREADY_CLAIMED,
                    "Le ticket est déjà pris en charge par un runner (statut " + current.getStatus() + ").");
        }
        return toResponse(current);
    }

    @Transactional
    public TicketResponse complete(AuthenticatedStaff staff, long ticketId, String runnerName) {
        return simpleTransition(staff, ticketId, TicketAction.COMPLETE, staff.nameUnless(runnerName));
    }

    private TicketResponse simpleTransition(
            AuthenticatedStaff staff, long ticketId, TicketAction action, String runnerName) {
        Ticket ticket = loadOwned(staff, ticketId);
        if (action.decide(ticket.getStatus()) == Decision.ALREADY_APPLIED) {
            return toResponse(ticket);
        }
        Instant now = clock.instant();
        Instant resolvedAt = action.target().isTerminal() ? now : null;
        int updated = tickets.transition(
                ticketId, ticket.getStatus(), action.target(), runnerName, resolvedAt, now);
        if (updated == 0) {
            return toResponse(afterLostRace(ticketId, action));
        }
        TicketResponse response = publishUpdated(ticketId);
        if (action == TicketAction.FOUND) {
            push.ticketFound(response, concernsAlternative(ticket.getStatus()));
        }
        return response;
    }

    /** Après acceptation, le runner traite l'alternative ; dans tous les autres cas, l'article demandé. */
    private static boolean concernsAlternative(TicketStatus before) {
        return before == TicketStatus.ALTERNATIVE_ACCEPTED;
    }

    @Transactional
    public OutOfStockResponse outOfStock(AuthenticatedStaff staff, long ticketId, String runnerName) {
        TicketAction action = TicketAction.OUT_OF_STOCK;
        Ticket ticket = loadOwned(staff, ticketId);
        if (action.decide(ticket.getStatus()) == Decision.ALREADY_APPLIED) {
            return replayedOutOfStock(ticket);
        }
        boolean onAlternative = concernsAlternative(ticket.getStatus());
        long variantId = onAlternative ? ticket.getAlternativeVariantId() : ticket.getRequestedVariantId();
        lockVariantOfStore(variantId, ticket.getStoreId());

        Instant now = clock.instant();
        int transitioned = tickets.transition(
                ticketId, ticket.getStatus(), action.target(), staff.nameUnless(runnerName), now, now);
        if (transitioned == 0) {
            return replayedOutOfStock(afterLostRace(ticketId, action));
        }
        variants.markOutOfStock(variantId, now);

        TicketResponse updated = publishUpdated(ticketId);
        VariantResponse variant = VariantResponse.from(loadVariant(variantId));
        events.inventoryUpdated(ticket.getStoreId(), variant);
        push.ticketOutOfStock(updated, onAlternative);
        return new OutOfStockResponse(updated.ticket(), variant);
    }

    /**
     * Le schéma ne mémorise pas quelle variante a été mise à 0. Sans alternative, c'est la variante
     * demandée. Sinon, les deux écritures partagent le même instant, ce qui désigne la variante tant
     * qu'elle n'a pas été modifiée depuis ; à défaut, on retient celle qui est encore indisponible.
     */
    private OutOfStockResponse replayedOutOfStock(Ticket ticket) {
        ProductVariant zeroed = loadVariant(ticket.getRequestedVariantId());
        if (ticket.getAlternativeVariantId() != null) {
            ProductVariant alternative = loadVariant(ticket.getAlternativeVariantId());
            boolean requestedMatches = Objects.equals(zeroed.getUpdatedAt(), ticket.getResolvedAt());
            boolean alternativeMatches = Objects.equals(alternative.getUpdatedAt(), ticket.getResolvedAt());
            boolean onlyAlternativeUnavailable = zeroed.isRequestable() && !alternative.isRequestable();
            if (!requestedMatches && (alternativeMatches || onlyAlternativeUnavailable)) {
                zeroed = alternative;
            }
        }
        return new OutOfStockResponse(TicketSummary.from(ticket), VariantResponse.from(zeroed));
    }

    @Transactional
    public TicketResponse proposeAlternative(
            AuthenticatedStaff staff, long ticketId, String runnerName, long alternativeVariantId) {
        TicketAction action = TicketAction.PROPOSE_ALTERNATIVE;
        Ticket ticket = loadOwned(staff, ticketId);
        if (action.decide(ticket.getStatus()) == Decision.ALREADY_APPLIED) {
            return replayedProposal(ticket, alternativeVariantId);
        }
        ProductVariant alternative = lockVariantOfStore(alternativeVariantId, ticket.getStoreId());
        Long requestedProductId = variants.findProductId(ticket.getRequestedVariantId()).orElseThrow();
        if (alternativeVariantId == ticket.getRequestedVariantId()
                || !requestedProductId.equals(alternative.getProduct().getId())) {
            throw new ApiException(ErrorCode.ALTERNATIVE_INVALID,
                    "L'alternative doit être une autre variante du même produit.");
        }
        requireRequestable(alternative);

        int updated = tickets.proposeAlternative(
                ticketId, ticket.getStatus(), alternativeVariantId, staff.nameUnless(runnerName), clock.instant());
        if (updated == 0) {
            return replayedProposal(afterLostRace(ticketId, action), alternativeVariantId);
        }
        TicketResponse response = publishUpdated(ticketId);
        push.alternativeProposed(response);
        return response;
    }

    /** Une proposition en cours n'est un rejeu que si elle porte sur la même alternative (§3.2). */
    private TicketResponse replayedProposal(Ticket ticket, long alternativeVariantId) {
        if (!Objects.equals(ticket.getAlternativeVariantId(), alternativeVariantId)) {
            throw TicketAction.PROPOSE_ALTERNATIVE.rejection(ticket.getStatus());
        }
        return toResponse(ticket);
    }

    @Transactional
    public TicketResponse respondToAlternative(AuthenticatedStaff staff, long ticketId, boolean accepted) {
        TicketAction action = accepted ? TicketAction.ACCEPT_ALTERNATIVE : TicketAction.DECLINE_ALTERNATIVE;
        Ticket ticket = loadOwned(staff, ticketId);
        if (action.decide(ticket.getStatus()) == Decision.ALREADY_APPLIED) {
            return toResponse(ticket);
        }
        long alternativeVariantId = ticket.getAlternativeVariantId();
        if (accepted) {
            requireRequestable(lockVariantOfStore(alternativeVariantId, ticket.getStoreId()));
        }
        int updated = tickets.respondToAlternative(ticketId, alternativeVariantId, action.target(), clock.instant());
        return updated == 0 ? toResponse(afterLostRace(ticketId, action)) : publishUpdated(ticketId);
    }

    // --- briques communes ---

    private Ticket load(long ticketId) {
        return tickets.findById(ticketId).orElseThrow(() -> ApiException.ticketNotFound(ticketId));
    }

    private Ticket loadOwned(AuthenticatedStaff staff, long ticketId) {
        Ticket ticket = load(ticketId);
        access.requireOwned(staff, ticket.getStoreId());
        return ticket;
    }

    private ProductVariant loadVariant(long variantId) {
        return variants.findById(variantId).orElseThrow(() -> ApiException.variantNotFound(variantId));
    }

    /** Course perdue (§3.3) : 200 si le gagnant a fait la même action, sinon 409. */
    private Ticket afterLostRace(long ticketId, TicketAction action) {
        Ticket current = tickets.findByIdForUpdate(ticketId).orElseThrow(() -> ApiException.ticketNotFound(ticketId));
        if (current.getStatus() != action.target()) {
            throw action.rejection(current.getStatus());
        }
        return current;
    }

    private ProductVariant lockVariantOfStore(long variantId, long storeId) {
        return variants.findByIdForUpdate(variantId)
                .filter(v -> v.getProduct().getStoreId() == storeId)
                .orElseThrow(() -> ApiException.variantNotFound(variantId));
    }

    private static void requireRequestable(ProductVariant variant) {
        if (!variant.isRequestable()) {
            throw ApiException.outOfStock(variant.getId());
        }
    }

    private TicketResponse publishUpdated(long ticketId) {
        TicketResponse response = toResponse(load(ticketId));
        events.ticketUpdated(response);
        return response;
    }

    private TicketResponse toResponse(Ticket ticket) {
        return toResponses(List.of(ticket)).getFirst();
    }

    private List<TicketResponse> toResponses(Collection<Ticket> source) {
        if (source.isEmpty()) {
            return List.of();
        }
        Set<Long> variantIds = source.stream()
                .flatMap(t -> Stream.of(t.getRequestedVariantId(), t.getAlternativeVariantId()))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<Long, TicketVariantResponse> views = variants.findWithProductByIdIn(variantIds).stream()
                .collect(Collectors.toMap(ProductVariant::getId, TicketVariantResponse::from));
        Function<Long, TicketVariantResponse> view = id -> id == null ? null : views.get(id);
        return source.stream()
                .map(t -> new TicketResponse(TicketSummary.from(t), view.apply(t.getRequestedVariantId()),
                        view.apply(t.getAlternativeVariantId())))
                .toList();
    }
}
