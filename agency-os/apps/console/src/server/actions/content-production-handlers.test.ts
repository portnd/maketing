import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  askForIdeas,
  cancelIdeas,
  cancelPiece,
  connectHelper,
  disconnectHelper,
  orderIdeas,
  orderPiece,
} from './content-production-handlers';
import { DEFAULT_HELPER_NAME } from './content-inputs';
import { UNREACHABLE } from './form-state';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const I = '01938f3e-0000-7000-8000-000000000003';
const J = '01938f3e-0000-7000-8000-000000000004';
const CONTENT = `/t/${T}/brands/${B}/content`;

function stub(answer: () => Promise<void> = () => Promise.resolve()) {
  const contentProduction = {
    askForIdeas: vi.fn(answer),
    cancelIdeas: vi.fn(answer),
    orderIdeas: vi.fn(answer),
    order: vi.fn(answer),
    cancel: vi.fn(answer),
  };
  return { api: { contentProduction } as unknown as ApiClient, ...contentProduction };
}
const refuse = () => Promise.reject(new ApiProblem(409, 'CONFLICT', 'req-9'));
const picks = (...ids: string[]) => {
  const form = new FormData();
  for (const one of ids) form.append('ideaIds', one);
  return form;
};

describe('asking for ideas', () => {
  it('asks and takes it back, and shows the page again', async () => {
    const { api, ...calls } = stub();
    expect(await askForIdeas(api, T, B)).toMatchObject({
      state: { status: 'success' },
      revalidate: `${CONTENT}/new`,
    });
    expect(calls.askForIdeas).toHaveBeenCalledWith(T, B);
    expect((await cancelIdeas(api, T, B)).revalidate).toBe(`${CONTENT}/new`);
    expect(calls.cancelIdeas).toHaveBeenCalledWith(T, B);
  });
});

describe('orderIdeas', () => {
  it('orders every picked idea and opens the work under way', async () => {
    const { api, ...calls } = stub();
    expect(await orderIdeas(api, T, B, picks(I, J))).toMatchObject({
      state: { status: 'success' },
      redirectTo: `${CONTENT}?stage=making`,
    });
    expect(calls.orderIdeas).toHaveBeenCalledWith(T, B, [I, J], undefined, undefined);
  });

  it('passes the style on, and refuses one it does not know', async () => {
    const { api, ...calls } = stub();
    const styled = (style: string) => {
      const form = picks(I);
      form.set('style', style);
      return form;
    };
    expect((await orderIdeas(api, T, B, styled('cutout-poster'))).state.status).toBe('success');
    expect(calls.orderIdeas).toHaveBeenCalledWith(T, B, [I], 'cutout-poster', undefined);
    for (const style of ['doodle-room', 'film-strip']) {
      expect((await orderIdeas(api, T, B, styled(style))).state.status).toBe('success');
      expect(calls.orderIdeas).toHaveBeenLastCalledWith(T, B, [I], style, undefined);
    }
    calls.orderIdeas.mockClear();
    for (const style of ['vintage', 'cut', 'Doodle-Room', '']) {
      expect((await orderIdeas(api, T, B, styled(style))).state).toEqual({
        status: 'error',
        message: 'เลือกสไตล์จากรายการ',
      });
    }
    expect(calls.orderIdeas).not.toHaveBeenCalled();
  });

  it('passes on whether the pieces start from a template or new, and refuses anything else', async () => {
    const { api, ...calls } = stub();
    const based = (basis: string) => {
      const form = picks(I);
      form.set('style', 'cutout-poster');
      form.set('basis', basis);
      return form;
    };
    for (const basis of ['template', 'new']) {
      expect((await orderIdeas(api, T, B, based(basis))).state.status).toBe('success');
      expect(calls.orderIdeas).toHaveBeenLastCalledWith(T, B, [I], 'cutout-poster', basis);
    }
    calls.orderIdeas.mockClear();
    for (const basis of ['scratch', 'Template', '']) {
      expect((await orderIdeas(api, T, B, based(basis))).state).toEqual({
        status: 'error',
        message: 'เลือกว่าจะเริ่มจากแม่แบบหรือสร้างใหม่',
      });
    }
    expect(calls.orderIdeas).not.toHaveBeenCalled();
  });

  it('wants at least one, and only real ids', async () => {
    const { api, ...calls } = stub();
    for (const form of [picks(), picks('x'), picks(...Array<string>(49).fill(I))]) {
      expect((await orderIdeas(api, T, B, form)).state.status).toBe('error');
    }
    expect(calls.orderIdeas).not.toHaveBeenCalled();
  });

  it('stays on the page when the API refuses', async () => {
    const outcome = await orderIdeas(stub(refuse).api, T, B, picks(I));
    expect(outcome.state.status).toBe('error');
    expect(outcome.redirectTo).toBeUndefined();
  });
});

