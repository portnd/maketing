// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { profileGate, profileGateHref, ProfileWaiting } from './profile-gate';

const PROFILES = '/t/t1/brands/b1/profiles';

describe('profileGate', () => {
  it('is open once any version is approved, even with a newer draft', () => {
    expect(
      profileGate([
        { version: 2, status: 'draft' },
        { version: 1, status: 'approved' },
      ]),
    ).toEqual({ state: 'approved' });
  });

  it('points at the newest draft when nothing is approved', () => {
    expect(
      profileGate([
        { version: 1, status: 'draft' },
        { version: 3, status: 'draft' },
        { version: 2, status: 'superseded' },
      ]),
    ).toEqual({ state: 'draft', version: 3 });
  });

  it('says there is none without a draft or an approved version', () => {
    expect(profileGate([])).toEqual({ state: 'none' });
    expect(profileGate([{ version: 1, status: 'superseded' }])).toEqual({ state: 'none' });
  });
});

describe('profileGateHref', () => {
  it('opens the draft itself, or the list when there is none', () => {
    expect(profileGateHref(PROFILES, { state: 'draft', version: 3 })).toBe(`${PROFILES}/3`);
    expect(profileGateHref(PROFILES, { state: 'none' })).toBe(PROFILES);
  });
});

describe('ProfileWaiting', () => {
  afterEach(cleanup);

  it('shows nothing once a profile is approved', () => {
    const { container } = render(
      <ProfileWaiting gate={{ state: 'approved' }} profiles={PROFILES} mayApprove />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('sends an approver straight to the draft with a pressable link', () => {
    render(<ProfileWaiting gate={{ state: 'draft', version: 1 }} profiles={PROFILES} mayApprove />);
    expect(screen.getByText('โปรไฟล์แบรนด์ยังไม่ได้อนุมัติ')).toBeTruthy();
    expect(screen.getByText(/งานที่ผลิตเสร็จจะส่งตรวจไม่ได้/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'ตรวจและอนุมัติโปรไฟล์' });
    expect(link.getAttribute('href')).toBe(`${PROFILES}/1`);
    expect(link.className).toContain('min-h-11');
    expect(link.querySelector('svg')).not.toBeNull();
  });

  it('tells someone who cannot approve who must, and only offers a look', () => {
    render(
      <ProfileWaiting
        gate={{ state: 'draft', version: 2 }}
        profiles={PROFILES}
        mayApprove={false}
      />,
    );
    expect(screen.getByText(/ให้คนที่อนุมัติได้เปิดดูและอนุมัติ/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ดูโปรไฟล์' }).getAttribute('href')).toBe(
      `${PROFILES}/2`,
    );
  });

  it('leads to the profiles page when the brand has none yet', () => {
    render(<ProfileWaiting gate={{ state: 'none' }} profiles={PROFILES} mayApprove />);
    expect(screen.getByText('แบรนด์นี้ยังไม่มีโปรไฟล์')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ไปหน้าโปรไฟล์' }).getAttribute('href')).toBe(PROFILES);
  });
});
