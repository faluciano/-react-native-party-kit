import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { replayActions, toErrorMessage } from "@couch-kit/core";
import type { IAction, IGameState, Recording } from "@couch-kit/core";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export const replay = new Command("replay")
  .description("Replay a recorded game session against a reducer")
  .argument("<recording>", "Path to recording JSON file")
  .argument(
    "<reducer>",
    "Path to reducer module (must export default, 'reducer', or 'gameReducer')",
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
          return;
        }

        const raw: unknown = JSON.parse(
          await readFile(resolvedRecordingPath, "utf-8"),
        );

        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          console.error(
            "Error: Invalid recording format. Expected { initialState, actions[] }",
          );
          process.exit(1);
          return;
        }

        const record = raw as Record<string, unknown>;
        if (
          !record.initialState ||
          typeof record.initialState !== "object" ||
          !Array.isArray(record.actions)
        ) {
          console.error(
            "Error: Invalid recording format. Expected { initialState, actions[] }",
          );
          process.exit(1);
          return;
        }

        for (let i = 0; i < record.actions.length; i++) {
          const item = record.actions[i];
          const action =
            item && typeof item === "object"
              ? (item as Record<string, unknown>).action
              : null;
          if (
            !action ||
            typeof action !== "object" ||
            typeof (action as Record<string, unknown>).type !== "string"
          ) {
            console.error(
              `Error: Invalid recording format. Action at index ${i} must have an action object with a string type`,
            );
            process.exit(1);
            return;
          }
        }

        const firstActionTs =
          record.actions.length > 0
            ? (record.actions[0] as Record<string, unknown>).timestamp
            : undefined;
        const startTimestamp = isFiniteNumber(record.startTimestamp)
          ? record.startTimestamp
          : isFiniteNumber(firstActionTs)
            ? firstActionTs
            : 0;

        const normalizedActions = record.actions.map((entry) => {
          const item = entry as Record<string, unknown>;
          return {
            action: item.action as IAction,
            timestamp: isFiniteNumber(item.timestamp)
              ? item.timestamp
              : startTimestamp,
          };
        });

        const recording: Recording<IGameState, IAction> = {
          initialState: record.initialState as IGameState,
          actions: normalizedActions,
          startTimestamp,
          ...(isFiniteNumber(record.endTimestamp)
            ? { endTimestamp: record.endTimestamp }
            : {}),
        };

        // Load reducer module. Import by file URL: Node's ESM loader rejects
        // bare absolute paths on Windows and misparses `#`/`?`/`%` in them.
        const resolvedReducerPath = resolve(reducerPath);
        if (!existsSync(resolvedReducerPath)) {
          console.error(`Error: Reducer file not found: ${reducerPath}`);
          process.exit(1);
          return;
        }

        const reducerModule = await import(
          pathToFileURL(resolvedReducerPath).href
        );
        const defaultExport = reducerModule.default;
        const defaultObj =
          defaultExport && typeof defaultExport === "object"
            ? (defaultExport as Record<string, unknown>)
            : null;
        const reducer =
          [
            defaultExport,
            reducerModule.reducer,
            reducerModule.gameReducer,
            defaultObj?.reducer,
            defaultObj?.gameReducer,
          ].find((candidate) => typeof candidate === "function") ?? null;

        if (reducer === null) {
          const found = [
            ...Object.keys(reducerModule).filter((key) => key !== "default"),
            ...(defaultObj ? Object.keys(defaultObj) : []),
          ];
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
