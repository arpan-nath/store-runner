package com.storerunner.service;

import com.storerunner.domain.ProductVariant;
import com.storerunner.domain.Ticket;
import com.storerunner.domain.TicketStatus;
import com.storerunner.error.ApiException;
import com.storerunner.repository.ProductVariantRepository;
import com.storerunner.repository.StoreRepository;
import com.storerunner.repository.TicketRepository;
import com.storerunner.web.dto.StoreStatsResponse;
import com.storerunner.web.dto.StoreStatsResponse.OutOfStockVariant;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Statistiques KDS de la journée UTC (§4.17). Tout est calculé à partir d'une seule lecture des
 * tickets du jour : les compteurs sont cohérents entre eux.
 */
@Service
public class StoreStatsService {

    private static final int TOP_VARIANTS = 5;

    private final StoreRepository stores;
    private final TicketRepository tickets;
    private final ProductVariantRepository variants;
    private final Clock clock;

    public StoreStatsService(
            StoreRepository stores, TicketRepository tickets, ProductVariantRepository variants, Clock clock) {
        this.stores = stores;
        this.tickets = tickets;
        this.variants = variants;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public StoreStatsResponse today(long storeId) {
        if (!stores.existsById(storeId)) {
            throw ApiException.storeNotFound(storeId);
        }
        LocalDate today = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
        List<Ticket> created = tickets.findCreatedBetween(storeId, startOf(today), startOf(today.plusDays(1)));
        Map<TicketStatus, Long> byStatus =
                created.stream().collect(Collectors.groupingBy(Ticket::getStatus, Collectors.counting()));
        Function<TicketStatus, Long> count = status -> byStatus.getOrDefault(status, 0L);
        long outOfStock = count.apply(TicketStatus.OUT_OF_STOCK);

        return new StoreStatsResponse(
                storeId,
                today,
                created.size(),
                TicketStatus.ACTIVE.stream().mapToLong(count::apply).sum(),
                count.apply(TicketStatus.FOUND),
                count.apply(TicketStatus.COMPLETED),
                outOfStock,
                count.apply(TicketStatus.ALTERNATIVE_PROPOSED),
                count.apply(TicketStatus.ALTERNATIVE_ACCEPTED),
                count.apply(TicketStatus.CANCELLED),
                averageResponseSeconds(created),
                created.isEmpty() ? 0.0 : ratio(outOfStock, created.size(), 3),
                topOutOfStock(created));
    }

    private static Instant startOf(LocalDate day) {
        return day.atStartOfDay(ZoneOffset.UTC).toInstant();
    }

    private static Double averageResponseSeconds(List<Ticket> created) {
        List<Long> millis = created.stream()
                .filter(t -> t.getResolvedAt() != null)
                .map(t -> Duration.between(t.getCreatedAt(), t.getResolvedAt()).toMillis())
                .toList();
        if (millis.isEmpty()) {
            return null;
        }
        return ratio(millis.stream().mapToLong(Long::longValue).sum(), millis.size() * 1000L, 1);
    }

    /** Division décimale exacte : l'arrondi HALF_UP ne dépend pas de la représentation binaire. */
    private static double ratio(long numerator, long denominator, int decimals) {
        return BigDecimal.valueOf(numerator)
                .divide(BigDecimal.valueOf(denominator), decimals, RoundingMode.HALF_UP)
                .doubleValue();
    }

    /** Regroupe par variante demandée : le ticket ne mémorise pas si la rupture portait sur l'alternative. */
    private List<OutOfStockVariant> topOutOfStock(List<Ticket> created) {
        Map<Long, Long> counts = created.stream()
                .filter(t -> t.getStatus() == TicketStatus.OUT_OF_STOCK)
                .collect(Collectors.groupingBy(Ticket::getRequestedVariantId, Collectors.counting()));
        List<Long> top = counts.entrySet().stream()
                .sorted(Map.Entry.<Long, Long>comparingByValue(Comparator.reverseOrder())
                        .thenComparing(Map.Entry.comparingByKey()))
                .limit(TOP_VARIANTS)
                .map(Map.Entry::getKey)
                .toList();
        if (top.isEmpty()) {
            return List.of();
        }
        Map<Long, ProductVariant> loaded = variants.findWithProductByIdIn(top).stream()
                .collect(Collectors.toMap(ProductVariant::getId, Function.identity()));
        return top.stream()
                .map(loaded::get)
                .map(v -> new OutOfStockVariant(v.getId(), v.getProduct().getName(), v.getSize(), v.getColor(),
                        v.getVariantSku(), counts.get(v.getId())))
                .toList();
    }
}
