# Restty Terminal Surface

OMXTerm uses pinned Restty 0.3.0 and its Ghostty WASM core in development and packaged builds. There is no renderer selector or fallback Surface.

For product behavior, see [`spec.md`](../spec.md); for architectural rationale, see [ADR 0025](../adr/0025-use-restty-as-the-terminal-surface.md). Use [native development](../development.md) for platform setup and test suites.

## Runtime architecture

The portable Terminal Surface (`src/terminal-surface/`) receives a session Adapter and imports neither Electron nor `node-pty`. Electron `main` owns local PTYs and privileged capabilities; `preload` exposes typed, sender-validated IPC routes.

- **Initialization:** Fonts, the Ghostty WASM core, and a WebGL2 context initialize before the PTY starts. If initialization fails, no shell is spawned. WebGL context loss reports a visible error and disposes the affected pane/session without affecting siblings.
- **Pane cancellation:** Closing an initializing pane (directly or through its tab) marks late callbacks inert, waits for pending acquisitions to settle, and releases partial resources. An already accepted session start is closed once through the Adapter.
- **Commands during first mount:** The window host registers tab commands and related actions during synchronous setup, not after Surface readiness. Close Tab cancels the pending first tab normally. Zoom/tab-bar state and Snippets are available immediately; terminal clipboard, Find and other actions requiring an unavailable Surface do nothing without delayed replay. Modal guards and teardown still apply; host `ready` remains mount settlement.

### Configuration and Surface lifetime

- **Live-safe settings:** Theme colors, font size, programming ligatures, padding, terminal context-menu eligibility, scrollback lines, and macOS Option Key Mode apply in place to existing panes and sessions; the latest labels also replay after a pending pane mount.
- **Creation-time settings:** `font.family` and `font.lineHeight` are fixed when a Surface is created. New panes use the latest validated values; existing panes keep their creation-time values until OMXTerm restarts.
- **Native font acquisition across reload:** A started read completes for its surviving creation-time consumers across family changes. Controller disposal still invalidates completion. Admission requires the current family or the creation-time family of a live Surface, checked again when a queued request starts; there is no other historical-family lookup.

### Current runtime limitations

- **Reload application errors:** `user-configuration-reloader.ts` updates the active configuration snapshot before applying consumers sequentially. While validation errors cleanly retain the previous configuration, an unexpected runtime exception during consumer application has no automatic rollback.

### Scrollback and viewport

- `scrollback.lines` (0 to 100,000, default 10,000) sets an approximate history-row target per pane. Ghostty evicts whole pages and enforces a 10,000,000-byte core ceiling. Setting `0` clears and disables history immediately.
- Accepted user input (typing, paste, snippets, or dropped paths) returns the viewport to the live bottom; background output, focus, and selection do not jump the scroll position.
- Desktops with a fine pointer use native scrolling even if touch hardware is present.
- Jump to Previous/Next Prompt calls the core patch's `restty_scroll_viewport_prompt`, Ghostty's own prompt scroll over its OSC 133 row marks; `promptJumpCorrections` (`scripts/restty-prompt-jump-corrections.mjs`) gives the runtime a `scrollToPrompt` that keeps the selection, link hover and frame in step as other scrolls do ([ADR 0055](../adr/0055-jump-between-prompts-in-the-core.md)). `test/unit/restty-prompt-jump.test.ts` checks the jumps through the prepared core.
- Copy Last Command Output calls the core patch's `restty_last_command_output`, Ghostty's prompt iterator and output lookup over its OSC 133 cell marks, formatted like `restty_selection_text`; `commandOutputCorrections` (`scripts/restty-command-output-corrections.mjs`) gives the interaction runtime a read-only `getLastCommandOutput` ([ADR 0057](../adr/0057-copy-the-last-command-output-from-the-core.md)). `test/unit/restty-command-output.test.ts` checks it through the prepared core.

### Read-only export snapshots

