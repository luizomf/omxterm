# Release the GPU context of hidden panes

Status: accepted. Amends
[ADR 0025](0025-use-restty-as-the-terminal-surface.md) for
[#1202](https://github.com/luizomf/omxterm/issues/1202).

## Context

Every pane's Terminal Surface draws through its own WebGL2 context. Chromium
keeps at most 16 live WebGL contexts per renderer process, and each window is
one renderer. Creating a 17th logs "Too many active WebGL contexts. Oldest
context will be lost." and loses the oldest one, so the 17th pane in a window
(tabs and splits alike) closed the session of the first one with "The
terminal's renderer stopped". Every pane after that closed one more.

Raising the cap (`--max-active-webgl-contexts`) only moves the cliff and keeps
a drawing buffer per pane in GPU memory. Dropping a canvas doesn't free its slot
until garbage collection; `WEBGL_lose_context.loseContext()` frees it at once.
A context can't be recreated on the same canvas without an asynchronous
restore, which would show a blank frame.

## Decision

**Hidden panes give their context back.** A prepared-runtime correction adds
`render.release()` and `render.restore()`. Release stops the render loop, swaps
in a fresh canvas and frees the context through `WEBGL_lose_context`. Restore
builds a new context on that canvas and restarts the loop. Only rendering is
dropped: the Ghostty core keeps cells, scrollback, modes and grid, and the
session never notices. `destroy()` frees its context the same way.

**A budget per window decides when.** Up to 12 contexts stay live. When a
Surface is about to create or restore one past that, the hidden Surfaces shown
least recently release first. Shown Surfaces never do, and a tab holds at most
16 panes, so the visible ones always fit. The slack above 12 covers Surfaces
still starting, which can't release yet. Recently used tabs keep their context,
so switching among them costs nothing new while they fit in the budget.

**Showing a released pane is synchronous.** The selection refit (or the
ResizeObserver that sees the layout box come back) restores the context,
refits and draws in the same task, before the frame is presented.

**A released pane keeps its glyphs.** Only the textures belong to the context.
The glyph bitmaps stay in memory, and a restore uploads them instead of
rasterizing them again. An atlas holds the glyphs its pane drew since it last
filled up ([#1264](https://github.com/luizomf/omxterm/issues/1264)), so a
restore keeps one only while at least half of it is on screen. Otherwise, or
when the text or zoom changed while it was hidden, it rasterizes what the
screen needs and drops the rest
([#1206](https://github.com/luizomf/omxterm/issues/1206)).

**A released context goes to the pane being shown.** Past the budget, one pane
releases exactly when another is shown. The canvas and its context move to that
pane, with the shaders and buffers, instead of losing one and creating another
([#1227](https://github.com/luizomf/omxterm/issues/1227)). The release wipes
them first (textures, pixels, listeners, scroll host), and the move happens
inside the call that released them: no spare context is kept, and one nobody
takes is freed as before. A pane that is just opening still creates its own.

**Loss stays fatal.** A context lost without the Surface asking is still a
rendering failure. Listeners follow the live canvas, so a deliberate release
is never reported as one.

## Tradeoffs

- **Showing a released tab still costs a refit, a glyph upload and a draw.** On
  an M4 Max, switching between tabs of 12 and 8 panes takes about 21 ms, GPU work
  included. It took 54 ms when each of the 8 restored panes created its context
  and compiled its shaders.
- **A moved canvas has to be left clean.** Losing the context used to do that for
  free. Whatever a pane adds to its canvas or context from now on must go in the
  release too; the context-release integration test compares listeners and pixels.
- **Kept glyphs use memory.** A released pane holds the bitmaps it had while
  live: about 0.2 MB for one full screen at 13 px, more after drawing many
  different glyphs (an atlas stops at 2048×2048, or 4096×4096 for symbol fonts,
  unless one screen alone needs more).
  The next restore drops what the screen no longer uses.
- **The canvas element changes.** Restty's native scroll host wraps the new
  canvas again, the pane focus target follows it (a second, checksum-guarded
  correction), and the Surface moves its link and loss listeners to it. Restty's
  resize observer watches the pane, which outlives both the canvas and its scroll
  host.
- **One budget per window, not per app.** Each window is its own renderer
  process, which is what Chromium counts.
