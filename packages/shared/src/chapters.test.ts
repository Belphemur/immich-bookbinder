import { describe, expect, it } from 'vitest';
import {
  chapterIndex,
  clusterByDistance,
  formatIsoRange,
  haversineKm,
  maxChaptersFor,
  placeKeys,
  planChapters,
  type ChapterPhoto,
} from './chapters.js';
import { targetPhotosFor, targetPhotosForRules } from './book.js';

const LISBON = { lat: 38.72, lon: -9.14 };
const SINTRA = { lat: 38.8, lon: -9.39 };
const PORTO = { lat: 41.15, lon: -8.61 };

/** `count` photos per stop, one every 20 minutes, stops in order. */
function trip(
  stops: Array<{
    city?: string;
    state?: string;
    country?: string;
    lat?: number;
    lon?: number;
    count: number;
    day: number;
  }>,
): ChapterPhoto[] {
  const out: ChapterPhoto[] = [];
  let n = 0;
  for (const s of stops) {
    const { count, day, ...rest } = s;
    for (let i = 0; i < count; i++) {
      out.push({
        id: `p${n++}`,
        takenAt: new Date(Date.UTC(2026, 4, 12 + day, 9, i * 20)).toISOString(),
        ...rest,
      });
    }
  }
  return out;
}

describe('geo helpers', () => {
  it('measures distances and clusters nearby points', () => {
    expect(Math.round(haversineKm(LISBON.lat, LISBON.lon, PORTO.lat, PORTO.lon))).toBeGreaterThan(250);
    expect(haversineKm(LISBON.lat, LISBON.lon, LISBON.lat, LISBON.lon)).toBe(0);
    const pts = [LISBON, { lat: 38.73, lon: -9.15 }, PORTO, SINTRA];
    const clusters = clusterByDistance(pts, (p) => [p.lat, p.lon], 30);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]!.items).toHaveLength(3);
  });

  it('formats ranges in UTC', () => {
    expect(formatIsoRange('2026-05-12T10:00:00Z', '2026-05-21T10:00:00Z')).toBe('May 12 – 21, 2026');
    expect(formatIsoRange('2026-05-12T10:00:00Z', '2026-05-12T23:00:00Z')).toBe('May 12, 2026');
    expect(formatIsoRange('2026-05-30T10:00:00Z', '2026-06-02T10:00:00Z')).toBe('May 30 – June 2, 2026');
    expect(formatIsoRange(undefined, undefined)).toBe('');
    expect(formatIsoRange('2026-05-12T10:00:00Z', undefined)).toBe('May 12, 2026');
  });

  it('caps chapters by page target and reserves opener pages in the photo target', () => {
    expect(maxChaptersFor(48)).toBe(6);
    expect(maxChaptersFor(24)).toBe(3);
    expect(maxChaptersFor(200)).toBe(12);
    expect(targetPhotosFor(48)).toBe(129);
    // Three chapters: six opener pages fewer body pages, plus three hero photos.
    expect(targetPhotosFor(48, 3)).toBe(Math.round(40 * 2.8) + 3);
    expect(targetPhotosForRules({ targetPages: 48, targetPhotos: 25 }, 3)).toBe(25);
    expect(targetPhotosForRules({ targetPages: 48 }, 3)).toBe(targetPhotosFor(48, 3));
  });
});

describe('placeKeys', () => {
  it('uses city, then region, then a geo cluster named after the nearest city, then country', () => {
    const photos: ChapterPhoto[] = [
      { id: 'a', city: 'Lisbon', ...LISBON },
      { id: 'b', state: 'Lisboa' },
      { id: 'c', lat: 38.75, lon: -9.2 },
      { id: 'd', lat: 45.5, lon: 10.2, country: 'Italy' },
      { id: 'e', lat: -33.9, lon: 151.2 },
      { id: 'f', country: 'Spain' },
      { id: 'g' },
    ];
    const keys = placeKeys(photos);
    expect(keys.get('a')).toBe('Lisbon');
    expect(keys.get('b')).toBe('Lisboa');
    expect(keys.get('c')).toBe('Lisbon');
    expect(keys.get('d')).toBe('Somewhere in Italy');
    expect(keys.get('e')).toBe('-33.90°, 151.20°');
    expect(keys.get('f')).toBe('Spain');
    expect(keys.has('g')).toBe(false);
  });
});

