import { z } from 'zod';
import { CEWE_BLEED_MM, CEWE_FAMILIES, CEWE_MIN_PAGES, CEWE_PAGE_STEP, CEWE_PRODUCTS, CEWE_SAFETY_MM, type CeweProduct } from './cewe-data.js';

/** Physical book format. All distances in inches; the renderer converts to px/pt. */
export const BookFormat = z.object({
  id: z.string(),
  name: z.string(),
  trimWidthIn: z.number().positive(),
  trimHeightIn: z.number().positive(),
  bleedIn: z.number().nonnegative().default(0.125),
  safetyIn: z.number().nonnegative().default(0.5),
  gutterSafetyIn: z.number().nonnegative().default(0.375),
  /**
   * Bleed on the spine edge too. Lulu wants every page at trim + bleed on all four sides; CEWE wants
   * single pages with bleed only on the outer, top and bottom edges (none at the spine).
   */
  bleedInside: z.boolean().default(true),
  minPages: z.number().int().positive().default(24),
  maxPages: z.number().int().positive().default(800),
  /** Page counts run minPages, minPages + pageMultiple, … (CEWE: 26, 30, 34, …). */
  pageMultiple: z.number().int().positive().default(2),
  vendor: z.enum(['lulu', 'cewe', 'generic']).default('generic'),
  /** Lulu trim code, e.g. 0850X0850. Only for vendor = lulu. */
  luluTrim: z.string().optional(),
  /** CEWE article id (ALB…), see cewe-data.ts. Only for vendor = cewe. */
  ceweProductId: z.string().optional(),
  /**
   * PDF the print shop accepts. 1.7 is what Chromium and pdf-lib write; 1.3 (CEWE) has no
   * transparency and no object streams, so the renderer flattens pages that use transparency.
   */
  pdfVersion: z.enum(['1.7', '1.3']).default('1.7'),
});
export type BookFormat = z.infer<typeof BookFormat>;

