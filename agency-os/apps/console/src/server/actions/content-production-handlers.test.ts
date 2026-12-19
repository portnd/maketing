import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  askForIdeas,
  cancelIdeas,
  cancelPiece,
  orderIdeas,
  orderPiece,
} from './content-production-handlers';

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
    expect(calls.orderIdeas).toHaveBeenCalledWith(T, B, [I, J], undefined);
  });

  it('passes the style on, and refuses one that is not ready', async () => {
    const { api, ...calls } = stub();
    const styled = (style: string) => {
      const form = picks(I);
      form.set('style', style);
      return form;
    };
    expect((await orderIdeas(api, T, B, styled('cutout-poster'))).state.status).toBe('success');
    expect(calls.orderIdeas).toHaveBeenCalledWith(T, B, [I], 'cutout-poster');
    calls.orderIdeas.mockClear();
    for (const style of ['doodle-room', 'vintage', '']) {
      expect((await orderIdeas(api, T, B, styled(style))).state).toEqual({
        status: 'error',
        message: 'เลือกสไตล์จากรายการ',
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
