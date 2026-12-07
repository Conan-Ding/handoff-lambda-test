# sp-handoff-lambda-e2e

End-to-end tests for [sp-handoff-lambda](../sp-handoff-lambda). A small Node.js
app triggers the handoff Lambda with a copy of the Specialty Care sample
payload and checks that it produced the final PDF in the result bucket
configured for the environment.

```
test (this repo)                      sp-handoff-lambda                 S3
───────────────                       ─────────────────                 ──
POST /handoff/sync  ───────────────►  compose → PDF → upload ────────►  <result bucket>/<prefix>/….pdf
(direct invoke, or HTTP)              ◄── 200 { pdf: { bucket, key } }
read PDF back, check it  ◄──────────────────────────────────────────── 
```

Each test then asserts: the handoff returned `200 completed`; `pdf.key` is under
the configured prefix and `pdf.bucket` equals the configured result bucket;
the object exists in that bucket (or local folder) as `application/pdf`, starts with `%PDF-`,
parses, and has at least `expect.minPages` pages. The downloaded PDF and a
JSON report are kept in `.results/` (git-ignored, never deleted automatically).

## Run

```bash
npm install
aws sso login --profile ameripharma-dev   # lambda mode and the S3 check need AWS access

npm test                                  # all end-to-end tests, against E2E_ENV (default: dev)
npm test -- --test 1                      # only test 1 (uses test-data/test-data-1.json); `npm run test --test 1` works too
npm test -- --test 1,2                    # several tests; other arguments are passed on to vitest
E2E_ENV=uat npm test
npm run test:vitest                       # plain vitest, no test selection or server handling
npm run test:unit                         # offline tests of this app's own logic (AWS mocked)
npm run typecheck
```

## Run against a Lambda on your machine (`local`)

`config/local.json` targets the main project's dev server, and expects the PDF
in its temp folder (`../sp-handoff-lambda/tmp`) instead of a bucket.

```bash
aws sso login --profile ameripharma-dev   # the Lambda reads real attachments from S3

E2E_ENV=local npm test -- --test 1
```

If nothing is listening at `trigger.http.baseUrl`, `npm test` starts the server
(`server.command` in `config/local.json`, run in `server.cwd`), waits for it,
runs the tests, then shuts it down. If a server is already running it is used
and left running. To run it yourself instead (e.g. with `npx vitest --watch`):
`cd ../sp-handoff-lambda && npm run dev:server:dev-env`.

`npm run dev:server:dev-env` loads `.env.dev` (real attachments bucket,
`USE_MOCK_AI=true`, fax dry-run) with one change: `PDF_OUTPUT_BUCKET` is emptied,
so the PDF is written to `tmp/` instead of a result bucket that may not exist
locally. The test expects all 8 of the sample's attachments to be found
(`expect.minAttachmentsVerified: 8`), so it fails if the Lambda was started
without that bucket (the repo's `fixtures/attachments/` are placeholder images
holding only 7).

## Configuration

One file per environment in [`config/`](./config): `dev.json`, `int.json`,
`uat.json`, `prod.json`. `E2E_ENV` picks the file (default `dev`).

| Setting | Meaning |
|---|---|
| `aws.region`, `aws.profile` | Used for the Lambda invoke and the S3 read. Unset profile = default credential chain. |
| `trigger.mode` | `lambda` (direct invoke) or `http` (API Gateway / Function URL). |
| `trigger.timeoutMs` | How long to wait for the whole handoff. |
| `trigger.lambda.functionName` | Function to invoke in `lambda` mode. |
| `trigger.http.baseUrl` | Base URL in `http` mode, e.g. `https://abc.execute-api.us-west-2.amazonaws.com/dev`. |
| `server.cwd`, `server.command`, `server.startupTimeoutMs` | Optional, `http` mode on localhost. How `npm test` starts the server when none is running (`cwd` is relative to this project). |
| `request.skipFax` | Sends `?fax=false`, so tests never fax anything to CPR+. Default `true`. |
| `result.bucket`, `result.prefix` | **Where this environment's PDF is expected.** Must match the Lambda's `PDF_OUTPUT_BUCKET` / `PDF_OUTPUT_KEY_PREFIX`. |
| `result.localDir` | Instead of `bucket`, for a Lambda running locally: the folder it writes to (its `PDF_OUTPUT_LOCAL_DIR`, `tmp`). Set exactly one of `bucket` / `localDir`. |
| `expect.minPages` | Minimum page count of the produced PDF. |
| `expect.minAttachmentsVerified` | Optional. Minimum attachments the Lambda must have found and embedded. |

