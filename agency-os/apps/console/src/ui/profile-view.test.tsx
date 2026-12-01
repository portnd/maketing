// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProfileVersion } from '../server/api/client';
import { ProfileView } from './profile-view';

afterEach(cleanup);

const PROFILE: ProfileVersion['profile'] = {
  identity: { name: 'Sound Bath', tagline: 'ฟังเสียง ฟังใจ', positioning: 'ผ่อนคลายด้วยเสียง' },
  voice: {
    traits: ['อบอุ่น'],
    formality: 'friendly',
    preferredTerms: ['ผ่อนคลาย'],
    avoidTerms: [],
    languages: ['th'],
  },
  offers: [
    {
      name: 'คอร์สองค์กร',
      audience: 'b2b',
      description: 'สำหรับทีม',
      price: { amountMinor: 1_500_000, currency: 'THB', unit: 'ครั้ง' },
    },
    { name: 'เซสชันที่บ้าน', audience: 'b2c', description: 'ส่วนตัว' },
  ],
  audiences: [{ name: 'HR', description: 'ดูแลพนักงาน' }],
  serviceAreas: ['กรุงเทพฯ'],
  guardrails: { prohibitedClaims: ['รักษาโรคได้'], requiredDisclaimers: [] },
};

describe('ProfileView', () => {
  it('shows every section of the profile for review', () => {
    render(<ProfileView profile={PROFILE} />);
    expect(screen.getByText('Sound Bath')).toBeTruthy();
    expect(screen.getByText('ฟังเสียง ฟังใจ')).toBeTruthy();
    expect(screen.getByText('อบอุ่น เป็นมิตร')).toBeTruthy();
    expect(screen.getByText('คอร์สองค์กร')).toBeTruthy();
    expect(screen.getByText('องค์กร (B2B) · 15,000.00 THB / ครั้ง')).toBeTruthy();
    expect(screen.getByText('บุคคล (B2C)')).toBeTruthy();
    expect(screen.getByText('HR')).toBeTruthy();
    expect(screen.getByText('กรุงเทพฯ')).toBeTruthy();
    expect(screen.getByText('รักษาโรคได้')).toBeTruthy();
  });

  it('shows dashes for empty optional parts', () => {
    render(
      <ProfileView
        profile={{
          ...PROFILE,
          identity: { name: 'X', positioning: 'Y' },
          offers: [],
          audiences: [],
        }}
      />,
    );
    expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(5);
  });

  it('renders model output as text, never as HTML', () => {
    render(
      <ProfileView
        profile={{
          ...PROFILE,
          identity: { name: '<img src=x onerror=alert(1)>', positioning: 'p' },
        }}
      />,
    );
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});
