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

export class AiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'AiError';
  }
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
  readonly model: string;

  constructor(opts: AiClientOptions) {
    this.model = opts.model;
    this.protocol = opts.protocol ?? 'anthropic';
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl;
    this.headers = withOpenCodeSession(opts.baseUrl, opts.headers);
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}),
      ...(Object.keys(this.headers).length > 0 ? { defaultHeaders: this.headers } : {}),
      timeout: this.timeoutMs,
      maxRetries: 2,
    });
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
      throw new AiError(describeAiError(err), err instanceof Anthropic.APIError ? err.status : undefined);
    }
    if (message.stop_reason === 'refusal') {
      throw new AiError(`The model declined the request${message.stop_details?.explanation ? `: ${message.stop_details.explanation}` : ''}`);
    }
    const parsed = message.parsed_output as T | null | undefined;
    if (parsed === null || parsed === undefined) {
      // No structured answer (an older model, or the fake): parse the text ourselves.
      const text = message.content.find((b: Anthropic.ContentBlock): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
      const result = opts.schema.safeParse(parseLooseJson(text));
      if (!result.success) throw new AiError(`The model answered something unexpected: ${text.slice(0, 200)}`);
      return { data: result.data, usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens } };
    }
    return { data: parsed, usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens } };
  }

  /** Anthropic Messages API without structured outputs: ask for JSON in the prompt and parse the text. */
  private async askAnthropicPlain<T>(opts: AiAskOptions<T>): Promise<{ data: T; usage: AiCallUsage }> {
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
        max_tokens: opts.maxTokens ?? 4096,
        system: opts.system,
        messages: [{ role: 'user', content }],
      });
    } catch (err) {
      throw new AiError(describeAiError(err), err instanceof Anthropic.APIError ? err.status : undefined);
    }
    if (message.stop_reason === 'refusal') {
      throw new AiError(`The model declined the request${message.stop_details?.explanation ? `: ${message.stop_details.explanation}` : ''}`);
    }
    const text = message.content.find((b: Anthropic.ContentBlock): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
    const result = opts.schema.safeParse(parseLooseJson(text));
    if (!result.success) throw new AiError(`The model answered something unexpected: ${text.slice(0, 200)}`);
    return { data: result.data, usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens } };
  }

  /** OpenAI-compatible chat completions (OpenAI, OpenCode Go, local servers, ...). */
  private async askOpenAi<T>(opts: AiAskOptions<T>): Promise<{ data: T; usage: AiCallUsage }> {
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
      max_tokens: opts.maxTokens ?? 4096,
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
      throw new AiError(`Could not reach the AI provider: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
    const raw = await res.text();
    if (!res.ok) {
      let message = raw;
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
        if (typeof parsed.error === 'string') message = parsed.error;
        else if (parsed.error?.message) message = parsed.error.message;
        else if (parsed.message) message = parsed.message;
      } catch {
        /* keep raw body */
      }
      throw new AiError(`The AI provider answered ${res.status}: ${message.slice(0, 500)}`, res.status);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new AiError(`The AI provider returned invalid JSON: ${raw.slice(0, 120)}`);
    }
    const obj = json as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number };
    };
    const rawContent = obj.choices?.[0]?.message?.content;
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
    if (typeof answer !== 'string') throw new AiError('The AI provider returned no text answer.');
    const result = opts.schema.safeParse(parseLooseJson(answer));
    if (!result.success) throw new AiError(`The model answered something unexpected: ${answer.slice(0, 200)}`);
    return {
      data: result.data,
      usage: {
        inputTokens: Number(obj.usage?.prompt_tokens ?? obj.usage?.input_tokens ?? 0) || 0,
        outputTokens: Number(obj.usage?.completion_tokens ?? obj.usage?.output_tokens ?? 0) || 0,
      },
    };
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
