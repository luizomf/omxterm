# Versioning policy

OMXTerm uses [Semantic Versioning 2.0.0](https://semver.org/). Stable application versions are `MAJOR.MINOR.PATCH`. New stable target releases use `<os>-<arch>-vMAJOR.MINOR.PATCH` tags; the target prefix is not part of the application version. Once every target of a version has shipped, a complete `vMAJOR.MINOR.PATCH` release with the same assets is GitHub's Latest (see [release](release.md#complete-release)).

- `package.json` and `package-lock.json` define the application version.
- Versions ending in `-dev.N` (for example `0.20.3-dev.0`) mark the development baseline on `main` between releases.
- Published releases and binaries are available in [GitHub Releases](https://github.com/luizomf/omxterm/releases). See [release.md](release.md) for the release build and publication checklist.

Explicitly selected partial development previews may retain their `-dev.N`
version and publish as **non-Latest prereleases**, following the Files/SSH lanes
in [release.md](release.md). They do not become stable releases or automatically
advance main to the next patch baseline. Preserve exact binary/source identities
and re-evaluate extension compatibility before any version change. The explicit
`0.24.1-dev.N`, `0.25.0-dev.N`, `0.26.0-dev.N`, `0.26.1-dev.N`, `0.27.0-dev.N`,
`0.27.1-dev.N`, `0.28.0-dev.N`, `0.28.1-dev.N`, `0.29.1-dev.N`, `0.30.1-dev.N`, `0.31.0-dev.N`, `0.31.1-dev.N`, `0.32.0-dev.N`, `0.32.1-dev.N`, `0.33.0-dev.N`, `0.33.1-dev.N`, `0.34.0-dev.N`, `0.34.1-dev.N`, `0.35.0-dev.N`, `0.35.1-dev.N`, `0.36.0-dev.N`, `0.36.1-dev.N`, `0.36.2-dev.N`, `0.37.0-dev.N`, `0.37.1-dev.N`, `0.38.0-dev.N`, `0.38.1-dev.N`, `0.39.0-dev.N`, `0.39.1-dev.N`, `0.39.2-dev.N`, `0.39.3-dev.N` and `0.39.4-dev.N` bridges have distinct
endpoint requirements in the
[compatibility contract](dev/extension-installation-foundation.md#archive-contract).
None automatically extends to another patch or minor development family;
review compatibility and capabilities deliberately at each transition. The stable
suffix-removal rule still applies to stable cuts; stable assets now ship per target.

## Post-0.27.0 development baseline

Stable 0.27.0 uses a frozen cut; the next development baseline is
`0.27.1-dev.0`. Its explicit [compatibility bridge](dev/extension-installation-foundation.md#archive-contract)
admits ranges that accept both stable `0.27.0` and `0.27.1`, so the pinned
Snippets and current Files/SSH ranges (Files' `>=0.26.0`, SSH Connect 0.4's
`>=0.27.0-dev.0`) stay installable without changing archive bytes, engine
ranges, API or capability validation. Upper bounds still apply, including Saved
Layout's `<0.26.0`; admission is not native qualification.

The first feature in this cycle, reopening windows at startup (#969), moved
`main` to `0.28.0-dev.0`. Its bridge admits ranges that accept both `0.27.0` and
`0.28.0`, so the same archives stay installable; Saved Layout 0.3.0 needs
`>=0.28.0-dev.0`.

## Post-0.28.0 development baseline

Stable 0.28.0 uses the frozen cut `ed0ed9e1`; the next development baseline is
`0.28.1-dev.0`. Its bridge admits ranges that accept both `0.28.0` and
`0.28.1`, so every catalog archive, including Saved Layout 0.3.0, stays
installable unchanged.

## Post-0.29.0 development baseline

Stable 0.29.0 uses the frozen cut `aefba704`; the next development baseline is
`0.29.1-dev.0`. Its bridge admits ranges that accept both `0.29.0` and
`0.29.1`. Saved Layout 0.3.1 and Mirror Typing 0.3.0 need `>=0.29.1-dev.0`.

## Post-0.30.0 development baseline

Stable 0.30.0 uses the frozen cut `980c2e27`; the next development baseline is
`0.30.1-dev.0`. Its bridge admits ranges that accept both `0.30.0` and
`0.30.1`. Every catalog archive stays installable unchanged.

Swap panes (#1022) is the first feature of this cycle, so main moved to
`0.31.0-dev.0`. Its bridge admits ranges that accept both `0.30.0` and
`0.31.0`, and every catalog archive stays installable unchanged.

## Post-0.31.0 development baseline

Stable 0.31.0 uses the frozen cut `dda89897`; the next development baseline is
`0.31.1-dev.0`. Its bridge admits ranges that accept both `0.31.0` and
`0.31.1`. Every catalog archive stays installable unchanged.

The agent API's `press` command (#1048) is the first feature of this cycle,
so main moved to `0.32.0-dev.0`. Its bridge admits ranges that accept both
`0.31.0` and `0.32.0`, and every catalog archive stays installable unchanged.

`list` returning the window's tabs and panes (#1049) is the next change in this
family: `0.32.0-dev.1`.

Tab and pane shortcuts for `press` and the agent mark's error tone (#1050)
follow: `0.32.0-dev.2`.

`keys`, which lists the shortcuts an agent can press (#1051), follows: `0.32.0-dev.3`.

The remaining shortcut actions for agents (#1052) follow: `0.32.0-dev.4`.

## Post-0.32.0 development baseline

Stable 0.32.0 uses the frozen cut `27ea9f7a`; the next development baseline is
`0.32.1-dev.0`. Its bridge admits ranges that accept both `0.32.0` and
`0.32.1`. Every catalog archive stays installable unchanged.

The agent API's exact screen read, `read --screen` (#1067), is the first
feature of this cycle, so main moved to `0.33.0-dev.0`. Its bridge admits
ranges that accept both `0.32.0` and `0.33.0`, and every catalog archive stays
installable unchanged.

`wait --match`, which waits for given text on a pane's screen (#1068), follows:
`0.33.0-dev.1`.

Accepting a pane as `OMXTERM_PANE` spells it (#1065) moves main to
`0.33.0-dev.2`.

## Post-0.33.0 development baseline

Stable 0.33.0 uses the frozen cut `b0d1745e`; the next development baseline is
`0.33.1-dev.0`. Its bridge admits ranges that accept both `0.33.0` and
`0.33.1`. Every catalog archive stays installable unchanged.

A "Learn more" link on the Appearance transparency hint (#1000) moves main
to `0.33.1-dev.1`.

The agent API on Windows (#1078) is the first new feature of this cycle, so
main then moves to `0.34.0-dev.0`. Its bridge admits ranges that accept both `0.33.0`
and `0.34.0`, and every catalog archive stays installable unchanged.

A design pass (#1082–#1088: tab strip inset, one-line snippet names, "Quit
OMXTerm", sentence-case labels, full-width notices, quieter focus, plain
dialog and error copy) moves main to `0.34.0-dev.1`.

A console launcher for the Windows agent client, in place of the `.cmd`
(#1081), moves main to `0.34.0-dev.2`.

Removing the Snippets Preview button (#1090; the row tooltip shows the name and
body) moves main to `0.34.0-dev.3`.

The agent guide's per-shell Windows calls and `--text -` (#1079) move main to
`0.34.0-dev.4`.

`omxterm-ctl` refusing a stray argument instead of dropping it (#1096), plus
two guide lines checked on winvm, move main to `0.34.0-dev.5`.

## Post-0.34.0 development baseline

Stable 0.34.0 uses the frozen cut `e18e16e5`; the next development baseline is
`0.34.1-dev.0`. Its bridge admits ranges that accept both `0.34.0` and
`0.34.1`. Every catalog archive stays installable unchanged.

Re-pinning the bundled default Snippets to the published 0.1.3 (#1105) moves
main to `0.34.1-dev.1`.

Teaching agents inside tmux how to get the `OMXTERM_*` variables (#1094)
moves main to `0.34.1-dev.2`.

Hardening the Windows `omxterm-ctl.exe` launcher (#1092) moves main to
`0.34.1-dev.3`.

Silencing startup bells before the window's first focus (#1112) moves main to
`0.34.1-dev.4`.

The Settings Shortcuts filter (#1113) is the first new feature of this cycle,
so main then moves to `0.35.0-dev.0`. Its bridge admits ranges that accept both
`0.34.0` and `0.35.0`, and every catalog archive stays installable unchanged.

The agent API's `send` writing keys apart from text, with multi-line text as a
bracketed paste (#1114), moves main to `0.35.0-dev.1`.

Shift+click adjusting a selection, and triple click selecting whole wrapped
lines (#1115), move main to `0.35.0-dev.2`.

`omxterm-ctl` refusing a `--timeout` under 100 ms (#1116) moves main to
`0.35.0-dev.3`.

Clearing the alternate-screen flag on a terminal reset (RIS, #1074) moves
main to `0.35.0-dev.4`.

Turning off mouse reporting, bracketed paste and focus reporting on a terminal
reset (RIS, #1120) moves main to `0.35.0-dev.5`.

## Post-0.35.0 development baseline

Stable 0.35.0 uses the frozen cut `b91350c5`; the next development baseline is
`0.35.1-dev.0`. Its bridge admits ranges that accept both `0.35.0` and
`0.35.1`. Every catalog archive stays installable unchanged.

Re-pinning the bundled default Snippets to the published 0.1.4 moves main to
`0.35.1-dev.1`.

Keeping delivered notifications until the user dismisses them (#1124) moves
main to `0.35.1-dev.2`.

The Lucide-based icon set and the pane marks' capsule (#1071) move main to
`0.35.1-dev.3`.

Typing each line break of a multi-line agent `send` as the Enter key, so
Windows PowerShell 5.1 runs the lines in order (#1126), moves main to
`0.35.1-dev.4`.

A setting and shortcut to hide the pane marks, leaving only the agent's (#1132),
move main to `0.35.1-dev.5`.

Moving the pane marks' capsule below the find bar while find is open (#1131)
moves main to `0.35.1-dev.6`.

Sharing one native `closed` listener per window among its owners, so a dev run
no longer warns about too many listeners (#1057), moves main to
`0.35.1-dev.7`.

Sizing a background tab's panes from the window's terminal area, so their
sessions no longer start at an 18×4 placeholder grid (#1041), moves main to
`0.35.1-dev.8`.

Building the Unix PTY addon so a shell that ends while Electron frees its Node
environment can't abort the app (#1042) moves main to `0.35.1-dev.9`.

Reading OSC 133 command marks so an agent's `wait` answers when the typed
command ended, with its exit code (#1027), moves main to `0.35.1-dev.10`.

Keeping notifications (#1125), the new icon set (#1130), hiding the pane marks
(#1134) and OSC 133 command marks for agents (#1139) are features, and the first
of them (#1125) should have moved main to the next minor. This step does it, so
main moves to `0.36.0-dev.0`. Its bridge admits ranges that accept both `0.35.0`
and `0.36.0`, and every catalog archive stays installable unchanged.

PowerShell lines for command marks, checked through ConPTY on Windows 11
(#1027), move main to `0.36.0-dev.1`.

## Post-0.36.0 development baseline

Stable 0.36.0 uses the frozen cut `5fa6e40f`; the next development baseline is
`0.36.1-dev.0`. Its bridge admits ranges that accept both `0.36.0` and
`0.36.1`. Every catalog archive stays installable unchanged.

Aligning the marks capsule's right edge with the find bar's (#1143) moves main
to `0.36.1-dev.1`.

Adding the missing contributors to `CONTRIBUTORS.md` and a release check for
it moves main to `0.36.1-dev.2`.

Letting the appearance fixture's frame gate hold an idle Surface's next frame
(#1144) moves main to `0.36.1-dev.3`.

Comparing file identities as bigints, so Windows file IDs past 2^53 no longer
let a replaced entry pass the Files delete and move checks or the Settings and
package read checks (#1149), moves main to `0.36.1-dev.4`. Files goes to 0.9.3.

Letting the theme case step a hidden divider until it moves past a cell
(#1024) moves main to `0.36.1-dev.5`.

Looking up a window's Windows fonts in one PowerShell process, and reusing the
resolved font files for later windows (#1154), moves main to `0.36.1-dev.6`.

Keeping Windows font discovery out of the cursor fixture's timed mount step
(#1054) moves main to `0.36.1-dev.7`.

Clicking the trailing-space path only after a rendered frame shows it (#1150)
moves main to `0.36.1-dev.8`.

Pressing the native drag only once the handle hit-tests as a caption, and
holding it until the window moves (#983), moves main to `0.36.1-dev.9`.

## Post-0.36.1 development baseline

Stable 0.36.1 uses the frozen cut `3722cb28`; the next development baseline is
`0.36.2-dev.0`. Its bridge admits ranges that accept both `0.36.1` and
`0.36.2`. Every catalog archive stays installable unchanged.

Adding AppleGothic as the macOS Hangul fallback (#1164) moves main to
`0.36.2-dev.1`.

Saying why a refused permanent delete was refused, instead of "failed" (#1166),
moves main to `0.36.2-dev.2`. Files goes to 0.9.4.

Drawing CFF2 variable faces, such as Fedora's Noto Sans CJK collection, as
whole characters at Regular weight (#1163) moves main to `0.36.2-dev.3`.

Jump to Previous/Next Prompt (#1027) is the first feature of this cycle, so
main moves to `0.37.0-dev.0`. Its bridge admits ranges that accept both
`0.36.1` and `0.37.0`, and every catalog archive stays installable unchanged.

Plain-words copy for dialogs, errors and small surfaces (#1172) moves main to
`0.37.0-dev.1`. SSH Connect goes to 0.4.3 and Mirror Typing to 0.3.2; Files'
filter label rides with the unpublished 0.9.4. Catalogs stay at the published
versions.

The Command Palette and Find in scrollback polish (#1173) moves main to
`0.37.0-dev.2`. Settings gains `Cmd+,` and `Ctrl+,`.

The Snippets panel polish (#1176) moves main to `0.37.0-dev.3`. Snippets goes to
0.1.5; the catalogs, the bundled default and its pins stay at the published
0.1.4.

One text size and one control height across the design system, with Settings
rebuilt on it (#1178), moves main to `0.37.0-dev.4`. Every official extension
bundles the stylesheet: Saved Layout goes to 0.3.3, and the others ride with
their unpublished versions. Catalogs stay at the published versions.

The extension install prompt rewrite (#1180) moves main to `0.37.0-dev.5`. Official
installs get a short confirm; file and link installs keep the package id and
digest. No extension package changes.

Tab titles that name the shell's folder, quieter unselected tab titles and a
full-width split focus line (#1182) move main to `0.37.0-dev.6`. Extension
packages already on unpublished versions carry the stylesheet; none bumps.

The Appearance theme list and theme editor redesign (#1184) moves main to
`0.37.0-dev.7`. The stylesheet gains choice cards and swatches; extension
packages already on unpublished versions carry it, and none bumps.

Looking up a tab's folder only while the shell itself is in the foreground and
no title of its own shows (#1183's lookup ran `lsof` on macOS after every quiet
second of output, including under tmux and running programs) moves main to
`0.37.0-dev.8`.

## Post-0.37.0 development baseline

Stable 0.37.0 uses the frozen cut `c51517aa`; the next development baseline is
`0.37.1-dev.0`. Its bridge admits ranges that accept both `0.37.0` and
`0.37.1`. Every catalog archive stays installable unchanged.

Re-pinning the bundled default Snippets to the published 0.1.5 moves main to
`0.37.1-dev.1`.

The side panel switching tools with icons (#1191) is the cycle's first feature
and moves main to `0.38.0-dev.0`, with a bridge for ranges that accept both
`0.37.0` and `0.38.0`. The stylesheet gains the switcher, so every official
extension takes a patch: Files 0.9.5, SSH Connect 0.4.4, Snippets 0.1.6,
Saved Layout 0.3.4 and Mirror Typing 0.3.3.

Showing the install prompt's SHA-256 as four lines of 16 characters, so macOS
never hyphenates it when it wraps (#1190), moves main to `0.38.0-dev.1`.

Copy Last Command Output (#1027) moves main to `0.38.0-dev.2`.

Putting the tabs in the macOS title row, beside the traffic lights (#1194),
moves main to `0.38.0-dev.3`.

Releasing the GPU context of hidden panes, so a 17th tab or split no longer
closes a session (#1202), moves main to `0.38.0-dev.4`.

## Post-0.38.0 development baseline

Stable 0.38.0 uses the frozen cut `77d3eeb3`; the next development baseline is
`0.38.1-dev.0`. Its bridge admits ranges that accept both `0.38.0` and
`0.38.1`. Every catalog archive stays installable unchanged.

Re-pinning the bundled default Snippets to the published 0.1.6 moves main to
`0.38.1-dev.1`.

Accepting a Microsoft Store App Execution Alias, such as PowerShell 7's
`WindowsApps\pwsh.exe`, as `windowsShell` (#1208) moves main to
`0.38.1-dev.2`.

Letting the official System Monitor dock in the side panel with its own icon
(#1214) is the cycle's first feature and moves main to `0.39.0-dev.0`. Its
bridge admits ranges that accept both `0.38.0` and `0.39.0`.

## Post-0.39.0 development baseline

Stable 0.39.0 uses the frozen cut `47f4c974`; the next development baseline is
`0.39.1-dev.0`. Its bridge admits ranges that accept both `0.39.0` and
`0.39.1`. Every catalog archive stays installable unchanged.

Moving the runtime `semver` to 7.8.6, past its range-parsing ReDoS (#1225),
moves main to `0.39.1-dev.1`.

## Post-0.39.1 development baseline

Stable 0.39.1 uses the frozen cut `849759ca`; the next development baseline is
`0.39.2-dev.0`. Its bridge admits ranges that accept both `0.39.1` and
`0.39.2`. Every catalog archive stays installable unchanged.

## Post-0.39.2 development baseline

Stable 0.39.2 uses the frozen cut `fe762b4b`; the next development baseline is
`0.39.3-dev.0`. Its bridge admits ranges that accept both `0.39.2` and
`0.39.3`. Every catalog archive stays installable unchanged.

## Post-0.39.3 development baseline

Stable 0.39.3 uses the frozen cut `5c21da6f`; the next development baseline is
`0.39.4-dev.0`. Its bridge admits ranges that accept both `0.39.3` and
`0.39.4`. Every catalog archive stays installable unchanged.

## Public contract

The versioned public contract covers the user-facing behavior documented in [`spec.md`](spec.md):

- Terminal, tab, and window behavior
- Configuration, theme, and snippet schemas
- Security and privacy boundaries
- Supported platforms and installer formats

Internal module boundaries are not a public API. Configuration (`config.json`), theme (`themes/*.json`), and snippet (`snippets.yaml`) schema versions (`"version": 1`) are versioned independently of the application release number.

## Versioning during `0.y.z`

While the major version is `0`:

- **PATCH (`0.y.Z`):** bug fixes, security fixes, documentation updates, dependency maintenance, and internal refactoring.
- **MINOR (`0.Y.0`):** new user-facing features or intentional contract changes. Any breaking changes or manual configuration updates are highlighted in the release notes.
- **`1.0.0`:** marks a stable public contract. Thereafter, breaking changes bump `MAJOR`, backward-compatible features bump `MINOR`, and bug fixes bump `PATCH`.

## Development-version ownership and release authority

The upstream integration maintainer and the assigned integrating agent share
development-version maintenance and release decisions for this repository.
Development-version bumps happen as part of integrating into `luizomf/omxterm`,
without needing separate approval.

The same authority decides when accumulated, verified user-facing change justifies a
release, and carries out the cut, tag and publication. Publication follows
[release.md](release.md); recorded gaps are assessed there for their relevance to the
application cut, as described in
[ADR 0019](adr/0019-support-native-arm64-releases-on-macos-linux-and-windows.md#verification-and-evidence-reuse).

Contribution PRs, forks and unassigned parties never publish, tag or choose the
application version. Contribution PRs and forks leave application-version metadata
unchanged unless the maintainer explicitly assigns versioning work. The integrator
selects the version against current upstream `main`, updates `package.json` and both
root version fields in `package-lock.json` together, and records the resulting version
with the delivered changes in the integration commit or PR. A coordinated batch
receives one bump, not one per contributor commit; concurrent integrations must
reconcile against the version that landed first.

## Development baseline between releases

`MAJOR.MINOR.PATCH` identifies the intended release; `-dev.N` distinguishes application-changing integrations before publication.

- After selecting and shipping a cut `X.Y.Z`, `main` advances once to `X.Y.(Z+1)-dev.0`, after reviewing compatibility for that family. A later target from the same cut does not advance it again.
- The first new user-facing feature or intentional `0.x` contract change in that release cycle advances the target to `X.(Y+1).0-dev.0`, relative to the latest selected application cut. Further features in the same cycle do not repeatedly advance the minor number.
- When the target version stays the same, each integration that changes the application or its packages increments `N` once. This includes fixes, features, runtime dependencies, bundled assets, and packaging changes. A new target version starts at `dev.0` instead of also incrementing `N`.
- Test-only, documentation-only, and CI-only changes that do not change the application or its packages leave the development version unchanged. Local builds and package commands do not increment it automatically.
- At cut time, remove the `-dev.N` suffix so `package.json`, `package-lock.json`, `TERM_PROGRAM_VERSION`, `linux_install.sh --version`, and installer filenames match `X.Y.Z`. Target tags contain that same version after their OS/architecture prefix.

One application version identifies one reviewed frozen cut across targets. Later unchanged targets can ship that cut without a version bump or rebuilding already shipped targets. Code, dependency or build-input corrections after a target ships require a new application version and cut; retain the original actual build SHA and proven non-artifact differences as described in [release.md](release.md#reusing-test-and-build-results).

For example, after `0.22.0`:

| Integration                       | Development version        |
| --------------------------------- | -------------------------- |
| Post-release baseline             | `0.22.1-dev.0`             |
| First new feature                 | `0.23.0-dev.0`             |
| Application fix                   | `0.23.0-dev.1`             |
| Another feature in the same cycle | `0.23.0-dev.2`             |
| Tests or documentation only       | `0.23.0-dev.2` (unchanged) |

A development version identifies an integrated application revision, not every local build or uncommitted edit. Keep exact source and artifact identities when diagnosing a package; version numbers do not replace the evidence in [release.md](release.md). A version-only adjustment needs the focused consistency check, not the full behavioral suite; rebuilding and verifying packages is required only when producing new artifacts.
