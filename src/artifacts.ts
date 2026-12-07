import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = new URL("../.results/", import.meta.url).pathname;

/**
 * Keeps what a run produced (the downloaded PDF and a JSON report) under
 * .results/ (git-ignored) so it can be reviewed afterwards. Never deleted
 * automatically.
 */
export function saveRunArtifacts(
  runId: string,
  report: Record<string, unknown>,
  pdf?: { fileName: string; bytes: Buffer },
): { reportPath: string; pdfPath?: string } {
  mkdirSync(DIR, { recursive: true });
  const reportPath = join(DIR, `${runId}.report.json`);
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  let pdfPath: string | undefined;
  if (pdf) {
    pdfPath = join(DIR, `${runId}-${pdf.fileName}`);
    writeFileSync(pdfPath, pdf.bytes);
  }
  return { reportPath, pdfPath };
}