/** Lulu casewrap rules verified 2026-09-11: 24–800 pages, 0.125 in bleed, 0.5 in safety. */
export const FORMAT_PRESETS: Record<string, BookFormat> = {
  // All 16 Lulu Print API trim sizes (Lulu Print API SKU guide, updated 2026-03). The last six are
  // the older square/letter/landscape presets, kept under their original ids for existing books.
  'lulu-pocketbook-4.25x6.875': BookFormat.parse({
    id: 'lulu-pocketbook-4.25x6.875',
    name: 'Pocketbook 4.25 × 6.875 in (Lulu)',
    trimWidthIn: 4.25,
    trimHeightIn: 6.875,
    vendor: 'lulu',
    luluTrim: '0425X0687',
  }),
  'lulu-novella-5x8': BookFormat.parse({
    id: 'lulu-novella-5x8',
    name: 'Novella 5 × 8 in (Lulu)',
    trimWidthIn: 5,
    trimHeightIn: 8,
    vendor: 'lulu',
    luluTrim: '0500X0800',
  }),
  'lulu-digest-5.5x8.5': BookFormat.parse({
    id: 'lulu-digest-5.5x8.5',
    name: 'Digest 5.5 × 8.5 in (Lulu)',
    trimWidthIn: 5.5,
    trimHeightIn: 8.5,
    vendor: 'lulu',
    luluTrim: '0550X0850',
  }),
  'lulu-a5-5.83x8.27': BookFormat.parse({
    id: 'lulu-a5-5.83x8.27',
    name: 'A5 5.83 × 8.27 in (Lulu)',
    trimWidthIn: 5.83,
    trimHeightIn: 8.27,
    vendor: 'lulu',
    luluTrim: '0583X0827',
  }),
  'lulu-us-trade-6x9': BookFormat.parse({
    id: 'lulu-us-trade-6x9',
    name: 'US Trade 6 × 9 in (Lulu)',
    trimWidthIn: 6,
    trimHeightIn: 9,
    vendor: 'lulu',
    luluTrim: '0600X0900',
  }),
  'lulu-royal-6.14x9.21': BookFormat.parse({
    id: 'lulu-royal-6.14x9.21',
    name: 'Royal 6.14 × 9.21 in (Lulu)',
    trimWidthIn: 6.14,
    trimHeightIn: 9.21,
    vendor: 'lulu',
    luluTrim: '0614X0921',
  }),
  'lulu-comic-6.63x10.25': BookFormat.parse({
    id: 'lulu-comic-6.63x10.25',
    name: 'Comic 6.63 × 10.25 in (Lulu)',
    trimWidthIn: 6.63,
    trimHeightIn: 10.25,
    vendor: 'lulu',
    luluTrim: '0663X1025',
  }),
  'lulu-executive-7x10': BookFormat.parse({
    id: 'lulu-executive-7x10',
    name: 'Executive 7 × 10 in (Lulu)',
    trimWidthIn: 7,
    trimHeightIn: 10,
    vendor: 'lulu',
    luluTrim: '0700X1000',
  }),
  'lulu-crown-quarto-7.44x9.68': BookFormat.parse({
    id: 'lulu-crown-quarto-7.44x9.68',
    name: 'Crown Quarto 7.44 × 9.68 in (Lulu)',
    trimWidthIn: 7.44,
    trimHeightIn: 9.68,
    vendor: 'lulu',
    luluTrim: '0744X0968',
  }),
  'lulu-a4-landscape-11.69x8.27': BookFormat.parse({
    id: 'lulu-a4-landscape-11.69x8.27',
    name: 'A4 landscape 11.69 × 8.27 in (Lulu)',
    trimWidthIn: 11.69,
    trimHeightIn: 8.27,
    vendor: 'lulu',
    luluTrim: '1169X0827',
  }),
  'lulu-square-8.5': BookFormat.parse({
    id: 'lulu-square-8.5',
    name: 'Square 8.5 × 8.5 in (Lulu)',
    trimWidthIn: 8.5,
    trimHeightIn: 8.5,
    vendor: 'lulu',
    luluTrim: '0850X0850',
  }),
  'lulu-small-square-7.5': BookFormat.parse({
    id: 'lulu-small-square-7.5',
    name: 'Small square 7.5 × 7.5 in (Lulu)',
    trimWidthIn: 7.5,
    trimHeightIn: 7.5,
    vendor: 'lulu',
    luluTrim: '0750X0750',
  }),
  'lulu-letter-portrait': BookFormat.parse({
    id: 'lulu-letter-portrait',
    name: 'US Letter 8.5 × 11 in (Lulu)',
    trimWidthIn: 8.5,
    trimHeightIn: 11,
    vendor: 'lulu',
    luluTrim: '0850X1100',
  }),
  'lulu-letter-landscape': BookFormat.parse({
    id: 'lulu-letter-landscape',
    name: 'US Letter landscape 11 × 8.5 in (Lulu)',
    trimWidthIn: 11,
    trimHeightIn: 8.5,
    vendor: 'lulu',
    luluTrim: '1100X0850',
  }),
  'lulu-landscape-9x7': BookFormat.parse({
    id: 'lulu-landscape-9x7',
    name: 'Landscape 9 × 7 in (Lulu)',
    trimWidthIn: 9,
    trimHeightIn: 7,
    vendor: 'lulu',
    luluTrim: '0900X0700',
  }),
  'lulu-a4-portrait': BookFormat.parse({
    id: 'lulu-a4-portrait',
    name: 'A4 portrait (Lulu)',
    trimWidthIn: 8.27,
    trimHeightIn: 11.69,
    vendor: 'lulu',
    luluTrim: '0827X1169',
  }),
  'home-letter': BookFormat.parse({
    id: 'home-letter',
    name: 'Home print, US Letter',
    trimWidthIn: 8.5,
    trimHeightIn: 11,
    bleedIn: 0,
    safetyIn: 0.4,
    gutterSafetyIn: 0,
    minPages: 2,
    pageMultiple: 1,
  }),
  'home-a4': BookFormat.parse({
    id: 'home-a4',
    name: 'Home print, A4',
    trimWidthIn: 8.27,
    trimHeightIn: 11.69,
    bleedIn: 0,
    safetyIn: 0.4,
    gutterSafetyIn: 0,
    minPages: 2,
    pageMultiple: 1,
  }),
};

