import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const ConfigSchema = z.object({
  environment: z.string().min(1),
  aws: z.object({
    region: z.string().min(1),
    /** AWS CLI/SSO profile used for Lambda invoke and S3 reads. Unset = default credential chain. */
    profile: z.string().optional(),
  }),
  trigger: z.object({
    mode: z.enum(["lambda", "http"]),
    /** How long to wait for the whole handoff (the Lambda runs the full pipeline inline). */
    timeoutMs: z.number().int().positive(),
    lambda: z.object({ functionName: z.string() }),
    http: z.object({ baseUrl: z.string() }),
  }),
  /**
   * Optional (http mode on localhost): how `npm test` starts the server when
   * nothing is listening at trigger.http.baseUrl, and stops it afterwards.
   * `cwd` is relative to this project's root.
   */
  server: z
    .object({
      cwd: z.string().min(1),
      command: z.string().min(1),
      startupTimeoutMs: z.number().int().positive(),
    })
    .optional(),
  request: z.object({
    /** Sends `?fax=false` so tests never fax anything to CPR+. */
    skipFax: z.boolean(),
  }),
  result: z
    .object({
      /** Where this environment's Lambda writes finished PDFs (its PDF_OUTPUT_BUCKET). */
      bucket: z.string().min(1).optional(),
      /**
       * Local runs: the folder the Lambda writes PDFs to when it has no bucket
       * (its PDF_OUTPUT_LOCAL_DIR, `tmp` by default). Relative paths are
       * resolved from this project's root.
       */
      localDir: z.string().min(1).optional(),
      prefix: z.string(),
    })
    .refine((r) => Boolean(r.bucket) !== Boolean(r.localDir), {
      message: "set exactly one of result.bucket or result.localDir",
    }),
  expect: z.object({
    minPages: z.number().int().positive(),
    /**
     * Minimum number of attachment files the Lambda must have found and
     * embedded (`attachmentsVerified` in its response). Unset = not checked.
     */
    minAttachmentsVerified: z.number().int().nonnegative().optional(),
  }),
});

type ResultFile = z.infer<typeof ConfigSchema>["result"];

function resolveResult(file: ResultFile, env: NodeJS.ProcessEnv): ResultFile {
  let { bucket, localDir } = file;
  if (env.E2E_RESULT_BUCKET) {
    bucket = env.E2E_RESULT_BUCKET;
    localDir = undefined;
  } else if (env.E2E_RESULT_LOCAL_DIR) {
    localDir = env.E2E_RESULT_LOCAL_DIR;
    bucket = undefined;
  }
  return {
    bucket,
    localDir: localDir ? resolve(new URL("..", import.meta.url).pathname, localDir) : undefined,
    prefix: env.E2E_RESULT_PREFIX ?? file.prefix,
  };
}

export type E2eConfig = z.infer<typeof ConfigSchema> & {
  /** From HANDOFF_API_KEY only — never stored in a config file. */
  apiKey: string | undefined;
};

/**
 * Loads config/<E2E_ENV>.json (default `dev`), then applies environment
 * variable overrides, so one config file per environment holds the stable
 * values and a CI job or a developer can still point at something else:
 *
 *   E2E_ENV              which config file to load            (default: dev)
 *   E2E_TRIGGER_MODE     lambda | http
 *   HANDOFF_FUNCTION_NAME  Lambda function name (lambda mode)
 *   HANDOFF_BASE_URL     API Gateway / Function URL (http mode)
 *   E2E_RESULT_BUCKET    bucket the PDF is expected in (replaces a configured localDir)
 *   E2E_RESULT_LOCAL_DIR local folder the PDF is expected in (replaces a configured bucket)
 *   E2E_RESULT_PREFIX    key prefix the PDF is expected under
 *   AWS_PROFILE          AWS profile (overrides aws.profile)
 *   HANDOFF_API_KEY      X-Api-Key for the Lambda, if it has API_KEY set
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): E2eConfig {
  const name = env.E2E_ENV ?? "dev";
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid E2E_ENV "${name}".`);

  const file = new URL(`../config/${name}.json`, import.meta.url);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf-8"));
  } catch (error) {
    throw new Error(`Could not read config/${name}.json: ${(error as Error).message}`);
  }

  const parsed = ConfigSchema.parse(raw);
  const config: E2eConfig = {
    ...parsed,
    aws: { ...parsed.aws, profile: env.AWS_PROFILE ?? parsed.aws.profile },
    trigger: {
      ...parsed.trigger,
      mode: (env.E2E_TRIGGER_MODE as "lambda" | "http" | undefined) ?? parsed.trigger.mode,
      lambda: { functionName: env.HANDOFF_FUNCTION_NAME ?? parsed.trigger.lambda.functionName },
      http: { baseUrl: env.HANDOFF_BASE_URL ?? parsed.trigger.http.baseUrl },
    },
    result: resolveResult(parsed.result, env),
    apiKey: env.HANDOFF_API_KEY || undefined,
  };

  if (config.trigger.mode !== "lambda" && config.trigger.mode !== "http") {
    throw new Error(`E2E_TRIGGER_MODE must be "lambda" or "http", got "${config.trigger.mode}".`);
  }
  if (config.trigger.mode === "http" && !/^https?:\/\//.test(config.trigger.http.baseUrl)) {
    throw new Error(
      `trigger.mode is "http" but no base URL is configured. Set trigger.http.baseUrl in config/${name}.json or HANDOFF_BASE_URL.`,
    );
  }
  // The test faxes nothing (skipFax), but it does create real PDFs from real-shaped data.
  if (config.environment === "prod" && env.E2E_ALLOW_PROD !== "true") {
    throw new Error("Refusing to run against prod. Set E2E_ALLOW_PROD=true if you really mean it.");
  }
  return config;
}
