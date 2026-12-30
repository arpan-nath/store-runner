package com.storerunner.web;

import com.storerunner.auth.AllowedRoles;
import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.domain.StaffRole;
import com.storerunner.service.TicketService;
import com.storerunner.web.dto.AlternativeDecisionRequest;
import com.storerunner.web.dto.CancelTicketRequest;
import com.storerunner.web.dto.ClientRequestCancellationResponse;
import com.storerunner.web.dto.CreateTicketRequest;
import com.storerunner.web.dto.OutOfStockResponse;
import com.storerunner.web.dto.ProposeAlternativeRequest;
import com.storerunner.web.dto.RunnerRequest;
import com.storerunner.web.dto.TicketListResponse;
import com.storerunner.web.dto.TicketResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/tickets")
public class TicketController {

    private final TicketService tickets;

    public TicketController(TicketService tickets) {
        this.tickets = tickets;
    }

    @GetMapping
    @AllowedRoles({StaffRole.ASSOCIATE, StaffRole.RUNNER})
    TicketListResponse list(AuthenticatedStaff staff, @RequestParam Long storeId,
            @RequestParam(defaultValue = "ACTIVE") String status) {
        return tickets.list(staff, storeId, status);
    }

    /** 201 pour un nouveau ticket, 200 pour le rejeu d'une demande déjà acceptée (§4.6). */
    @PostMapping
    @AllowedRoles(StaffRole.ASSOCIATE)
    ResponseEntity<TicketResponse> create(
            AuthenticatedStaff staff, @Valid @RequestBody CreateTicketRequest request) {
        TicketService.Creation creation = tickets.create(staff, request);
        return ResponseEntity.status(creation.replayed() ? HttpStatus.OK : HttpStatus.CREATED).body(creation.ticket());
    }

    @PostMapping("/{ticketId}/found")
    @AllowedRoles(StaffRole.RUNNER)
    TicketResponse found(AuthenticatedStaff staff, @PathVariable long ticketId,
            @Valid @RequestBody(required = false) RunnerRequest request) {
        return tickets.found(staff, ticketId, runnerName(request));
    }

    @PostMapping("/{ticketId}/out-of-stock")
    @AllowedRoles(StaffRole.RUNNER)
    OutOfStockResponse outOfStock(AuthenticatedStaff staff, @PathVariable long ticketId,
            @Valid @RequestBody(required = false) RunnerRequest request) {
        return tickets.outOfStock(staff, ticketId, runnerName(request));
    }

    @PostMapping("/{ticketId}/propose-alternative")
    @AllowedRoles(StaffRole.RUNNER)
    TicketResponse propose(AuthenticatedStaff staff, @PathVariable long ticketId,
            @Valid @RequestBody ProposeAlternativeRequest request) {
        return tickets.proposeAlternative(staff, ticketId, request.runnerName(), request.alternativeVariantId());
    }

    @PostMapping("/{ticketId}/alternative-response")
    @AllowedRoles(StaffRole.ASSOCIATE)
    TicketResponse respond(AuthenticatedStaff staff, @PathVariable long ticketId,
            @Valid @RequestBody AlternativeDecisionRequest request) {
        return tickets.respondToAlternative(staff, ticketId, request.accepted());
    }

    /** Le corps, facultatif, est seulement validé : le ticket garde l'associé qui l'a créé. */
    @PostMapping("/{ticketId}/cancel")
    @AllowedRoles(StaffRole.ASSOCIATE)
    TicketResponse cancel(AuthenticatedStaff staff, @PathVariable long ticketId,
            @Valid @RequestBody(required = false) CancelTicketRequest request) {
        return tickets.cancel(staff, ticketId);
    }

    /** Annule une demande que le téléphone ne connaît que par sa clé, même si elle n'est pas encore arrivée. */
    @PostMapping("/by-client-request/{clientRequestId}/cancel")
    @AllowedRoles(StaffRole.ASSOCIATE)
    ClientRequestCancellationResponse cancelByClientRequestId(
            AuthenticatedStaff staff, @PathVariable String clientRequestId) {
        return tickets.cancelByClientRequestId(staff, clientRequestId);
    }

    @PostMapping("/{ticketId}/complete")
    @AllowedRoles(StaffRole.RUNNER)
    TicketResponse complete(AuthenticatedStaff staff, @PathVariable long ticketId,
            @Valid @RequestBody(required = false) RunnerRequest request) {
        return tickets.complete(staff, ticketId, runnerName(request));
    }

    private static String runnerName(RunnerRequest request) {
        return request == null ? null : request.runnerName();
    }
}
