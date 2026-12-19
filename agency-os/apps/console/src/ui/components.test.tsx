// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Badge,
  Button,
  buttonClass,
  Card,
  describedBy,
  EmptyState,
  Field,
  PageFrame,
  PageHeader,
} from './components';

afterEach(cleanup);

describe('UI building blocks', () => {
  it('renders a plain button by default, never an accidental submit', () => {
    render(<Button>บันทึก</Button>);
    expect(screen.getByRole('button', { name: 'บันทึก' }).getAttribute('type')).toBe('button');
  });

  it('keeps an explicit submit type and extra classes', () => {
    render(
      <Button type="submit" variant="danger" className="mt-2">
        ลบ
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'ลบ' });
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.className).toContain('bg-bad');
    expect(button.className).toContain('mt-2');
  });

  it('has a class for each variant', () => {
    expect(buttonClass('secondary')).toContain('border');
    expect(buttonClass('ghost')).toContain('hover:bg-raised');
    // Even the quietest control looks pressable: never bare text.
    for (const variant of ['primary', 'secondary', 'danger', 'ghost'] as const) {
      expect(buttonClass(variant)).toMatch(/\b(border|bg-)/);
      expect(buttonClass(variant)).toContain('min-h-11');
    }
  });

  it('renders cards, headers, badges and empty states', () => {
    render(
      <>
        <PageHeader title="แบรนด์" description="คำอธิบาย" actions={<span>ปุ่ม</span>} />
        <PageFrame>ในกรอบ</PageFrame>
        <PageHeader title="เปล่า" />
        <Card title="หัวข้อ">เนื้อหา</Card>
        <Card>ไม่มีหัวข้อ</Card>
        <Badge tone="success">พร้อม</Badge>
        <Badge>ทั่วไป</Badge>
        <EmptyState>ยังไม่มี</EmptyState>
      </>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'แบรนด์' })).toBeTruthy();
    expect(screen.getByText('คำอธิบาย')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'หัวข้อ' })).toBeTruthy();
    expect(screen.getByText('พร้อม').className).toContain('bg-ok-soft');
    expect(screen.getByText('ยังไม่มี')).toBeTruthy();
    expect(screen.getByText('ในกรอบ')).toBeTruthy();
  });

  it('links a field to its label, hint and error for screen readers', () => {
    render(
      <Field id="name" label="ชื่อ" hint="ไม่เกิน 200 ตัว" error="กรุณากรอก">
        <input id="name" {...describedBy('name', 'กรุณากรอก')} />
      </Field>,
    );
    const input = screen.getByLabelText('ชื่อ');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('name-error');
    expect(document.getElementById('name-error')?.textContent).toBe('กรุณากรอก');
    expect(screen.getByText('ไม่เกิน 200 ตัว')).toBeTruthy();
  });

  it('marks a valid field as valid', () => {
    expect(describedBy('x', undefined)).toEqual({ 'aria-invalid': false });
  });
});
