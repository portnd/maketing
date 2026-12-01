import { describe, expect, it } from 'vitest';
import {
  actorLabel,
  approvalStatusLabel,
  connectionStatusLabel,
  documentKindLabel,
  documentStatusLabel,
  erasureReasonLabel,
  extractionStatusLabel,
  profileStatusLabel,
  providerLabel,
  roleLabel,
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
  ])('%o translates %s', (label, value, expected) => {
    expect(label(value)).toBe(expected);
  });

  it('shows a value from a newer API as-is instead of failing', () => {
    expect(documentKindLabel('podcast')).toBe('podcast');
  });
});
