import { describe, expect, it } from 'vitest';
import {
  actorLabel,
  anomalyStatusLabel,
  approvalStatusLabel,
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
    [levelLabel, 'blocker', 'จำเป็น'],
    [requirementStatusLabel, 'not_applicable', 'ไม่เกี่ยวกับแบรนด์นี้'],
    [ownerLabel, 'client', 'ลูกค้า'],
    [metricLabel, 'meta_spend', 'ค่าโฆษณา Meta'],
    [severityLabel, 'critical', 'ด่วน'],
    [anomalyStatusLabel, 'acknowledged', 'รับทราบแล้ว'],
    [directionLabel, 'down', 'ต่ำกว่าปกติ'],
  ])('%o translates %s', (label, value, expected) => {
    expect(label(value)).toBe(expected);
  });

  it('shows a value from a newer API as-is instead of failing', () => {
    expect(documentKindLabel('podcast')).toBe('podcast');
  });
});
