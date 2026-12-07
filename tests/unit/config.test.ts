import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";

describe("loadConfig", () => {
  it("loads config/dev.json by default, with the result destination from config", () => {
    const config = loadConfig({});
    expect(config.environment).toBe("dev");
    expect(config.trigger.mode).toBe("lambda");
    expect(config.result).toEqual({ bucket: "sp-handoff-lambda-dev-output", prefix: "handoff-packets/" });
    expect(config.request.skipFax).toBe(true);
    expect(config.apiKey).toBeUndefined();
  });

  it("loads a different environment's file and lets env vars override the destination", () => {
    const config = loadConfig({ E2E_ENV: "uat", E2E_RESULT_BUCKET: "another-bucket", E2E_RESULT_PREFIX: "x/" });
    expect(config.environment).toBe("uat");
    expect(config.trigger.lambda.functionName).toBe("sp-handoff-lambda-uat");
    expect(config.result).toEqual({ bucket: "another-bucket", prefix: "x/" });
  });

  it("takes the API key only from HANDOFF_API_KEY", () => {
    expect(loadConfig({ HANDOFF_API_KEY: "secret" }).apiKey).toBe("secret");
  });

  it("requires a base URL in http mode", () => {
    expect(() => loadConfig({ E2E_TRIGGER_MODE: "http" })).toThrow(/base URL/);
    const config = loadConfig({ E2E_TRIGGER_MODE: "http", HANDOFF_BASE_URL: "https://api.example.com/dev" });
    expect(config.trigger.mode).toBe("http");
  });

  it("rejects an unknown trigger mode, an unknown environment, and path tricks", () => {
    expect(() => loadConfig({ E2E_TRIGGER_MODE: "carrier-pigeon" })).toThrow(/lambda" or "http/);
    expect(() => loadConfig({ E2E_ENV: "nope" })).toThrow(/Could not read config\/nope.json/);
    expect(() => loadConfig({ E2E_ENV: "../secrets" })).toThrow(/Invalid E2E_ENV/);
  });

  it("refuses prod unless explicitly allowed", () => {
    expect(() => loadConfig({ E2E_ENV: "prod" })).toThrow(/Refusing to run against prod/);
    expect(loadConfig({ E2E_ENV: "prod", E2E_ALLOW_PROD: "true" }).environment).toBe("prod");
  });

  it("supports a local destination: result.localDir instead of a bucket, resolved to an absolute path", () => {
    const config = loadConfig({ E2E_ENV: "local" });
    expect(config.trigger.mode).toBe("http");
    expect(config.result.bucket).toBeUndefined();
    expect(config.result.localDir).toMatch(/\/sp-handoff-lambda\/tmp$/);
    expect(config.result.localDir!.startsWith("/")).toBe(true);
  });

  it("lets an env var switch the destination between bucket and local folder", () => {
    const toBucket = loadConfig({ E2E_ENV: "local", E2E_RESULT_BUCKET: "b" });
    expect(toBucket.result).toMatchObject({ bucket: "b", localDir: undefined });
    const toLocal = loadConfig({ E2E_RESULT_LOCAL_DIR: "/tmp/out" });
    expect(toLocal.result).toMatchObject({ bucket: undefined, localDir: "/tmp/out" });
  });
});
