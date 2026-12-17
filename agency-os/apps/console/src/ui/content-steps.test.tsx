// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ContentSteps, type ContentStep } from './content-steps';

afterEach(cleanup);

const BASE = '/t/a/brands/b/content';
const counts = { making: 2, team: 4, client: 3, fix: 0, ready: 5 };
const show = (current: ContentStep) =>
  render(<ContentSteps base={BASE} counts={counts} current={current} />);

describe('ContentSteps', () => {
  it('lists every step with its count, the finished files last', () => {
    show('all');
    const links = screen
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]);
    expect(links).toEqual([
      ['งานที่ทำอยู่9', BASE],
      ['กำลังผลิต2', `${BASE}?stage=making`],
      ['รอเราตรวจ4', `${BASE}?stage=team`],
      ['รอลูกค้าอนุมัติ3', `${BASE}?stage=client`],
      ['ต้องแก้0', `${BASE}?stage=fix`],
      ['ไฟล์พร้อมใช้5', `${BASE}/files`],
    ]);
  });

  it.each([
    ['all', 'งานที่ทำอยู่9'],
    ['team', 'รอเราตรวจ4'],
    ['ready', 'ไฟล์พร้อมใช้5'],
  ] as const)('marks %s', (step, text) => {
    show(step);
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(document.querySelector('[aria-current="page"]')?.textContent).toBe(text);
  });
});