describe('one piece', () => {
  it('is ordered and taken back on its own page', async () => {
    const { api, ...calls } = stub();
    expect(await orderPiece(api, T, B, I)).toMatchObject({
      state: { status: 'success' },
      revalidate: `${CONTENT}/${I}`,
    });
    expect(calls.order).toHaveBeenCalledWith(T, B, I);
    expect((await cancelPiece(api, T, B, I)).state.status).toBe('success');
    expect(calls.cancel).toHaveBeenCalledWith(T, B, I);
    expect((await orderPiece(stub(refuse).api, T, B, I)).state.status).toBe('error');
  });
});

it('refuses forged ids before calling the API', async () => {
  const { api, ...calls } = stub();
  const outcomes = await Promise.all([
    askForIdeas(api, 'x', B),
    cancelIdeas(api, T, 'x'),
    orderIdeas(api, 'x', B, picks(I)),
    orderPiece(api, T, B, 'x'),
    cancelPiece(api, T, B, undefined),
  ]);
  for (const { state } of outcomes) expect(state.status).toBe('error');
  for (const call of Object.values(calls)) expect(call).not.toHaveBeenCalled();
});

describe('connecting the computer that starts Claude', () => {
  const SETTINGS = `/t/${T}/brands/${B}/settings`;
  const named = (name?: string) => {
    const form = new FormData();
    if (name !== undefined) form.set('name', name);
    return form;
  };
  const helperApi = (connect: () => Promise<unknown>, disconnect = () => Promise.resolve()) => {
    const contentProduction = {
      connectHelper: vi.fn(connect),
      disconnectHelper: vi.fn(disconnect),
    };
    return { api: { contentProduction } as unknown as ApiClient, ...contentProduction };
  };
  const key = 'k'.repeat(43);

  it('hands the key back once, and names a computer nobody named', async () => {
    const { api, connectHelper: connect } = helperApi(() =>
      Promise.resolve({ id: J, name: 'Mac ที่ออฟฟิศ', token: key }),
    );
    expect(await connectHelper(api, T, B, named('  Mac ที่ออฟฟิศ '))).toEqual({
      state: {
        status: 'connected',
        message: 'เชื่อม "Mac ที่ออฟฟิศ" แล้ว',
        name: 'Mac ที่ออฟฟิศ',
        token: key,
      },
      revalidate: SETTINGS,
    });
    expect(connect).toHaveBeenLastCalledWith(T, 'Mac ที่ออฟฟิศ');
    await connectHelper(api, T, B, named());
    expect(connect).toHaveBeenLastCalledWith(T, DEFAULT_HELPER_NAME);
  });

  it('refuses a name that is too long or on two lines, and a stale page', async () => {
    const { api, connectHelper: connect } = helperApi(() => Promise.resolve({}));
    for (const name of ['x'.repeat(81), 'Mac\nMini']) {
      expect((await connectHelper(api, T, B, named(name))).state).toMatchObject({
        status: 'error',
        fieldErrors: { name: expect.any(String) as string },
      });
    }
    expect((await connectHelper(api, 'x', B, named('Mac'))).state.status).toBe('error');
    expect(connect).not.toHaveBeenCalled();
  });

  it('says plainly when ten are connected, or what else went wrong', async () => {
    const full = helperApi(() =>
      Promise.reject(new ApiProblem(409, 'CONFLICT', 'req-1', 'too_many_helpers')),
    );
    expect((await connectHelper(full.api, T, B, named('Mac'))).state).toEqual({
      status: 'error',
      message: 'เชื่อมได้สูงสุด 10 เครื่อง เลิกเชื่อมเครื่องที่ไม่ใช้ก่อน',
    });
    const refused = helperApi(() => Promise.reject(new ApiProblem(403, 'FORBIDDEN', 'req-2')));
    expect((await connectHelper(refused.api, T, B, named('Mac'))).state).toEqual({
      status: 'error',
      message: 'คุณไม่มีสิทธิ์ทำรายการนี้ (รหัสอ้างอิง req-2)',
    });
    const down = helperApi(() => Promise.reject(new Error('socket hang up')));
    expect((await connectHelper(down.api, T, B, named('Mac'))).state).toEqual({
      status: 'error',
      message: UNREACHABLE,
    });
  });

  it('disconnects a computer and shows the settings again', async () => {
    const { api, disconnectHelper: disconnect } = helperApi(() => Promise.resolve({}));
    expect(await disconnectHelper(api, T, B, J)).toEqual({
      state: { status: 'success', message: 'เลิกเชื่อมแล้ว' },
      revalidate: SETTINGS,
    });
    expect(disconnect).toHaveBeenCalledWith(T, J);
    expect((await disconnectHelper(api, T, B, 'nope')).state.status).toBe('error');
  });
});
