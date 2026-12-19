// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brandMenus } from '../server/brand/navigation';
import { BrandMark, BrandMenu, BrandPages, PortalTabs } from './brand-nav';

const at = vi.hoisted(() => ({ path: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
afterEach(cleanup);

const BASE = '/t/a/brands/b';
const menus = brandMenus(BASE, [], ['brand.read', 'content.read', 'analytics.manage']);
const current = () => document.querySelector('[aria-current="page"]')?.textContent;

describe('BrandMenu', () => {
  it('marks the open menu and counts what waits for the team', () => {
    at.path = `${BASE}/content/files`;
    render(<BrandMenu menus={menus} waiting={3} />);
    expect(current()).toBe('คอนเทนต์3');
    expect(screen.getByLabelText('รอเราตรวจ 3')).toBeTruthy();
    // Every menu has its drawing and its word, shown on a phone too: a drawing alone says little.
    for (const link of screen.getAllByRole('link')) {
      expect(link.querySelector('path')).not.toBeNull();
      expect(link.querySelector('.sr-only, [class*="max-sm:sr-only"]')).toBeNull();
    }
    expect(screen.getAllByRole('link')).toHaveLength(menus.length);
    expect(screen.getByRole('link', { name: 'หน้าหลัก' })).toBeTruthy();
    cleanup();
    render(<BrandMenu menus={menus} waiting={0} />);
    expect(current()).toBe('คอนเทนต์');
  });
});

describe('BrandMark', () => {
  it('shows the brand with its link beside it', () => {
    render(<BrandMark name="ร้านตัวอย่าง">ดูแบบที่ลูกค้าเห็น</BrandMark>);
    expect(screen.getByRole('heading', { level: 1, name: 'ร้านตัวอย่าง' })).toBeTruthy();
    expect(screen.getByText('ดูแบบที่ลูกค้าเห็น')).toBeTruthy();
  });
});

describe('BrandPages', () => {
  it('lists the pages of the open menu', () => {
    at.path = `${BASE}/documents`;
    render(<BrandPages menus={menus} />);
    expect(screen.getByRole('navigation', { name: 'หน้าในข้อมูลแบรนด์' })).toBeTruthy();
    expect(current()).toBe('เอกสาร');
  });

  it.each([BASE, '/elsewhere', `${BASE}/content`, `${BASE}/content/files`])(
    'shows no second row on %s',
    (path) => {
      at.path = path;
      const { container } = render(<BrandPages menus={menus} />);
      expect(container.childElementCount).toBe(0);
    },
  );
});

describe('PortalTabs', () => {
  const home = '/portal/t/a/brands/b';
  const items = [
    { href: home, label: 'ภาพรวม' },
    { href: `${home}/approvals`, label: 'รออนุมัติ' },
  ];

  it('keeps the section marked on the pages inside it, with the count', () => {
    at.path = `${home}/approvals/content/1`;
    render(
      <PortalTabs items={items} home={home} waiting={{ href: `${home}/approvals`, count: 2 }} />,
    );
    expect(current()).toBe('รออนุมัติ2');
    expect(screen.getByLabelText('รออนุมัติ 2')).toBeTruthy();
  });

  it('marks the home page only on itself, and shows no zero', () => {
    at.path = home;
    render(
      <PortalTabs items={items} home={home} waiting={{ href: `${home}/approvals`, count: 0 }} />,
    );
    expect(current()).toBe('ภาพรวม');
    expect(screen.queryByText('0')).toBeNull();
  });
});
