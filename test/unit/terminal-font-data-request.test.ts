import { describe, expect, it, vi } from "vitest";
import { createFontDataRequest } from "../../src/main/terminal-font-data-request";

describe("Terminal Font data request lifetime", () => {
  it("releases a failed shared load so a later valid request can retry", async () => {
    let rejectLookup: (cause: Error) => void = () => undefined;
    const load = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectLookup = reject;
          }),
      )
      .mockResolvedValueOnce({ fallbacks: [] });
    const request = createFontDataRequest({
      family: () => undefined,
      retainedFamilies: () => [],
      generation: () => 0,
      isDisposed: () => false,
      load,
      reject: vi.fn(),
    });

    const first = request();
    const overlapping = request();
    rejectLookup(new Error("controlled read failure"));
    await expect(first).rejects.toThrow("controlled read failure");
    await expect(overlapping).rejects.toThrow("controlled read failure");
    await expect(request()).resolves.toEqual({ fallbacks: [] });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("skips superseded queued generations and recovers after the active read fails", async () => {
    let family = "Family A";
    let generation = 0;
    let fail: (error: Error) => void = () => undefined;
    const load = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValue({ fallbacks: [] });
    const request = createFontDataRequest({
      family: () => family,
      retainedFamilies: () => [],
      generation: () => generation,
      isDisposed: () => false,
      load,
      reject: vi.fn(),
    });
    const first = request(family);
    const firstFailure = expect(first).rejects.toThrow("controlled failure");
    family = "Family B";
    generation += 1;
    const stale = request(family);
    const staleFailure = expect(stale).rejects.toThrow("superseded");
    family = "Family C";
    generation += 1;
    const current = request(family);
    const shared = request(family);
    expect(load).toHaveBeenCalledTimes(1);
    fail(new Error("controlled failure"));
    await Promise.all([firstFailure, staleFailure]);
    await expect(current).resolves.toEqual({ fallbacks: [] });
    await expect(shared).resolves.toEqual({ fallbacks: [] });
    expect(load.mock.calls).toEqual([["Family A"], ["Family C"]]);
    await request(family);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("serves a replaced family only while a live Surface keeps it", async () => {
    let retained: Array<string | undefined> = ["Family A"];
    const load = vi.fn(async () => ({ fallbacks: [] }));
    const reject = vi.fn();
    const request = createFontDataRequest({
      family: () => "Family B",
      retainedFamilies: () => retained,
      generation: () => 1,
      isDisposed: () => false,
      load,
      reject,
    });
    await expect(request("Family A")).resolves.toEqual({ fallbacks: [] });
    for (const other of [undefined, "Family C", ["Family A"], null])
      await expect(request(other)).rejects.toThrow("does not match");
    retained = [];
    await expect(request("Family A")).rejects.toThrow("does not match");
    expect(load.mock.calls).toEqual([["Family A"]]);
    expect(reject).toHaveBeenCalledTimes(5);
  });

  it("reads each served family once however often requests alternate", async () => {
    const load = vi.fn(async () => ({ fallbacks: [] }));
    const request = createFontDataRequest({
      family: () => "Family B",
      retainedFamilies: () => [undefined, "Family A"],
      generation: () => 1,
      isDisposed: () => false,
      load,
      reject: vi.fn(),
    });
    await Promise.all(
      Array.from({ length: 5 }, () => [
        request("Family A"),
        request("Family B"),
        request(undefined),
      ]).flat(),
    );
    expect(load.mock.calls).toEqual([["Family A"], ["Family B"], [undefined]]);
    await request("Family A");
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("loads a queued family that a later reload brings back", async () => {
    let family = "Family A";
    let generation = 0;
    const load = vi.fn(async () => ({ fallbacks: [] }));
    const request = createFontDataRequest({
      family: () => family,
      retainedFamilies: () => [],
      generation: () => generation,
      isDisposed: () => false,
      load,
      reject: vi.fn(),
    });
    const first = request(family);
    family = "Family B";
    generation += 1;
    const queued = request(family);
    generation += 2;
    await expect(Promise.all([first, queued])).resolves.toHaveLength(2);
    expect(load.mock.calls).toEqual([["Family A"], ["Family B"]]);
  });

  it("completes a started read with its captured family after reload", async () => {
    let family = "Family A";
    let finish!: (value: { fallbacks: never[] }) => void;
    const snapshot = { fallbacks: [] as never[] };
    const load = vi.fn(
      () =>
        new Promise<typeof snapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const request = createFontDataRequest({
      family: () => family,
      retainedFamilies: () => [],
      generation: () => (family === "Family A" ? 0 : 1),
      isDisposed: () => false,
      load,
      reject: vi.fn(),
    });
    const accepted = request(family);
    family = "Family B";
    finish(snapshot);
    await expect(accepted).resolves.toBe(snapshot);
    expect(load.mock.calls).toEqual([["Family A"]]);
  });

  it("keeps a started generation distinct across change-away-and-back and still invalidates disposal", async () => {
    let family = "Family A";
    let generation = 0;
    let disposed = false;
    const finishes: Array<(value: { fallbacks: never[] }) => void> = [];
    const load = vi.fn(
      () =>
        new Promise<{ fallbacks: never[] }>((resolve) => {
          finishes.push(resolve);
        }),
    );
    const request = createFontDataRequest({
      family: () => family,
      retainedFamilies: () => [],
      generation: () => generation,
      isDisposed: () => disposed,
      load,
      reject: vi.fn(),
    });

    const stale = request("Family A");
    family = "Family B";
    generation += 1;
    family = "Family A";
    generation += 1;
    const current = request("Family A");
    expect(load).toHaveBeenCalledTimes(1);
    finishes[0]!({ fallbacks: [] });
    await expect(stale).resolves.toEqual({ fallbacks: [] });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    disposed = true;
    finishes[1]!({ fallbacks: [] });
    await expect(current).rejects.toThrow("superseded");
    await expect(request("Family A")).rejects.toThrow("disposed");
  });
});
