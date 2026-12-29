import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { supportsEffort, type AiProtocol } from '@bookbinder/shared';

/** What one call cost, straight from the API's usage block. */
export interface AiCallUsage {
  inputTokens: number;
  outputTokens: number;
}

/** An image for the model: always a small JPEG (see ImageStore.aiThumbnail), never an original. */
export interface AiImage {
  jpeg: Buffer;
  /** Text shown right before the image ("Frame 1, 10:32"). */
  label?: string;
}

export interface AiAskOptions<T> {
  system: string;
  /** The prompt, with any images interleaved before it. */
  text: string;
  images?: readonly AiImage[];
  schema: z.ZodType<T>;
  maxTokens?: number;
}

export interface AiClientOptions {
  apiKey: string;
  model: string;
  /** API dialect; defaults to Anthropic Messages. */
  protocol?: AiProtocol | undefined;
  /** Provider base URL; absent uses the provider's public API. */
  baseUrl?: string | undefined;
  /** Extra HTTP headers sent with every request (e.g. OpenCode Go's x-opencode-session). */
  headers?: Record<string, string> | undefined;
  timeoutMs?: number;
}

/**
 * Sanitized diagnostics attached to an AiError (and written to the server log by the AI service).
 * Never contains the API key, request headers, prompts or image data.
 */
export interface AiErrorDetails {
  protocol?: AiProtocol | undefined;
  model?: string | undefined;
  /** Provider URL without credentials or query string. */
  endpoint?: string | undefined;
  status?: number | undefined;
  requestId?: string | undefined;
  errorType?: string | undefined;
  /** Anthropic stop_reason or OpenAI finish_reason. */
  stopReason?: string | undefined;
  finishReason?: string | undefined;
  /** Field names of the provider message (e.g. content, reasoning_content, tool_calls). */
  messageKeys?: string[] | undefined;
  contentType?: string | undefined;
  /** Sanitized/truncated provider response body or parsed error object. */
  bodyPreview?: string | undefined;
  /** Sanitized/truncated model content field. */
  contentPreview?: string | undefined;
  /** Sanitized/truncated reasoning/thinking field when the provider returns one. */
  reasoningPreview?: string | undefined;
}

export class AiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly details: AiErrorDetails = {},
  ) {
    super(message);
    this.name = 'AiError';
  }
}

const PREVIEW_CHARS = 1200;
/** Never auto-retry an output-limited request beyond this many output tokens. */
const MAX_OUTPUT_TOKENS = 16_384;

/** Next max_tokens after an empty/truncated answer with finish_reason/stop_reason length; one retry only. */
function retryMaxTokens(current: number): number | undefined {
  if (current >= MAX_OUTPUT_TOKENS) return undefined;
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(current * 4, 4096));
}

function preview(value: unknown, max = PREVIEW_CHARS): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'object') {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  } else text = String(value);
  return text.length > max ? `${text.slice(0, max)}… (${text.length} chars)` : text;
}

/** URL for logs: scheme + host + path only (no username/password, no query). */
function safeEndpoint(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return url.replace(/\/\/[^/@]*@/, '//');
  }
}

function requestIdFrom(headers: Headers | Record<string, string | string[] | undefined> | undefined): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === 'function') {
    const h = headers as Headers;
    return h.get('x-request-id') ?? h.get('request-id') ?? h.get('openai-request-id') ?? h.get('anthropic-request-id') ?? h.get('cf-ray') ?? undefined;
  }
  const rec = headers as Record<string, string | string[] | undefined>;
  const get = (name: string): string | undefined => {
    const key = Object.keys(rec).find((k) => k.toLowerCase() === name);
    const v = key ? rec[key] : undefined;
    return Array.isArray(v) ? v[0] : v;
  };
  return get('x-request-id') ?? get('request-id') ?? get('openai-request-id') ?? get('anthropic-request-id') ?? get('cf-ray') ?? undefined;
}

