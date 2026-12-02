import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bahtToSatang, parseIcpForm, parseStageForm } from './pipeline-inputs';

describe('bahtToSatang', () => {
  it.each([
    ['45000', 4_500_000],
    ['45,000.5', 4_500_050],
    [' 1,234,567.89 ', 123_456_789],
    ['0.01', 1],
    ['0', 0],
  ])('reads %j as %i satang', (input, satang) => {
    expect(bahtToSatang(input)).toBe(satang);
  });

  it.each(['', '-1', '1.234', 'abc', '1e5', '12345678901'])('refuses %j', (input) => {
    expect(bahtToSatang(input)).toBeUndefined();
  });

  it('property: any whole satang amount written in baht reads back exactly', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 999_999_999_999 }), (satang) => {
        const written = `${String(Math.floor(satang / 100))}.${String(satang % 100).padStart(2, '0')}`;
        expect(bahtToSatang(written)).toBe(satang);
      }),
    );
  });
});

describe('form parsers', () => {
  it('drops a lost reason when the deal is not lost', () => {
    const form = new FormData();
    form.set('stage', 'negotiating');
    form.set('lostReason', 'timing');
    expect(parseStageForm(form)).toMatchObject({
      success: true,
      data: { stage: 'negotiating', lostReason: undefined, lostNote: undefined },
    });
  });

  it('refuses more than 20 ICP labels and unknown size bands', () => {
    const form = new FormData();
    form.set('industries', Array.from({ length: 21 }, (_, i) => `i${String(i)}`).join('\n'));
    form.append('sizeBands', 'huge');
    for (const stage of ['lead', 'contacted', 'proposal_sent', 'negotiating']) {
      form.set(`probability_${stage}`, '10');
    }
    const parsed = parseIcpForm(form);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path[0])).toEqual(['industries', 'sizeBands']);
  });
});
