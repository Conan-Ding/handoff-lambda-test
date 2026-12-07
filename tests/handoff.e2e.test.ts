import { describe, expect, it } from "vitest";
import { saveRunArtifacts } from "../src/artifacts.js";
import { loadConfig } from "../src/config.js";
import { check, log, logError, maskEmail, maskKey, startRunLog } from "../src/log.js";
import { countAttachmentPaths, loadTestPayload, selectedTestIds } from "../src/payload.js";
import { fetchResultPdf } from "../src/result.js";
import { createTrigger } from "../src/triggers/index.js";

const config = loadConfig();
const trigger = createTrigger(config);
const testIds = selectedTestIds();

describe(`handoff e2e [${config.environment} via ${config.trigger.mode}]`, () => {
  it.each(testIds)("test %s: produces the final PDF at the configured destination", async (testId) => {
    const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-test-${testId}`;
    const logPath = startRunLog(runId);
    const runStarted = Date.now();
    const destination = config.result.bucket
      ? `s3://${config.result.bucket}/${config.result.prefix}`
      : `${config.result.localDir}/${config.result.prefix}`;

    log("run", "▶ test started: handoff must produce the final PDF", {
      environment: config.environment,
      trigger: trigger.target,
      destination,
      logFile: logPath,
    });

    const payload = loadTestPayload(testId);
    const report: Record<string, unknown> = {
      runId,
      testId,
      environment: config.environment,
      trigger: trigger.target,
      resultBucket: config.result.bucket,
      resultLocalDir: config.result.localDir,
      resultPrefix: config.result.prefix,
    };

    try {
      log("request", `built request from test-data/test-data-${testId}.json`, {
        payloadId: payload.id,
        email: typeof payload.email === "string" ? maskEmail(payload.email) : undefined,
        attachmentsReferenced: countAttachmentPaths(payload),
        faxed: !config.request.skipFax,
      });

      log("trigger", `sending POST /handoff/sync via ${trigger.target} (waits for the whole pipeline)`);
      const started = Date.now();
      const response = await trigger.syncHandoff(payload, { skipFax: config.request.skipFax });
      const durationMs = Date.now() - started;
      log("trigger", `← HTTP ${response.statusCode} "${response.body?.status ?? "no status"}" in ${durationMs} ms`, {
        requestId: response.body?.requestId,
        hint: "search the Lambda's logs for this requestId",
      });
      Object.assign(report, { statusCode: response.statusCode, durationMs, requestId: response.body?.requestId });

      await check("handoff returned 200 and status \"completed\"", () => {
        expect(
          response.statusCode,
          `handoff failed: ${response.body?.error ?? ""} ${response.body?.details ?? response.rawBody.slice(0, 300)}`,
        ).toBe(200);
        expect(response.body?.status).toBe("completed");
      });

      const pdf = response.body?.pdf;
      log("response", "handoff reports", {
        patientName: response.body?.patientName ? "(present)" : undefined,
        sections: response.body?.sectionsGenerated,
        attachmentsVerified: response.body?.attachmentsVerified,
        attachmentsTotal: response.body?.attachmentsTotal,
        pdfKey: pdf?.key ? maskKey(pdf.key) : undefined,
        pdfBucket: pdf?.bucket ?? "(none: written locally)",
        faxSkippedReason: response.body?.faxSkippedReason,
      });

      const key = await check(`response names a PDF under "${config.result.prefix}"`, () => {
        expect(pdf?.key, "response has no pdf.key").toBeTruthy();
        expect(pdf!.key!.startsWith(config.result.prefix), `key is not under prefix "${config.result.prefix}"`).toBe(true);
        expect(pdf!.key!.endsWith(".pdf")).toBe(true);
        return pdf!.key!;
      });

      await check(config.result.bucket ? `PDF was written to bucket "${config.result.bucket}"` : "PDF was written to a local file", () => {
        if (config.result.bucket) {
          expect(
            pdf?.bucket,
            "the Lambda reported no bucket — it wrote the PDF locally, so its PDF_OUTPUT_BUCKET is not set",
          ).toBe(config.result.bucket);
        } else {
          expect(pdf?.bucket, "expected a local file but the Lambda reported an S3 bucket").toBeUndefined();
          expect(pdf?.uri?.startsWith("file://"), `expected a file:// uri, got "${pdf?.uri}"`).toBe(true);
        }
      });

      const result = await check("result PDF exists at the destination", () => fetchResultPdf(config, key));
      log("verify", "result PDF found", {
        location: maskKey(result.location),
        bytes: result.contentLength,
        contentType: result.contentType,
        pages: result.pageCount,
      });

      await check("it is a valid PDF (%PDF- header, parses)", () => {
        expect(result.contentLength).toBeGreaterThan(0);
        if (config.result.bucket) expect(result.contentType).toBe("application/pdf");
        expect(result.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      });
      await check(`it has at least ${config.expect.minPages} page(s) (found ${result.pageCount})`, () =>
        expect(result.pageCount).toBeGreaterThanOrEqual(config.expect.minPages),
      );

      if (config.expect.minAttachmentsVerified !== undefined) {
        const verified = response.body?.attachmentsVerified ?? 0;
        await check(
          `at least ${config.expect.minAttachmentsVerified} attachments were found and embedded (${verified} of ${response.body?.attachmentsTotal})`,
          () =>
            expect(
              verified,
              `only ${verified} of ${response.body?.attachmentsTotal} attachments were verified — does the Lambda have ATTACHMENTS_BUCKET / ATTACHMENTS_LOCAL_DIR set?`,
            ).toBeGreaterThanOrEqual(config.expect.minAttachmentsVerified!),
        );
      }

      const saved = saveRunArtifacts(
        runId,
        {
          ...report,
          result: "passed",
          pdfKey: maskKey(key),
          pdfBytes: result.contentLength,
          pdfPages: result.pageCount,
          sectionsGenerated: response.body?.sectionsGenerated,
          attachmentsVerified: response.body?.attachmentsVerified,
          attachmentsTotal: response.body?.attachmentsTotal,
        },
        { fileName: key.split("/").pop() ?? "result.pdf", bytes: result.bytes },
      );
      log("artifacts", "saved a copy of the PDF and the run report", { pdf: saved.pdfPath, report: saved.reportPath });
      log("run", `■ PASSED in ${Date.now() - runStarted} ms`);
    } catch (error) {
      saveRunArtifacts(runId, { ...report, result: "failed", error: (error as Error).message.split("\n")[0] });
      logError("run", `■ FAILED in ${Date.now() - runStarted} ms`, { reason: (error as Error).message.split("\n")[0] });
      throw error;
    }
  });
});