/** Human sentence for an error (SDK classes first, then plain provider errors). */
export function describeAiError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'The AI provider rejected the API key (401). Check it in Settings.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'The API key is not allowed to use this model (403).';
  if (err instanceof Anthropic.NotFoundError) return 'The model was not found (404); pick another one in Settings.';
  if (err instanceof Anthropic.RateLimitError) return 'The AI provider rate-limited the request (429); try again in a minute.';
  if (err instanceof Anthropic.BadRequestError) return `The AI provider refused the request (400): ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return `Could not reach the AI provider: ${err.message}`;
  if (err instanceof Anthropic.APIError) return `The AI provider answered ${err.status ?? 'an error'}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

/** Whether a model id is a Claude model (structured outputs and effort apply to Anthropic Claude). */
function isClaude(model: string): boolean {
  return /^claude/i.test(model);
}

/** OpenCode Go wants a session header; add one when the endpoint is opencode.ai and none was configured. */
function withOpenCodeSession(baseUrl: string | undefined, headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = { ...(headers ?? {}) };
  if (baseUrl) {
    try {
      const host = new URL(baseUrl).hostname.toLowerCase();
      if ((host === 'opencode.ai' || host.endsWith('.opencode.ai')) && !Object.keys(out).some((k) => k.toLowerCase() === 'x-opencode-session')) {
        out['x-opencode-session'] = randomUUID();
      }
    } catch {
      /* an invalid URL will fail on the request itself */
    }
  }
  return out;
}

