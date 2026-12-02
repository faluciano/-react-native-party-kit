/**
 * Typechecks the README code blocks that are marked as complete files, so the
 * quickstart cannot drift from the API again.
 *
 * Mark a block by putting this comment on the line before its fence:
 *
 *   <!-- typecheck file=web-controller/src/App.tsx -->
 *
 * Marked blocks from one README are written to a throwaway project at those
 * paths (so they can import each other) and compiled against the packages'
 * built declarations with the strict flags `couch-kit init` scaffolds. Unmarked blocks are
 * fragments and are left alone.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

const ROOT = process.cwd();
const READMES = ["README.md"];
// Inside packages/client so `react` and its types resolve from there.
const WORK = join(ROOT, "packages/client/node_modules/.cache/readme-snippets");
const MARKED_BLOCK =
  /<!--\s*typecheck file=([\w./-]+)\s*-->\s*\n```(?:ts|tsx|typescript)\n([\s\S]*?)\n```/g;

let failed = false;
for (const readme of READMES) {
  const text = readFileSync(join(ROOT, readme), "utf-8");
  const blocks = [...text.matchAll(MARKED_BLOCK)];
  if (blocks.length === 0) {
    console.error(`${readme}: no marked snippets found (expected some)`);
    failed = true;
    continue;
  }

  rmSync(WORK, { recursive: true, force: true });
  for (const [, file, code] of blocks) {
    if (file === undefined || code === undefined || file.includes("..")) {
      throw new Error(`${readme}: bad snippet marker`);
    }
    const target = join(WORK, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, code + "\n");
  }
  // What Vite's client types provide in a real project.
  writeFileSync(
    join(WORK, "env.d.ts"),
    "interface ImportMeta { readonly env: { readonly VITE_RELAY_URL?: string } }\n",
  );
  // The built declarations: the types a consumer gets. Run `bun run build`
  // first. Compiling packages/*\/src instead would hold the library's own
  // source to the scaffold's stricter flags.
  const types = (pkg: string) => {
    const file = join(ROOT, "packages", pkg, "lib/index.d.ts");
    if (!existsSync(file)) {
      throw new Error(`${file} is missing: run \`bun run build\` first`);
    }
    return [file];
  };
  writeFileSync(
    join(WORK, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2020",
        lib: ["ES2020", "DOM", "DOM.Iterable"],
        module: "ESNext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        noEmit: true,
        skipLibCheck: true,
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        noUnusedLocals: true,
        noUnusedParameters: true,
        paths: {
          "@couch-kit/core": types("core"),
          "@couch-kit/client": types("client"),
          "@couch-kit/runtime": types("runtime"),
          "@couch-kit/display": types("display"),
        },
      },
      include: ["./**/*"],
    }),
  );

  const tsc = join(ROOT, "node_modules/.bin/tsc");
  const result = spawnSync(tsc, ["-p", WORK], { encoding: "utf-8" });
  if (result.status === 0) {
    console.log(`${readme}: ${blocks.length} marked snippets typecheck`);
  } else {
    failed = true;
    console.error(`${readme}: marked snippets do not typecheck`);
    console.error(result.stdout.replaceAll(WORK + "/", ""));
    console.error(result.stderr);
  }
  rmSync(WORK, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);