const MM_PER_IN = 25.4;
export const mmToIn = (mm: number): number => mm / MM_PER_IN;

export function ceweProduct(format: Pick<BookFormat, 'vendor' | 'ceweProductId'>): CeweProduct | undefined {
  return format.vendor === 'cewe' ? CEWE_PRODUCTS.find((p) => p.id === format.ceweProductId) : undefined;
}

/** One format per CEWE product (size × binding × paper), metric, from the CEWE generator's data. */
function ceweFormat(p: CeweProduct): BookFormat {
  const family = CEWE_FAMILIES[p.family];
  const [w, h] = family.trimMm;
  return BookFormat.parse({
    id: `cewe-${p.id.toLowerCase()}`,
    name: `CEWE ${family.name} ${p.binding === 'hardcover' ? 'Hardcover' : 'Softcover'}, ${p.paper}`,
    trimWidthIn: mmToIn(w),
    trimHeightIn: mmToIn(h),
    bleedIn: mmToIn(CEWE_BLEED_MM),
    safetyIn: mmToIn(CEWE_SAFETY_MM),
    bleedInside: false,
    minPages: CEWE_MIN_PAGES,
    maxPages: p.maxPages,
    pageMultiple: CEWE_PAGE_STEP,
    vendor: 'cewe',
    ceweProductId: p.id,
    pdfVersion: '1.3',
  });
}

for (const p of CEWE_PRODUCTS) {
  const f = ceweFormat(p);
  FORMAT_PRESETS[f.id] = f;
}

/** "Groß (20,5 × 27 cm)" style group label for format pickers. */
export function formatGroup(format: BookFormat): string {
  if (format.vendor === 'lulu') return 'Lulu';
  const product = ceweProduct(format);
  if (product) {
    const [w, h] = CEWE_FAMILIES[product.family].trimMm;
    const cm = (mm: number): string => String(mm / 10).replace('.', ',');
    return `CEWE ${CEWE_FAMILIES[product.family].name} (${cm(w)} × ${cm(h)} cm)`;
  }
  return 'Home print';
}

/** A length for messages, in the format's own units: millimetres for CEWE, inches otherwise. */
export function formatLength(format: Pick<BookFormat, 'vendor'>, inches: number): string {
  if (format.vendor === 'cewe') return `${Math.round(inches * MM_PER_IN * 10) / 10} mm`;
  return `${Math.round(inches * 1000) / 1000} in`;
}

/** Formats that print with a cover (and so get cover renders, cover preflight and a spine). */
export function hasCover(format: Pick<BookFormat, 'vendor'>): boolean {
  return format.vendor !== 'generic';
}

/** CEWE Quadratisch Hardcover on standard digital print: the closest to the old 8.5 in square default. */
export const DEFAULT_FORMAT_ID = 'cewe-alb17';

/** Lulu binding / paper / finish choices that form the dotted pod_package_id. */
export const LuluBinding = z.enum(['CW', 'LW', 'PB', 'CO', 'SS']);
export type LuluBinding = z.infer<typeof LuluBinding>;
export const LuluPaper = z.enum(['080CW444', '060UW444', '060UC444']);
export type LuluPaper = z.infer<typeof LuluPaper>;
export const LuluFinish = z.enum(['G', 'M']);
export type LuluFinish = z.infer<typeof LuluFinish>;

/**
 * Linen Wrap hardcover colors (Lulu Print API "Linen Wrap Foil": linen then foil letter in the
 * finish segment of the pod_package_id). Navy, Gray, Red, Black, Tan, Forest.
 */