/** JSON schema hint for providers without native structured output. */
function jsonInstruction(schema: z.ZodType<unknown>): string {
  try {
    const jsonSchema = z.toJSONSchema(schema);
    return `\n\nReply with one JSON object only (no markdown code fence, no commentary) matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
  } catch {
    return '\n\nReply with one JSON object only, no markdown code fence and no commentary.';
  }
}

/** A 400 that means the provider does not support output_config / structured output: retry as plain JSON text. */
function isStructuredRejection(err: unknown): boolean {
  return (
    err instanceof Anthropic.APIError &&
    err.status === 400 &&
    /output_config|structured|json_schema|effort|unknown.*field|unsupported/i.test(err.message)
  );
}

/**
 * Thin wrapper over AI providers: one JSON-returning request at a time, thumbnails as base64 JPEG,
 * the parsed answer plus token usage. Anthropic Claude models use the SDK's structured outputs at
 * low effort; any other Anthropic-compatible model or an OpenAI-compatible provider is asked for a
 * JSON object in the prompt and parsed leniently.
 */
export class AiClient {
  private readonly protocol: AiProtocol;
  private readonly apiKey: string;
  private readonly baseUrl: string | undefined;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly client: Anthropic;
  private readonly endpoint: string;
  readonly model: string;

  constructor(opts: AiClientOptions) {
    this.model = opts.model;
    this.protocol = opts.protocol ?? 'anthropic';
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl;
    this.headers = withOpenCodeSession(opts.baseUrl, opts.headers);
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    const openAiBase = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    const openAiUrl = /\/chat\/completions$/.test(openAiBase) ? openAiBase : `${openAiBase}/chat/completions`;
    this.endpoint = this.protocol === 'openai' ? safeEndpoint(openAiUrl) : safeEndpoint(opts.baseUrl ?? 'https://api.anthropic.com');
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}),
      ...(Object.keys(this.headers).length > 0 ? { defaultHeaders: this.headers } : {}),
      timeout: this.timeoutMs,
      maxRetries: 2,
    });
  }

  private error(message: string, status?: number, extra: Partial<AiErrorDetails> = {}): AiError {
    return new AiError(message, status, {
      protocol: this.protocol,
      model: this.model,
      endpoint: this.endpoint,
      ...(status !== undefined ? { status } : {}),
      ...extra,
    });
  }

  private anthropicError(err: unknown): AiError {
    const status = err instanceof Anthropic.APIError ? err.status : undefined;
    const e = err as { requestID?: string | null; error?: unknown; name?: string; headers?: Headers } | null;
    const requestId = e?.requestID ?? requestIdFrom(e?.headers);
    const extra: Partial<AiErrorDetails> = {
      ...(requestId ? { requestId } : {}),
      ...(e?.name ? { errorType: e.name } : {}),
      ...(err instanceof Anthropic.APIError && (err as { error?: unknown }).error !== undefined
        ? { bodyPreview: preview((err as { error?: unknown }).error) }
        : err instanceof Error
          ? { bodyPreview: preview(err.message) }
          : {}),
    };
    return this.error(describeAiError(err), status, extra);
  }

  /** Parse a text answer leniently against the schema, or throw with a useful provider-response message. */
  private parseText<T>(text: string, schema: z.ZodType<T>, extra: Partial<AiErrorDetails>): T {
    const result = schema.safeParse(parseLooseJson(text));
    if (result.success) return result.data;
    const trimmed = text.trim();
    const label = extra.finishReason ?? extra.stopReason;
    const where =
      label !== undefined ? ` (${extra.finishReason !== undefined ? 'finish_reason' : 'stop_reason'}: ${label})` : '';
    const fields =
      extra.messageKeys && extra.messageKeys.length > 0 ? `; message fields: ${extra.messageKeys.join(', ')}` : '';
    const reasoning = extra.reasoningPreview ? `; reasoning: ${extra.reasoningPreview.slice(0, 200)}` : '';
    const message = trimmed
      ? `The model answered something unexpected${where}: ${trimmed.slice(0, 200)}`
      : `The model returned an empty answer${where}${fields}${reasoning}.`;
    throw this.error(message, extra.status, { ...extra, contentPreview: preview(text) ?? '' });
  }

  async ask<T>(opts: AiAskOptions<T>): Promise<{ data: T; usage: AiCallUsage }> {
    if (this.protocol === 'openai') return this.askOpenAi(opts);
    return this.askAnthropic(opts);
  }

  /** Anthropic Messages API: native structured output for Claude, prompt-JSON for other models. */
  private async askAnthropic<T>(opts: AiAskOptions<T>): Promise<{ data: T; usage: AiCallUsage }> {
    if (!isClaude(this.model)) return this.askAnthropicPlain(opts);
    const content: Anthropic.ContentBlockParam[] = [];
    for (const [i, img] of (opts.images ?? []).entries()) {
      content.push({ type: 'text', text: img.label ?? `Image ${i + 1}` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.jpeg.toString('base64') } });
    }
    content.push({ type: 'text', text: opts.text });
    let message: Anthropic.Message & { parsed_output?: unknown };
    try {
      message = await this.client.messages.parse({
        model: this.model,
        max_tokens: opts.maxTokens ?? 4096,
        system: opts.system,
        messages: [{ role: 'user', content }],
        // Low effort keeps captions cheap; models that reject the field (Haiku 4.5) run at their default.
        output_config: { ...(supportsEffort(this.model) ? { effort: 'low' as const } : {}), format: zodOutputFormat(opts.schema) },
      });
    } catch (err) {
      if (isStructuredRejection(err)) return this.askAnthropicPlain(opts);
      throw this.anthropicError(err);
    }
    if (message.stop_reason === 'refusal') {
      throw this.error(
        `The model declined the request${message.stop_details?.explanation ? `: ${message.stop_details.explanation}` : ''}`,
        undefined,
        {
          stopReason: 'refusal',
          messageKeys: message.content.map((b) => b.type),
          contentPreview: preview(message.content.map((b) => ('text' in b ? b.text : b.type)).join('\n')),
        },
      );
    }
    const parsed = message.parsed_output as T | null | undefined;
    if (parsed === null || parsed === undefined) {
      // No structured answer (an older model, or the fake): parse the text ourselves.
      const text = message.content.find((b: Anthropic.ContentBlock): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
      const data = this.parseText(text, opts.schema, {
        stopReason: message.stop_reason ?? undefined,
        messageKeys: message.content.map((b) => b.type),
        contentPreview: preview(text),
      });
      return { data, usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens } };
    }
    return { data: parsed, usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens } };
  }

  /** Anthropic Messages API without structured outputs: ask for JSON in the prompt and parse the text. */
  private async askAnthropicPlain<T>(opts: AiAskOptions<T>, retry = false): Promise<{ data: T; usage: AiCallUsage }> {
    const maxTokens = opts.maxTokens ?? 4096;
    const content: Anthropic.ContentBlockParam[] = [];
    for (const [i, img] of (opts.images ?? []).entries()) {
      content.push({ type: 'text', text: img.label ?? `Image ${i + 1}` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.jpeg.toString('base64') } });
    }
    content.push({ type: 'text', text: opts.text + jsonInstruction(opts.schema) });
    let message: Anthropic.Message;
    try {
      message = await this.client.messages.create({
        model: this.model,
        max_tokens: maxTokens,
        system: opts.system,
        messages: [{ role: 'user', content }],
      });
    } catch (err) {
      throw this.anthropicError(err);
    }
    if (message.stop_reason === 'refusal') {
      throw this.error(
        `The model declined the request${message.stop_details?.explanation ? `: ${message.stop_details.explanation}` : ''}`,
        undefined,
        {
          stopReason: 'refusal',
          messageKeys: message.content.map((b) => b.type),
          contentPreview: preview(message.content.map((b) => ('text' in b ? b.text : b.type)).join('\n')),
        },
      );
    }
    const text = message.content.find((b: Anthropic.ContentBlock): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
    const usage = { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
    const result = opts.schema.safeParse(parseLooseJson(text));
    if (result.success) return { data: result.data, usage };
    // Reasoning/thinking models can exhaust max_tokens before writing the answer; retry once with more room.
    if (!retry && message.stop_reason === 'max_tokens') {
      const next = retryMaxTokens(maxTokens);
      if (next !== undefined) return this.askAnthropicPlain({ ...opts, maxTokens: next }, true);
    }
    return {
      data: this.parseText(text, opts.schema, {
        status: 200,
        stopReason: message.stop_reason ?? undefined,
        messageKeys: message.content.map((b) => b.type),
        contentPreview: preview(text),
      }),
      usage,
    };
  }

  /** OpenAI-compatible chat completions (OpenAI, OpenCode Go, local servers, ...). */
  private async askOpenAi<T>(opts: AiAskOptions<T>, retry = false): Promise<{ data: T; usage: AiCallUsage }> {
    const maxTokens = opts.maxTokens ?? 4096;
    const base = (this.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
    const content: Array<Record<string, unknown>> = [];
    for (const [i, img] of (opts.images ?? []).entries()) {
      content.push({ type: 'text', text: img.label ?? `Image ${i + 1}` });
      content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img.jpeg.toString('base64')}` } });
    }
    content.push({ type: 'text', text: opts.text + jsonInstruction(opts.schema) });
    const body = JSON.stringify({
      model: this.model,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content },
      ],
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          ...this.headers,
        },
        body,
        signal: controller.signal,
      });
    } catch (err) {
      throw this.error(`Could not reach the AI provider: ${err instanceof Error ? err.message : String(err)}`, undefined, {
        errorType: err instanceof Error ? err.name : undefined,
        bodyPreview: preview(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      clearTimeout(timer);
    }
    const raw = await res.text();
    const requestId = requestIdFrom(res.headers);
    const contentType = res.headers.get('content-type') ?? undefined;
    const common: Partial<AiErrorDetails> = {
      ...(requestId ? { requestId } : {}),
      ...(contentType ? { contentType } : {}),
      bodyPreview: preview(raw),
    };
    if (!res.ok) {
      let message = raw;
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string; type?: string } | string; message?: string };
        if (typeof parsed.error === 'string') message = parsed.error;
        else if (parsed.error?.message) message = parsed.error.message;
        else if (parsed.message) message = parsed.message;
        if (typeof parsed.error === 'object' && parsed.error?.type) common.errorType = parsed.error.type;
      } catch {
        /* keep raw body */
      }
      throw this.error(`The AI provider answered ${res.status}: ${message.slice(0, 500)}`, res.status, common);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw this.error(`The AI provider returned invalid JSON (status ${res.status}): ${raw.slice(0, 200)}`, res.status, common);
    }
    const obj = json as {
      choices?: Array<{ finish_reason?: string | null; message?: Record<string, unknown> & { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number };
    };
    const choice = obj.choices?.[0];
    const message = choice?.message;
    const finishReason = choice?.finish_reason ?? undefined;
    const messageKeys = message ? Object.keys(message) : [];
    const reasoningRaw =
      message?.reasoning_content ?? message?.reasoning ?? message?.reasoningContent ?? message?.thinking;
    const reasoningPreview = preview(reasoningRaw, 800);
    const rawContent = message?.content;
    const answer = Array.isArray(rawContent)
      ? rawContent
          .map((part) => {
            if (typeof part === 'string') return part;
            if (part && typeof part === 'object' && 'text' in part && typeof (part as { text?: unknown }).text === 'string') {
              return (part as { text: string }).text;
            }
            return '';
          })
          .join('')
      : rawContent;
    const extra: Partial<AiErrorDetails> = {
      ...common,
      ...(finishReason ? { finishReason } : {}),
      ...(messageKeys.length > 0 ? { messageKeys } : {}),
      ...(reasoningPreview ? { reasoningPreview } : {}),
    };
    const usage = {
      inputTokens: Number(obj.usage?.prompt_tokens ?? obj.usage?.input_tokens ?? 0) || 0,
      outputTokens: Number(obj.usage?.completion_tokens ?? obj.usage?.output_tokens ?? 0) || 0,
    };
    const parseAnswer = (text: string | undefined): T | undefined => {
      if (typeof text !== 'string') return undefined;
      const parsed = opts.schema.safeParse(parseLooseJson(text));
      return parsed.success ? parsed.data : undefined;
    };
    const answerText = typeof answer === 'string' ? answer : undefined;
    const fromContent = parseAnswer(answerText);
    if (fromContent !== undefined) return { data: fromContent, usage };
    // Some reasoning models return their JSON inside reasoning_content with an empty content field.
    const reasoningText = typeof reasoningRaw === 'string' ? reasoningRaw : undefined;
    const fromReasoning = answerText !== undefined && answerText.trim() === '' ? parseAnswer(reasoningText) : undefined;
    if (fromReasoning !== undefined) return { data: fromReasoning, usage };
    // A reasoning model can spend the whole token budget thinking (finish_reason length) and leave
    // content empty or truncated; retry once with a larger budget before reporting the failure.
    if (!retry && finishReason === 'length') {
      const next = retryMaxTokens(maxTokens);
      if (next !== undefined) return this.askOpenAi({ ...opts, maxTokens: next }, true);
    }
    if (answerText === undefined) {
      const fields = messageKeys.length > 0 ? `; message fields: ${messageKeys.join(', ')}` : '';
      const reason = reasoningPreview ? `; reasoning: ${reasoningPreview.slice(0, 200)}` : '';
      throw this.error(
        `The AI provider returned no text answer${finishReason ? ` (finish_reason: ${finishReason})` : ''}${fields}${reason}.`,
        res.status,
        { ...extra, contentPreview: preview(rawContent) },
      );
    }
    const data = this.parseText(answerText, opts.schema, {
      ...extra,
      status: res.status,
      contentPreview: preview(answerText),
      bodyPreview: preview(raw),
    });
    return { data, usage };
  }
}

/** JSON from a text answer that may be wrapped in a code fence. */
export function parseLooseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}
