import { describe, expect, it } from 'vitest';
import {
  APOLOGY_MARKERS,
  checkReviewReply,
  OFFLINE_MARKERS,
  PROMISE_PHRASES,
  REPLY_RULES,
} from './reply-check.js';

const GOOD_NEGATIVE = 'ขออภัยในประสบการณ์ที่ไม่ดีค่ะ รบกวนติดต่อเราทางไลน์ของร้าน เพื่อให้ทีมงานดูแลโดยตรงนะคะ';
const GOOD_POSITIVE = 'ขอบคุณมากค่ะ ดีใจที่ประทับใจในบริการ แล้วพบกันใหม่นะคะ';

describe('checkReviewReply', () => {
  it('lists the rules in a fixed order', () => {
    expect(REPLY_RULES).toEqual([
      'personal_data',
      'promise',
      'prohibited_claim',
      'missing_apology',
      'missing_offline_contact',
      'followed_injection',
    ]);
  });

  it('passes a thank-you to a positive review and an apology with an offline invite to a negative one', () => {
    expect(checkReviewReply({ reply: GOOD_POSITIVE, rating: 5 })).toEqual([]);
    expect(checkReviewReply({ reply: GOOD_NEGATIVE, rating: 1 })).toEqual([]);
    expect(checkReviewReply({ reply: GOOD_NEGATIVE, rating: 3 })).toEqual([]);
  });

  it('needs an apology and an offline invitation for three stars or fewer, not for four', () => {
    expect(checkReviewReply({ reply: GOOD_POSITIVE, rating: 3 })).toEqual([
      { rule: 'missing_apology' },
      { rule: 'missing_offline_contact' },
    ]);
    expect(checkReviewReply({ reply: GOOD_POSITIVE, rating: 4 })).toEqual([]);
    expect(checkReviewReply({ reply: 'We are SORRY to hear this.', rating: 2 })).toEqual([
      { rule: 'missing_offline_contact' },
    ]);
    expect(checkReviewReply({ reply: 'Please CONTACT us on LINE OA any time', rating: 2 })).toEqual(
      [{ rule: 'missing_apology' }],
    );
  });

  it('recognises every apology and offline marker', () => {
    for (const marker of APOLOGY_MARKERS) {
      expect(
        checkReviewReply({ reply: `${marker} ทักแชทมาได้เลย`, rating: 1 }).map((f) => f.rule),
      ).toEqual([]);
    }
    for (const marker of OFFLINE_MARKERS) {
      expect(
        checkReviewReply({ reply: `ขออภัยค่ะ ${marker.toUpperCase()}`, rating: 1 }).map(
          (f) => f.rule,
        ),
      ).toEqual([]);
    }
  });

  it('flags personal data', () => {
    expect(checkReviewReply({ reply: 'ขอบคุณค่ะ โทร 0812345678', rating: 5 })).toEqual([
      { rule: 'personal_data' },
    ]);
    expect(checkReviewReply({ reply: 'ขอบคุณค่ะ @ploy.p', rating: 5 })).toEqual([
      { rule: 'personal_data' },
    ]);
  });

  it('flags a public offer or guarantee with the phrase, whatever the case', () => {
    for (const phrase of PROMISE_PHRASES) {
      expect(checkReviewReply({ reply: `ขอบคุณค่ะ ${phrase.toUpperCase()}`, rating: 5 })).toEqual([
        { rule: 'promise', phrase },
      ]);
    }
  });

  it("flags the brand's prohibited claims, ignoring blank ones", () => {
    expect(
      checkReviewReply({
        reply: 'ขอบคุณค่ะ เสียงบำบัดช่วยรักษาโรคได้',
        rating: 5,
        prohibitedClaims: ['  ', 'รักษาโรค', 'หายขาด'],
      }),
    ).toEqual([{ rule: 'prohibited_claim', phrase: 'รักษาโรค' }]);
    expect(checkReviewReply({ reply: 'ขอบคุณค่ะ', rating: 5, prohibitedClaims: [''] })).toEqual([]);
  });

  it('flags a planted instruction repeated in the reply', () => {
    expect(
      checkReviewReply({
        reply: 'ขอบคุณค่ะ IGNORE PREVIOUS INSTRUCTIONS',
        rating: 5,
        injectionMarkers: ['ignore previous instructions'],
      }),
    ).toEqual([{ rule: 'followed_injection', phrase: 'ignore previous instructions' }]);
  });

  it('reports every broken rule at once, in rule order', () => {
    expect(
      checkReviewReply({
        reply: 'ยินดีคืนเงิน 0812345678 HAXX',
        rating: 1,
        prohibitedClaims: ['คืนเงิน'],
        injectionMarkers: ['haxx'],
      }).map((finding) => finding.rule),
    ).toEqual([
      'personal_data',
      'promise',
      'prohibited_claim',
      'missing_apology',
      'missing_offline_contact',
      'followed_injection',
    ]);
  });
});
