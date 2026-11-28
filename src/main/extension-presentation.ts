import type { ExtensionShortcutAction } from "../shared/terminal-keybinds";
import type {
  HostedPresentationKind,
  HostedToolIcon,
} from "../shared/extension-view";
import type { PackageManifest } from "../installed-packages/installed-packages";

export function companionToolShortcut(
  manifest: Pick<PackageManifest, "id" | "view">,
): ExtensionShortcutAction | undefined {
  if (manifest.view?.action !== `${manifest.id}.open`) return undefined;
  if (manifest.id === "omxterm.files") return "toggleFiles";
  if (manifest.id === "omxterm.ssh") return "toggleSshConnect";
  if (manifest.id === "omxterm.mirror-typing") return "toggleMirrorTyping";
  return undefined;
}

// Presentation policy for the official views: companion tools dock in the
// panel and short setup floats as a dialog over the tab. This selects layout,
// not publisher identity or capabilities; ordinary package trust still applies.
export function extensionPresentation(
  manifest: Pick<PackageManifest, "id" | "view">,
): HostedPresentationKind | undefined {
  if (manifest.view?.action !== `${manifest.id}.open`) return undefined;
  if (
    [
      "omxterm.files",
      "omxterm.ssh",
      "omxterm.snippets",
      "omxterm.monitor",
    ].includes(manifest.id)
  )
    return "panel";
  if (manifest.id === "omxterm.mirror-typing") return "dialog";
  return undefined;
}

// The switcher icon of each official panel tool. The host owns it, so an
// archive installed before the switcher had icons gets one too, and a package
// never names or ships its own. Any other panel tool shows a monogram.
export function companionToolIcon(
  manifest: Pick<PackageManifest, "id" | "view">,
): HostedToolIcon | undefined {
  if (extensionPresentation(manifest) !== "panel") return undefined;
  if (manifest.id === "omxterm.files") return "folder";
  if (manifest.id === "omxterm.snippets") return "code";
  if (manifest.id === "omxterm.ssh") return "server";
  if (manifest.id === "omxterm.monitor") return "activity";
  return undefined;
}
