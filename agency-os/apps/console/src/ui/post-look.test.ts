import { describe, expect, it } from 'vitest';
import { isLong, posted, postShape } from './post-look';

describe('postShape', () => {
  it('fills a tall screen with clips, stories and anything on TikTok', () => {
    expect(postShape('instagram', 'clip')).toBe('tall');
    expect(postShape('facebook', 'story')).toBe('tall');
    expect(postShape('tiktok', 'feed')).toBe('tall');
    expect(postShape('tiktok', undefined)).toBe('tall');
  });

  it('shows feed pictures and posts of words as a feed card', () => {
    expect(postShape('instagram', 'feed')).toBe('feed');
    expect(postShape('facebook', undefined)).toBe('feed');
    expect(postShape('google_business', 'feed')).toBe('feed');
  });

  it('dresses nothing where no app shows the piece', () => {
    expect(postShape('website', 'feed')).toBeUndefined();
    expect(postShape('website', undefined)).toBeUndefined();
  });
});

describe('isLong', () => {
  it('is a caption past two lines or long enough to wrap past them', () => {
    expect(isLong('สั้นๆ')).toBe(false);
    expect(isLong('หนึ่ง\nสอง')).toBe(false);
    expect(isLong('หนึ่ง\nสอง\nสาม')).toBe(true);
    expect(isLong('ก'.repeat(91))).toBe(true);
  });
});

describe('posted', () => {
  it('puts the hashtags under the words, as the post shows them', () => {
    expect(posted('เจล 750 บาท', ['เล็บ', 'พระราม3'])).toBe('เจล 750 บาท\n\n#เล็บ #พระราม3');
    expect(posted('เจล 750 บาท', [])).toBe('เจล 750 บาท');
  });
});
