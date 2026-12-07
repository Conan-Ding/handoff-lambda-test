/**
 * Test-run logging, built to be read live during a demo and reviewed afterwards.
 *
 * Every line starts with a UTC ISO timestamp, so a run lines up with the
 * Lambda's own logs (the requestId is logged to search by). Each line goes to
 * the console and, once a run has started (startRunLog), to
 * `.logs/e2e-<runId>.log` (git-ignored, never deleted automatically).
 *
 * Emails, patient names in PDF file names, and URL query strings (presigned
 * signatures) are masked, same rules as the Lambda's logger.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const LOG_DIR = new URL("../.logs/", import.meta.url).pathname;
let logFile: string | undefined;

export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  const local = email.slice(0, at);
  const masked = local.length <= 4 ? `${local[0]}***` : `${local.slice(0, 2)}***${local.slice(-1)}`;
  return `${masked}@${email.slice(at + 1)}`;
}

/** Generated PDFs are named `firstname-lastname_<8 hex>.pdf`; keep only the unique suffix. */
export function maskKey(key: string): string {
  return key.replace(/[a-z0-9-]+_([0-9a-f]{8}\.pdf)$/i, "***_$1");
}

export function sanitize(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s"'?#]+)\?[^\s"']*/g, "$1?[REDACTED]")
    // Already-masked addresses (they contain "*") are left alone, so masking is idempotent.
    .replace(/[A-Za-z0-9._%+*-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => (m.includes("*") ? m : maskEmail(m)))
    .replace(/[a-z0-9-]+_([0-9a-f]{8}\.pdf)/gi, "***_$1");
}

/** Starts the per-run log file and returns its path. */
export function startRunLog(runId: string): string {
  mkdirSync(LOG_DIR, { recursive: true });
  logFile = join(LOG_DIR, `e2e-${runId}.log`);
  return logFile;
}

function write(level: "INFO " | "WARN " | "ERROR", step: string, message: string, fields?: Record<string, unknown>): void {
  const extra = fields ? ` ${sanitize(JSON.stringify(fields))}` : "";
  const line = `${new Date().toISOString()} ${level} [e2e:${step}] ${sanitize(message)}${extra}`;
  console.log(line);
  if (logFile) appendFileSync(logFile, line + "\n");
}

export function log(step: string, message: string, fields?: Record<string, unknown>): void {
  write("INFO ", step, message, fields);
}

export function logError(step: string, message: string, fields?: Record<string, unknown>): void {
  write("ERROR", step, message, fields);
}

/**
 * Runs one verification, logging ✓ when it holds and ✗ (with the reason) when
 * it doesn't, then rethrows so the test still fails. The ✓/✗ lines are the
 * running commentary of a demo.
 */
export async function check<T>(description: string, fn: () => T | Promise<T>): Promise<T> {
  try {
    const result = await fn();
    write("INFO ", "check", `✓ ${description}`);
    return result;
  } catch (error) {
    write("ERROR", "check", `✗ ${description}`, { reason: (error as Error).message.split("\n")[0] });
    throw error;
  }
}
