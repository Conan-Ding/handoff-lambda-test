import { readdirSync, readFileSync } from "node:fs";

const dataDir = new URL("../test-data/", import.meta.url);

/** Test requests are built from payloads kept in test-data/test-data-<id>.json. */
export function loadTestPayload(id: string): Record<string, unknown> {
  if (!/^[a-z0-9-]+$/i.test(id)) throw new Error(`Invalid test id "${id}".`);
  const file = new URL(`test-data-${id}.json`, dataDir);
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`Could not read test-data/test-data-${id}.json: ${(error as Error).message}`);
  }
}

/** Ids of every test-data/test-data-<id>.json, sorted naturally (1, 2, 10). */
export function listTestIds(): string[] {
  return readdirSync(dataDir)
    .map((name) => /^test-data-(.+)\.json$/.exec(name)?.[1])
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Test ids to run: `E2E_TEST` (comma-separated, set by `npm test --test <id>`), else all of them. */
export function selectedTestIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const requested = (env.E2E_TEST ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  const available = listTestIds();
  if (requested.length === 0) return available;
  const unknown = requested.filter((id) => !available.includes(id));
  if (unknown.length > 0) {
    throw new Error(`Unknown test "${unknown.join(", ")}". Available: ${available.join(", ") || "(none)"}.`);
  }
  return requested;
}

/** Counts the attachment files (objects with a `path`) the payload references, for the run log. */
export function countAttachmentPaths(payload: unknown): number {
  let count = 0;
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (key === "path" && typeof child === "string") count += 1;
        else walk(child);
      }
    }
  };
  walk(payload);
  return count;
}
