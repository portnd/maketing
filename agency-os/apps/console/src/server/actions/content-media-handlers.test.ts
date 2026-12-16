import { describe, expect, it, vi } from 'vitest';
import { BRAND, IMAGE_ID, ITEM, TENANT } from '../../../test/content-media-fixtures';
import type { ApiClient } from '../api/client';
import type { ContentMediaClient } from '../api/content-media-client';
import { ApiProblem } from '../api/problem';
import { setContentMedia } from './content-media-handlers';

function setup() {
  const setItemMedia = vi.fn<ContentMediaClient['setItemMedia']>().mockResolvedValue([]);
  return { setItemMedia, api: { contentMedia: { setItemMedia } } as unknown as ApiClient };
}

describe('setContentMedia', () => {
  it('saves the files in order and refreshes the post', async () => {
    const { api, setItemMedia } = setup();
    expect(await setContentMedia(api, TENANT, BRAND, ITEM, [IMAGE_ID])).toEqual({
      state: { status: 'success', message: 'บันทึกสื่อของโพสต์แล้ว' },
      revalidate: `/t/${TENANT}/brands/${BRAND}/content/${ITEM}`,
    });
    expect(setItemMedia).toHaveBeenCalledWith(TENANT, BRAND, ITEM, [IMAGE_ID]);
  });

  it.each([
    [TENANT, BRAND, 'x', []],
    [TENANT, BRAND, ITEM, ['../x']],
    [TENANT, BRAND, ITEM, Array(11).fill(IMAGE_ID)],
    [TENANT, BRAND, ITEM, 'x'],
  ])('refuses bad input before the API (%#)', async (...raw) => {
    const { api, setItemMedia } = setup();
    expect((await setContentMedia(api, ...raw)).state.status).toBe('error');
    expect(setItemMedia).not.toHaveBeenCalled();
  });

  it('says why the files do not fit, and stays general about anything unexpected', async () => {
    const { api, setItemMedia } = setup();
    setItemMedia.mockRejectedValueOnce(
      new ApiProblem(409, 'CONFLICT', 'r', 'instagram_needs_jpeg'),
    );
    const refused = await setContentMedia(api, TENANT, BRAND, ITEM, []);
    expect(refused.state).toMatchObject({ message: expect.stringContaining('JPG') as string });
    setItemMedia.mockRejectedValueOnce(new Error('secret'));
    const broken = await setContentMedia(api, TENANT, BRAND, ITEM, []);
    expect(JSON.stringify(broken.state)).not.toContain('secret');
  });
});
