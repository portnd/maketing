// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PageTwoTable, pagePath } from './page-two-table';

afterEach(cleanup);

const item = {
  query: 'ติดโซล่าเซลล์ ลำปาง',
  page: 'https://je.co.th/areas/lampang/?ref=x',
  clicks: 1234,
  impressions: 40000,
  ctr: 0.0308,
  position: 13.26,
  potentialClicks: 1566,
};

describe('PageTwoTable', () => {
  it('shows each term with its numbers in Thai formatting, gain last', () => {
    render(<PageTwoTable items={[item]} targetPosition={5} />);
    const row = screen.getByRole('row', { name: /ติดโซล่าเซลล์ ลำปาง/ });
    const cells = within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(['/areas/lampang/?ref=x', '13.3', '40,000', '1,234', '3.1%', '+1,566']);
    expect(screen.getByRole('columnheader', { name: 'คลิกที่อาจได้เพิ่ม (อันดับ 5)' })).toBeTruthy();
  });

  it('opens the page in a new tab without handing it our window', () => {
    render(<PageTwoTable items={[item]} targetPosition={5} />);
    const link = screen.getByRole('link', { name: '/areas/lampang/?ref=x' });
    expect(link.getAttribute('href')).toBe(item.page);
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});

describe('pagePath', () => {
  it.each([
    ['https://je.co.th/', '/'],
    ['https://je.co.th/a/b', '/a/b'],
    ['https://je.co.th/a?x=1', '/a?x=1'],
    ['not a url', 'not a url'],
  ])('%s → %s', (url, expected) => {
    expect(pagePath(url)).toBe(expected);
  });
});
