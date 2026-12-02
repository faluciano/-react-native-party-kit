import { describe, expect, test, beforeEach, afterEach, spyOn } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

class ExitError extends Error {
  constructor(public code?: number) {
    super(`process.exit(${code})`);
  }
}

describe("bundle command error handling", () => {
  let tmpDir: string;
  let errors: string[];
  let restore: (() => void)[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-bundle-err-"));
    errors = [];
    const errSpy = spyOn(console, "error").mockImplementation(
      (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
      },
    );
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const exitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      throw new ExitError(code);
    }) as never);
    restore = [
      () => errSpy.mockRestore(),
      () => logSpy.mockRestore(),
      () => warnSpy.mockRestore(),
      () => exitSpy.mockRestore(),
    ];
  });

  afterEach(() => {
    restore.forEach((fn) => fn());
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("exits when there is no build output to bundle", async () => {
    // Source dir exists but has no dist/ directory.
    const sourceDir = path.join(tmpDir, "web-controller");
    fs.mkdirSync(sourceDir, { recursive: true });

    const { bundleCommand } = await import("../src/commands/bundle");

    let thrown: unknown;
    try {
      await bundleCommand.parseAsync(
        [
          "--source",
          sourceDir,
          "--output",
          path.join(tmpDir, "out"),
          "--no-build",
        ],
        { from: "user" },
      );
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(ExitError);
    expect((thrown as ExitError).code).toBe(1);
    expect(errors.join("\n")).toContain("Build output not found");
  });

  test("says so when the controller source directory does not exist", async () => {
    const { bundleCommand } = await import("../src/commands/bundle");

    let thrown: unknown;
    try {
      await bundleCommand.parseAsync(
        [
          "--source",
          path.join(tmpDir, "missing-controller"),
          "--output",
          path.join(tmpDir, "out"),
        ],
        { from: "user" },
      );
    } catch (e) {
      thrown = e;
    }

    expect((thrown as ExitError).code).toBe(1);
    const message = errors.join("\n");
    expect(message).toContain("Controller source directory not found");
    expect(message).toContain("--source");
  });
});

describe("bundle output guard", () => {
  test("unsafeTargetReason refuses targets that would delete the project", async () => {
    const { unsafeTargetReason } = await import("../src/commands/bundle");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-guard-"));
    const source = path.join(root, "web-controller");
    fs.mkdirSync(source);
    try {
      expect(
        unsafeTargetReason(path.parse(root).root, source, root, false),
      ).toContain("root");
      expect(unsafeTargetReason(root, source, root, false)).toContain(
        "current directory",
      );
      expect(
        unsafeTargetReason(path.dirname(root), source, root, false),
      ).toContain("current directory");
      expect(
        unsafeTargetReason(source, source, path.join(root, "x"), false),
      ).toContain("controller source");
      expect(
        unsafeTargetReason(path.join(source, "out"), source, root, false),
      ).toContain("inside the controller source");
      expect(
        unsafeTargetReason(path.join(root, "fresh"), source, root, false),
      ).toBeNull();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("a non-empty folder that is not a previous bundle needs --force", async () => {
    const { unsafeTargetReason } = await import("../src/commands/bundle");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-guard-"));
    const source = path.join(root, "web-controller");
    const assets = path.join(root, "android", "assets");
    fs.mkdirSync(source);
    fs.mkdirSync(assets, { recursive: true });
    fs.writeFileSync(path.join(assets, "fonts.ttf"), "x");
    try {
      expect(unsafeTargetReason(assets, source, root, false)).toContain(
        "--force",
      );
      expect(unsafeTargetReason(assets, source, root, true)).toBeNull();
      fs.writeFileSync(path.join(assets, "www-manifest.json"), "{}");
      expect(unsafeTargetReason(assets, source, root, false)).toBeNull();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses an existing file target unconditionally even with --force", async () => {
    const { unsafeTargetReason } = await import("../src/commands/bundle");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-guard-"));
    const source = path.join(root, "web-controller");
    const existingFile = path.join(root, "important.txt");
    fs.mkdirSync(source);
    fs.writeFileSync(existingFile, "keep me");
    try {
      expect(unsafeTargetReason(existingFile, source, root, false)).toContain(
        "not a directory",
      );
      expect(unsafeTargetReason(existingFile, source, root, true)).toContain(
        "not a directory",
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("resolves symlinks so symlinked targets cannot escape safety checks", async () => {
    const { unsafeTargetReason } = await import("../src/commands/bundle");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-guard-"));
    const source = path.join(root, "web-controller");
    const outside = path.join(root, "outside");
    fs.mkdirSync(source);
    fs.mkdirSync(outside);
    const linkToSource = path.join(root, "link-to-source");
    const linkToRoot = path.join(root, "link-to-root");
    const linkToOutside = path.join(root, "link-to-outside");
    fs.symlinkSync(source, linkToSource);
    fs.symlinkSync(root, linkToRoot);
    fs.symlinkSync(outside, linkToOutside);
    try {
      expect(
        unsafeTargetReason(
          path.join(linkToSource, "nested"),
          source,
          root,
          true,
        ),
      ).toContain("inside the controller source");
      expect(unsafeTargetReason(linkToRoot, source, root, true)).toContain(
        "current directory",
      );
      expect(unsafeTargetReason(linkToOutside, source, root, true)).toContain(
        "not a directory",
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