describe('planChapters', () => {
  it('makes one chapter per place run with date-range subtitles', () => {
    const photos = trip([
      { city: 'Lisbon', country: 'Portugal', count: 30, day: 0 },
      { city: 'Lisbon', country: 'Portugal', count: 20, day: 1 },
      { city: 'Sintra', country: 'Portugal', count: 25, day: 2 },
      { city: 'Porto', country: 'Portugal', count: 40, day: 3 },
      { city: 'Porto', country: 'Portugal', count: 10, day: 4 },
    ]);
    const plan = planChapters(photos, { mode: 'auto', targetPages: 48 });
    expect(plan.map((c) => c.title)).toEqual(['Lisbon', 'Sintra', 'Porto']);
    expect(plan[0]!.subtitle).toBe('May 12 – 13, 2026');
    expect(plan[1]!.subtitle).toBe('May 14, 2026');
    expect(plan[2]).toMatchObject({ id: 'ch3', place: 'Porto', country: 'Portugal' });
    expect(plan.flatMap((c) => c.photoIds)).toHaveLength(photos.length);
    expect(chapterIndex(plan).get('p60')?.title).toBe('Sintra');
    // Chronology inside chapters and across them.
    const order = plan.flatMap((c) => c.photoIds).map((id) => Number(id.slice(1)));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('merges a short detour into the surrounding place and notes the country when several appear', () => {
    const photos = trip([
      { city: 'Lisbon', country: 'Portugal', count: 40, day: 0 },
      { city: 'Cascais', country: 'Portugal', count: 2, day: 0 },
      { city: 'Lisbon', country: 'Portugal', count: 30, day: 1 },
      { city: 'Seville', country: 'Spain', count: 30, day: 2 },
    ]);
    const plan = planChapters(photos, { mode: 'places', targetPages: 48 });
    expect(plan.map((c) => c.title)).toEqual(['Lisbon', 'Seville']);
    expect(plan[0]!.photoIds).toHaveLength(72);
    expect(plan[1]!.subtitle).toBe('May 14, 2026 · Spain');
  });

  it('caps the number of chapters for small books by merging the smallest runs', () => {
    const photos = trip(
      ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((city, i) => ({ city, count: 10 + i, day: i })),
    );
    const plan = planChapters(photos, { mode: 'places', targetPages: 24 });
    expect(plan.length).toBeLessThanOrEqual(3);
    expect(plan.flatMap((c) => c.photoIds)).toHaveLength(photos.length);
  });

  it('returns no chapters for a single place, a tiny book or mode none', () => {
    const one = trip([
      { city: 'Lisbon', count: 50, day: 0 },
      { city: 'Lisbon', count: 50, day: 3 },
    ]);
    expect(planChapters(one, { mode: 'auto', targetPages: 48 })).toEqual([]);
    expect(
      planChapters(
        trip([
          { city: 'A', count: 2, day: 0 },
          { city: 'B', count: 2, day: 1 },
        ]),
        { mode: 'auto', targetPages: 48 },
      ),
    ).toEqual([]);
    const two = trip([
      { city: 'A', count: 20, day: 0 },
      { city: 'B', count: 20, day: 1 },
    ]);
    expect(planChapters(two, { mode: 'none', targetPages: 48 })).toEqual([]);
    expect(planChapters(two, { mode: 'auto', targetPages: 48 })).toHaveLength(2);
  });

  it('splits by day on request, numbering days from the first', () => {
    const photos = trip([
      { city: 'Lisbon', count: 20, day: 0 },
      { city: 'Lisbon', count: 20, day: 1 },
      { city: 'Lisbon', count: 2, day: 2 },
      { city: 'Sintra', count: 20, day: 4 },
    ]);
    const plan = planChapters(photos, { mode: 'days', targetPages: 48 });
    expect(plan.map((c) => c.title)).toEqual(['Day 1', 'Days 2–3', 'Day 5']);
    expect(plan[2]!.subtitle).toBe('May 16, 2026 · Sintra');
  });

  it('groups day chapters by week, 30-day months, calendar month or a custom period', () => {
    const weekly = trip([
      { city: 'Lisbon', count: 20, day: 0 },
      { city: 'Lisbon', count: 20, day: 8 },
      { city: 'Lisbon', count: 20, day: 16 },
    ]);
    expect(planChapters(weekly, { mode: 'days', targetPages: 48, dayGrouping: 'week' }).map((c) => c.title)).toEqual([
      'Week 1',
      'Week 2',
      'Week 3',
    ]);

    const thirty = trip([
      { city: 'Lisbon', count: 20, day: 0 },
      { city: 'Lisbon', count: 10, day: 20 },
      { city: 'Lisbon', count: 20, day: 35 },
      { city: 'Lisbon', count: 20, day: 70 },
    ]);
    expect(planChapters(thirty, { mode: 'days', targetPages: 48, dayGrouping: 'days30' }).map((c) => c.title)).toEqual([
      'Month 1',
      'Month 2',
      'Month 3',
    ]);

    const monthly = trip([
      { city: 'Lisbon', count: 20, day: 0 }, // May 12, 2026
      { city: 'Lisbon', count: 20, day: 25 }, // June 6, 2026
      { city: 'Lisbon', count: 20, day: 55 }, // July 6, 2026
    ]);
    const monthPlan = planChapters(monthly, { mode: 'days', targetPages: 48, dayGrouping: 'month' });
    expect(monthPlan.map((c) => c.title)).toEqual(['May 2026', 'June 2026', 'July 2026']);
    expect(monthPlan.flatMap((c) => c.photoIds)).toHaveLength(60);

    const custom = trip([
      { city: 'Lisbon', count: 20, day: 0 },
      { city: 'Lisbon', count: 20, day: 15 },
    ]);
    expect(
      planChapters(custom, { mode: 'days', targetPages: 48, dayGrouping: 'custom', dayGroupingDays: 14 }).map((c) => c.title),
    ).toEqual(['Days 1–14', 'Days 15–28']);
  });

  it('plans kid chapters monthly from the birthday under 1, quarterly 1–6, then usual clustering', () => {
    const on = (id: string, ymd: string, city = 'Montreal'): ChapterPhoto => ({
      id,
      takenAt: `${ymd}T10:00:00.000Z`,
      city,
    });
    const photos = [
      on('b0', '2025-12-03'),
      on('b1', '2025-12-20'),
      on('m1', '2026-01-03'),
      on('m1b', '2026-01-25'),
      on('m2', '2026-02-03'),
      on('m5', '2026-05-03'),
      on('q12', '2026-12-03'),
      on('q15', '2027-03-03'),
    ];
    const plan = planChapters(photos, { mode: 'kid', targetPages: 48, kidBirthday: '2025-12-03' });
    expect(plan.map((c) => c.title)).toEqual([
      'Newborn',
      '1 month',
      '2 months',
      '5 months',
      'Months 12–15',
      'Months 15–18',
    ]);
    expect(plan[0]!.anchor).toBe('2025-12-03');
    expect(plan[1]!.anchor).toBe('2026-01-03');
    expect(plan[2]!.anchor).toBe('2026-02-03');
    expect(plan[5]!.anchor).toBe('2027-03-03');
    // Jan 3 is the 1-month birthday, so it opens the "1 month" chapter.
    expect(plan[1]!.photoIds).toEqual(['m1', 'm1b']);
    expect(plan.flatMap((c) => c.photoIds)).toHaveLength(photos.length);
  });

  it('clamps month-end kid birthdays and groups 6+ photos by place as usual', () => {
    const on = (id: string, ymd: string, city = 'Montreal'): ChapterPhoto => ({
      id,
      takenAt: `${ymd}T10:00:00.000Z`,
      city,
    });
    const monthEnd = planChapters(
      [on('a', '2025-01-31'), on('b', '2025-02-28'), on('c', '2025-03-31')],
      { mode: 'kid', targetPages: 48, kidBirthday: '2025-01-31' },
    );
    expect(monthEnd.map((c) => c.title)).toEqual(['Newborn', '1 month', '2 months']);
    expect(monthEnd[1]!.anchor).toBe('2025-02-28');
    expect(monthEnd[2]!.anchor).toBe('2025-03-31');

    const older: ChapterPhoto[] = [
      ...Array.from({ length: 4 }, (_, i) => on(`l${i}`, `2031-12-0${i + 3}`, 'Lisbon')),
      ...Array.from({ length: 4 }, (_, i) => on(`p${i}`, `2031-12-1${i}`, 'Porto')),
    ];
    const withOlder = planChapters([on('baby', '2025-12-03'), ...older], {
      mode: 'kid',
      targetPages: 48,
      kidBirthday: '2025-12-03',
    });
    expect(withOlder.map((c) => c.title)).toEqual(['Newborn', 'Lisbon', 'Porto']);
    expect(withOlder.flatMap((c) => c.photoIds)).toHaveLength(9);
    expect(withOlder[0]!.anchor).toBe('2025-12-03');
    expect(withOlder[1]!.anchor).toBeUndefined();
  });

  it('returns no kid chapters without a birthday', () => {
    const photos = trip([{ city: 'Montreal', count: 10, day: 0 }]);
    expect(planChapters(photos, { mode: 'kid', targetPages: 48 })).toEqual([]);
  });

  it('carries photos without a place along with the current run and lets geo clusters name themselves', () => {
    const photos = trip([
      { city: 'Lisbon', ...LISBON, count: 20, day: 0 },
      { count: 3, day: 0 },
      { lat: 41.16, lon: -8.6, count: 20, day: 1 },
      { city: 'Porto', ...PORTO, count: 5, day: 2 },
    ]);
    const plan = planChapters(photos, { mode: 'auto', targetPages: 48 });
    expect(plan.map((c) => [c.title, c.photoIds.length])).toEqual([
      ['Lisbon', 23],
      ['Porto', 25],
    ]);
  });
});