The prepared runtime reads retained scrollback and screen through the selection-text
query without changing selection, hover, cursor or render state. The alternate
screen reads only its active contents. The host owns explicit saving and its
inclusive 16 MiB UTF-8 limit; the core storage ceiling is not an export-size guarantee.

An agent's screen read
([ADR 0052](../adr/0052-let-a-local-agent-drive-a-granted-window.md)) uses the
same query through `getScreenText()` (`screenTextCorrections` in
`scripts/restty-buffer-text-corrections.mjs`): the active screen's rows, one
line per row, wherever the viewport is scrolled. One query over the screen
joins soft-wrapped rows, so it reads row by row. A row whose last cell is the
spacer a wrapped wide character left also returns that character, so each row
but the last comes from the query of it and the next row, minus the next row's
own query. `test/unit/agent-screen-read.test.ts` runs it against the real core.
`isAltScreen()` on the terminal (`altScreenCorrections`) says which screen
that read saw, from the input handler's own tracking, so an agent's `wait`
with `match` counts copies per screen. A reset (RIS, `ESC c`) clears that
flag too, since it takes the core back to the main screen
(`risAltScreenCorrections`). It also turns off the modes the filter alone
owns (mouse reporting, bracketed paste, focus reporting) and its
synchronized-output flag, keeping the user's mouse setting
(`risModeCorrections`, `test/unit/restty-reset-modes.test.ts`).

### Pending-wrap resize coverage

The bundled-core reflow tests preserve exact pending-wrap insertion/copy across
width changes, history, hard breaks and alternate/wrap-disabled modes. A separate
real-Surface check covers a short primary-screen resize continuation with a
controlled Adapter, not native PTY or OS clipboard qualification.