export const LuluLinenColor = z.enum(['N', 'G', 'R', 'B', 'T', 'F']);
export type LuluLinenColor = z.infer<typeof LuluLinenColor>;
/** Foil stamp colors for Linen Wrap: Gold, Black, White. */
export const LuluFoilColor = z.enum(['G', 'B', 'W']);
export type LuluFoilColor = z.infer<typeof LuluFoilColor>;

export const LuluProduct = z.object({
  binding: LuluBinding.default('CW'),
  paper: LuluPaper.default('080CW444'),
  finish: LuluFinish.default('M'),
  /** PRE = premium color; STD = standard. Photo books want PRE. */
  quality: z.enum(['PRE', 'STD']).default('PRE'),
  /** Linen Wrap hardcover: cloth colour (used only when binding = 'LW'). */
  linenColor: LuluLinenColor.default('N'),
  /** Linen Wrap hardcover: spine foil colour (used only when binding = 'LW'). */
  foilColor: LuluFoilColor.default('G'),
  /** Linen Wrap hardcover: optional spine foil title; title + author must be <= 42 chars. */
  foilTitle: z.string().max(42).optional(),
  /** Linen Wrap hardcover: optional spine foil author; title + author must be <= 42 chars. */
  foilAuthor: z.string().max(42).optional(),
});
export type LuluProduct = z.infer<typeof LuluProduct>;

/** Trims where Lulu offers the Linen Wrap hardcover with dust jacket (Lulu Print API products). */
export const LULU_LINEN_TRIMS: ReadonlySet<string> = new Set([
  '0550X0850', // Digest 5.5 x 8.5
  '0583X0827', // A5 5.83 x 8.27
  '0600X0900', // US Trade 6 x 9
  '0614X0921', // Royal 6.14 x 9.21
  '0827X1169', // A4 8.27 x 11.69
  '0850X1100', // US Letter 8.5 x 11
]);

/** Whether Lulu offers this binding for the format's trim size. */
export function luluBindingAvailable(format: BookFormat, binding: LuluBinding): boolean {
  if (!format.luluTrim) return false;
  if (binding === 'LW') return LULU_LINEN_TRIMS.has(format.luluTrim);
  return true;
}

/** Problem with the optional Linen Wrap spine foil text, or undefined when valid. */
export function luluFoilStampIssue(product: Pick<LuluProduct, 'binding' | 'foilTitle' | 'foilAuthor'>): string | undefined {
  if (product.binding !== 'LW') return undefined;
  const total = (product.foilTitle?.trim().length ?? 0) + (product.foilAuthor?.trim().length ?? 0);
  return total > 42 ? 'Foil stamp title and author together must be 42 characters or fewer.' : undefined;
}

/** Foil stamp text actually sent to Lulu for a Linen Wrap line item (blank fields omit stamping). */
export function luluFoilStamp(product: Pick<LuluProduct, 'binding' | 'foilTitle' | 'foilAuthor'>): {
  foilStampTitle?: string;
  foilStampAuthor?: string;
} {
  if (product.binding !== 'LW') return {};
  const title = product.foilTitle?.trim();
  const author = product.foilAuthor?.trim();
  return { ...(title ? { foilStampTitle: title } : {}), ...(author ? { foilStampAuthor: author } : {}) };
}

/** Builds the dotted pod_package_id, e.g. 0850X0850.FC.PRE.CW.080CW444.MXX or ...LW.080CW444.MNG. */
export function luluPodPackageId(format: BookFormat, product: LuluProduct): string {
  if (!format.luluTrim) throw new Error(`Format ${format.id} has no Lulu trim code`);
  const finish = product.binding === 'LW' ? `${product.finish}${product.linenColor}${product.foilColor}` : `${product.finish}XX`;
  return `${format.luluTrim}.FC.${product.quality}.${product.binding}.${product.paper}.${finish}`;
}

export const PX_PER_IN = 96;
export const PT_PER_IN = 72;
export const inToPx = (v: number): number => Math.round(v * PX_PER_IN);
export const inToPt = (v: number): number => v * PT_PER_IN;