Environment variables override the file (useful in CI):
`E2E_ENV`, `E2E_TRIGGER_MODE`, `HANDOFF_FUNCTION_NAME`, `HANDOFF_BASE_URL`,
`E2E_RESULT_BUCKET`, `E2E_RESULT_LOCAL_DIR`, `E2E_RESULT_PREFIX`, `AWS_PROFILE`.

The Lambda's API key (if it has `API_KEY` set) is read **only** from
`HANDOFF_API_KEY`, never from a config file. `prod` refuses to run unless
`E2E_ALLOW_PROD=true`.

The result bucket is a *check*, not an instruction: the Lambda writes to its
own `PDF_OUTPUT_BUCKET`, and the test fails (with a message saying so) if it
reports a different bucket.

### The two trigger modes

- **`lambda`** invokes the function with an API-Gateway-shaped event
  (`rawPath: "/handoff/sync"`). No public endpoint, and no API Gateway 29 s limit.
  Needs `lambda:InvokeFunction`.
- **`http`** calls `POST {baseUrl}/handoff/sync`. API Gateway cuts requests off
  at ~29 s, so with the real Bedrock pipeline prefer a Function URL or `lambda` mode.

## Test data

Each test is one payload file, `test-data/test-data-<id>.json`, and
`npm test -- --test <id>` runs the test for that file (no `--test` runs all of them).
[`test-data-1.json`](./test-data/test-data-1.json) is a copy of the main project's
sample. It is deliberately separate, so a change to the Lambda's sample can't
silently change what the tests send. To refresh it: `npm run sync:data`.
To add a test case, drop in `test-data-2.json` and run `npm test -- --test 2`.

The payload references attachment files by path (`insurance/…`, `financial/…`).
The Lambda reads them from its own `ATTACHMENTS_BUCKET`, so the target
environment's bucket must contain them, or the PDF is produced without them.

## Adding a test

Put a new `tests/<name>.e2e.test.ts` next to
[`tests/handoff.e2e.test.ts`](./tests/handoff.e2e.test.ts), using
`loadConfig()`, `createTrigger(config)`, `loadTestPayload(id)` and
`fetchResultPdf()` from `src/`. Tests run one at a time against the shared
environment.

## Logs and privacy

Each run narrates itself on the console (live, also in watch mode) and writes
the same lines to `.logs/e2e-<runId>.log` (git-ignored, never deleted):

```
▶ test started       environment, trigger target, expected destination, log file
request              payload id, masked email, attachments referenced, whether it faxes
trigger              sending POST /handoff/sync … then ← HTTP 200 "completed" in N ms (+ requestId)
response             sections, attachments verified/total, PDF key, bucket or "written locally"
✓ / ✗ check          one line per verification, with the reason when it fails
verify / artifacts   where the PDF was found; where the copy + report were saved (.results/)
■ PASSED / FAILED    total time
```

Every line starts with a UTC ISO timestamp, so a run lines up with the Lambda's
own logs: search them for the logged `requestId`. Emails are masked
(`cd***1@ameripharma.us`), patient names in PDF file names are hidden, and
presigned URLs are never printed.


## Repo:
https://github.com/Conan-Ding/handoff-lambda-test