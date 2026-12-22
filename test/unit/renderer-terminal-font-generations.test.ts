import { afterEach, describe, expect, it, vi } from "vitest";
import { createTerminalFontGenerationOwner } from "../../src/renderer/terminal-font-generations";
import { deferred } from "../fixtures/initialization-cancellation-harness";

const isNativeCoverage = (font: { readonly name: string }) =>
  font.name === "Native Coverage";

describe("renderer Terminal Font generations", () => {
  afterEach(() => vi.useRealTimers());

  it("opens with the bundled fonts while a slow listing is still running", async () => {
    vi.useFakeTimers();
    const answer = deferred<{
      configured: { family: string; data: Uint8Array };
      fallbacks: [];
    }>();
    const load = vi.fn(() => answer.promise);
    const owner = createTerminalFontGenerationOwner(load, "Slow");
    const acquired = owner.acquire("Slow");
    await vi.advanceTimersByTimeAsync(3_000);

    const lease = await acquired;
    expect(lease.fonts[0]!.name).toBe("FiraCode Nerd Font Mono");
    answer.resolve({
      configured: { family: "Slow", data: new Uint8Array([7]) },
      fallbacks: [],
    });
    const fonts = (await lease.settled)!;
    expect(fonts[0]).toMatchObject({ name: "Slow" });
    // The next tab gets the same fonts at once.
    const next = await owner.acquire("Slow");
    expect(next.fonts).toBe(fonts);
    expect(next.settled).toBeUndefined();
    expect(load).toHaveBeenCalledOnce();
    owner.dispose();
  });

  it("opens with the bundled fonts when the listing fails, for good or once", async () => {
    let healthy = false;
    const load = vi.fn(async () => {
      if (!healthy) throw new Error("listing timed out");
      return {
        configured: { family: "Listed", data: new Uint8Array([7]) },
        fallbacks: [],
      };
    });
    const owner = createTerminalFontGenerationOwner(load, "Listed");
    const failed = await owner.acquire("Listed");
    expect(failed.fonts[0]!.name).toBe("FiraCode Nerd Font Mono");
    await expect(failed.settled).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledTimes(2);

    load.mockImplementationOnce(async () => {
      healthy = true;
      throw new Error("listing timed out");
    });
    const recovered = await owner.acquire("Listed");
    expect(recovered.fonts[0]!.name).toBe("FiraCode Nerd Font Mono");
    expect((await recovered.settled)![0]).toMatchObject({ name: "Listed" });
    owner.dispose();
  });

  it("shares one caller-isolated native backing across compatible live Surface leases", async () => {
    const callerBytes = new Uint8Array([10, 11, 12]);
    const load = vi.fn(async () => ({
      fallbacks: [{ family: "Native Coverage", data: callerBytes }],
    }));
    const owner = createTerminalFontGenerationOwner(load);

    const [first, second] = await Promise.all([
      owner.acquire(undefined),
      owner.acquire(undefined),
    ]);
    const firstNative = first.fonts.find(isNativeCoverage)!.data as ArrayBuffer;
    const secondNative = second.fonts.find(isNativeCoverage)!
      .data as ArrayBuffer;
    callerBytes.fill(99);

    expect(load).toHaveBeenCalledOnce();
    expect(secondNative).toBe(firstNative);
    expect([...new Uint8Array(firstNative)]).toEqual([10, 11, 12]);

    first.release();
    second.release();
    owner.dispose();
  });

  it("drops the generation after its final release and loads again for the next one", async () => {
    let attempt = 0;
    const owner = createTerminalFontGenerationOwner(async () => {
      attempt += 1;
      return {
        fallbacks: [
          { family: "Native Coverage", data: new Uint8Array([attempt]) },
        ],
      };
    });

    const first = await owner.acquire(undefined);
    const firstBacking = first.fonts.find(isNativeCoverage)!.data;
    first.release();
    const reloaded = await owner.acquire(undefined);

    expect(attempt).toBe(2);
    expect(reloaded.fonts.find(isNativeCoverage)!.data).not.toBe(firstBacking);

    reloaded.release();
    owner.dispose();
  });

  it("keeps old live leases on their creation-time generation after configuration changes", async () => {
    const owner = createTerminalFontGenerationOwner(
      async (family) => ({
        configured: {
          family: family!,
          data: new Uint8Array([family === "First" ? 1 : 2]),
        },
        fallbacks: [],
      }),
      "First",
    );
    const first = await owner.acquire("First");
    const firstBacking = first.fonts[0]!.data as ArrayBuffer;

    owner.select("Second");
    const second = await owner.acquire("Second");

    expect([...new Uint8Array(firstBacking)]).toEqual([1]);
    expect([...new Uint8Array(second.fonts[0]!.data as ArrayBuffer)]).toEqual([
      2,
    ]);
    await expect(owner.acquire("First")).rejects.toThrow(
      "active configuration",
    );

    first.release();
    second.release();
    owner.dispose();
  });

  it("lets a pending old-generation lease finish without crossing into the new generation", async () => {
    let finishFirst: ((value: Uint8Array) => void) | undefined;
    const firstBytes = new Promise<Uint8Array>((resolve) => {
      finishFirst = resolve;
    });
    const owner = createTerminalFontGenerationOwner(
      async (family) => ({
        configured: {
          family: family!,
          data: family === "First" ? await firstBytes : new Uint8Array([2]),
        },
        fallbacks: [],
      }),
      "First",
    );
    const oldPending = owner.acquire("First");

    owner.select("Second");
    const second = await owner.acquire("Second");
    finishFirst!(new Uint8Array([1]));
    const first = await oldPending;

    expect([...new Uint8Array(first.fonts[0]!.data as ArrayBuffer)]).toEqual([
      1,
    ]);
    expect([...new Uint8Array(second.fonts[0]!.data as ArrayBuffer)]).toEqual([
      2,
    ]);

    first.release();
    second.release();
    owner.dispose();
  });

  it("cancels one pending acquisition without invalidating another concurrent consumer", async () => {
    let finish: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const load = vi.fn(async () => {
      await gate;
      return {
        fallbacks: [{ family: "Native Coverage", data: new Uint8Array([7]) }],
      };
    });
    const owner = createTerminalFontGenerationOwner(load);
    const abort = new AbortController();
    const cancelled = owner.acquire(undefined, abort.signal);
    const live = owner.acquire(undefined);

    abort.abort();
    await expect(cancelled).rejects.toThrow("cancelled");
    finish!();
    const lease = await live;

    expect(load).toHaveBeenCalledOnce();
    expect([
      ...new Uint8Array(
        lease.fonts.find(isNativeCoverage)!.data as ArrayBuffer,
      ),
    ]).toEqual([7]);

    lease.release();
    owner.dispose();
  });

  it("makes a disposed pending owner inert even if its native load completes late", async () => {
    let finish: ((value: Uint8Array) => void) | undefined;
    const bytes = new Promise<Uint8Array>((resolve) => {
      finish = resolve;
    });
    const owner = createTerminalFontGenerationOwner(async () => ({
      fallbacks: [{ family: "Native Coverage", data: await bytes }],
    }));
    const pending = owner.acquire(undefined);

    owner.dispose();
    await expect(pending).rejects.toThrow("cancelled");
    finish!(new Uint8Array([8]));
    await Promise.resolve();
    await expect(owner.acquire(undefined)).rejects.toThrow("disposed");
  });
});
