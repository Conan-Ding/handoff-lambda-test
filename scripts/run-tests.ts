/**
 * `npm test` entry point: runs the e2e suite, optionally for specific tests,
 * and, when the environment is a local server that isn't running, starts it
 * first and shuts it down afterwards.
 *
 *   npm test                      all tests (every test-data/test-data-<id>.json)
 *   npm test -- --test 1          just test 1          (also: --test=1, --test 1,2)
 *   npm run test --test 1         same; npm itself consumes `--test`
 *   npm test -- --test 1 -t pdf   anything else is passed on to vitest
 */
import { type ChildProcess, spawn } from "node:child_process";
import { resolve } from "node:path";
import { loadConfig } from "../src/config.js";
import { listTestIds } from "../src/payload.js";

const root = resolve(new URL("..", import.meta.url).pathname);

/** Splits CLI args into the requested test ids and the args to forward to vitest. */
function parseArgs(argv: string[], env: NodeJS.ProcessEnv): { ids: string[]; passthrough: string[] } {
  const ids: string[] = [];
  const passthrough: string[] = [];
  // `npm run test --test 1`: npm sets npm_config_test=true and passes "1" as a plain argument.
  const npmConsumedFlag = env.npm_config_test === "true";
  if (env.npm_config_test && !npmConsumedFlag) ids.push(...env.npm_config_test.split(","));

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--test" || arg === "-T") {
      const value = argv[i + 1];
      if (value && !value.startsWith("-")) {
        ids.push(...value.split(","));
        i += 1;
      }
    } else if (arg.startsWith("--test=")) {
      ids.push(...arg.slice("--test=".length).split(","));
    } else if (npmConsumedFlag && ids.length === 0 && /^[a-z0-9,-]+$/i.test(arg) && !passthrough.length) {
      ids.push(...arg.split(","));
    } else {
      passthrough.push(arg);
    }
  }
  return { ids: ids.map((id) => id.trim()).filter(Boolean), passthrough };
}

async function isListening(baseUrl: string): Promise<boolean> {
  try {
    await fetch(baseUrl, { signal: AbortSignal.timeout(2000) });
    return true; // any HTTP response, even 404, means something is serving
  } catch {
    return false;
  }
}

async function waitUntilListening(baseUrl: string, server: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`The server exited early (code ${server.exitCode}).`);
    if (await isListening(baseUrl)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The server did not respond at ${baseUrl} within ${timeoutMs} ms.`);
}

function stopServer(server: ChildProcess): Promise<void> {
  return new Promise((resolveStop) => {
    if (server.exitCode !== null || !server.pid) return resolveStop();
    const force = setTimeout(() => signalGroup(server, "SIGKILL"), 5000);
    server.once("exit", () => {
      clearTimeout(force);
      resolveStop();
    });
    signalGroup(server, "SIGTERM");
  });
}

/** The server is its own process group so npm/node/tsx children all stop together. */
function signalGroup(server: ChildProcess, signal: NodeJS.Signals): void {
  try {
    process.kill(-server.pid!, signal);
  } catch {
    /* already gone */
  }
}

function runVitest(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolveRun) => {
    const child = spawn("npx", ["vitest", "run", ...args], { cwd: root, env, stdio: "inherit" });
    child.on("exit", (code, signal) => resolveRun(code ?? (signal ? 1 : 0)));
    child.on("error", () => resolveRun(1));
  });
}

async function main(): Promise<number> {
  const { ids, passthrough } = parseArgs(process.argv.slice(2), process.env);
  const available = listTestIds();
  const unknown = ids.filter((id) => !available.includes(id));
  if (unknown.length > 0) {
    console.error(`Unknown test "${unknown.join(", ")}". Available: ${available.join(", ") || "(none)"}.`);
    return 1;
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  if (ids.length > 0) env.E2E_TEST = ids.join(",");
  console.log(`[e2e] running ${ids.length > 0 ? `test ${ids.join(", ")}` : `all tests (${available.join(", ")})`}`);

  const config = loadConfig(env);
  const baseUrl = config.trigger.http.baseUrl;
  const autoStart = config.trigger.mode === "http" && config.server !== undefined && !(await isListening(baseUrl));

  let server: ChildProcess | undefined;
  const cleanup = async (): Promise<void> => {
    if (server) await stopServer(server);
    server = undefined;
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void cleanup().then(() => process.exit(130)));
  }

  try {
    if (autoStart && config.server) {
      const { cwd, command, startupTimeoutMs } = config.server;
      console.log(`[e2e] nothing is listening at ${baseUrl}; starting server: ${command} (in ${cwd})`);
      server = spawn(command, { cwd: resolve(root, cwd), env, shell: true, stdio: "inherit", detached: true });
      await waitUntilListening(baseUrl, server, startupTimeoutMs);
      console.log("[e2e] server is up");
    } else if (config.trigger.mode === "http" && config.server) {
      console.log(`[e2e] using the server already running at ${baseUrl}`);
    }
    return await runVitest(passthrough, env);
  } catch (error) {
    console.error(`[e2e] ${(error as Error).message}`);
    return 1;
  } finally {
    if (server) console.log("[e2e] shutting down the server we started");
    await cleanup();
  }
}

process.exit(await main());
