package com.storerunner.web;

import com.storerunner.service.TicketService;
import com.storerunner.web.dto.AlternativeDecisionRequest;
import com.storerunner.web.dto.CancelTicketRequest;
import com.storerunner.web.dto.CompleteRequest;
import com.storerunner.web.dto.CreateTicketRequest;
import com.storerunner.web.dto.OutOfStockResponse;
import com.storerunner.web.dto.ProposeAlternativeRequest;
import com.storerunner.web.dto.RunnerRequest;
import com.storerunner.web.dto.TicketListResponse;
import com.storerunner.web.dto.TicketResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/tickets")
public class TicketController {

    private final TicketService tickets;

    public TicketController(TicketService tickets) {
        this.tickets = tickets;
    }

    @GetMapping
    TicketListResponse list(@RequestParam Long storeId, @RequestParam(defaultValue = "ACTIVE") String status) {
        return tickets.list(storeId, status);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    TicketResponse create(@Valid @RequestBody CreateTicketRequest request) {
        return tickets.create(request);
    }

    @PostMapping("/{ticketId}/found")
    TicketResponse found(@PathVariable long ticketId, @Valid @RequestBody RunnerRequest request) {
        return tickets.found(ticketId, request.runnerName());
    }

    @PostMapping("/{ticketId}/out-of-stock")
    OutOfStockResponse outOfStock(@PathVariable long ticketId, @Valid @RequestBody RunnerRequest request) {
        return tickets.outOfStock(ticketId, request.runnerName());
    }

    @PostMapping("/{ticketId}/propose-alternative")
    TicketResponse propose(@PathVariable long ticketId, @Valid @RequestBody ProposeAlternativeRequest request) {
        return tickets.proposeAlternative(ticketId, request.runnerName(), request.alternativeVariantId());
    }

    @PostMapping("/{ticketId}/alternative-response")
    TicketResponse respond(@PathVariable long ticketId, @Valid @RequestBody AlternativeDecisionRequest request) {
        return tickets.respondToAlternative(ticketId, request.accepted());
    }

    /** Le corps, facultatif, est seulement validé : le ticket garde l'associé qui l'a créé. */
    @PostMapping("/{ticketId}/cancel")
    TicketResponse cancel(
            @PathVariable long ticketId, @Valid @RequestBody(required = false) CancelTicketRequest request) {
        return tickets.cancel(ticketId);
    }

    @PostMapping("/{ticketId}/complete")
    TicketResponse complete(@PathVariable long ticketId, @Valid @RequestBody(required = false) CompleteRequest request) {
        return tickets.complete(ticketId, request == null ? null : request.runnerName());
    }
}
