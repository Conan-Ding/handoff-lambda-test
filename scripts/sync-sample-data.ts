/**
 * Refreshes test-data/test-data-1.json from the main project's
 * copy (../sp-handoff-lambda/specialty-care-data-sample.json). The e2e suite
 * deliberately keeps its own copy so a change to the Lambda's sample doesn't
 * silently change what the tests send; run this when you want them to match.
 */
import { copyFileSync } from "node:fs";

const source = new URL("../../sp-handoff-lambda/specialty-care-data-sample.json", import.meta.url);
const target = new URL("../test-data/test-data-1.json", import.meta.url);

copyFileSync(source, target);
console.log(`Copied ${source.pathname} -> ${target.pathname}`);
