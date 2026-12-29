# Fork notes

This repository is a fork of [`gymnae/immich-bookbinder`](https://github.com/gymnae/immich-bookbinder) maintained by Belphemur for our own photo books (including a baby/kid book). Upstream remains the base; these are the changes we added on top.

## Why the fork exists

Upstream was built around landscape/square templates, Anthropic Claude only, day/place chapters and a photo target derived only from page count. Our books needed portrait-first layouts, any LLM provider (including OpenCode Go), birthday-anchored kid chapters and explicit photo count control.

## Changes in this fork

### 1. Portrait and mixed layouts
- Added six page templates in `packages/layout/src/templates.ts`, all included in `DEFAULT_BODY_TEMPLATES`:
  - `one-up-portrait`
  - `two-up-portraits`
  - `three-up-portraits`
  - `three-up-portrait-row` (3 portraits next to each other)
  - `portrait-with-squares` (1 portrait + 2 squares)
  - `portraits-and-squares` (2 portraits over 2 squares)
- `assignPhotos`, `chooseTemplate`, `refitPage` and `templatesForPhotos` accept the book format and score aspect fit against both the template's preferred aspects and the slot's real box shape, so portrait photos find portrait boxes instead of landscape slots.
- `one-up-full-bleed` no longer claims portrait aspects, so portraits prefer the portrait templates.

### 2. Any LLM provider
- Settings → **AI provider** now supports:
  - Anthropic-compatible API (`/v1/messages`) and OpenAI-compatible API (`/chat/completions`).
  - Custom base URL and free-text model ID.
  - Optional extra HTTP headers (stored encrypted); opencode.ai endpoints get `x-opencode-session` generated automatically when none is supplied.
  - OpenCode Go works through either `https://opencode.ai/inference/go/anthropic` or `https://opencode.ai/inference/go/openai/v1`.
- Claude models keep the official Anthropic SDK structured-output path (`output_config.format` + low effort where supported); non-Claude and OpenAI-compatible endpoints use prompt JSON with lenient parsing. A Claude request rejected for unsupported structured-output fields falls back to prompt JSON automatically.
- Settings schema/views and `docs/ai.md` updated; tests cover both protocols in `apps/server/src/ai/ai.test.ts`.
- **AI failure diagnostics**: `AiError` carries sanitized details (protocol, model, endpoint, HTTP status, request id, finish/stop reason, message field names, truncated body/content/reasoning previews) and the job error log writes them under `ai`. Empty provider answers now produce a message like `The model returned an empty answer (finish_reason: length; message fields: role, content, reasoning_content; reasoning: …)` instead of a blank `unexpected` message. Never includes API keys, headers, prompts or image data.

### 3. Configurable chapter grouping
- Chapter mode **By day / period** gained `dayGrouping`: `day`, `week` (7 days), `days30` (30-day baby months), `month` (calendar month) or `custom` (`dayGroupingDays`).
- `packages/shared/src/chapters.ts` shares the planner across scoring, layout, API and Review.

### 4. Explicit photo count
- `SelectionRules.targetPhotos` (optional) sets the number of photos the picker aims for; omitted keeps the page-derived formula.
- Editable in New Book and Review → **Photos in the book**.

### 5. Kid book mode
- `SelectionRules.chapters = 'kid'` with `SelectionRules.kidBirthday` (`YYYY-MM-DD`).
- Birthday comes from the selected Immich person's `birthDate` (Immich v4 `PersonResponseDto.birthDate`; verified via Exa) and is prefilled in New Book/Review, still editable manually.
- Schedule:
  - **Under 1 year**: monthly windows anchored on the birthday day — `Newborn` (birth → day before 1 month), `1 month` (e.g. born 3 Dec → 3 Jan–2 Feb), `2 months`, … up to 11 months. Every non-empty month gets its own chapter, bypassing the old chapter-count merge cap.
  - **1 to 6 years**: one chapter every 3 months (`Months 12–15`, `Months 15–18`, …).
  - **6 years and over**: usual place clustering.
  - Photos before birth go to `Before birth`; undated photos to `Undated`.
- Each kid chapter carries an `anchor` date. The picker guarantees a milestone photo close to each anchor (within 7 days, choosing the best score there, else the closest date). The automatic chapter opener spread (full-bleed hero + title page) chooses its hero from the best photo near the anchor, so every month has an automatic cover spread with the chapter title, dates and place.

### 6. Review keyboard navigation and fullscreen modal
- Review supports keyboard control:
  - `←` / `→` (and `↑` / `↓`) move selection between photos in the displayed order.
  - `Space` toggles a photo's manual decision: include/exclude; pressing again returns it to the automatic decision. Works in the grid and fullscreen modal.
  - `Enter` opens the selected photo in a fullscreen modal showing the large preview and all details/scores/reasons/actions.
  - In the modal, arrows move to the previous/next photo, `Space` still toggles inclusion, `Esc` or backdrop click closes it.
- Keyboard handling ignores inputs/textareas/selects and non-photo buttons so forms/sliders still work.

### 7. Exclude people (not just feature)
- `SelectionRules.excludedPersonIds`: photos showing an excluded person are kept out of automatic picks with an `excluded-person` reason; a manual Keep can still override.
- Review → **People** now has both a star (feature) and an `×` (exclude) toggle per person; making a person featured clears their excluded flag and vice versa.

### 8. Docker image publishing
- `.github/workflows/release.yml` builds `linux/amd64` + `linux/arm64` and pushes `ghcr.io/<owner>/immich-bookbinder` on main/version tags and manual `workflow_dispatch`; image name is lower-cased for GHCR.
- For local/Tower builds we also use the remote Docker context:
  `docker context create tower --docker "host=ssh://root@tower"`
  `docker --context tower build -f docker/Dockerfile -t ghcr.io/belphemur/immich-bookbinder:latest .`

## Validation

From the repository root (with pnpm available through corepack or `npx pnpm`):

```sh
pnpm lint
pnpm -r typecheck
pnpm test
pnpm -r build
```

Last run: 322 tests passed (9 skipped), lint/typecheck/build clean.

## Upstream sync

Merge `gymnae/immich-bookbinder` into `main` as usual; the fork changes are deliberately confined to shared schemas, the layout/scoring packages, AI client/settings, Docker release workflow and the Review/New Book UI.
