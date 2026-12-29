import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AI_MODELS, LEGACY_AI_MODELS, type AiProtocol, type AiSettingsInput } from '@bookbinder/shared';
import { Icon } from './Icon.tsx';
import { Button, Chip, Dot, Field, Note, PasswordInput, Select, Skeleton, TextInput } from './ui.tsx';
import { formatUsd } from './AiCard.tsx';
import { useClearAi, useSaveAi, useSettings, useTestAi } from '../lib/queries.ts';
import { errorMessage } from '../lib/api.ts';
import { formatNumber } from '../lib/format.ts';

const AI_DOC = 'https://github.com/gymnae/immich-bookbinder/blob/main/docs/ai.md';

/** Parse "Name: value" lines into a header map; throws a readable error on a malformed line. */
function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf(':');
    if (at <= 0) throw new Error(`Header lines must look like "Name: value" (got "${trimmed.slice(0, 40)}")`);
    out[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim();
  }
  return out;
}

/** Settings → AI provider: the switch, API format/base URL, key, model, extra headers and a test call. */
export function AiSection() {
  const settings = useSettings();
  const stored = settings.data?.ai;
  const save = useSaveAi();
  const clear = useClearAi();
  const test = useTestAi();
  const [enabled, setEnabled] = useState(false);
  const [protocol, setProtocol] = useState<AiProtocol>('anthropic');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState(AI_MODELS[0]!.id);
  const [apiKey, setApiKey] = useState('');
  const [headersText, setHeadersText] = useState('');
  const [clearHeaders, setClearHeaders] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [parseError, setParseError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (dirty || !stored) return;
    setEnabled(stored.enabled);
    setProtocol(stored.protocol);
    setBaseUrl(stored.baseUrl ?? '');
    setModel(stored.model);
  }, [stored, dirty]);

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    setParseError(undefined);
    let headers: Record<string, string> | undefined;
    if (headersText.trim()) {
      try {
        headers = parseHeaders(headersText);
      } catch (err) {
        setParseError(err instanceof Error ? err.message : String(err));
        return;
      }
    } else if (clearHeaders) {
      headers = {};
    }
    const payload: AiSettingsInput = {
      enabled,
      protocol,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(headers !== undefined ? { headers } : {}),
    };
    save.mutate(payload, {
      onSuccess: () => {
        setDirty(false);
        setApiKey('');
        setHeadersText('');
        setClearHeaders(false);
        test.reset();
      },
    });
  };
  const onClear = () => {
    if (!window.confirm('Turn AI features off and forget the API key, base URL and headers?')) return;
    clear.mutate(undefined, {
      onSuccess: () => {
        setDirty(false);
        setApiKey('');
        setBaseUrl('');
        setHeadersText('');
        setClearHeaders(false);
        test.reset();
      },
    });
  };
  const touch = () => {
    setDirty(true);
    test.reset();
  };
  const ready = Boolean(stored?.enabled && stored.apiKeySet);
  const modelSuggestions = [...AI_MODELS, ...LEGACY_AI_MODELS];

  return (
    <section className="card section" aria-labelledby="ai-settings-title">
      <div className="section__head">
        <div>
          <h2 className="section__title" id="ai-settings-title">
            <Icon name="sparkles" />
            AI provider
            {settings.isSuccess ? ready ? <Chip tone="green" icon="check">on · {stored!.model}</Chip> : <Chip tone="neutral">off</Chip> : null}
          </h2>
          <p className="section__desc">
            Optional: an AI model writes captions and chapter titles, picks the best frame of a burst and drafts a foreword. Works with Anthropic
            Claude models and any Anthropic- or OpenAI-compatible endpoint (e.g. OpenCode Go, OpenAI, a local server) using your own key. Nothing runs
            until you ask for it on a book page; only small thumbnails, dates, place names and tagged people names are sent, never originals. Every job shows its tokens and
            estimated cost.{' '}
            <a href={AI_DOC} target="_blank" rel="noreferrer">
              What is sent and when <Icon name="external" size={12} />
            </a>
          </p>
        </div>
      </div>
      <form className="stack" style={{ gap: 20 }} onSubmit={onSave} noValidate>
        <label className="toggle">
          <input
            type="checkbox"
            className="visually-hidden"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              touch();
            }}
            disabled={settings.isPending}
          />
          <span className={`toggle__track${enabled ? ' toggle__track--on' : ''}`} aria-hidden="true">
            <span className="toggle__knob" />
          </span>
          <span>
            <strong>Enable AI features</strong> <span className="muted">{enabled ? 'on: the buttons appear on every book page.' : 'off: nothing is ever sent to the provider.'}</span>
          </span>
        </label>
        <div className="form-grid">
          <Field label="API format" hint="Anthropic Messages or OpenAI chat completions; most providers offer one of the two.">
            {({ id, describedBy }) => (
              <Select
                id={id}
                value={protocol}
                onChange={(e) => {
                  setProtocol(e.target.value as AiProtocol);
                  touch();
                }}
                aria-describedby={describedBy}
                disabled={settings.isPending}
              >
                <option value="anthropic">Anthropic-compatible (/v1/messages)</option>
                <option value="openai">OpenAI-compatible (/chat/completions)</option>
              </Select>
            )}
          </Field>
          <Field
            label="Base URL"
            hint={
              protocol === 'anthropic'
                ? 'Empty = api.anthropic.com. OpenCode Go: https://opencode.ai/inference/go/anthropic'
                : 'Empty = api.openai.com/v1. OpenCode Go: https://opencode.ai/inference/go/openai/v1'
            }
          >
            {({ id, describedBy }) => (
              <TextInput
                id={id}
                type="url"
                placeholder={protocol === 'anthropic' ? 'https://opencode.ai/inference/go/anthropic' : 'https://opencode.ai/inference/go/openai/v1'}
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  touch();
                }}
                aria-describedby={describedBy}
                disabled={settings.isPending}
              />
            )}
          </Field>
          <Field label="API key" hint={stored?.apiKeySet ? 'A key is saved. Paste a new one to replace it.' : 'Stored encrypted on the server and never shown again.'}>
            {({ id, describedBy }) => (
              <PasswordInput
                id={id}
                autoComplete="off"
                placeholder={stored?.apiKeySet ? '•••••••••••••••• (saved)' : 'sk-…'}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  touch();
                }}
                aria-describedby={describedBy}
                disabled={settings.isPending}
              />
            )}
          </Field>
          <Field label="Model" hint="Any model id the endpoint accepts. Claude models get Anthropic structured outputs and list-price estimates.">
            {({ id, describedBy }) => (
              <>
                <TextInput
                  id={id}
                  list="ai-model-suggestions"
                  placeholder="claude-sonnet-5-6, minimax-m3, …"
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    touch();
                  }}
                  aria-describedby={describedBy}
                  disabled={settings.isPending}
                />
                <datalist id="ai-model-suggestions">
                  {modelSuggestions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </datalist>
              </>
            )}
          </Field>
        </div>
        <Field
          label="Extra headers (optional)"
          hint={
            stored?.headersSet
              ? 'Headers are saved (encrypted). Type new "Name: value" lines to replace them, or clear them below.'
              : 'One "Name: value" per line, e.g. x-opencode-session: my-session. opencode.ai adds a session header automatically when this is empty.'
          }
        >
          {({ id, describedBy }) => (
            <>
              <textarea
                id={id}
                className="input"
                rows={2}
                placeholder={stored?.headersSet ? 'Saved headers kept' : 'x-opencode-session: my-session'}
                value={headersText}
                onChange={(e) => {
                  setHeadersText(e.target.value);
                  setClearHeaders(false);
                  touch();
                }}
                aria-describedby={describedBy}
                disabled={settings.isPending}
              />
              {stored?.headersSet && !headersText.trim() ? (
                <label className="row small" style={{ gap: 6, marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={clearHeaders}
                    onChange={(e) => {
                      setClearHeaders(e.target.checked);
                      touch();
                    }}
                  />
                  Clear saved headers on save
                </label>
              ) : null}
            </>
          )}
        </Field>
        {parseError ? (
          <Note tone="error" role="alert">
            {parseError}
          </Note>
        ) : null}
        {save.isError ? (
          <Note tone="error" role="alert">
            Could not save: {errorMessage(save.error)}
          </Note>
        ) : null}
        {clear.isError ? (
          <Note tone="error" role="alert">
            Could not remove: {errorMessage(clear.error)}
          </Note>
        ) : null}
        <div className="actions">
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty || !model.trim()}>
            Save
          </Button>
          <Button icon="refresh" onClick={() => test.mutate()} loading={test.isPending} disabled={!stored?.apiKeySet || dirty} title={dirty ? 'Save first' : !stored?.apiKeySet ? 'Save a key first' : 'One tiny request with the saved configuration'}>
            Test key
          </Button>
          {stored?.apiKeySet || stored?.enabled || stored?.baseUrl || stored?.headersSet ? (
            <Button variant="danger" icon="x" onClick={onClear} loading={clear.isPending} style={{ marginLeft: 'auto' }}>
              Turn off and forget the configuration
            </Button>
          ) : null}
        </div>
      </form>
      {test.isPending ? (
        <div className="status" aria-busy="true">
          <div className="status__head">
            <Dot tone="neutral" />
            Asking the model for one word…
          </div>
          <Skeleton height={24} />
        </div>
      ) : test.isError ? (
        <div className="status" role="alert">
          <div className="status__head">
            <Dot tone="red" />
            Test failed
          </div>
          <div className="muted">{errorMessage(test.error)}</div>
        </div>
      ) : test.data ? (
        <div className="status" role={test.data.ok ? 'status' : 'alert'}>
          <div className="status__head">
            <Dot tone={test.data.ok ? 'green' : 'red'} />
            {test.data.ok ? `AI answered (${test.data.model})` : 'The AI provider did not answer'}
          </div>
          {test.data.usage ? (
            <div className="muted small mono">
              {formatNumber(test.data.usage.inputTokens)} in · {formatNumber(test.data.usage.outputTokens)} out · ≈{formatUsd(test.data.usage.costUsd)}
            </div>
          ) : null}
          {test.data.error ? <div className="muted">{test.data.error}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
