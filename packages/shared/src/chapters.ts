import { z } from 'zod';

/*
 * Chapter planning (M3). Pure and deterministic so the selection engine (per-chapter budgets), the
 * paginator (chapter openers) and the review page all agree on the same chapters for a book.
 */

export const ChapterMode = z.enum(['auto', 'places', 'days', 'kid', 'none']);
export type ChapterMode = z.infer<typeof ChapterMode>;

/** How `mode: 'days'` groups calendar days into chapters. */
export const DayGrouping = z.enum(['day', 'week', 'month', 'days30', 'custom']);
export type DayGrouping = z.infer<typeof DayGrouping>;

/** What the planner needs to know about a photo (a subset of BookAsset). */
export interface ChapterPhoto {
  id: string;
  takenAt?: string | undefined;
  city?: string | undefined;
  state?: string | undefined;
  country?: string | undefined;
  lat?: number | undefined;
  lon?: number | undefined;
}

export interface ChapterPlan {
  id: string;
  /** Place name for place chapters ("Lisbon"), "Day 3" / "Days 3–4" for day chapters. */
  title: string;
  /** Date range, plus the country when the book spans several, or the dominant place for day chapters. */
  subtitle: string;
  /** The place label the chapter was built around (absent for day chapters). */
  place?: string;
  country?: string;
  startsAt?: string;
  endsAt?: string;
  /** For kid-book milestone chapters: the date the chapter is built around (birthday anniversary). */
  anchor?: string;
  /** Chronological. */
  photoIds: string[];
}

export interface ChapterOptions {
  mode: ChapterMode;
  /** The book's page target; caps the chapter count so openers do not eat the book. */
  targetPages: number;
  /** Photos in a run below this share of the book merge into a neighbour (default 3%). */
  minShare?: number | undefined;
  /** How `mode: 'days'` groups days (default 'day'). */
  dayGrouping?: DayGrouping | undefined;
  /** Days per bucket when `dayGrouping` is 'custom' (default 7). */
  dayGroupingDays?: number | undefined;
  /** Kid book mode (`mode: 'kid'`): the child's birthday, YYYY-MM-DD (required for kid mode). */
  kidBirthday?: string | undefined;
}

/** Most chapters a book of `targetPages` gets: one per 8 pages, between 1 and 12. */
export function maxChaptersFor(targetPages: number): number {
  return Math.max(1, Math.min(12, Math.floor(targetPages / 8)));
}

/** Books with fewer photos than this never get chapters. */
export const MIN_PHOTOS_FOR_CHAPTERS = 6;

export const dayKeyOf = (takenAt: string | undefined): string | undefined =>
  takenAt ? takenAt.slice(0, 10) : undefined;

const EARTH_KM = 6371;
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface GeoCluster<T> {
  lat: number;
  lon: number;
  items: T[];
}

/**
 * Greedy single-pass clustering: each point joins the first cluster whose running centroid is within
 * `radiusKm`, else starts one. Good enough for "which town was this" at 25–40 km; O(n × clusters).
 */
export function clusterByDistance<T>(
  items: readonly T[],
  coords: (item: T) => [lat: number, lon: number],
  radiusKm: number,
): GeoCluster<T>[] {
  const clusters: GeoCluster<T>[] = [];
  for (const item of items) {
    const [lat, lon] = coords(item);
    let best: GeoCluster<T> | undefined;
    let bestD = Number.POSITIVE_INFINITY;
    for (const c of clusters) {
      const d = haversineKm(lat, lon, c.lat, c.lon);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best && bestD <= radiusKm) {
      const n = best.items.length;
      best.lat = (best.lat * n + lat) / (n + 1);
      best.lon = (best.lon * n + lon) / (n + 1);
      best.items.push(item);
    } else {
      clusters.push({ lat, lon, items: [item] });
    }
  }
  return clusters;
}

const hasCoords = (p: ChapterPhoto): p is ChapterPhoto & { lat: number; lon: number } =>
  typeof p.lat === 'number' && typeof p.lon === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lon);

const clean = (s: string | undefined): string | undefined => {
  const t = s?.trim();
  return t ? t : undefined;
};

/**
 * Place label per photo: city, else region, else a geo cluster named after the nearest city seen in
 * the book (within 80 km), else the country, else rounded coordinates. Undefined when nothing is known.
 */
