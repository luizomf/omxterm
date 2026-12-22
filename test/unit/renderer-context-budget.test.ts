import { describe, expect, it } from "vitest";
import { createRendererContextBudget } from "../../src/terminal-surface/renderer-context-budget";

function holder(name: string, released: string[], freed: string[] = []) {
  const state = { shown: false, canRelease: true };
  return {
    state,
    holder: {
      shown: () => state.shown,
      release: () => {
        if (!state.canRelease) return null;
        released.push(name);
        return { free: () => freed.push(name) };
      },
    },
  };
}

type Holder = ReturnType<typeof holder>;

describe("renderer context budget", () => {
  it("releases the hidden holders shown least recently once past the limit", () => {
    const released: string[] = [];
    const budget = createRendererContextBudget(2);
    const a = holder("a", released);
    const b = holder("b", released);
    const c = holder("c", released);
    const leaseA = budget.acquire(a.holder);
    budget.acquire(b.holder);
    expect(released).toEqual([]);

    // Showing a makes it the most recent; b is now the oldest.
    leaseA.use();
    budget.acquire(c.holder);
    expect(released).toEqual(["b"]);
  });

  it("never releases shown holders or ones still starting", () => {
    const released: string[] = [];
    const budget = createRendererContextBudget(1);
    const a = holder("a", released);
    const b = holder("b", released);
    const c = holder("c", released);
    a.state.shown = true;
    b.state.canRelease = false;
    budget.acquire(a.holder);
    const leaseB = budget.acquire(b.holder);
    budget.acquire(c.holder);
    // Over the limit, but only c could release, and it is the newest.
    expect(released).toEqual(["c"]);

    // Once b is ready, its next use settles the budget again; a stays.
    b.state.canRelease = true;
    leaseB.use();
    expect(released).toEqual(["c", "b"]);
  });

  it("frees the slot of a disposed lease and counts a released holder again once used", () => {
    const released: string[] = [];
    const budget = createRendererContextBudget(1);
    const a = holder("a", released);
    const b = holder("b", released);
    const leaseA = budget.acquire(a.holder);
    leaseA.dispose();
    const leaseB = budget.acquire(b.holder);
    expect(released).toEqual([]);

    // A disposed lease never comes back.
    leaseA.use();
    expect(released).toEqual([]);

    const c = holder("c", released);
    budget.acquire(c.holder);
    expect(released).toEqual(["b"]);
    // b is shown again: it restores and c, now the oldest hidden one, releases.
    b.state.shown = true;
    leaseB.use();
    expect(released).toEqual(["b", "c"]);
  });

  it("hands one released context to the holder restoring and frees the others", () => {
    const released: string[] = [];
    const freed: string[] = [];
    const budget = createRendererContextBudget(3);
    const [a, b, c, d] = ["a", "b", "c", "d"].map((name) =>
      holder(name, released, freed),
    ) as [Holder, Holder, Holder, Holder];
    const leaseA = budget.acquire(a.holder);
    // Within the budget nothing is released, so there is nothing to hand over.
    expect(leaseA.take()).toBeUndefined();
    budget.acquire(b.holder);
    budget.acquire(c.holder);
    // A new Surface creates its own context, so the released one is freed.
    budget.acquire(d.holder);
    expect(released).toEqual(["a"]);
    expect(freed).toEqual(["a"]);

    a.state.shown = true;
    const handed = leaseA.take();
    expect(released).toEqual(["a", "b"]);
    expect(freed).toEqual(["a"]);
    handed?.free();
    expect(freed).toEqual(["a", "b"]);

    // Two were still starting: only one goes to the Surface being restored.
    const small = createRendererContextBudget(1);
    const late = [holder("x", released, freed), holder("y", released, freed)];
    const shown = holder("z", released, freed);
    for (const { state } of late) state.canRelease = false;
    for (const { holder } of late) small.acquire(holder);
    shown.state.shown = true;
    const leaseShown = small.acquire(shown.holder);
    for (const { state } of late) state.canRelease = true;
    expect(leaseShown.take()).toBeDefined();
    expect(released.slice(2)).toEqual(["x", "y"]);
    expect(freed.slice(2)).toEqual(["y"]);
  });
});
