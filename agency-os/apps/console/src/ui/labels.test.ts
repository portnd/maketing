import { describe, expect, it } from 'vitest';
import {
  actorLabel,
  anomalyStatusLabel,
  approvalStatusLabel,
  audienceLabel,
  bookingStatusLabel,
  businessModelLabel,
  cancellationReasonLabel,
  claimPackLabel,
  channelLabel,
  connectionStatusLabel,
  directionLabel,
  documentKindLabel,
  documentStatusLabel,
  engineLabel,
  erasureReasonLabel,
  extractionStatusLabel,
  levelLabel,
  ownerLabel,
  metricLabel,
  profileStatusLabel,
  providerLabel,
  requirementStatusLabel,
  roleLabel,
  severityLabel,
  weekdayLabel,
} from './labels';

describe('Thai labels', () => {
  it.each([
    [documentKindLabel, 'testimonial', 'รีวิวจากลูกค้า'],
    [documentStatusLabel, 'embedded', 'พร้อมค้นหา'],
    [erasureReasonLabel, 'data_subject_request', 'เจ้าของข้อมูลขอให้ลบ (PDPA)'],
    [profileStatusLabel, 'approved', 'อนุมัติแล้ว (ใช้งานอยู่)'],
    [extractionStatusLabel, 'failed', 'ร่างไม่สำเร็จ'],
    [approvalStatusLabel, 'pending', 'รออนุมัติ'],
    [roleLabel, 'agency_owner', 'เจ้าของเอเจนซี่'],
    [actorLabel, 'agent', 'AI'],
    [providerLabel, 'search_console', 'Google Search Console'],
    [connectionStatusLabel, 'needs_attention', 'ต้องแก้สิทธิ์การเข้าถึง'],
    [engineLabel, 'local_search', 'Google Business Profile'],
    [engineLabel, 'research', 'วิจัยแบรนด์'],
    [engineLabel, 'pipeline', 'Pipeline (lead และใบเสนอราคา)'],
    [businessModelLabel, 'quote_project', 'งานโปรเจกต์ที่ต้องสำรวจและเสนอราคา'],
    [
      claimPackLabel,
      'financial_return',
      'ความคุ้มค่าทางการเงิน (ความประหยัดและการคืนทุนเป็นค่าประมาณเท่านั้น)',
    ],
    [levelLabel, 'blocker', 'จำเป็น'],
    [requirementStatusLabel, 'not_applicable', 'ไม่เกี่ยวกับแบรนด์นี้'],
    [ownerLabel, 'client', 'ลูกค้า'],
    [bookingStatusLabel, 'requested', 'รอยืนยัน'],
    [bookingStatusLabel, 'no_show', 'ลูกค้าไม่มา'],
    [cancellationReasonLabel, 'customer_unreachable', 'ติดต่อลูกค้าไม่ได้'],
    [audienceLabel, 'b2b', 'องค์กร (B2B)'],
    [channelLabel, 'chat', 'AI แชต'],
    [metricLabel, 'meta_spend', 'ค่าโฆษณา Meta'],
    [severityLabel, 'critical', 'ด่วน'],
    [anomalyStatusLabel, 'acknowledged', 'รับทราบแล้ว'],
    [directionLabel, 'down', 'ต่ำกว่าปกติ'],
  ])('%o translates %s', (label, value, expected) => {
    expect(label(value)).toBe(expected);
  });

  it('names ISO weekdays in Thai, Monday first', () => {
    expect([1, 7].map(weekdayLabel)).toEqual(['จันทร์', 'อาทิตย์']);
  });

  it('says a brand without a business model keeps the legacy playbook', () => {
    expect(businessModelLabel(null)).toBe('ยังไม่ได้ระบุ (ใช้ค่าเดิมแบบบริการเวลเนส)');
  });

  it('shows a value from a newer API as-is instead of failing', () => {
    expect(documentKindLabel('podcast')).toBe('podcast');
  });
});