See [resize and continued-text coverage](../development.md#resize-and-continued-text-coverage)
for the test command, fixture invariants and evidence boundaries. The retired
combined native prefix/refit/continuation scenario's Windows timeouts remain
unexplained; separate checks do not qualify that combined ordering.

### Input, links, and titles

- Copy/paste, Protected Paste, snippets, file-path insertion, local image previews, and write-only OSC 52 use OMXTerm host routes. Restty's built-in browser clipboard and URL-opening callbacks are disabled.
- Visible HTTP(S) URLs and local image paths are recognized from cell snapshots and Ghostty selection proofs across soft wraps (OSC 8 hyperlinks are ignored). Link-only proof endpoints exclude a terminal wide-wrap spacer so selection expansion does not borrow the next grapheme; copy/selection semantics stay unchanged. Unknown viewport-edge continuity remains refused.
- Mouse selection (`scripts/restty-selection-corrections.mjs`): Restty already selects a word on double click and a row on triple click. The correction adds Shift+click/Shift+drag adjustment of the nearer end (under mouse reporting, Shift+drag still starts a new selection), a 3-pixel drag threshold so a click that slips across a cell border still counts toward a double or triple click, and triple-click lines that span soft wraps (detected by the core's selection text having no line break between rows). `test/unit/restty-mouse-selection.test.ts` drives the pinned interaction runtime against the real core.
- Parsed OSC 0/2 titles and silent BEL events flow from the Ghostty core to OMXTerm's per-session host controllers.
- The output filter hands raw OSC 9 and OSC 777 payloads to the host's OSC route (`scripts/restty-attention-osc-corrections.mjs`); `src/terminal-surface/attention-osc.ts` tells OSC 9;4 progress from notifications ([ADR 0053](../adr/0053-mark-program-progress-and-attention.md)).

### Application-cursor keyboard coverage

The prepared encoder reads DECCKM from a narrow Ghostty WASM getter, not a
JavaScript mode mirror. Unmodified legacy arrows select CSI or SS3 from current
parser state; modified arrows, negotiated Kitty events and non-arrow keys retain
their existing encoding. Headless coverage executes actual PTY output ingestion,
core state providers, keyboard press/repeat/release binding and final PTY mapping,
including local and claimed routing. It covers split mode controls, save/restore,
hard reset and the pinned core's soft-reset behavior without waiting for a frame.

```sh
npx vitest run test/integration/restty-keyboard-core.test.ts test/unit/restty-input-routing.test.ts test/unit/restty-dependency-contract.test.ts
```

An agent's `press`
([ADR 0052](../adr/0052-let-a-local-agent-drive-a-granted-window.md)) uses the
same encoder through `encodeKeyPress()` in
`scripts/restty-key-press-corrections.mjs`: a plain key description against the
core's current modes, the keydown plus the keyup only when Kitty reports
release events, each through the final PTY mapping. Nothing is sent; main
writes the bytes. `test/unit/agent-press-encoding.test.ts` compares it with the
DOM key path above for every named key and modifier in normal,
application-cursor and Kitty modes.

A bounded local-PTY diagnosis with htop 3.5.3 linked CSI arrows in application
mode to synthetic-target nice increases; SS3 Down navigated correctly. This is
not owner-desktop/native-event qualification. A separate macOS ARM64 source
fixture exercised Electron-injected native key events through the production
Surface and a controlled Adapter into a real PTY: all four arrows produced CSI,
SS3 and CSI across normal/application/reset phases, and htop 3.5.3 Up/Down changed
the selected synthetic process without changing its nice value. Explicit bracket
actions identified the selected process; only disposable targets were used.

A fresh btop 1.4.8 fixture stayed alive after all four arrows and exited normally
only after explicit `q`. This is bounded non-reproduction, not a fix for the
reported closure. These fixtures do not qualify physical keyboards, the complete
application shortcut/IPC composition, packaged artifacts or navigation through
tmux. Keep those checks separate from the demonstrated direct-input correction.

### Terminal context-menu policy checks

`terminal.contextMenuEnabled` defaults to true without changing existing
application-mouse/default-cancellation eligibility. The portable Surface cancels
the DOM default, notifies host pane focus and conditionally requests the popup;
false excludes content/padding for every modifier and event origin, not the
Scrollback Search query. Clipboard, OSC 52, Restty mouse routing and native
callback target guards remain independent.

Headless regressions use the production Surface with a controlled Restty
rendering adapter and the installed pinned `bindPointerEvents`,
`createPointerUpHandler`, `createPointerAuxHandlers` and real `createInputHandler`
encoder. They compare exact right-button SGR down/up bytes separately from menu
request counts, including an already-cancelled enabled control and mode-off/
Shift controls. Pane focus, hidden/live reload, pending-mount replay, query
clipboard and Settings persistence use existing test seams:

```sh
npm test -- test/unit/restty-terminal-surface-clipboard.test.ts test/unit/restty-terminal-surface-search.test.ts test/unit/renderer-terminal-panes.test.ts test/unit/renderer-terminal-tabs.test.ts test/unit/renderer-terminal-window-host.test.ts test/unit/settings-dialog-persistence.test.ts
```

Controlled DOM events and transport bytes do not establish native popup
visibility, physical gesture ordering or a child's actual receipt. The original
tmux/fzf incident remains unreproduced. Native follow-up should reuse the
existing supervised popup/raw-child fixture with one assigned desktop,
distinguishing received mouse bytes, real popup visibility and focused pane,
plus a positive enabled-menu control; do not substitute its container-only
`contextmenu` helper for an actual canvas right-button gesture.

### Inline Kitty images

The pinned Ghostty core handles Kitty graphics parsing, decoding, placement, and eviction for Pi (`f=100` PNG), Chafa (`-f kitty`, `f=32` RGBA), kitten icat, timg, yazi and snacks.nvim (`f=24`/`f=32`/`f=100`, optionally `o=z`, placement IDs and `U=1` placeholders):

- Max transmission input and decoded pixels: 64,000,000 bytes (PNG decode: 128,010,000 bytes per allocation).
- Max image dimensions: 16,000,000 source pixels and 10,000 pixels per side.
- Max completed image storage: 128,000,000 bytes per screen (at most one unfinished image per screen).
- All panes in a window share one WASM memory, which never shrinks, ratchets by power-of-two size class and tops out one 64 KiB page short of 4 GiB, where Zig's allocator would overflow. A resize that runs out of memory keeps the pane's grid and clears that screen instead of trapping the core (#1040); `test/unit/restty-wasm-memory-ceiling.test.ts` sweeps the failure through every stage of a reflow. The prepared runtime reads every address an export returns as unsigned, so memory past 2 GiB keeps working. See [ADR 0022](../adr/0022-render-bounded-kitty-images-in-direct-sessions.md) for the measured high-water marks and worst cases.
- Images stay cell-anchored across resize, font zoom, tab switching, and theme reload, and `CSI 16 t` reports current device-pixel cell metrics.
- `ghostty-title-events.patch` continues a pending image on an `a=T` that carries only `q` and `m`, the shape of kitten icat's later chunks; any other `a=T` replaces it.
- Each PTY resize carries `pixelWidth`/`pixelHeight` (columns × cell width, rows × cell height, device pixels, no padding) from `surface-transport.ts` to `node-pty`, so `TIOCGWINSZ` agrees with `CSI 16 t`. The post-start replay reuses the last cell size. The transport starts the session at the grid Restty reported when it connected, if the pane was laid out then, so `node-pty` spawns at that grid. A hidden tab has no layout box, and Restty's first grid would come from the canvas's 300×150 default (18×4 on a HiDPI display). So before Restty initializes, the Surface sizes that canvas from the host's `estimatedBox` (the tabs area split by the tab's layout, minus padding) and starts the session at the resulting grid (#1041). Restty ignores font and zoom changes while a pane is hidden, and on show refits only if the canvas size changed, so the Surface forces a refit whenever its container is laid out again. Upstream `node-pty` spawns with 0×0 pixels and sets them only on a later resize, which a fast child can beat (#1043). The rebuilt Unix `pty.node` (`native/node-pty-exec-status.patch`) takes the pixels as two optional `fork` arguments, and the prepared `unixTerminal.js` passes `pixelWidth`/`pixelHeight` from the spawn options when the native module exports `forkTakesPixels`, so the PTY is created at the full size.

```sh
npx vitest run test/integration/restty-images-core.test.ts test/unit/terminal-pixel-size.test.ts
```

### Terminal capability replies

Ghostty answers `CSI 6 n` from its parser cursor at the query position, including
Unicode, pending-wrap resize and origin-mode margins. At the existing completed
CSI seam, the prepared `OutputFilter` synchronously submits the filtered prefix
including CPR through the ordinary runtime controller, which drains core replies
before filtering later DA1/DA2/`CSI 16 t` queries. No render frame or JavaScript
cursor hint answers CPR. DA1 remains `CSI ? 1 ; 2 c`, DA2 `CSI > 0 ; 0 ; 0 c`,
XTVERSION `DCS > | ghostty 1.0 ST`, and cell-size reports retain their metrics
provider.

Every other filter-owned reply (DA1, DA2, XTVERSION, `CSI 14/16/18 t` and OSC
color queries) goes through the same consumer in
`scripts/restty-reply-order-corrections.mjs`: before replying, the filter
commits the prefix it has filtered so far, without the query, so the core
answers earlier queries first. Image tools probe with a Kitty `a=q` followed by
DA1 and stop reading at DA1; yazi also mixes DECRQM and DECRQSS into the same
probe.

The private `filterOutput(output, onCoreOutput?)` consumer is synchronous. Each
committed prefix is excluded from the returned suffix; one-argument consumers
receive CPR as ordinary core-bound output, not a fabricated reply. This changes
neither the public Surface interface nor Adapter ACK/lifetime ownership, and
requires no WASM rebuild.

Headless regressions execute production PTY ingestion and runtime-controller
functions with the real pinned core, controlled transport/geometry and no frame
loop. They include every two-chunk boundary of mixed queries, original Unicode
and resize failures, and cancellation/budget checks:

```sh
npx vitest run test/integration/restty-cpr-core.test.ts test/unit/restty-terminal-capabilities.test.ts
```

The same file covers a Kitty query followed by DA1, DA2, XTVERSION and
`CSI 16 t` at every two-chunk split, and yazi's startup probe order.

These are not DOM Surface, native PTY or graphical qualification.

### Output flow control

- `main` pauses an owned PTY at 65,536 unacknowledged UTF-8 bytes and resumes at or below 16,384 bytes.
- Cumulative ACKs confirm synchronous submission to the Surface.
- Restty's `OutputFilter` caps any single unfinished OSC or CSI control body at 10,000,000 UTF-16 code units, discarding over-budget controls whole without partial side effects.

### Hidden Surface rendering

Panes in hidden tabs continue synchronous output ingestion, protocol replies, and Adapter ACKs while suppressing WebGL frame clears, draws, and texture uploads. Disposable renderer image copies are released while hidden and rebuilt from core storage when the tab is selected again.

Chromium keeps at most 16 live WebGL contexts per renderer process (one per
window) and loses the oldest when another is created, so a window with more
panes than that used to lose sessions (#1202). `gpuReleaseCorrections`
(`scripts/restty-gpu-release-corrections.mjs`) adds `render.release()` and
`render.restore()`: release cancels the loop, swaps in a fresh canvas and frees
the context at once through `WEBGL_lose_context`; restore builds a new context
on that canvas and resumes the loop. Upstream's canvas swap read the parent
before the native scroll host unwrapped the canvas, and never rebuilt that
host; the swap now uses the canvas's current place and the host wraps the new
canvas again. The core handle is untouched. `destroy()`
frees its context the same way, and the pane's focus target follows the
current canvas (`gpuReleaseSurfaceCorrection` on the pane surface chunk).
`src/terminal-surface/renderer-context-budget.ts` decides when: past 12 live
contexts in a window, the hidden Surfaces shown least recently release theirs
before a new one is created; a Surface shown again restores and draws in the
same task, before the frame is presented ([ADR 0059](../adr/0059-release-the-gpu-context-of-hidden-panes.md)).

A release keeps the glyph bitmaps of each font (`glyphCacheCorrections`,
`scripts/restty-glyph-cache-corrections.mjs`); the next draw uploads them to the
new context, or rasterizes the screen again when it changed or uses less than half
of a kept atlas. `test/unit/restty-glyph-cache.test.ts`
guards that headless through the prepared runtime, and
`test/integration/restty-context-release.test.ts` compares the pixels with a pane
that never drew before.

A live atlas takes new glyphs without drawing the old ones again (#1264).
`glyphAtlasCorrections` (`scripts/restty-glyph-atlas-corrections.mjs`) rasterizes
only the missing ones into a tile, places it in the free space of the atlas and
uploads that tile. The atlas doubles, copying its bitmaps, up to 2048×2048
(4096×4096 for symbol fonts). A full one starts over from the glyphs on screen.
If those alone don't fit, it takes more rows, up to 16384 or the GPU's
`MAX_TEXTURE_SIZE`; glyphs past that stay blank. The same headless test feeds more
characters than an atlas holds and checks the pixels each cell samples.

Creating a context and compiling its shaders is most of a restore, so
`gpuHandoverCorrections` (`scripts/restty-gpu-handover-corrections.mjs`) lets the
pane being shown take over the canvas and context the budget just released for it:
`release()` returns them wiped (textures deleted, canvas cleared, inline style
dropped on reuse) and `restore(handed)` draws on them. Whoever holds a released
context passes it on in the same call or frees it, so none is ever kept spare. The
integration test above also checks that a moved canvas has only its new pane's
listeners and draws the pixels of a pane that never gave its context up, also
between panes of different sizes, with an image and scrolled into their history.

A release also replaces the native scroll host, so `paneResizeCorrections`
(`scripts/restty-pane-resize-corrections.mjs`) makes Restty's resize observer watch
the pane around it; the same test resizes a restored pane. A context can now
outlive many zooms and font changes, so `glyphTextureCorrections`
(`scripts/restty-glyph-texture-corrections.mjs`) deletes the glyph textures they
replace.

### Idle rendering

The pinned loop requested a display frame on every vsync, even for an unchanged
screen. `scripts/restty-idle-render-corrections.mjs` keeps the loop on
`requestAnimationFrame` only while there is pending work: a render request,
resize settling, a changed Kitty animation frame or a deferred presentation
(synchronized output, hidden-document budget). After 500 ms without work, it
sleeps on a timer until the next blink phase, at most 250 ms.

Every `needsRender` write in the runtime goes through one wake path, so output,
input, resize, focus and configuration changes resume vsync on the next frame.
The timer is the fallback for state that changes without an invalidation:
reveal without a refit, unpause, and Kitty animation deadlines, which the core
ABI does not report. Those may present up to one poll late.

A blink phase draws only when the last presented frame depends on it
(`scripts/restty-idle-blink-corrections.mjs`). Both renderers record that while
drawing: the cursor blinks and either its resolved style differs between phases
or a visible cell carries SGR 5. The pinned renderers show SGR 5 cells steadily
unless the cursor blinks, so a steady, hidden or unfocused cursor over plain
text draws nothing at idle. Output, scrolling, preedit and focus moves (the
canvas, the IME input and `focus()`/`blur()`) invalidate, so the answer is
recomputed before it can go stale. Time-based custom shader stages and the
Restty resize overlay, which OMXTerm does not use, no longer get blink-phase
redraws.

The production loop, its lifecycle cancellation, blink phases and the blink
decision run headless:

```sh
npx vitest run test/unit/restty-blink-scheduling.test.ts
```

### Background composition

The WebGL2 context uses `alpha: true, depth: false, antialias: false`. The host paints the theme background tint once behind the Surface:

- Implicit default cell backgrounds (`SGR 49`) use alpha `0` to reveal the host tint and any active platform blur.
- Explicit cell backgrounds (including explicit RGB matching the theme background and inverse video) use alpha `255` and remain opaque.

Focused background checks:

```sh
npx vitest run test/integration/restty-background-core.test.ts test/integration/restty-background-rendering.test.ts test/integration/window-chrome.test.ts
```

### Configured ANSI palette resets

The core palette setter installs the supplied prefix as allocator-owned reset
defaults, starting from the previous baseline rather than current OSC 4 overrides.
It replaces overrides only in that prefix, preserving existing live-theme policy
and unsupplied extended overrides. Ghostty continues to own OSC 104 parsing and
indexed/full reset selection; there is no Surface escape interception. RIS and
DECSTR preserve palette state. Allocation failure returns the existing internal
ABI error without changing palette state.

Headless behavior and preparation guards:

```sh
npx vitest run test/integration/restty-palette-core.test.ts test/unit/restty-dependency-contract.test.ts
```

The narrow actual-Surface pixel regression requires a separately scheduled idle
desktop (do not mistake the headless core test for graphical qualification):

```sh
npx vitest run test/integration/restty-appearance-rendering.test.ts -t "preserves the configured palette"
```

### Font memory ownership

Each renderer window manages validated font-family generations. Compatible tabs share native font byte snapshots and parsed Restty font resources:

- When a custom `font.family` is configured, bundled bold fallback faces are omitted so Restty uses the configured family's real styles or synthesizes missing traits from it.
- On macOS, `Apple Color Emoji.ttc` shaping input strips the unused `sbix` bitmap table via bounded positional reads in `main`, while native Canvas continues using the system font for glyph rendering.

Focused font checks:

```sh
npx vitest run test/integration/restty-font-resources.test.ts test/integration/restty-font-styles-rendering.test.ts test/integration/apple-emoji-shaping-input.test.ts
npx vitest run test/integration/restty-host-integration.test.ts
```

### CFF2 variable outlines

Restty draws glyphs with its bundled `text-shaper`, which misreads CFF2
variable outlines: its vstore offsets skip the length prefix, its
ItemVariationData reader drops `regionIndexCount`, and `blend` leaves its deltas
on the stack at default axes. `cff2Corrections`
(`scripts/restty-cff2-corrections.mjs`) fixes all three and draws a CFF2 face at
`wght` 400 when its default master is another weight (Noto Sans CJK VF defaults
to Thin). `test/unit/restty-cff2-outlines.test.ts` checks a synthesized CFF2
font through the prepared runtime.

### Combining accents

`text-shaper` places a combining accent relative to the origin of its base
letter, but Restty draws each glyph from where the previous one ended, so a
decomposed `é` had its accent at the cell's right edge (#1271).
`markPositionCorrections` (`scripts/restty-mark-position-corrections.mjs`) takes
the advances in between off once every positioning lookup has run.
`test/unit/restty-combining-accents.test.ts` compares accents with those of the
precomposed letters, on the glyphs a pane draws.

### Braille dots

Restty draws braille as rectangles, not from a font. `brailleDotCorrections`
(`scripts/restty-braille-corrections.mjs`) makes the dots square, sized by the
tighter axis of the cell (#1263). `test/unit/restty-braille-dots.test.ts` checks
them at several cell sizes.

### Synthetic bold and italic

A style the family lacks is synthesized. `syntheticBoldCorrections`
(`scripts/restty-synthetic-bold-corrections.mjs`) thickens a letter with up to
four shifted copies. `syntheticStyleCorrections`
(`scripts/restty-synthetic-style-corrections.mjs`) keeps those copies off Nerd
Font icons, whose thin gaps they closed, and slants the outline of an italic
letter before rasterizing it, instead of the finished bitmap in the shader
(#1269). A slanted glyph is kept in its font's atlas beside the upright one,
under its glyph id plus 65536, and takes its place in the cell from the upright
one. Icons drawn by a symbols-only font still use the shader.
`test/unit/restty-synthetic-styles.test.ts` checks both on the glyphs a pane
draws.

### Text and emoji presentation

`emojiPresentationCorrections`
(`scripts/restty-emoji-presentation-corrections.mjs`) picks the color emoji font
for what Unicode shows as emoji by default (`Emoji_Presentation`) or with U+FE0F.
Restty took whole blocks for emoji, so a one-cell character such as ⏺ (U+23FA)
covered the next letter. The media and clock symbols (U+23E9–23FA) and ⌨ are wider
than a cell in most fonts, so the correction also has them fitted to it like other
symbols.

### Emoji sequences

The browser's canvas draws color emoji from their text. Restty kept that text only
for a sequence its emoji font has one glyph for, so any other left a blank: flags
and families on Windows, for example (#1276). `emojiSequenceCorrections`
(`scripts/restty-emoji-sequence-corrections.mjs`) has the canvas draw such a
sequence whole, as one glyph. A picture without color, such as the letters
Windows shows for a flag, takes the text color. Neighboring flags are drawn apart.
`test/unit/restty-emoji-sequences.test.ts` checks both with a fake canvas.

### Optional rendering and memory diagnostics

These opt-in diagnostic runs inspect specific rendering and memory boundaries in isolated fixtures:

| Diagnostic               | Command                                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hidden Surface rendering | `OMXTERM_HIDDEN_EVIDENCE="$PWD/.scratch/hidden-rendering.json" npx vitest run test/integration/restty-scrollback-rendering.test.ts`                                                                             |
| WebGL depth attachment   | `OMXTERM_DEPTH_VARIANT=disabled OMXTERM_DEPTH_EVIDENCE="$PWD/.scratch/depth-disabled.json" npx vitest run test/integration/restty-scrollback-rendering.test.ts` (compare with `OMXTERM_DEPTH_VARIANT=original`) |
| Showing a released pane  | `OMXTERM_CONTEXT_RELEASE_EVIDENCE="$PWD/.scratch/context-release.json" npx vitest run test/integration/restty-context-release.test.ts` (compare with `OMXTERM_CONTEXT_RELEASE_VARIANT=created`)                 |

## Pinned inputs and WASM core rebuild

`npm ci` (and `npm run postinstall`) runs checksum-guarded `node-pty` preparation
(see the [native runtime contract](../development.md#pinned-pty-runtime)) and Restty
runtime preparation against `assets/restty-sources.json`:

- **`node-pty` `1.2.0-beta.18`:** exact official npm archive/integrity in `package-lock.json`; JavaScript/native source guards in `scripts/prepare-node-pty-{runtime,exec-status}.mjs`
- **Restty `0.3.0`:** `3db45b0e10dbe53c52a77131d366f519546e4f04`
- **Ghostty:** `0309af1b7f0724105a0805efa88bbee808a616ae`
- **`text-shaper` `0.1.28`:** `a23058f475f2b0655b93a89bfce426eecafb9439`
- **Tracked WASM & patches:** `assets/restty/omxterm-restty-core.wasm`, `assets/restty/omxterm-core.patch`, and `assets/restty/ghostty-title-events.patch`

Prepared SHA-256 digests:

| Input                     | SHA-256                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| Restty JavaScript runtime | `0bebf246d2db82f6ce6194019afd8c97afc06e3bb63841df6537ee6cf44a29f2` |
| Embedded-core chunk       | `9db2c9c6b5c42418e6632454eec6d0ce8738cfb01b82550514f274187e45151f` |
| Event declarations        | `428304b91fffa494abcda7e2ac96fc4d305db9906b1436f07650969840a2fa34` |
| Pane surface chunk        | `e93e09544f30a7ea5ef6f9c12f22790f6e53d283aeb9d3372159adf13b8888ef` |
| Tracked WASM core         | `f9561fbd0c9ebe3efcfbcd143d7df2115ae2f35df80e5cd5234205253e80db75` |
| Unix `node-pty` runtime   | `98218c13c756388f6b51bd5dab68fe2ae9d4bd34d2267eaf4d908e7b1d16aa76` |
| Windows argv agent        | `6042a70008684243efbc865d2615c22a16a910c7a65475bc1a33e49447bcd815` |
| Windows terminal          | `4ceeb76ee0c99ec013678828a3fdf309a612c4613190e5ce16840f5096f7e162` |
| Shared exit forwarding    | `61698286a777b0c76826e138a9d07424e10db77a28b91ca62a9f96f06f76ff3c` |

A changed JavaScript runtime also needs two graphical suites that no headless run
covers: `restty-font-styles-rendering.test.ts` pins the digest of the runtime with
synthetic bold undone, and `restty-context-release.test.ts` probes the atlas code.

The additional application-cursor wrapper, export and input declarations are
checksum-guarded in `scripts/restty-application-cursor-corrections.mjs`; unknown
input bytes fail preparation rather than being approximately patched.

### Rebuilding the WASM core

Requires a disposable checkout of Restty at the pinned commit, Zig `0.16.0`, and Bun:

```sh
git clone https://github.com/wiedymi/restty.git
cd restty
git checkout 3db45b0e10dbe53c52a77131d366f519546e4f04
git submodule update --init --recursive
git apply --unidiff-zero /path/to/omxterm/assets/restty/omxterm-core.patch
git -C reference/ghostty apply --unidiff-zero /path/to/omxterm/assets/restty/ghostty-title-events.patch
RESTTY_WASM_OPTIMIZE=ReleaseSafe bun run scripts/build-wasm.ts
shasum -a 256 wasm/zig-out/bin/restty.wasm
```

Verify core behavior after rebuilding:

```sh
npx vitest run test/integration/restty-palette-core.test.ts test/integration/restty-background-core.test.ts test/integration/restty-reflow-core.test.ts test/integration/restty-resize-core.test.ts test/integration/restty-scrollback-core.test.ts test/integration/restty-images-core.test.ts test/integration/restty-events-core.test.ts
```
