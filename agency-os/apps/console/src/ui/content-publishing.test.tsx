// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { account, problem, publication } from '../../test/content-publishing-fixtures';
import type { ConnectState } from '../server/actions/content-publishing-handlers';
import type { FormState } from '../server/actions/form-state';
import type { ItemPublishing } from '../server/api/content-publishing-client';
import { ChannelAccounts, ItemPublishingCard, PostingProblems } from './content-publishing';
import { ChannelConnectForm } from './forms/channel-connect-form';

afterEach(cleanup);

const done = (): Promise<FormState> => Promise.resolve({ status: 'success', message: 'แล้ว' });

describe('ChannelAccounts', () => {
  it('shows each account with what the system does, and switches it', async () => {
    const user = userEvent.setup();
    const flip = vi.fn(done);
    const switchAction = vi.fn(() => flip);
    render(
      <ChannelAccounts
        accounts={[
          account(),
          account({
            channel: 'instagram',
            displayName: 'roofshop',
            autoPost: true,
            autoPostSince: '2026-12-17T03:00:00.000Z',
          }),
        ]}
        switchAction={switchAction}
      />,
    );
    const [facebook, instagram] = screen.getAllByRole('listitem');
    if (facebook === undefined || instagram === undefined) throw new Error('two accounts');
    expect(facebook.textContent).toContain('Facebook · ร้านหลังคา');
    expect(facebook.textContent).toContain('ยังไม่โพสต์ให้');
    expect(instagram.textContent).toContain('ตั้งเวลาไว้หลัง');
    expect(switchAction.mock.calls).toEqual([
      ['facebook', true],
      ['instagram', false],
    ]);
    await user.click(within(facebook).getByRole('button', { name: 'เปิดโพสต์อัตโนมัติ' }));
    expect(flip).toHaveBeenCalledTimes(1);
  });

  it('says when to connect again, and offers no switch to those who may only look', () => {
    const broken = account({
      status: 'needs_attention',
      lastError: 'token_refused',
      autoPost: true,
    });
    const { rerender } = render(<ChannelAccounts accounts={[broken]} />);
    expect(screen.getByText('ต้องเชื่อมใหม่')).toBeTruthy();
    expect(screen.getByText(/กรุณาเชื่อมเพจใหม่/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<ChannelAccounts accounts={[]} />);
    expect(screen.getByText('ยังไม่ได้เชื่อมเพจ')).toBeTruthy();
  });
});

it('lists the posts that need a person, each with its reason', () => {
  render(<PostingProblems problems={[problem()]} itemHref={(id) => `/item/${id}`} />);
  expect(screen.getByRole('link').getAttribute('href')).toContain('/item/');
  expect(screen.getByRole('listitem').textContent).toContain('กรุณาเปิดเพจดู');
});

describe('ItemPublishingCard', () => {
  const show = (publishing: Partial<ItemPublishing>, action = vi.fn(done)) => {
    cleanup();
    render(
      <ItemPublishingCard
        publishing={{ text: 'คำโพสต์ #หลังคา', willPost: false, ...publishing }}
        notPostedAction={action}
      />,
    );
    return document.body.textContent;
  };

  it('shows the exact words and whether they will go out', () => {
    const on = account({ autoPost: true });
    expect(show({ willPost: true, account: on })).toContain('ระบบจะโพสต์ให้ตามเวลาที่ตั้งไว้');
    expect(document.body.textContent).toContain('คำโพสต์ #หลังคา');
    expect(show({ problem: 'needs_media' })).toContain('Instagram ต้องมีรูปหรือวิดีโอ');
    expect(show({})).toContain('ยังไม่ได้เชื่อมช่องทางนี้');
    expect(show({ account: account() })).toContain('ปิดโพสต์อัตโนมัติอยู่');
    expect(show({ account: on })).toContain('ตั้งเวลาไว้ก่อนเปิด');
    const broken = account({ status: 'needs_attention', lastError: 'permission_missing' });
    expect(show({ account: broken })).toContain('ด้วยสิทธิ์ที่ครบ');
    expect(show({ text: '' })).not.toContain('ข้อความที่จะขึ้นจริง');
  });

  it('asks a person to look when the outcome is not known', async () => {
    const action = vi.fn(done);
    const unknown = publication({ status: 'needs_check', error: 'unknown_outcome' });
    show({ publication: unknown }, action);
    expect(screen.getByRole('alert').textContent).toContain('ระบบจะไม่โพสต์ซ้ำเอง');
    await userEvent.setup().click(screen.getByRole('button', { name: 'ดูแล้ว ไม่ขึ้น' }));
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('tells what happened to the last post', () => {
    expect(show({ publication: publication() })).toContain('ขึ้นแล้ว');
    expect(show({ publication: publication({ status: 'failed', error: 'too_late' }) })).toContain(
      'เกิน 6 ชั่วโมง',
    );
    const retrying = publication({
      status: 'preparing',
      error: 'unreachable',
      retryAt: '2026-12-17T04:10:00.000Z',
    });
    expect(show({ publication: retrying })).toContain('ลองอีกครั้ง');
    expect(show({ publication: publication({ status: 'cancelled' }) })).not.toContain('ยกเลิกแล้ว');
  });
});

describe('ChannelConnectForm', () => {
  const token = () => screen.getByLabelText<HTMLInputElement>('โทเค็นของเพจ');
  const setup = (...answers: ConnectState[]) => {
    const action = vi.fn((_token: string, _pageId?: string) => {
      const answer = answers.shift();
      return answer === undefined
        ? Promise.reject(new Error('no answer'))
        : Promise.resolve(answer);
    });
    render(<ChannelConnectForm action={action} />);
    return { action, user: userEvent.setup() };
  };

  it('lets the person choose the Page, then forgets the token', async () => {
    const { action, user } = setup(
      { state: { status: 'idle' }, pages: [{ id: '100', name: 'ร้านหลังคา' }] },
      { state: { status: 'success', message: 'เชื่อมเพจแล้ว' } },
    );
    expect(token().type).toBe('password');
    await user.type(token(), 'secret');
    await user.click(screen.getByRole('button', { name: 'เชื่อมเพจ' }));
    await user.click(await screen.findByRole('button', { name: 'ร้านหลังคา' }));
    expect((await screen.findByRole('status')).textContent).toBe('เชื่อมเพจแล้ว');
    expect(action.mock.calls).toEqual([
      ['secret', undefined],
      ['secret', '100'],
    ]);
    expect(token().value).toBe('');
  });

  it('keeps the token after a refusal and asks again for a changed one', async () => {
    const { user } = setup({ state: { status: 'error', message: 'ไม่รับโทเค็นนี้' } });
    await user.type(token(), 'secret');
    await user.click(screen.getByRole('button', { name: 'เชื่อมเพจ' }));
    expect((await screen.findByRole('alert')).textContent).toBe('ไม่รับโทเค็นนี้');
    expect(token().value).toBe('secret');
    // The field opens again once the check is over; only then can a person change the token.
    await waitFor(() => {
      expect(token().disabled).toBe(false);
    });
    await user.type(token(), '2');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
