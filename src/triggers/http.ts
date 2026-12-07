import type { E2eConfig } from "../config.js";
import { parseBody, type HandoffResponse, type HandoffTrigger, type TriggerOptions } from "./types.js";

/**
 * Calls POST {baseUrl}/handoff/sync over HTTP (API Gateway or a Lambda
 * Function URL). Note API Gateway cuts a request off at ~29 s, so with the
 * real Bedrock pipeline use a Function URL or the `lambda` trigger.
 */
export class HttpTrigger implements HandoffTrigger {
  readonly mode = "http" as const;
  readonly target: string;

  constructor(private readonly config: E2eConfig) {
    this.target = `http:${new URL(config.trigger.http.baseUrl).host}`;
  }

  async syncHandoff(payload: unknown, options: TriggerOptions): Promise<HandoffResponse> {
    const url = new URL("handoff/sync", this.config.trigger.http.baseUrl.replace(/\/*$/, "/"));
    if (options.skipFax) url.searchParams.set("fax", "false");

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.config.apiKey ? { "X-Api-Key": this.config.apiKey } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.config.trigger.timeoutMs),
    });

    const rawBody = await response.text();
    return { statusCode: response.status, body: parseBody(rawBody), rawBody };
  }
}
