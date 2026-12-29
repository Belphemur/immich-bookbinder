# AI features (optional)

Everything here is off until you turn it on in **Settings -> AI provider** and paste your own API
key. Any Anthropic-compatible or OpenAI-compatible endpoint works: Anthropic Claude, OpenAI, OpenCode
Go, or a local server. Pick the API format (`Anthropic-compatible` / `OpenAI-compatible`), an
optional base URL (for OpenCode Go: `https://opencode.ai/inference/go/anthropic` or
`https://opencode.ai/inference/go/openai/v1`), a model id and optional extra headers (OpenCode Go
accepts `x-opencode-session`; opencode.ai endpoints get one generated automatically when no header
is set). With the switch off the app never contacts the provider on its own (the **Test key** button
in Settings is the one request you can still send by hand). With it on, nothing runs by itself:
each feature is a button on the book page that starts one job.

## What is sent, and when

| Job | Sent to the API | Never sent |
|---|---|---|
| Captions, chapter titles & chapter texts | Up to three **thumbnails** per page (Immich `thumbnail` size, re-encoded to at most 320 px on the long edge, JPEG q72), the page number, the capture date, the place name (city, country) from Immich's reverse geocoding, the **names of the people Immich tagged** on those photos, any Immich description on those photos, the book title, and the chapter titles/subtitles/photo counts/people names | Originals, previews, file names, GPS coordinates |
| Best of burst | The same thumbnails for every frame of a burst of three or more, with the capture time of day and the names of the people tagged on each frame | As above |
| Foreword | Text only: title, subtitle, date range, number of photographs, up to twelve place names, up to thirty people names, chapter titles | Any image |
| Test key | One tiny text request | Anything about your library |

The thumbnail path is `ImageStore.aiThumbnail` in `apps/server/src/render/images.ts`; it is the
only image producer the AI code can reach, so a larger variant cannot leak by accident. The
`fake-claude` test records every image's byte size and the test asserts each is well under 60 KB.

The key, base URL and extra headers are stored encrypted in the settings table (like the Immich and
Lulu secrets) and are never returned by the API. The model id is free text: Claude models are
suggested with Anthropic list prices (Opus 5.6 by default), and any other model id the endpoint
serves can be typed in. Every job records its input/output tokens, the number of requests and an
estimated cost from the price list (0 for an unpriced model). The estimate is informational; the
invoice is what counts.

## What each job changes

- **Captions, chapter titles & chapter texts** writes one caption per page whose template has a
  caption line (`one-up-matted`, `hero-strip`, `contact-sheet`; grids have none by design), plus a
  title and a short chapter introduction (two or three sentences, at most 360 characters, shown in
  the chapter title page's `body` slot) for every chapter opener, **only where you typed nothing**.
  A caption, chapter title or chapter text you typed is kept and counted as "skipped". Pages are
  processed eight at a time and saved after every batch, so a failure half-way keeps what was
  written. Everything lands as slot text, so the editor shows it exactly like typed text and
  re-layout drops it like any other page edit.
- **Best of burst** asks, for every burst of three or more near-duplicates that the engine decided
  on its own (no keep/remove of yours inside it), which frame belongs in the book. When Claude
  disagrees with the engine, the two frames swap places (rank and decision) and both carry an `ai`
  reason on the review page; **Undo Claude's pick** swaps them back. Bursts Claude already judged are
  left alone on the next run. A fresh selection run re-decides bursts from scratch, as it always did.
  Re-lay out the book afterwards so the pages follow the new picks.
- **Foreword** writes a 60-120 word paragraph into the `foreword` slot of the title page. A typed
  foreword is kept unless you confirm the replacement.

One job runs per book at a time; a second request answers 409 until it finishes. Jobs interrupted
by a restart are marked failed.

## Requests

Claude models on Anthropic-compatible endpoints use the official `@anthropic-ai/sdk` with
structured outputs (`output_config.format`), adaptive thinking at low effort (Haiku 4.5 does not
take the effort setting and runs at its default), a two-minute timeout and two retries. Other models
(any non-Claude Anthropic-compatible model, and every OpenAI-compatible endpoint via
`POST …/chat/completions`) are asked for one JSON object in the prompt (with the JSON Schema) and
the answer is parsed leniently. Images are sent as base64 JPEG thumbnails either way. Errors are
reported on the job (401 = bad key, 429 = rate limited, 529 = overloaded); a Claude request that is
refused for an unsupported structured-output field is retried as prompt JSON automatically.
Reasoning models spend output tokens on `reasoning_content` before the JSON; jobs request generous
budgets (captions 8192, bursts 2048, foreword 4096, test 1024) and if a response still ends with
`finish_reason: length` / `stop_reason: max_tokens` and no usable content, the client retries once
with a larger budget (up to 16384). A valid JSON answer in `reasoning_content` with empty `content`
is accepted as a fallback.

Failures log sanitized diagnostics (protocol, model, endpoint, HTTP status, request id, finish/stop
reason, message field names and truncated content/reasoning/body previews) and the job error says
when a model returned an empty answer; API keys, headers, prompts and image data are never logged.

For development without a key, `apps/server/src/test/fake-claude.ts` answers `POST /v1/messages`
deterministically; point the server at it with `AI_BASE_URL=http://127.0.0.1:2490` and use any key
except `bad-key`.
