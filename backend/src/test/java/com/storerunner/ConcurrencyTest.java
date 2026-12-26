package com.storerunner;

import static com.storerunner.domain.TicketStatus.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;

/** Courses réelles entre threads, chacune avec sa propre transaction (§2.1, §2.4, §3.3). */
class ConcurrencyTest extends IntegrationTest {

    private final ExecutorService pool = Executors.newFixedThreadPool(10);

    @AfterEach
    void stopPool() {
        pool.shutdownNow();
    }

    private List<Reply> race(List<Callable<Reply>> calls) throws Exception {
        CyclicBarrier start = new CyclicBarrier(calls.size());
        List<Future<Reply>> futures = calls.stream()
                .map(call -> pool.submit(() -> {
                    start.await(5, TimeUnit.SECONDS);
                    return call.call();
                }))
                .toList();
        List<Reply> replies = new ArrayList<>();
        for (Future<Reply> future : futures) {
            replies.add(future.get(20, TimeUnit.SECONDS));
        }
        return replies;
    }

    @RepeatedTest(15)
    void foundVersusOutOfStockHasExactlyOneWinner() throws Exception {
        long ticket = ticketIn(PENDING);

        List<Reply> replies = race(List.of(
                () -> action(ticket, "found", runner("Alex")),
                () -> action(ticket, "out-of-stock", runner("Sam"))));

        assertThat(replies).extracting(Reply::status).containsExactlyInAnyOrder(200, 409);
        if (replies.get(0).status() == 200) {
            assertThat(replies.get(1).code()).isEqualTo("INVALID_TICKET_TRANSITION");
            assertThat(statusOf(ticket)).isEqualTo("FOUND");
            assertThat(stockOf(requested)).isEqualTo(2);
            assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
        } else {
            assertThat(replies.get(0).code()).isEqualTo("TICKET_ALREADY_RESOLVED");
            assertThat(statusOf(ticket)).isEqualTo("OUT_OF_STOCK");
            assertThat(stockOf(requested)).isZero();
            assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED", "INVENTORY_UPDATED");
        }
    }

    @RepeatedTest(15)
    void doubleFoundSucceedsTwiceWithOneEvent() throws Exception {
        long ticket = ticketIn(PENDING);

        List<Reply> replies = race(List.of(
                () -> action(ticket, "found", runner("Alex")),
                () -> action(ticket, "found", runner("Sam"))));

        assertThat(replies).extracting(Reply::status).containsExactly(200, 200);
        assertThat(replies.get(0).body()).isEqualTo(replies.get(1).body());
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
    }

    @RepeatedTest(5)
    void doubleOutOfStockAppliesTheSideEffectOnce() throws Exception {
        long ticket = ticketIn(PENDING);

        List<Reply> replies = race(List.of(
                () -> action(ticket, "out-of-stock", runner("Alex")),
                () -> action(ticket, "out-of-stock", runner("Sam"))));

        assertThat(replies).extracting(Reply::status).containsExactly(200, 200);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED", "INVENTORY_UPDATED");
    }

    /** Entrelacement forcé : le perdant a lu PENDING, attend le verrou, puis doit relire l'état committé. */
    @Test
    void loserOfTheConditionalUpdateRereadsCommittedState() throws Exception {
        long same = ticketIn(PENDING);
        long other = ticketIn(PENDING);

        assertThat(whileUncommitted("UPDATE tickets SET status = 'FOUND', runner_name = 'Sam' WHERE id = " + same,
                        () -> action(same, "found", runner("Alex"))))
                .satisfies(reply -> {
                    assertThat(reply.status()).isEqualTo(200);
                    assertThat(reply.body().get("runnerName").asText()).isEqualTo("Sam");
                });
        assertThat(whileUncommitted("UPDATE tickets SET status = 'OUT_OF_STOCK' WHERE id = " + other,
                        () -> action(other, "found", runner("Alex"))).code())
                .isEqualTo("TICKET_ALREADY_RESOLVED");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    /** Preuve du SELECT ... FOR UPDATE : la lecture attend, puis voit le stock mis à 0. */
    @Test
    void stockGuardWaitsForTheVariantLock() throws Exception {
        String zero = "UPDATE product_variants SET stock_quantity = 0, is_available = FALSE WHERE id = ";
        long pending = ticketIn(PENDING);
        long proposed = ticketIn(ALTERNATIVE_PROPOSED);

        assertThat(whileUncommitted(zero + requested, () -> createTicket(storeId, requested)).code())
                .isEqualTo("VARIANT_OUT_OF_STOCK");
        assertThat(whileUncommitted(zero + alternative,
                        () -> action(pending, "propose-alternative", propose(alternative))).code())
                .isEqualTo("VARIANT_OUT_OF_STOCK");
        setStock(alternative, 3, true);
        assertThat(whileUncommitted(zero + alternative,
                        () -> action(proposed, "alternative-response", accepted(true))).code())
                .isEqualTo("VARIANT_OUT_OF_STOCK");
    }

    private Reply whileUncommitted(String sql, Callable<Reply> call) {
        Future<Reply> blocked = tx.execute(status -> {
            jdbc.update(sql);
            Future<Reply> future = pool.submit(call);
            assertThatThrownBy(() -> future.get(400, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            return future;
        });
        try {
            return blocked.get(20, TimeUnit.SECONDS);
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    @Test
    void concurrentCreationsGetSequentialNumbers() throws Exception {
        List<Reply> replies = race(IntStream.range(0, 10)
                .<Callable<Reply>>mapToObj(i -> () -> createTicket(storeId, requested))
                .toList());

        assertThat(replies).extracting(Reply::status).containsOnly(201);
        assertThat(replies.stream().map(r -> r.body().get("ticketNumber").asInt()))
                .containsExactlyInAnyOrderElementsOf(IntStream.rangeClosed(1, 10).boxed().toList());
        // Sous le verrou du magasin, aucune collision donc aucun nouvel essai.
        verify(numberAllocator, times(10)).next(storeId);
        assertThat(events.typesForStore(storeId)).hasSize(10).containsOnly("TICKET_CREATED");
    }

    @Test
    void numbersArePerStore() throws Exception {
        long otherStore = newStore();
        long otherVariant = newVariant(newProduct(otherStore, "Samba", "Adidas", "chaussures"), "8", "Noir", 1, true);
        createTicket(storeId, requested);
        assertThat(createTicket(storeId, requested).body().get("ticketNumber").asInt()).isEqualTo(2);
        assertThat(createTicket(otherStore, otherVariant, as(token(otherStore, StaffRole.MANAGER)))
                .body().get("ticketNumber").asInt()).isEqualTo(1);
    }

    @Test
    void residualNumberCollisionIsRetried() throws Exception {
        createTicket(storeId, requested);
        events.clear();
        doReturn(1).doCallRealMethod().when(numberAllocator).next(anyLong());

        Reply reply = createTicket(storeId, requested);

        assertThat(reply.status()).isEqualTo(201);
        assertThat(reply.body().get("ticketNumber").asInt()).isEqualTo(2);
        assertThat(ticketCount()).isEqualTo(2);
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_CREATED");
    }
}
