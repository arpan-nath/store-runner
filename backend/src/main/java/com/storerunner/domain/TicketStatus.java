package com.storerunner.domain;

import java.util.Collections;
import java.util.EnumSet;
import java.util.Set;

public enum TicketStatus {
    PENDING,
    FOUND,
    OUT_OF_STOCK,
    ALTERNATIVE_PROPOSED,
    ALTERNATIVE_ACCEPTED,
    ALTERNATIVE_DECLINED,
    COMPLETED,
    CANCELLED;

    private static final Set<TicketStatus> TERMINAL = EnumSet.of(OUT_OF_STOCK, COMPLETED, CANCELLED);
    /** Filtre {@code status=ACTIVE} (§2.5). */
    public static final Set<TicketStatus> ACTIVE = Collections.unmodifiableSet(EnumSet.complementOf(EnumSet.copyOf(TERMINAL)));

    public boolean isTerminal() {
        return TERMINAL.contains(this);
    }
}
