/**
 * End-to-end check of a running server (normally the Docker image): log in, connect a fake Immich, make a
 * CEWE book, select, lay out, render proof, print and cover PDFs, and check the pages and their fonts.
 *
 *   tsx src/test/smoke-image.ts --url http://127.0.0.1:3080 --password <admin password>
 *
 * The fake Immich listens on 127.0.0.1 here, so the container must share this network (`--network host`).
 */
import { Book, Health, RenderJob, SelectionView } from '@bookbinder/shared';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { startFakeImmich } from './fake-immich.js';

const { values } = parseArgs({ options: { url: { type: 'string' }, password: { type: 'string' } } });
if (!values.url || !values.password) throw new Error('Usage: smoke-image.ts --url <server> --password <admin password>');
const base = values.url.replace(/\/$/, '');
let cookie = '';

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 500)}`);
  return res;
}

async function until<T>(what: string, seconds: number, probe: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`${what} did not finish within ${seconds} s`);
    await sleep(500);
  }
}

/** Names of the fonts embedded in the PDF, without the subset prefix. */
function embeddedFonts(doc: PDFDocument): string[] {
  const names = new Set<string>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || obj.get(PDFName.of('Type')) !== PDFName.of('FontDescriptor')) continue;
    names.add(String(obj.get(PDFName.of('FontName'))).replace(/^\/([A-Z]{6}\+)?/, ''));
  }
  return [...names];
}

const immich = await startFakeImmich({ photos: 26, originalLongEdge: 1200 });
try {
  const health = await until('Startup', 60, async () => {
    const res = await fetch(`${base}/api/health`).catch(() => undefined);
    return res?.ok ? Health.parse(await res.json()) : undefined;
  });
  console.log(`healthy: version ${health.version}`);

  const html = await (await call('GET', '/')).text();
  if (!html.includes('id="root"')) throw new Error('The web app is not served at /');

  const login = await call('POST', '/api/auth/login', { password: values.password });
  cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  await call('PUT', '/api/settings/immich', { url: immich.url, apiKey: 'smoke-test-key-1234' });
  const status = (await (await call('POST', '/api/immich/test', {})).json()) as { ok?: boolean };
  console.log('logged in, Immich connected:', JSON.stringify(status).slice(0, 160));

  const book = Book.parse(
    await (
      await call('POST', '/api/books', {
        title: 'Smoke test',
        formatId: 'cewe-alb17',
        themeId: 'warm-editorial',
        rules: { sources: [{ kind: 'album', albumIds: ['album-trip'] }], targetPages: 26 },
      })
    ).json(),
  );
  await call('POST', `/api/books/${book.id}/selection/runs`, {});
  const selection = await until('Selection', 120, async () => {
    const view = SelectionView.parse(await (await call('GET', `/api/books/${book.id}/selection`)).json());
    if (view.run?.status === 'error') throw new Error(`Selection failed: ${view.run.error}`);
    return view.run?.status === 'done' ? view : undefined;
  });
  console.log(`selected ${selection.summary?.picked} of ${selection.summary?.total} photos`);
  if (!selection.summary?.picked) throw new Error('No photo was picked');

  await call('POST', `/api/books/${book.id}/layout`, {});
  const laidOut = Book.parse(await (await call('GET', `/api/books/${book.id}`)).json());
  console.log(`laid out ${laidOut.pages.length} pages`);

  for (const kind of ['proof', 'print', 'cover'] as const) {
    const queued = RenderJob.parse(await (await call('POST', `/api/books/${book.id}/renders`, { kind })).json());
    const job = await until(`The ${kind} render`, 180, async () => {
      const j = RenderJob.parse(await (await call('GET', `/api/books/${book.id}/renders/${queued.id}`)).json());
      if (j.status === 'error') throw new Error(`The ${kind} render failed: ${j.error}`);
      return j.status === 'done' ? j : undefined;
    });
    const doc = await PDFDocument.load(await (await call('GET', job.downloadUrl!)).arrayBuffer());
    const fonts = embeddedFonts(doc);
    console.log(`${kind}: ${doc.getPageCount()} pages, fonts ${fonts.join(', ') || 'none'}, warnings ${JSON.stringify(job.warnings)}`);
    if (doc.getPageCount() !== (kind === 'cover' ? 1 : laidOut.pages.length)) throw new Error(`The ${kind} PDF has the wrong page count`);
    if (job.warnings.some((w) => /fonts could not be loaded/i.test(w))) throw new Error(`The ${kind} render fell back to system fonts`);
    // A CEWE cover is one flattened image (PDF 1.3), so only the inside has fonts to check.
    if (kind !== 'cover' && !fonts.some((f) => f.startsWith('Newsreader'))) throw new Error(`The ${kind} PDF does not embed the theme font`);
  }
  console.log('Smoke test passed.');
} finally {
  await immich.close();
}
