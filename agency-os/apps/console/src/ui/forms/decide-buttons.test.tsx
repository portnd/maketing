// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { DecideButtons } from './decide-buttons';

afterEach(cleanup);

type Props = ComponentProps<typeof DecideButtons>;
const show = (extra: Partial<Props> = {}) => {
  const props: Props = {
    yes: { value: 'approve', label: 'ผ่าน' },
    ask: 'ขอให้แก้',
    state: { status: 'idle' },
    pending: false,
    commentId: 'c',
    ...extra,
  };
  return render(<DecideButtons {...props} />);
};

describe('DecideButtons', () => {
  it('takes the place of the dock only when there is a real decision', () => {
    const { container, unmount } = show();
    expect(container.querySelector('[data-decide]')).not.toBeNull();
    unmount();
    const { container: back } = show({ yes: undefined, ask: 'ดึงกลับมาแก้' });
    expect(back.querySelector('[data-decide]')).toBeNull();
    expect(screen.getByRole('button', { name: 'ดึงกลับมาแก้' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ผ่าน' })).toBeNull();
  });

  it('gives the dock back while the words are being written', async () => {
    const { container } = show({ children: <p>ต้องยืนยันก่อน</p> });
    expect(screen.getByText('ต้องยืนยันก่อน')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'ขอให้แก้' }));
    expect(container.querySelector('[data-decide]')).toBeNull();
    expect(screen.queryByText('ต้องยืนยันก่อน')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('อยากให้แก้ตรงไหน'));
  });

  it('cannot be pressed twice, and says only the result when nothing is left to decide', () => {
    show({ pending: true });
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveProperty('disabled', true);
    }
    cleanup();
    const done: FormState = { status: 'success', message: 'ผ่านแล้ว' };
    show({ yes: undefined, ask: undefined, state: done });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('ผ่านแล้ว');
  });
});
