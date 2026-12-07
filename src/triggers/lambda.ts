import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { fromIni } from "@aws-sdk/credential-providers";
import type { E2eConfig } from "../config.js";
import { parseBody, type HandoffResponse, type HandoffTrigger, type TriggerOptions } from "./types.js";

/**
 * Invokes the Lambda directly (lambda:InvokeFunction), with the minimal
 * API-Gateway-shaped event the handler routes on. No public endpoint and no
 * API Gateway 29 s limit — only the function's own timeout applies.
 */
export class LambdaTrigger implements HandoffTrigger {
  readonly mode = "lambda" as const;
  readonly target: string;
  private readonly client: LambdaClient;

  constructor(private readonly config: E2eConfig) {
    this.target = `lambda:${config.trigger.lambda.functionName} (${config.aws.region})`;
    this.client = new LambdaClient({
      region: config.aws.region,
      credentials: config.aws.profile ? fromIni({ profile: config.aws.profile }) : undefined,
      requestHandler: { requestTimeout: config.trigger.timeoutMs },
    });
  }

  async syncHandoff(payload: unknown, options: TriggerOptions): Promise<HandoffResponse> {
    const event = {
      rawPath: "/handoff/sync",
      requestContext: { http: { method: "POST" } },
      headers: {
        "content-type": "application/json",
        ...(this.config.apiKey ? { "x-api-key": this.config.apiKey } : {}),
      },
      queryStringParameters: options.skipFax ? { fax: "false" } : {},
      body: payload,
    };

    const out = await this.client.send(
      new InvokeCommand({
        FunctionName: this.config.trigger.lambda.functionName,
        InvocationType: "RequestResponse",
        Payload: Buffer.from(JSON.stringify(event)),
      }),
    );

    const text = out.Payload ? Buffer.from(out.Payload).toString("utf-8") : "";
    if (out.FunctionError) {
      // The function crashed or timed out before returning a response.
      throw new Error(`Lambda returned FunctionError "${out.FunctionError}": ${text.slice(0, 500)}`);
    }

    // A handler response is { statusCode, headers, body } with `body` a JSON string.
    const envelope = JSON.parse(text) as { statusCode?: number; body?: string };
    const rawBody = envelope.body ?? "";
    return { statusCode: envelope.statusCode ?? 0, body: parseBody(rawBody), rawBody };
  }
}
