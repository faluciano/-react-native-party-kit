import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { replayActions, toErrorMessage } from "@couch-kit/core";
import type { Recording } from "@couch-kit/core";

export const replay = new Command("replay")
  .description("Replay a recorded game session against a reducer")
  .argument("<recording>", "Path to recording JSON file")
  .argument(
    "<reducer>",
    "Path to reducer module (must export default or named 'reducer')",
  )
  .option("--snapshots", "Output intermediate state snapshots", false)
  .option("--json", "Output as formatted JSON", false)
  .action(
    async (
      recordingPath: string,
      reducerPath: string,
      options: { snapshots: boolean; json: boolean },
    ) => {
      try {
        // Node APIs only: the published CLI runs under Node (`--target node`),
        // where the `Bun` global does not exist.
        const resolvedRecordingPath = resolve(recordingPath);

        if (!existsSync(resolvedRecordingPath)) {
          console.error(`Error: Recording file not found: ${recordingPath}`);
          process.exit(1);
        }

        const recording: Recording = JSON.parse(
          await readFile(resolvedRecordingPath, "utf-8"),
        );

        if (!recording.initialState || !Array.isArray(recording.actions)) {
          console.error(
            "Error: Invalid recording format. Expected { initialState, actions[] }",
          );
          process.exit(1);
        }

        // Load reducer module. Import by file URL: Node's ESM loader rejects
        // bare absolute paths on Windows and misparses `#`/`?`/`%` in them.
        const resolvedReducerPath = resolve(reducerPath);
        const reducerModule = await import(
          pathToFileURL(resolvedReducerPath).href
        );
        const reducer =
          [
            reducerModule.default,
            reducerModule.reducer,
            reducerModule.gameReducer,
          ].find((candidate) => typeof candidate === "function") ?? null;

        if (reducer === null) {
          const found = Object.keys(reducerModule).filter(
            (key) => key !== "default",
          );
          console.error(
            "Error: Reducer module must export the reducer as its default export, or as 'reducer' or 'gameReducer'. " +
              (found.length > 0
                ? `It exports: ${found.join(", ")}`
                : "It has no named exports."),
          );
          process.exit(1);
          return;
        }

        const result = replayActions(recording, reducer);

        if (options.json) {
          const output = options.snapshots
            ? result
            : {
                finalState: result.finalState,
                duration: result.duration,
                actionCount: result.actionCount,
              };
          console.log(JSON.stringify(output, null, 2));
        } else {
          console.log(
            `Replayed ${result.actionCount} actions in ${result.duration}ms`,
          );
          console.log("\nFinal state:");
          console.log(JSON.stringify(result.finalState, null, 2));

          if (options.snapshots) {
            console.log(`\nSnapshots (${result.snapshots.length}):`);
            for (const snapshot of result.snapshots) {
              console.log(
                `\n  [${snapshot.index}] ${JSON.stringify(snapshot.action)} @ ${snapshot.timestamp}`,
              );
              console.log(`  State: ${JSON.stringify(snapshot.state)}`);
            }
          }
        }
      } catch (error) {
        console.error(`Error: ${toErrorMessage(error)}`);
        process.exit(1);
      }
    },
  );