export function placeKeys(photos: readonly ChapterPhoto[]): Map<string, string> {
  const keys = new Map<string, string>();
  const named = photos.filter((p) => clean(p.city) && hasCoords(p)) as Array<
    ChapterPhoto & { lat: number; lon: number }
  >;
  const unnamed: Array<ChapterPhoto & { lat: number; lon: number }> = [];
  for (const p of photos) {
    const city = clean(p.city);
    const state = clean(p.state);
    if (city) keys.set(p.id, city);
    else if (state) keys.set(p.id, state);
    else if (hasCoords(p)) unnamed.push(p);
    else if (clean(p.country)) keys.set(p.id, clean(p.country)!);
  }
  if (unnamed.length > 0) {
    const cityClusters = clusterByDistance(named, (p) => [p.lat, p.lon], 30);
    for (const cluster of clusterByDistance(unnamed, (p) => [p.lat, p.lon], 40)) {
      let label: string | undefined;
      let bestD = 80;
      for (const c of cityClusters) {
        const d = haversineKm(cluster.lat, cluster.lon, c.lat, c.lon);
        if (d < bestD) {
          bestD = d;
          label = clean(c.items[0]!.city);
        }
      }
      if (!label) {
        const country = cluster.items.map((p) => clean(p.country)).find(Boolean);
        label = country
          ? `Somewhere in ${country}`
          : `${cluster.lat.toFixed(2)}°, ${cluster.lon.toFixed(2)}°`;
      }
      for (const p of cluster.items) keys.set(p.id, label);
    }
  }
  return keys;
}

interface Run {
  key: string;
  photos: ChapterPhoto[];
}

function buildRuns(sorted: readonly ChapterPhoto[], keyOf: (p: ChapterPhoto) => string | undefined): Run[] {
  const runs: Run[] = [];
  let pending: ChapterPhoto[] = [];
  for (const p of sorted) {
    const key = keyOf(p);
    const current = runs[runs.length - 1];
    if (key === undefined) {
      // Unknown place/date: rides along with the current run, or waits for the first real one.
      if (current) current.photos.push(p);
      else pending.push(p);
      continue;
    }
    if (current && current.key === key) current.photos.push(p);
    else {
      runs.push({ key, photos: [...pending, p] });
      pending = [];
    }
  }
  if (pending.length > 0) {
    const last = runs[runs.length - 1];
    if (last) last.photos.push(...pending);
  }
  return runs;
}

/** Merges runs that are too small or too many; the merged run takes the key with the most photos. */
function mergeRuns(
  runs: Run[],
  keyOf: (p: ChapterPhoto) => string | undefined,
  minRun: number,
  maxRuns: number,
): Run[] {
  const out = runs.map((r) => ({ key: r.key, photos: [...r.photos] }));
  const dominant = (photos: readonly ChapterPhoto[], fallback: string): string => {
    const counts = new Map<string, number>();
    for (const p of photos) {
      const k = keyOf(p);
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let best = fallback;
    let bestN = -1;
    for (const [k, n] of counts) {
      if (n > bestN) {
        bestN = n;
        best = k;
      }
    }
    return best;
  };
  for (;;) {
    if (out.length <= 1) break;
    let smallest = 0;
    for (let i = 1; i < out.length; i++)
      if (out[i]!.photos.length < out[smallest]!.photos.length) smallest = i;
    if (out[smallest]!.photos.length >= minRun && out.length <= maxRuns) break;
    const prev = out[smallest - 1];
    const next = out[smallest + 1];
    const victim = out[smallest]!;
    // Prefer the neighbour with the same key (a short detour inside one place), else the smaller one.
    let into: Run;
    if (prev && prev.key === victim.key) into = prev;
    else if (next && next.key === victim.key) into = next;
    else if (prev && next) into = prev.photos.length <= next.photos.length ? prev : next;
    else into = (prev ?? next)!;
    if (into === prev) into.photos.push(...victim.photos);
    else into.photos.unshift(...victim.photos);
    into.key = dominant(into.photos, into.key);
    out.splice(smallest, 1);
    // A merge can leave two neighbours with the same key (Lisbon, detour, Lisbon): join them.
    for (let i = out.length - 1; i > 0; i--) {
      if (out[i]!.key === out[i - 1]!.key) {
        out[i - 1]!.photos.push(...out[i]!.photos);
        out.splice(i, 1);
      }
    }
  }
  return out;
}

const dateFmt = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});
const monthFmt = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', timeZone: 'UTC' });

