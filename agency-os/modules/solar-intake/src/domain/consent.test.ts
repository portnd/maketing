import { describe, expect, it } from 'vitest';
import { CONSENT_VERSION, INTAKE_CONSENT_TH, PEA_LOOKUP_CONSENT_TH } from './consent.js';

describe('consent notices', () => {
  it('are dated and name what is collected, why, how long and how to opt out', () => {
    expect(CONSENT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    const text = INTAKE_CONSENT_TH.join(' ');
    for (const words of ['ตำแหน่งบ้าน', 'การใช้ไฟฟ้า', '12 เดือน', 'ลบข้อมูล'])
      expect(text).toContain(words);
    expect(PEA_LOOKUP_CONSENT_TH).toContain('กฟภ.');
  });
});
