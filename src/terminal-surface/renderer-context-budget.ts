// Chromium keeps at most 16 live WebGL contexts per renderer process and loses
// the oldest one when another is created (#1202). Each window is its own
// renderer, and every Terminal Surface in it owns one context while it draws.
// A window host shares one budget among its Surfaces to stay under that cap: when a Surface needs a
// context and the window is over budget, the hidden Surfaces shown least
// recently give theirs back first. Shown Surfaces always keep theirs, and the
// slack above the budget covers Surfaces still starting.
export const LIVE_RENDERER_CONTEXTS = 12;

// A context its Surface gave up, wiped. It still counts toward Chromium's cap
// until another Surface draws on it or it is freed.
export interface ReleasedRendererContext {
  free(): void;
}

export interface RendererContextHolder {
  // Whether the Surface has a layout box; only Surfaces without one release.
  readonly shown: () => boolean;
  // Gives the context up; null when it can't right now (still starting).
  readonly release: () => ReleasedRendererContext | null;
}

export interface RendererContextLease {
  // Call before creating the context, and whenever the Surface is shown: it
  // becomes the most recent and others release past the budget.
  use(): void;
  // The same before restoring one, handing over a context released for it. The
  // caller draws on it or frees it.
  take(): ReleasedRendererContext | undefined;
  dispose(): void;
}

export interface RendererContextBudget {
  acquire(holder: RendererContextHolder): RendererContextLease;
}

export function createRendererContextBudget(
  limit = LIVE_RENDERER_CONTEXTS,
): RendererContextBudget {
  // Live holders, least recently used first.
  const live: RendererContextHolder[] = [];
  const settle = () => {
    const released: ReleasedRendererContext[] = [];
    for (const holder of [...live]) {
      if (live.length <= limit) break;
      const context = holder.shown() ? null : holder.release();
      if (!context) continue;
      released.push(context);
      const index = live.indexOf(holder);
      if (index >= 0) live.splice(index, 1);
    }
    return released;
  };
  return {
    acquire(holder: RendererContextHolder): RendererContextLease {
      let disposed = false;
      const lease = {
        use() {
          lease.take()?.free();
        },
        take() {
          if (disposed) return undefined;
          const index = live.indexOf(holder);
          if (index >= 0) live.splice(index, 1);
          live.push(holder);
          const [handed, ...rest] = settle();
          for (const context of rest) context.free();
          return handed;
        },
        dispose() {
          disposed = true;
          const index = live.indexOf(holder);
          if (index >= 0) live.splice(index, 1);
        },
      };
      lease.use();
      return lease;
    },
  };
}