function parseIso(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** "May 12 – 21, 2026", "May 12, 2026" for one day, "" when unknown. Dates are read in UTC. */
export function formatIsoRange(lo: string | undefined, hi: string | undefined): string {
  const a = parseIso(lo);
  const b = parseIso(hi);
  if (!a || !b) return a || b ? dateFmt.format((a ?? b)!) : '';
  const [s, e] = a <= b ? [a, b] : [b, a];
  if (s.toISOString().slice(0, 10) === e.toISOString().slice(0, 10)) return dateFmt.format(s);
  if (s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth()) {
    return `${monthFmt.format(s).split(' ')[0]} ${s.getUTCDate()} – ${e.getUTCDate()}, ${s.getUTCFullYear()}`;
  }
  // Intl puts thin spaces around the dash; plain spaces survive every font.
  return dateFmt.formatRange(s, e).replace(/[  ]/g, ' ');
}

/** Earliest and latest capture time among the photos, as ISO strings. */
export function dateSpan(photos: Iterable<Pick<ChapterPhoto, 'takenAt'>>): {
  startsAt?: string;
  endsAt?: string;
} {
  let lo: string | undefined;
  let hi: string | undefined;
  for (const p of photos) {
    if (!p.takenAt) continue;
    if (!lo || p.takenAt < lo) lo = p.takenAt;
    if (!hi || p.takenAt > hi) hi = p.takenAt;
  }
  return { ...(lo ? { startsAt: lo } : {}), ...(hi ? { endsAt: hi } : {}) };
}

/** Chronological copy: by capture time, undated photos last, ties by id. */
export function chronological<T extends Pick<ChapterPhoto, 'id' | 'takenAt'>>(photos: readonly T[]): T[] {
  return [...photos].sort((a, b) => {
    const ta = a.takenAt ?? '￿';
    const tb = b.takenAt ?? '￿';
    return ta < tb ? -1 : ta > tb ? 1 : a.id.localeCompare(b.id);
  });
}

function mode<T extends string>(values: Iterable<T | undefined>): T | undefined {
  const counts = new Map<T, number>();
  let total = 0;
  for (const v of values) {
    if (v === undefined) continue;
    total++;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best: T | undefined;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN) {
      bestN = n;
      best = k;
    }
  }
  return total > 0 ? best : undefined;
}

