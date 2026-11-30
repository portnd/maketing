import type { BrandProfile } from '../src/domain/brand-profile.js';

/** A complete, valid profile for a sound healing brand (shared by unit and integration tests). */
export const validProfile: BrandProfile = {
  identity: {
    name: 'Sound Studio',
    tagline: 'เสียงที่พาใจกลับบ้าน',
    positioning: 'Sound healing sessions for teams and homes in Bangkok.',
  },
  voice: {
    traits: ['อบอุ่น', 'สงบ', 'จริงใจ'],
    formality: 'friendly',
    preferredTerms: ['ผ่อนคลาย', 'ประสบการณ์'],
    avoidTerms: ['รักษา', 'หายขาด'],
    languages: ['th', 'en'],
  },
  offers: [
    {
      name: 'Corporate sound bath',
      audience: 'b2b',
      description: 'A 60-minute group session for teams.',
      price: { amountMinor: 1_500_000, currency: 'THB', unit: 'session' },
    },
    { name: 'Home session', audience: 'b2c', description: 'A private session at home.' },
  ],
  audiences: [{ name: 'HR leads', description: 'Plan wellbeing programmes.' }],
  serviceAreas: ['กรุงเทพมหานคร'],
  guardrails: {
    prohibitedClaims: ['รักษาโรคนอนไม่หลับ', 'ทดแทนการรักษาทางการแพทย์'],
    requiredDisclaimers: ['ไม่ใช่การรักษาทางการแพทย์'],
  },
};
