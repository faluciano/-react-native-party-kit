import { join } from "path";
import { readFileSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";

const PACKAGES_DIR = join(process.cwd(), "packages");
const IS_CI = Boolean(process.env.CI);
const DRY_RUN = process.argv.slice(2).includes("--dry-run");

// Dependency order across the workspace so lower-level packages publish first.
const PACKAGES = [
  "core",
  "runtime",
  "client",
  "display",
  "host",
  "cli",
  "devtools",
];

// Only npm's specific "version already exists" message counts as an
// already-published (skippable) error. A bare 403 is NOT safe to treat this
// way: authentication failures and first-publish permission errors (e.g. for a
// brand-new package) also return 403, and swallowing those would silently skip
// a real, unpublished release.
// npm's staged publishing answers a repeat with "Cannot publish over
// previously staged version" (409) instead, which is the same situation.
const ALREADY_PUBLISHED_PATTERN =
  /cannot publish over (the )?previously (published versions|staged version)/i;

function isAlreadyPublishedError(stderr: string): boolean {
  return ALREADY_PUBLISHED_PATTERN.test(stderr);
}

function getPackageJsonPath(pkgName: string) {
  return join(PACKAGES_DIR, pkgName, "package.json");
}

function readPackageJson(pkgName: string) {
  return JSON.parse(readFileSync(getPackageJsonPath(pkgName), "utf-8"));
}

function resolveTargetPackages(rawPathsReleased: string | undefined): string[] {
  const trimmed = rawPathsReleased?.trim();
  if (!trimmed) {
    return [...PACKAGES];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid PATHS_RELEASED JSON (${trimmed}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every((entry): entry is string => typeof entry === "string")
  ) {
    throw new Error(
      `PATHS_RELEASED must be a JSON array of package paths, received: ${trimmed}`,
    );
  }

  const knownPackages = new Set(PACKAGES);
  const requested = new Set<string>();
  for (const rawPath of parsed) {
    const normalized = rawPath
      .replace(/^\.\//, "")
      .replace(/\/+$/, "")
      .replace(/^packages\//, "");
    if (!knownPackages.has(normalized)) {
      throw new Error(
        `Unknown package path in PATHS_RELEASED: "${rawPath}" (expected one of: ${PACKAGES.map((p) => `packages/${p}`).join(", ")})`,
      );
    }
    requested.add(normalized);
  }

  // Preserve workspace dependency order.
  return PACKAGES.filter((pkg) => requested.has(pkg));
}

const targetPackages = resolveTargetPackages(process.env.PATHS_RELEASED);

if (targetPackages.length === 0) {
  console.log("ℹ️  PATHS_RELEASED is empty — nothing to publish.");
  process.exit(0);
}

if (DRY_RUN) {
  console.log("🧪 Dry run enabled (passing --dry-run to npm publish).");
}

// 1. Gather all current versions across every workspace package so workspace:*
//    references resolve accurately even when publishing a subset of packages.
console.log("🔍 Resolving workspace versions...");
const versionMap = new Map<string, string>();
for (const pkg of PACKAGES) {
  const json = readPackageJson(pkg);
  versionMap.set(json.name, json.version);
  console.log(`   ${json.name} -> ${json.version}`);
}

console.log(
  `\n📋 Target packages (${targetPackages.length}): ${targetPackages.join(", ")}`,
);

// 2. Publish each target package (release-please creates git tags & GitHub Releases).
for (const pkg of targetPackages) {
  console.log(`\n📦 Preparing to publish ${pkg}...`);
  const pkgPath = getPackageJsonPath(pkg);
  const originalContent = readFileSync(pkgPath, "utf-8");
  const json = JSON.parse(originalContent);

  let modified = false;
  // Set instead of exiting inside the try below: process.exit there would skip
  // the finally that restores package.json, leaving resolved versions behind.
  let failed = false;

  // Helper to replace workspace versions in dependencies
  const replaceWorkspaceDeps = (deps: Record<string, string> | undefined) => {
    if (!deps) return;
    for (const [depName, depVersion] of Object.entries(deps)) {
      if (depVersion.startsWith("workspace:")) {
        const resolvedVersion = versionMap.get(depName);
        if (resolvedVersion) {
          console.log(
            `   Fixing dependency ${depName}: ${depVersion} -> ${resolvedVersion}`,
          );
          deps[depName] = resolvedVersion;
          modified = true;
        } else {
          console.warn(
            `   ⚠️  Warning: Could not resolve workspace dependency: ${depName}`,
          );
        }
      }
    }
  };

  replaceWorkspaceDeps(json.dependencies);
  replaceWorkspaceDeps(json.peerDependencies);
  replaceWorkspaceDeps(json.devDependencies);

  if (modified) {
    writeFileSync(pkgPath, JSON.stringify(json, null, 2) + "\n");
  }

  try {
    console.log(
      `   🚀 ${DRY_RUN ? "Dry-run publishing" : "Publishing"} ${json.name}@${json.version}...`,
    );
    const publishArgs = ["publish", "--access", "public"];
    // A prerelease (3.0.0-spike.0) is published under its own dist-tag
    // ("spike"), never "latest": nothing that installs or tracks the package
    // by default picks it up, and npm refuses a prerelease without a tag.
    const prereleaseTag = /^\d+\.\d+\.\d+-([A-Za-z][0-9A-Za-z-]*)/.exec(
      json.version,
    )?.[1];
    if (prereleaseTag) publishArgs.push("--tag", prereleaseTag);
    if (IS_CI && !DRY_RUN) publishArgs.push("--provenance");
    if (DRY_RUN) publishArgs.push("--dry-run");

    const captureStderr = IS_CI || DRY_RUN;
    const result = spawnSync("npm", publishArgs, {
      cwd: join(PACKAGES_DIR, pkg),
      stdio: captureStderr ? ["pipe", "inherit", "pipe"] : "inherit",
      timeout: 120_000,
      env: { ...process.env },
    });

    if (result.signal === "SIGTERM") {
      console.error(`   ❌ Publish timed out for ${json.name}`);
      if (IS_CI || DRY_RUN) failed = true;
    }

    if (failed) {
      // Timed out: already reported above.
    } else if (result.status !== 0) {
      const stderr = result.stderr?.toString() ?? "";

      if (IS_CI || DRY_RUN) {
        if (isAlreadyPublishedError(stderr)) {
          console.log(
            `   ℹ️  ${json.name}@${json.version} already published${DRY_RUN ? " (dry-run tarball verified)" : ""}, skipping.`,
          );
        } else {
          console.error(
            `   ❌ ${DRY_RUN ? "Dry-run publish failed" : "Failed to publish"} for ${pkg}`,
          );
          if (stderr) console.error(stderr);
          if (result.stdout) console.error(result.stdout.toString());
          failed = true;
        }
      } else {
        console.error(`   ❌ Failed to publish ${pkg}`);
        console.warn(
          `   ⚠️  Continuing despite error (run with CI=1 for fail-fast behavior)...`,
        );
      }
    } else {
      if (DRY_RUN && result.stderr) {
        process.stderr.write(result.stderr);
      }
      console.log(
        `   ✅ ${DRY_RUN ? "Dry-run passed for" : "Published"} ${json.name}@${json.version}`,
      );
    }
  } catch (e) {
    console.error(`   ❌ Error publishing ${pkg}:`, e);
    if (IS_CI || DRY_RUN) failed = true;
  } finally {
    // 3. Revert package.json so workspace:* references remain untouched.
    if (modified) {
      console.log(`   🔄 Reverting package.json for ${pkg}`);
      writeFileSync(pkgPath, originalContent);
    }
  }

  // Fail fast in CI or dry-run, now that this package's package.json is restored.
  if (failed) process.exit(1);
}

console.log("\n✨ All done!");