function addMonthsYmd(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

interface KidWindow {
  start: string;
  end: string;
  title: string;
  anchor: string;
}

/** Month windows from birth to 1 year (anchored on the birthday day), then quarters to 6 years. */
function kidWindows(birthday: string): KidWindow[] {
  const windows: KidWindow[] = [
    { start: birthday, end: addMonthsYmd(birthday, 1), title: 'Newborn', anchor: birthday },
  ];
  for (let k = 1; k < 12; k++) {
    windows.push({
      start: addMonthsYmd(birthday, k),
      end: addMonthsYmd(birthday, k + 1),
      title: k === 1 ? '1 month' : `${k} months`,
      anchor: addMonthsYmd(birthday, k),
    });
  }
  for (let k = 12; k < 72; k += 3) {
    windows.push({
      start: addMonthsYmd(birthday, k),
      end: addMonthsYmd(birthday, k + 3),
      title: `Months ${k}–${k + 3}`,
      anchor: addMonthsYmd(birthday, k),
    });
  }
  return windows;
}

function planKidChapters(sorted: readonly ChapterPhoto[], opts: ChapterOptions): ChapterPlan[] {
  const birthday = opts.kidBirthday;
  if (!birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return [];
  const windows = kidWindows(birthday);
  const places = placeKeys(sorted);
  const byPlace = (p: ChapterPhoto): string | undefined => places.get(p.id);

  const pre: ChapterPhoto[] = [];
  const buckets = new Map<number, ChapterPhoto[]>();
  const older: ChapterPhoto[] = [];
  const undated: ChapterPhoto[] = [];
  const sixYear = addMonthsYmd(birthday, 72);
  for (const p of sorted) {
    const day = dayKeyOf(p.takenAt);
    if (!day) {
      undated.push(p);
      continue;
    }
    if (day < birthday) {
      pre.push(p);
      continue;
    }
    if (day >= sixYear) {
      older.push(p);
      continue;
    }
    const idx = windows.findIndex((w) => day >= w.start && day < w.end);
    if (idx >= 0) {
      const bucket = buckets.get(idx);
      if (bucket) bucket.push(p);
      else buckets.set(idx, [p]);
    } else older.push(p);
  }

  const chapters: Array<Omit<ChapterPlan, 'id'>> = [];
  const chapterFor = (photos: readonly ChapterPhoto[], title: string, anchor?: string): Omit<ChapterPlan, 'id'> => {
    const span = dateSpan(photos);
    const place = mode(photos.map(byPlace));
    const country = mode(photos.map((p) => clean(p.country)));
    return {
      title,
      subtitle: [formatIsoRange(span.startsAt, span.endsAt), place].filter(Boolean).join(' · '),
      ...(place ? { place } : {}),
      ...(country ? { country } : {}),
      ...(anchor ? { anchor } : {}),
      ...span,
      photoIds: photos.map((p) => p.id),
    };
  };

  if (pre.length > 0) chapters.push(chapterFor(pre, 'Before birth', birthday));
  for (let i = 0; i < windows.length; i++) {
    const photos = buckets.get(i);
    if (photos && photos.length > 0) chapters.push(chapterFor(photos, windows[i]!.title, windows[i]!.anchor));
  }
  if (older.length > 0) {
    // At 6 years and over, fall back to the usual place-run clustering.
    const fallback = planChapters(older, { ...opts, mode: 'places' });
    for (const c of fallback) {
      chapters.push({
        title: c.title,
        subtitle: c.subtitle,
        ...(c.place ? { place: c.place } : {}),
        ...(c.country ? { country: c.country } : {}),
        ...(c.startsAt ? { startsAt: c.startsAt } : {}),
        ...(c.endsAt ? { endsAt: c.endsAt } : {}),
        photoIds: c.photoIds,
      });
    }
  }
  if (undated.length > 0) chapters.push(chapterFor(undated, 'Undated'));
  return chapters.map((c, i) => ({ id: `ch${i + 1}`, ...c }));
}

/**
 * Splits a book's photos into chapters.
 *
 * - `places` (and `auto`): maximal chronological runs of one place (city, else region, else a geo
 *   cluster, else country). Runs shorter than 3% of the book (at least 3 photos) merge into a
 *   neighbour, and the count is capped at one chapter per 8 target pages. A book that is one place
 *   from start to end gets no chapters.
 * - `days`: runs of calendar days, merged the same way; titles read "Day 3" / "Days 3–4".
 * - `kid`: chapters follow the child's birthday: monthly windows anchored on the birthday day
 *   under 1 year (Newborn, 1 month, …), 3-month windows from 1 to 6 years, then usual place
 *   clustering; each chapter carries the milestone date as `anchor`.
 * - `none`: no chapters.
 *
 * Returns [] whenever a single chapter would result; the title page then carries the book.
 */
export function planChapters(photos: readonly ChapterPhoto[], opts: ChapterOptions): ChapterPlan[] {
  if (opts.mode === 'none' || photos.length === 0) return [];
  if (opts.mode === 'kid') return planKidChapters(chronological(photos), opts);
  if (photos.length < MIN_PHOTOS_FOR_CHAPTERS) return [];
  const sorted = chronological(photos);
  const n = sorted.length;
  const minRun = Math.max(3, Math.ceil((opts.minShare ?? 0.03) * n));
  const maxRuns = maxChaptersFor(opts.targetPages);
  const places = placeKeys(sorted);
  const firstDay = sorted.map((p) => dayKeyOf(p.takenAt)).find(Boolean);
  const firstMs = firstDay
    ? Date.UTC(Number(firstDay.slice(0, 4)), Number(firstDay.slice(5, 7)) - 1, Number(firstDay.slice(8, 10)))
    : undefined;
  const dayNumber = (day: string): number => {
    if (firstMs === undefined) return 1;
    const ms =
      Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) - firstMs;
    return Math.round(ms / 86_400_000) + 1;
  };
  const grouping: DayGrouping = opts.mode === 'days' ? (opts.dayGrouping ?? 'day') : 'day';
  const customDays = Math.max(2, Math.round(opts.dayGroupingDays ?? 7));
  const interval = grouping === 'week' ? 7 : grouping === 'days30' ? 30 : grouping === 'custom' ? customDays : 1;
  const bucketOf = (p: ChapterPhoto): number | undefined => {
    const day = dayKeyOf(p.takenAt);
    if (!day || firstMs === undefined) return undefined;
    const ms = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) - firstMs;
    return Math.floor(Math.round(ms / 86_400_000) / interval);
  };
  const byDay = (p: ChapterPhoto): string | undefined => {
    const day = dayKeyOf(p.takenAt);
    if (!day) return undefined;
    if (grouping === 'day') return day;
    if (grouping === 'month') return day.slice(0, 7);
    const b = bucketOf(p);
    return b === undefined ? undefined : `b:${b}`;
  };
  const byPlace = (p: ChapterPhoto): string | undefined => places.get(p.id);
  const keyOf = opts.mode === 'days' ? byDay : byPlace;

  const runs = mergeRuns(buildRuns(sorted, keyOf), keyOf, minRun, maxRuns);
  if (runs.length < 2) return [];

  const countries = new Set(sorted.map((p) => clean(p.country)).filter(Boolean));
  const monthLabel = (ym: string): string =>
    new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
  const monthShort = (ym: string): string =>
    new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
  const monthRange = (a: string, b: string): string => {
    if (a === b) return monthLabel(a);
    if (a.slice(0, 4) === b.slice(0, 4)) return `${monthShort(a)} – ${monthLabel(b)}`;
    return `${monthLabel(a)} – ${monthLabel(b)}`;
  };
  const periodTitle = (runPhotos: readonly ChapterPhoto[]): string => {
    if (grouping === 'day') {
      const days = [...new Set(runPhotos.map((p) => dayKeyOf(p.takenAt)).filter((d): d is string => Boolean(d)))].sort();
      const first = days[0];
      const last = days[days.length - 1];
      if (!first) return 'Undated';
      return first === last ? `Day ${dayNumber(first)}` : `Days ${dayNumber(first)}–${dayNumber(last!)}`;
    }
    if (grouping === 'month') {
      const months = [...new Set(runPhotos.map((p) => dayKeyOf(p.takenAt)?.slice(0, 7)).filter((m): m is string => Boolean(m)))].sort();
      const first = months[0];
      if (!first) return 'Undated';
      return monthRange(first, months[months.length - 1]!);
    }
    const buckets = runPhotos.map(bucketOf).filter((b): b is number => b !== undefined);
    if (buckets.length === 0) return 'Undated';
    const a = Math.min(...buckets);
    const b = Math.max(...buckets);
    if (grouping === 'week') return a === b ? `Week ${a + 1}` : `Weeks ${a + 1}–${b + 1}`;
    if (grouping === 'days30') return a === b ? `Month ${a + 1}` : `Months ${a + 1}–${b + 1}`;
    return `Days ${a * interval + 1}–${(b + 1) * interval}`;
  };

  return runs.map((run, i) => {
    const span = dateSpan(run.photos);
    const range = formatIsoRange(span.startsAt, span.endsAt);
    const country = mode(run.photos.map((p) => clean(p.country)));
    if (opts.mode === 'days') {
      const title = periodTitle(run.photos);
      const place = mode(run.photos.map(byPlace));
      return {
        id: `ch${i + 1}`,
        title,
        subtitle: [range, place].filter(Boolean).join(' · '),
        ...(place ? { place } : {}),
        ...(country ? { country } : {}),
        ...span,
        photoIds: run.photos.map((p) => p.id),
      };
    }
    return {
      id: `ch${i + 1}`,
      title: run.key,
      subtitle: [range, countries.size > 1 ? country : undefined].filter(Boolean).join(' · '),
      place: run.key,
      ...(country ? { country } : {}),
      ...span,
      photoIds: run.photos.map((p) => p.id),
    };
  });
}

/** Chapter id per photo for a plan. */
export function chapterIndex(plan: readonly ChapterPlan[]): Map<string, ChapterPlan> {
  const out = new Map<string, ChapterPlan>();
  for (const c of plan) for (const id of c.photoIds) out.set(id, c);
  return out;
}
