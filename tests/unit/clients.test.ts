import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";

const lambdaSend = vi.fn();
const s3Send = vi.fn();

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: class {
    send = lambdaSend;
  },
  InvokeCommand: class {
    constructor(public input: unknown) {}
  },
}));
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = s3Send;
  },
  HeadObjectCommand: class {
    constructor(public input: unknown) {}
  },
  GetObjectCommand: class {
    constructor(public input: unknown) {}
  },
}));
vi.mock("@aws-sdk/credential-providers", () => ({ fromIni: () => async () => ({}) }));

const { LambdaTrigger } = await import("../../src/triggers/lambda.js");
const { HttpTrigger } = await import("../../src/triggers/http.js");
const { fetchResultPdf } = await import("../../src/result.js");

beforeEach(() => {
  lambdaSend.mockReset();
  s3Send.mockReset();
});

const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe("LambdaTrigger", () => {
  it("invokes /handoff/sync with the payload as the body, fax=false and the API key", async () => {
    lambdaSend.mockResolvedValue({
      Payload: enc({ statusCode: 200, body: JSON.stringify({ status: "completed", pdf: { key: "handoff-packets/a.pdf" } }) }),
    });
    const trigger = new LambdaTrigger({ ...loadConfig({}), apiKey: "k" });

    const response = await trigger.syncHandoff({ id: 1, email: "a@b.co" }, { skipFax: true });

    const input = lambdaSend.mock.calls[0]![0].input;
    expect(input.FunctionName).toBe("sp-handoff-lambda-dev");
    expect(input.InvocationType).toBe("RequestResponse");
    expect(JSON.parse(Buffer.from(input.Payload).toString())).toMatchObject({
      rawPath: "/handoff/sync",
      requestContext: { http: { method: "POST" } },
      headers: { "x-api-key": "k" },
      queryStringParameters: { fax: "false" },
      body: { id: 1, email: "a@b.co" },
    });
    expect(response).toMatchObject({ statusCode: 200, body: { status: "completed" } });
  });

  it("omits the fax override when skipFax is false, and surfaces a crashed function", async () => {
    lambdaSend.mockResolvedValueOnce({ Payload: enc({ statusCode: 200, body: "{}" }) });
    const trigger = new LambdaTrigger({ ...loadConfig({}), apiKey: undefined });
    await trigger.syncHandoff({}, { skipFax: false });
    const event = JSON.parse(Buffer.from(lambdaSend.mock.calls[0]![0].input.Payload).toString());
    expect(event.queryStringParameters).toEqual({});
    expect(event.headers["x-api-key"]).toBeUndefined();

    lambdaSend.mockResolvedValueOnce({ FunctionError: "Unhandled", Payload: enc({ errorMessage: "Task timed out" }) });
    await expect(trigger.syncHandoff({}, { skipFax: true })).rejects.toThrow(/FunctionError "Unhandled".*timed out/);
  });
});

describe("HttpTrigger", () => {
  it("posts to {baseUrl}/handoff/sync?fax=false with the X-Api-Key header", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "completed" }), { status: 200 }),
    );
    const config = { ...loadConfig({ E2E_TRIGGER_MODE: "http", HANDOFF_BASE_URL: "https://api.example.com/dev" }), apiKey: "k" };

    const response = await new HttpTrigger(config).syncHandoff({ id: 1 }, { skipFax: true });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.com/dev/handoff/sync?fax=false");
    expect((init!.headers as Record<string, string>)["X-Api-Key"]).toBe("k");
    expect(init!.body).toBe(JSON.stringify({ id: 1 }));
    expect(response).toMatchObject({ statusCode: 200, body: { status: "completed" } });
    fetchMock.mockRestore();
  });
});

describe("fetchResultPdf", () => {
  it("reads the object from the configured bucket and counts its pages", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const pdfBytes = await doc.save();
    s3Send
      .mockResolvedValueOnce({ ContentLength: pdfBytes.byteLength, ContentType: "application/pdf" })
      .mockResolvedValueOnce({ Body: { transformToByteArray: async () => pdfBytes } });

    const result = await fetchResultPdf(loadConfig({}), "handoff-packets/x.pdf");

    expect(s3Send.mock.calls[0]![0].input).toEqual({ Bucket: "sp-handoff-lambda-dev-output", Key: "handoff-packets/x.pdf" });
    expect(result).toMatchObject({
      location: "s3://sp-handoff-lambda-dev-output/handoff-packets/x.pdf",
      contentType: "application/pdf",
      pageCount: 2,
    });
  });

  it("reads from a local folder, and rejects keys that escape it or files that were not written", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "e2e-result-"));
    mkdirSync(join(dir, "handoff-packets"));
    const doc = await PDFDocument.create();
    doc.addPage();
    writeFileSync(join(dir, "handoff-packets/x.pdf"), await doc.save());
    const config = loadConfig({ E2E_RESULT_LOCAL_DIR: dir });

    const result = await fetchResultPdf(config, "handoff-packets/x.pdf");
    expect(result).toMatchObject({ location: join(dir, "handoff-packets/x.pdf"), pageCount: 1 });
    expect(s3Send).not.toHaveBeenCalled();

    await expect(fetchResultPdf(config, "handoff-packets/missing.pdf")).rejects.toThrow(/ENOENT/);
    await expect(fetchResultPdf(config, "../outside.pdf")).rejects.toThrow(/escapes/);
  });

  it("fails when the object is missing from the destination bucket", async () => {
    s3Send.mockRejectedValue(Object.assign(new Error("NotFound"), { name: "NotFound" }));
    await expect(fetchResultPdf(loadConfig({}), "handoff-packets/missing.pdf")).rejects.toThrow("NotFound");
  });

  it("fails when the object is not a valid PDF", async () => {
    s3Send
      .mockResolvedValueOnce({ ContentLength: 5, ContentType: "application/pdf" })
      .mockResolvedValueOnce({ Body: { transformToByteArray: async () => new TextEncoder().encode("hello") } });
    await expect(fetchResultPdf(loadConfig({}), "handoff-packets/bad.pdf")).rejects.toThrow();
  });
});
