import type { E2eConfig } from "../config.js";
import { HttpTrigger } from "./http.js";
import { LambdaTrigger } from "./lambda.js";
import type { HandoffTrigger } from "./types.js";

export type { HandoffBody, HandoffResponse, HandoffTrigger, TriggerOptions } from "./types.js";

export function createTrigger(config: E2eConfig): HandoffTrigger {
  return config.trigger.mode === "http" ? new HttpTrigger(config) : new LambdaTrigger(config);
}
