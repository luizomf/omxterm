# System Monitor

System Monitor shows how this Linux computer is doing, in the side panel next
to your terminals: CPU, memory, disks, network, CPU temperature, battery and
the busiest processes. It's an optional add-on (an extension).

## Availability

System Monitor runs on Linux only: it reads `/proc` and `/sys`, which macOS
and Windows don't have. Installed elsewhere, it says so and reads nothing.

System Monitor 0.1.0 needs OMXTerm 0.39.0 or later. It isn't in the official
extension catalog yet: until it is, build its archive from the source tree
(below) and install it from **Settings → Extensions** as a local file.

## Open it

Open **System Monitor** from the **File** menu, the terminal's right-click menu
or the Command Palette (`Cmd+Shift+P` on macOS, `Ctrl+Shift+P` on Linux and
Windows; type `monitor`). It docks in the side panel with the other tools.

## What it shows

| Section       | What it shows                                          |
| ------------- | ------------------------------------------------------ |
| System        | Host, user, distribution, kernel, architecture, uptime |
| CPU           | Total and per-core usage, load average, a graph        |
| Memory        | Used of total (like `free`'s "used") and swap          |
| Disks         | The root file system and the one holding your home     |
| Network       | Download and upload over every interface but loopback  |
| Sensors       | CPU temperature and battery, when the computer has one |
| Top processes | The 15 busiest, sortable by CPU or memory              |

Figures the system doesn't report are left out, never guessed. CPU usage needs
two readings, so it appears a moment after the panel opens.

## Privacy and cost

- It reads only this computer, through `/proc` and `/sys`. It runs no
  commands and sends nothing over the network.
- It reads every two seconds while the panel is visible, and not at all when
  the panel is hidden, closed or another tool is selected.
- Process names are shown in the panel only; they are never logged.

## Build it from source

```sh
node scripts/build-monitor-extension.mjs
```

The archive and its checksum land in `dist/extensions/`. The build refuses a
working tree with uncommitted changes.
