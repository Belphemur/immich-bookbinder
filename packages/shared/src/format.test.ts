import { describe, expect, it } from 'vitest';
import { FORMAT_PRESETS, LuluProduct, luluBindingAvailable, luluFoilStamp, luluFoilStampIssue, luluPodPackageId } from './format.js';

describe('Lulu formats and products', () => {
  it('includes every Lulu Print API trim size', () => {
    const trims = Object.values(FORMAT_PRESETS)
      .filter((f) => f.vendor === 'lulu')
      .map((f) => f.luluTrim)
      .sort();
    expect(trims).toEqual([
      '0425X0687',
      '0500X0800',
      '0550X0850',
      '0583X0827',
      '0600X0900',
      '0614X0921',
      '0663X1025',
      '0700X1000',
      '0744X0968',
      '0750X0750',
      '0827X1169',
      '0850X0850',
      '0850X1100',
      '0900X0700',
      '1100X0850',
      '1169X0827',
    ]);
  });

  it('builds casewrap and linen-wrap pod_package_ids with linen and foil colours', () => {
    const square = FORMAT_PRESETS['lulu-square-8.5']!;
    expect(luluPodPackageId(square, LuluProduct.parse({}))).toBe('0850X0850.FC.PRE.CW.080CW444.MXX');
    const letter = FORMAT_PRESETS['lulu-letter-portrait']!;
    const linen = LuluProduct.parse({ binding: 'LW', linenColor: 'N', foilColor: 'G', finish: 'M' });
    expect(luluPodPackageId(letter, linen)).toBe('0850X1100.FC.PRE.LW.080CW444.MNG');
    expect(luluPodPackageId(square, LuluProduct.parse({ binding: 'PB', quality: 'STD', finish: 'G' }))).toBe(
      '0850X0850.FC.STD.PB.080CW444.GXX',
    );
  });

  it('restricts linen wrap to its trims and validates optional foil text', () => {
    expect(luluBindingAvailable(FORMAT_PRESETS['lulu-letter-portrait']!, 'LW')).toBe(true);
    expect(luluBindingAvailable(FORMAT_PRESETS['lulu-us-trade-6x9']!, 'LW')).toBe(true);
    expect(luluBindingAvailable(FORMAT_PRESETS['lulu-square-8.5']!, 'LW')).toBe(false);
    expect(luluBindingAvailable(FORMAT_PRESETS['lulu-letter-portrait']!, 'CW')).toBe(true);
    const linen = LuluProduct.parse({ binding: 'LW', foilTitle: 'My Book', foilAuthor: 'Author' });
    expect(luluFoilStamp(linen)).toEqual({ foilStampTitle: 'My Book', foilStampAuthor: 'Author' });
    expect(luluFoilStamp(LuluProduct.parse({ binding: 'CW', foilTitle: 'Ignored' }))).toEqual({});
    expect(luluFoilStampIssue(LuluProduct.parse({ binding: 'LW', foilTitle: 'a'.repeat(42), foilAuthor: 'b' }))).toBeTruthy();
    expect(luluFoilStampIssue(LuluProduct.parse({ binding: 'LW', foilTitle: 'Valid', foilAuthor: 'Author' }))).toBeUndefined();
  });
});
