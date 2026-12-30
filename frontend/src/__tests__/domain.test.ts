import { describe, expect, it } from "vitest";
import {
  applyInventoryToTickets,
  applyInventoryUpdate,
  elapsedLevel,
  filterProducts,
  formatDay,
  formatOutOfStockRate,
  formatResponseDuration,
  upsertProduct,
  formatElapsed,
  formatTicketNumber,
  handoverTarget,
  isTicketActive,
  isTicketTerminal,
  isVariantRequestable,
  liveAlternatives,
  replaceTickets,
  sortVariants,
  stockPatchFor,
  upsertTicket,
  type LiveTicket,
  claimedStatusIn,
} from "@/lib/domain";
import type { TicketStatus } from "@/types/api";
import { ALTERNATIVE, makeProduct, makeProposal, makeTicket, makeVariant } from "./fixtures";

describe("stock guard", () => {
  it.each([
    [2, true, true],
    [0, true, false],
    [-1, true, false],
    [3, false, false],
    [0, false, false],
  ])("stock %i, available %s -> %s", (stockQuantity, isAvailable, expected) => {
    expect(isVariantRequestable({ stockQuantity, isAvailable })).toBe(expected);
  });

  it("keeps a manually blocked variant blocked when its quantity changes", () => {
    const blocked = makeVariant({ stockQuantity: 4, isAvailable: false });
    expect(stockPatchFor(blocked, 3)).toEqual({ stockQuantity: 3, isAvailable: false });
    expect(stockPatchFor(blocked, 0)).toEqual({ stockQuantity: 0 });
    const empty = makeVariant({ stockQuantity: 0, isAvailable: false });
    expect(stockPatchFor(empty, 1)).toEqual({ stockQuantity: 1 });
    expect(stockPatchFor(empty, -1)).toEqual({ stockQuantity: 0 });
  });
});

describe("ticket status", () => {
  it("splits active and terminal statuses as in contract §2.5", () => {
    const active: TicketStatus[] = [
      "PENDING",
      "FOUND",
      "ALTERNATIVE_PROPOSED",
      "ALTERNATIVE_ACCEPTED",
      "ALTERNATIVE_DECLINED",
    ];
    const terminal: TicketStatus[] = ["OUT_OF_STOCK", "COMPLETED", "CANCELLED"];
    expect(active.every(isTicketActive)).toBe(true);
    expect(terminal.every(isTicketTerminal)).toBe(true);
    expect(terminal.some(isTicketActive)).toBe(false);
  });
});

describe("formatting", () => {
  it("pads ticket numbers to three digits", () => {
    expect([1, 17, 999, 1234].map(formatTicketNumber)).toEqual(["#001", "#017", "#999", "#1234"]);
  });

  it("formats elapsed time and never goes negative", () => {
    const start = "2026-12-26T02:00:00.000Z";
    const at = (seconds: number) => Date.parse(start) + seconds * 1000;
    expect(formatElapsed(start, at(45), "fr")).toBe("45s");
    expect(formatElapsed(start, at(84), "fr")).toBe("1m 24s");
    expect(formatElapsed(start, at(3720), "en")).toBe("1h 02m");
    expect(formatElapsed(start, at(90_000), "fr")).toBe("1j 01h");
    expect(formatElapsed(start, at(-10), "fr")).toBe("0s");
  });

  it("turns amber at 3 minutes and red at 5", () => {
    const start = "2026-12-26T02:00:00.000Z";
    const level = (seconds: number) => elapsedLevel(start, Date.parse(start) + seconds * 1000);
    expect([179, 180, 299, 300].map(level)).toEqual(["ok", "warning", "warning", "late"]);
  });
});

describe("upsertTicket", () => {
  const older = makeTicket({ id: 1, createdAt: "2026-12-26T02:00:00.000Z" });
  const newer = makeTicket({ id: 2, createdAt: "2026-12-26T02:05:00.000Z" });

  it("sorts oldest first whatever the arrival order", () => {
    const list = upsertTicket(upsertTicket([], newer), older);
    expect(list.map((t) => t.id)).toEqual([1, 2]);
  });

  it("replaces by id without mutating the input", () => {
    const input: LiveTicket[] = [older, newer];
    const found = { ...older, status: "FOUND" as const, updatedAt: "2026-12-26T02:11:00.000Z" };
    const list = upsertTicket(input, found);
    expect(list.map((t) => t.status)).toEqual(["FOUND", "PENDING"]);
    expect(input[0]?.status).toBe("PENDING");
  });

  it("removes terminal tickets, unless asked to keep them", () => {
    const done = { ...older, status: "COMPLETED" as const };
    expect(upsertTicket([older, newer], done).map((t) => t.id)).toEqual([2]);
    expect(upsertTicket([older, newer], done, { activeOnly: false })).toHaveLength(2);
  });

  it("ignores a message older than the local state", () => {
    const found = makeTicket({ status: "FOUND", updatedAt: "2026-12-26T02:12:00.000Z" });
    expect(upsertTicket([found], makeTicket())[0]?.status).toBe("FOUND");
  });

  it("keeps the embedded variant when the payload omits it", () => {
    const update = makeTicket({ status: "FOUND", requestedVariant: undefined });
    expect(upsertTicket([makeTicket()], update)[0]?.requestedVariant?.id).toBe(42);
  });
});

