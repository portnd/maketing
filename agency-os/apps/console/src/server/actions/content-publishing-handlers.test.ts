import { describe, expect, it, vi } from 'vitest';
import { BRAND, ITEM, TENANT } from '../../../test/content-media-fixtures';
import type { ApiClient } from '../api/client';
import type { ContentPublishingClient } from '../api/content-publishing-client';
import { ApiProblem } from '../api/problem';
import { managesPosting } from '../content/publishing-access';
import { postErrorText, postProblemText } from '../content/publishing-messages';
import { connectChannels, markNotPosted, setAutoPost } from './content-publishing-handlers';

const TOKEN = 'EAAB-a-token-long-enough-0123456789';
const CHANNELS = `/t/${TENANT}/brands/${BRAND}/content/channels`;

function setup() {
  const publishing = {
    connect: vi
      .fn<ContentPublishingClient['connect']>()
      .mockResolvedValue({ outcome: 'connected', accounts: [] }),
    setAutoPost: vi.fn<ContentPublishingClient['setAutoPost']>().mockResolvedValue(),
    markNotPosted: vi.fn<ContentPublishingClient['markNotPosted']>().mockResolvedValue(),
  };
  return { ...publishing, api: { contentPublishing: publishing } as unknown as ApiClient };
}

describe('connectChannels', () => {
  it('connects the Page the token reaches', async () => {
    const { api, connect } = setup();
    expect(await connectChannels(api, TENANT, BRAND, ` ${TOKEN} `, undefined)).toEqual({
      state: { status: 'success', message: 'เชื่อมเพจแล้ว' },
      revalidate: CHANNELS,
    });
    expect(connect).toHaveBeenCalledWith(TENANT, BRAND, TOKEN, undefined);
  });

  it('asks which Page, without calling it a success', async () => {
    const { api, connect } = setup();
    const pages = [{ id: '100', name: 'ร้านหลังคา' }];
    connect.mockResolvedValueOnce({ outcome: 'choose_page', pages });
    expect(await connectChannels(api, TENANT, BRAND, TOKEN, undefined)).toEqual({
      state: { status: 'idle' },
      pages,
    });
    await connectChannels(api, TENANT, BRAND, TOKEN, '100');
    expect(connect).toHaveBeenLastCalledWith(TENANT, BRAND, TOKEN, '100');
  });

  it('says what is wrong with the token and never repeats it', async () => {
    const { api, connect } = setup();
    for (const raw of [
      [TENANT, BRAND, 'short', undefined],
      [TENANT, BRAND, TOKEN, 'x'],
      ['x', BRAND, TOKEN, undefined],
    ]) {
      expect((await connectChannels(api, ...raw)).state.status).toBe('error');
    }
    expect(connect).not.toHaveBeenCalled();
    connect.mockRejectedValueOnce(new ApiProblem(409, 'CONFLICT', 'r', 'token_refused'));
    const refused = await connectChannels(api, TENANT, BRAND, TOKEN, undefined);
    expect(refused.state).toMatchObject({ message: expect.stringContaining('หมดอายุ') as string });
    connect.mockRejectedValueOnce(new Error(`boom ${TOKEN}`));
    const broken = await connectChannels(api, TENANT, BRAND, TOKEN, undefined);
    expect(JSON.stringify(broken)).not.toContain(TOKEN);
  });
});

describe('setAutoPost and markNotPosted', () => {
  it('switches a channel and says which way', async () => {
    const { api, setAutoPost: call } = setup();
    expect(await setAutoPost(api, TENANT, BRAND, 'facebook', true)).toEqual({
      state: { status: 'success', message: 'เปิดโพสต์อัตโนมัติแล้ว' },
      revalidate: CHANNELS,
    });
    const off = await setAutoPost(api, TENANT, BRAND, 'facebook', false);
    expect(off.state).toMatchObject({ message: 'ปิดโพสต์อัตโนมัติแล้ว' });
    expect((await setAutoPost(api, TENANT, BRAND, 'tiktok', true)).state.status).toBe('error');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('settles a post that is not there', async () => {
    const { api, markNotPosted: call } = setup();
    expect(await markNotPosted(api, TENANT, BRAND, ITEM)).toMatchObject({
      state: { status: 'success' },
      revalidate: `/t/${TENANT}/brands/${BRAND}/content/${ITEM}`,
    });
    call.mockRejectedValueOnce(new ApiProblem(409, 'CONFLICT', 'r', 'nothing_to_check'));
    expect((await markNotPosted(api, TENANT, BRAND, ITEM)).state).toMatchObject({
      message: 'โพสต์นี้ไม่ได้รอการตรวจแล้ว',
    });
    call.mockRejectedValueOnce(new ApiProblem(403, 'FORBIDDEN', 'r', undefined));
    expect((await markNotPosted(api, TENANT, BRAND, ITEM)).state.status).toBe('error');
    expect((await markNotPosted(api, TENANT, BRAND, 'x')).state.status).toBe('error');
  });
});

it('offers the switch only to those the API lets use it', () => {
  expect(managesPosting({ permissions: ['content.read', 'content.publish.manage'] })).toBe(true);
  expect(managesPosting({ permissions: ['content.approve'] })).toBe(false);
});

it('puts every code into words, a new one generally', () => {
  expect(postProblemText('needs_media')).toContain('Instagram');
  expect(postErrorText('needs_media')).toBe(postProblemText('needs_media'));
  expect(postErrorText('something_new')).toBe('โพสต์ไม่สำเร็จ');
});
