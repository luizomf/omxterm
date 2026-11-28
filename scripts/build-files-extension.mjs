import { build, version as esbuildVersion } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Maintainer build only. A transported git archive supplies its original commit
// explicitly; that assertion is recorded, not represented as a local Git check.
export async function buildFilesExtension(
  output,
  suppliedCommit,
  target = "linux-arm64",
) {
  return buildExtension("files", output, suppliedCommit, target);
}

export async function buildExtension(
  name,
  output,
  suppliedCommit,
  target = "linux-arm64",
) {
  if (!["linux-arm64", "darwin-arm64"].includes(target))
    throw new Error("Unknown intended qualification target");
  if (
    ![
      "files",
      "ssh",
      "restoration",
      "mirror-typing",
      "snippets",
      "monitor",
    ].includes(name)
  )
    throw new Error("Unknown extension source");
  const manifest = JSON.parse(
    await readFile(
      path.join(root, `extensions/${name}/extension.json`),
      "utf8",
    ),
  );
  const commit =
    suppliedCommit ??
    execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  if (!/^[a-f0-9]{40}$/.test(commit))
    throw new Error("Expected a full source commit");
  if (
    !suppliedCommit &&
    execFileSync("git", ["status", "--porcelain", "--untracked-files=normal"], {
      cwd: root,
      encoding: "utf8",
    }).trim()
  )
    throw new Error("Commit source changes before building a release artifact");
  const destination = path.resolve(
    output ??
      path.join(root, `dist/extensions/${name}-${manifest.version}.omxext`),
  );
  const stage = await mkdtemp(path.join(os.tmpdir(), `omxterm-${name}-build-`));
  const published = [];
  try {
    await build({
      absWorkingDir: root,
      entryPoints: [`extensions/${name}/backend.ts`],
      bundle: true,
      platform: "node",
      format: "esm",
      // YAML's bundled CommonJS helpers still require Node built-ins. Keep
      // those available in the ESM backend without external package lookups.
      ...(name === "snippets"
        ? {
            banner: {
              js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
            },
          }
        : {}),
      outfile: path.join(stage, "backend.mjs"),
    });
    await build({
      absWorkingDir: root,
      entryPoints: [`extensions/${name}/view.ts`],
      bundle: true,
      platform: "browser",
      format: "iife",
      outfile: path.join(stage, "view.js"),
    });
    await build({
      absWorkingDir: root,
      entryPoints: [`extensions/${name}/${name}.css`],
      bundle: true,
      outfile: path.join(stage, `${name}.css`),
    });
    await cp(
      path.join(root, "extensions", name, "index.html"),
      path.join(stage, "index.html"),
    );
    await cp(path.join(root, "LICENSE"), path.join(stage, "LICENSE"));
    if (name === "snippets") {
      for (const resource of ["README.md", "snippets.example.yaml"])
        await cp(
          path.join(root, "extensions/snippets", resource),
          path.join(stage, resource),
        );
      await mkdir(path.join(stage, "licenses"));
      await cp(
        path.join(root, "node_modules/yaml/LICENSE"),
        path.join(stage, "licenses/yaml.txt"),
      );
    }
    // Files draws the shared Lucide-based icons (src/shared/ui-icons.ts).
    if (name === "files") {
      await mkdir(path.join(stage, "licenses"));
      await cp(
        path.join(root, "assets/licenses/lucide-ISC.txt"),
        path.join(stage, "licenses/lucide.txt"),
      );
    }
    if (name === "ssh" || name === "restoration" || name === "mirror-typing")
      await cp(
        path.join(root, `extensions/${name}/NOTICE`),
        path.join(stage, "NOTICE"),
      );
    if (name === "restoration" || name === "mirror-typing") {
      await mkdir(path.join(stage, "licenses"));
      await cp(
        path.join(
          root,
          name === "mirror-typing"
            ? "extensions/mirror-typing/licenses/ashyterm.txt"
            : "assets/licenses/ashyterm-MIT.txt",
        ),
        path.join(stage, "licenses/ashyterm.txt"),
      );
    }
    await writeFile(
      path.join(stage, "extension.json"),
      JSON.stringify(manifest),
    );
    const python = execFileSync("python3", ["--version"], {
      encoding: "utf8",
      timeout: 10_000,
    }).trim();
    execFileSync(
      "python3",
      [
        "-c",
        `import pathlib,sys,zipfile
source=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'x', compression=zipfile.ZIP_DEFLATED) as archive:
 for name in ['extension.json','backend.mjs','index.html','${name}.css','view.js','LICENSE'${name === "snippets" ? ",'README.md','snippets.example.yaml','licenses/yaml.txt'" : name === "files" ? ",'licenses/lucide.txt'" : name === "ssh" ? ",'NOTICE'" : name === "restoration" || name === "mirror-typing" ? ",'NOTICE','licenses/ashyterm.txt'" : ""}]:
  entry=zipfile.ZipInfo(name, (2026,1,1,0,0,0))
  entry.external_attr=0o100600 << 16
  entry.compress_type=zipfile.ZIP_DEFLATED
  archive.writestr(entry, (source/name).read_bytes())
`,
        stage,
        path.join(stage, "archive.omxext"),
      ],
      { stdio: "pipe", timeout: 30_000 },
    );
    const bytes = await readFile(path.join(stage, "archive.omxext"));
    const host = JSON.parse(
      await readFile(path.join(root, "package.json"), "utf8"),
    );
    const receipt = {
      format: 1,
      source: {
        commit,
        identity: suppliedCommit ? "supplied-commit" : "clean-git-head",
        lockSha256: sha256(
          await readFile(path.join(root, "package-lock.json")),
        ),
      },
      tools: { node: process.version, esbuild: esbuildVersion, python },
      builder: { platform: process.platform, arch: process.arch },
      archive: {
        name: path.basename(destination),
        bytes: bytes.length,
        sha256: sha256(bytes),
      },
      manifest,
      qualification: {
        status: "not-run",
        intendedHost: host.version,
        target,
      },
    };
    // All outputs refuse replacement. Roll back only outputs created by this
    // invocation if a later sidecar already exists or publication fails.
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(
      path.join(stage, "archive.omxext"),
      destination,
      constants.COPYFILE_EXCL,
    );
    published.push(destination);
    for (const [suffix, content] of [
      [".sha256", `${receipt.archive.sha256}  ${receipt.archive.name}\n`],
      [".json", `${JSON.stringify(receipt, null, 2)}\n`],
    ]) {
      const file = destination + suffix;
      await writeFile(file, content, { flag: "wx" });
      published.push(file);
    }
    return receipt;
  } catch (error) {
    for (const file of published) await rm(file, { force: true });
    throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.length > 5)
    throw new Error(
      "Usage: build-files-extension.mjs [OUTPUT [SOURCE_COMMIT [INTENDED_TARGET]]]",
    );
  await buildFilesExtension(process.argv[2], process.argv[3], process.argv[4]);
  console.log(
    "Built separate Files archive, checksum and unqualified build receipt.",
  );
}
