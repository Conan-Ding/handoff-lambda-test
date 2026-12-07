/** The response of the handoff Lambda to POST /handoff/sync, however it was reached. */
export interface HandoffResponse {
  statusCode: number;
  /** Parsed JSON body (`undefined` when the body is not JSON, e.g. raw PDF bytes). */
  body: HandoffBody | undefined;
  rawBody: string;
}

/** The fields of the sync response this test suite looks at. */
export interface HandoffBody {
  requestId?: string;
  status?: string;
  error?: string;
  details?: string;
  patientName?: string;
  pdf?: { bucket?: string; key?: string; uri?: string; url?: string; urlExpiresInSeconds?: number };
  sectionsGenerated?: number;
  attachmentsVerified?: number;
  attachmentsTotal?: number;
  onboardingComplete?: boolean;
  faxSkippedReason?: string;
}

export interface TriggerOptions {
  skipFax: boolean;
}

/** One way of calling the handoff Lambda. Both implementations send the same request. */
export interface HandoffTrigger {
  readonly mode: "lambda" | "http";
  /** Describes the target for logs (never includes credentials). */
  readonly target: string;
  syncHandoff(payload: unknown, options: TriggerOptions): Promise<HandoffResponse>;
}

export function parseBody(rawBody: string): HandoffBody | undefined {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return typeof parsed === "object" && parsed !== null ? (parsed as HandoffBody) : undefined;
  } catch {
    return undefined;
  }
}
