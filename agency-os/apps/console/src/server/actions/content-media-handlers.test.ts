import { describe, expect, it, vi } from 'vitest';
import { BRAND, IMAGE_ID, ITEM, TENANT } from '../../../test/content-media-fixtures';
import type { ApiClient } from '../api/client';
import type { ContentMediaClient } from '../api/content-media-client';
import { ApiProblem } from '../api/problem';
import { reviewContentMedia, setContentMedia } from './content-media-handlers';

function setup() {
  const setItemMedia = vi.fn<ContentMediaClient['setItemMedia']>().mockResolvedValue([]);
  const recordReview = vi
    .fn<ContentMediaClient['recordReview']>()
    .mockResolvedValue({ status: 'passed', hasSound: true });
  const contentMedia = { setItemMedia, recordReview };
  return { ...contentMedia, api: { contentMedia } as unknown as ApiClient };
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
    [TENANT, BRAND, ITEM, Array(31).fill(IMAGE_ID)],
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

describe('reviewContentMedia', () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };

  it.each([
    [{ verdict: 'pass' }, { sound: 'none', fixes: [] }],
    [
      { verdict: 'pass', hasSound: 'yes', heard: 'yes' },
      { sound: 'good', fixes: [] },
    ],
    [
      { verdict: 'fix', hasSound: 'yes', fix: ' เพลงสะดุด ' },
      { sound: 'not_heard', fixes: ['เพลงสะดุด'] },
    ],
  ])('records %o', async (fields, expected) => {
    const { api, recordReview } = setup();
    const done = await reviewContentMedia(api, TENANT, BRAND, ITEM, form(fields));
    expect(done).toMatchObject({
      state: { status: 'success' },
      revalidate: `/t/${TENANT}/brands/${BRAND}/content/${ITEM}`,
    });
    expect(recordReview).toHaveBeenCalledWith(TENANT, BRAND, ITEM, expected);
  });

  it.each([
    [{ verdict: 'maybe' }, 'verdict'],
    [{ verdict: 'fix' }, 'fix'],
    [{ verdict: 'pass', fix: 'ยังมีคำผิด' }, 'fix'],
    [{ verdict: 'fix', fix: 'x'.repeat(301) }, 'fix'],
    [{ verdict: 'pass', hasSound: 'yes' }, 'heard'],
  ])('refuses %o before the API', async (fields, at) => {
    const { api, recordReview } = setup();
    const { state } = await reviewContentMedia(api, TENANT, BRAND, ITEM, form(fields));
    expect(state).toMatchObject({
      status: 'error',
      fieldErrors: { [at]: expect.any(String) as string },
    });
    expect(recordReview).not.toHaveBeenCalled();
  });

  it('refuses a bad reference and explains a refusal of the API', async () => {
    const { api, recordReview } = setup();
    const pass = form({ verdict: 'pass' });
    expect((await reviewContentMedia(api, TENANT, 'x', ITEM, pass)).state.status).toBe('error');
    expect(recordReview).not.toHaveBeenCalled();
    recordReview.mockRejectedValueOnce(new ApiProblem(409, 'CONFLICT', 'r', 'no_media'));
    expect((await reviewContentMedia(api, TENANT, BRAND, ITEM, pass)).state).toMatchObject({
      message: expect.stringContaining('ยังไม่มีรูป') as string,
    });
  });
});