describe("handoverTarget", () => {
  const step = (list: LiveTicket[], status: TicketStatus) =>
    upsertTicket(list, makeProposal({ status }));

  it("remembers which item was found after an accepted or declined alternative", () => {
    const accepted = step(step([], "ALTERNATIVE_ACCEPTED"), "FOUND");
    const declined = step(step([], "ALTERNATIVE_DECLINED"), "FOUND");
    expect(accepted.map(handoverTarget)).toEqual(["alternative"]);
    expect(declined.map(handoverTarget)).toEqual(["requested"]);
  });

  it("is unknown when the answer was never seen", () => {
    expect(replaceTickets([], [makeProposal({ status: "FOUND" })]).map(handoverTarget)).toEqual([
      "unknown",
    ]);
    const declined = step([], "ALTERNATIVE_DECLINED");
    expect(
      replaceTickets(declined, [makeProposal({ status: "FOUND" })]).map(handoverTarget),
    ).toEqual(["unknown"]);
  });
});

describe("INVENTORY_UPDATED", () => {
  const soldOut = makeVariant({
    stockQuantity: 0,
    isAvailable: false,
    updatedAt: "2026-12-26T02:12:00.000Z",
  });

  it("updates only the matching variant, immutably", () => {
    const products = [makeProduct(), makeProduct({ id: 11, variants: [makeVariant({ id: 90 })] })];
    const next = applyInventoryUpdate(products, soldOut);
    expect(next[0]?.variants.find((v) => v.id === 42)?.stockQuantity).toBe(0);
    expect(next[0]?.variants.find((v) => v.id === 43)).toBe(products[0]?.variants[1]);
    expect(next[1]).toBe(products[1]);
    expect(products[0]?.variants[0]?.stockQuantity).toBe(2);
  });

  it("ignores an outdated event", () => {
    const products = applyInventoryUpdate([makeProduct()], soldOut);
    const next = applyInventoryUpdate(products, makeVariant());
    expect(next[0]?.variants[0]?.stockQuantity).toBe(0);
  });

  it("refreshes tickets without closing sibling requests", () => {
    const next = applyInventoryToTickets([makeTicket()], soldOut);
    expect(next[0]?.status).toBe("PENDING");
    expect(next[0]?.requestedVariant?.stockQuantity).toBe(0);
    expect(next[0]?.requestedVariant?.product.name).toBe("Air Max 90");
  });

  it("drops alternatives that are no longer requestable", () => {
    const products = applyInventoryUpdate([makeProduct()], { ...soldOut, id: 43 });
    expect(liveAlternatives([ALTERNATIVE], [makeProduct()])).toHaveLength(1);
    expect(liveAlternatives([ALTERNATIVE], products)).toHaveLength(0);
  });
});

describe("catalogue", () => {
  const products = [
    makeProduct(),
    makeProduct({
      id: 11,
      name: "Écharpe laine",
      brand: "Maison",
      sku: "MS-ECH",
      category: "accessoires",
      variants: [makeVariant({ id: 90, variantSku: "MS-ECH-TU-GRIS" })],
    }),
  ];
  const ids = (query: string, category: string | null = null) =>
    filterProducts(products, query, category).map((p) => p.id);

  it("matches name, brand, SKU, variant SKU and category, ignoring case and accents", () => {
    expect(ids("AIR max")).toEqual([10]);
    expect(ids("maison")).toEqual([11]);
    expect(ids("nk-air")).toEqual([10]);
    expect(ids("tu-gris")).toEqual([11]);
    expect(ids("echarpe")).toEqual([11]);
    expect(ids("accessoires")).toEqual([11]);
    expect(ids("")).toEqual([10, 11]);
    expect(ids("", "chaussures")).toEqual([10]);
    expect(ids("maison", "chaussures")).toEqual([]);
  });

  it("sorts sizes naturally", () => {
    const sizes = (list: string[]) =>
      sortVariants(list.map((size, id) => makeVariant({ id, size }))).map((v) => v.size);
    expect(sizes(["10", "8", "7.5", "8.5"])).toEqual(["7.5", "8", "8.5", "10"]);
    expect(sizes(["XL", "S", "M"])).toEqual(["S", "M", "XL"]);
  });
});

describe("daily stats formatting", () => {
  it.each([
    [null, "—"],
    [0, "0s"],
    [48, "48s"],
    [59.6, "1m 00s"],
    [72, "1m 12s"],
  ])("formats a %s second average as %s", (seconds, expected) => {
    expect(formatResponseDuration(seconds)).toBe(expected);
  });

  it.each([
    [0.25, 8, "25%"],
    [0.125, 8, "12.5%"],
    [1, 3, "100%"],
    [0.167, 6, "16.7%"],
    [1.5, 3, "100%"],
    [0.07, 100, "7%"],
    [0.5, 0, "0%"],
  ])("formats rate %s over %s tickets as %s", (rate, total, expected) => {
    expect(formatOutOfStockRate(rate, total)).toBe(expected);
  });

  it("formats the store day and tolerates an unreadable date", () => {
    expect(formatDay("2026-12-26", "fr")).toBe("26 décembre 2026");
    expect(formatDay("?", "fr")).toBe("?");
  });
});

describe("upsertProduct", () => {
  it("adds an unknown product and keeps fresher known variants", () => {
    const known = makeProduct({
      variants: [makeVariant({ stockQuantity: 0, updatedAt: "2026-12-27T00:00:00.000Z" })],
    });
    expect(upsertProduct([], known)).toEqual([known]);
    const [merged] = upsertProduct([known], makeProduct());
    expect(merged?.variants).toHaveLength(4);
    expect(merged?.variants[0]?.stockQuantity).toBe(0);
  });
});

describe("claimedStatusIn", () => {
  it.each([
    ["Le ticket est déjà pris en charge par un runner (statut FOUND).", "FOUND"],
    ["Ticket already claimed: ALTERNATIVE_PROPOSED", "ALTERNATIVE_PROPOSED"],
    ["Le ticket est déjà pris en charge (statut ARCHIVED).", null],
    ["", null],
  ])("reads %j", (message, status) => {
    expect(claimedStatusIn(message)).toBe(status);
  });
});
