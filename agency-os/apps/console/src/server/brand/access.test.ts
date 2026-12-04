import { describe, expect, it } from 'vitest';
import { brandSettingsAccess } from './access';

describe('brandSettingsAccess', () => {
  it('offers the business model only to people who sign off the profile', () => {
    expect(brandSettingsAccess({ permissions: ['brand.read', 'brand.profile.approve'] })).toEqual({
      setBusinessModel: true,
    });
    expect(brandSettingsAccess({ permissions: ['brand.read', 'brand.write'] })).toEqual({
      setBusinessModel: false,
    });
  });
});
