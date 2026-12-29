import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUuid } from "@/lib/uuid";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => vi.unstubAllGlobals());

describe("randomUuid", () => {
  const real = globalThis.crypto;
  it.each([
    ["randomUUID", real],
    ["getRandomValues", { getRandomValues: (b: Uint8Array<ArrayBuffer>) => real.getRandomValues(b) }],
    ["Math.random", undefined],
  ])("returns distinct v4 UUIDs with %s", (_source, crypto) => {
    vi.stubGlobal("crypto", crypto);
    const ids = Array.from({ length: 50 }, randomUuid);
    for (const id of ids) expect(id).toMatch(V4);
    expect(new Set(ids).size).toBe(50);
  });
});
