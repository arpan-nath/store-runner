package com.storerunner.service;

import com.storerunner.repository.TicketRepository;
import org.springframework.stereotype.Component;

@Component
public class TicketNumberAllocator {

    private final TicketRepository tickets;

    public TicketNumberAllocator(TicketRepository tickets) {
        this.tickets = tickets;
    }

    /** À n'appeler que sous le verrou de la ligne {@code stores} (§2.4). */
    public int next(long storeId) {
        return tickets.findMaxTicketNumber(storeId) + 1;
    }
}
