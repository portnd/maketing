// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { BrandToolsForm } from './brand-tools-form';
import { OrderForm } from './order-form';
import { TeamDecisionForm } from './team-decision-form';

afterEach(cleanup);

const OK: FormState = { status: 'success', message: 'เรียบร้อย' };
const actionReturning = (state: FormState) =>
  vi.fn<(previous: FormState, form: FormData) => Promise<FormState>>().mockResolvedValue(state);
const sent = (action: ReturnType<typeof actionReturning>) => {
  const form = action.mock.calls.at(-1)?.[1];
  return form === undefined ? [] : [...form.entries()];
};

describe('TeamDecisionForm', () => {
  const show = (
    state: FormState = OK,
    overrides: Partial<Parameters<typeof TeamDecisionForm>[0]> = {},
  ) => {
    const action = actionReturning(state);
    render(
      <TeamDecisionForm
        action={action}
        canPass
        canApprove
        canSendBack
        needsListening
        sendBackLabel="ขอให้แก้"
        {...overrides}
      />,
    );
    return action;
  };

  it('passes the piece to the client once the clip was heard', async () => {
    const user = userEvent.setup();
    const action = show();
    await user.click(screen.getByRole('checkbox', { name: /ฟังเสียงจนจบแล้ว/ }));
    await user.click(screen.getByRole('button', { name: 'ผ่าน ส่งให้ลูกค้า' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(sent(action)).toEqual([
      ['soundHeard', 'yes'],
      ['decision', 'pass_to_client'],
    ]);
  });

  it('sends back with the words, and shows what is missing on the field', async () => {
    const user = userEvent.setup();
    const action = show({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { comment: 'กรุณาบอกว่าต้องแก้ไขอะไร' },
    });
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้' }));
    expect(action).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'ส่งให้ทีมแก้' }));
    expect(await screen.findByText('กรุณาบอกว่าต้องแก้ไขอะไร')).toBeTruthy();
    expect(screen.getByLabelText('อยากให้แก้ตรงไหน').getAttribute('aria-invalid')).toBe('true');
    expect(sent(action)).toContainEqual(['decision', 'request_changes']);
  });

  it('offers only the moves there are', () => {
    show(OK, { canPass: false, canApprove: false, canSendBack: false, needsListening: false });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('keeps approving for the client behind its own explanation', async () => {
    const user = userEvent.setup();
    const action = show();
    await user.click(screen.getByText('ลูกค้าให้เราตัดสินแทน'));
    await user.click(screen.getByRole('button', { name: 'อนุมัติแทนลูกค้า' }));
    await screen.findByRole('status');
    expect(sent(action)).toContainEqual(['decision', 'approve']);
  });
});

describe('OrderForm', () => {
  it('orders all three kinds unless one is unticked', async () => {
    const user = userEvent.setup();
    const action = actionReturning(OK);
    render(<OrderForm action={action} />);
    await user.type(screen.getByLabelText('อยากทำเรื่องอะไร'), 'เซ็ตใหม่');
    await user.click(screen.getByRole('checkbox', { name: 'สตอรี่ 9:16' }));
    await user.click(screen.getByRole('button', { name: 'ส่งเข้าคิวผลิต' }));
    await screen.findByRole('status');
    expect(sent(action)).toEqual([
      ['title', 'เซ็ตใหม่'],
      ['files', 'clip'],
      ['files', 'feed'],
      ['audience', 'b2c'],
      ['detail', ''],
    ]);
  });

  it('says on the group when no kind is chosen', async () => {
    const user = userEvent.setup();
    const message = 'เลือกไฟล์อย่างน้อยหนึ่งแบบ';
    render(
      <OrderForm
        action={actionReturning({ status: 'error', message: 'x', fieldErrors: { files: message } })}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'ส่งเข้าคิวผลิต' }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole('group').getAttribute('aria-describedby')).toBe('order-files-error');
  });
});

describe('BrandToolsForm', () => {
  it('starts from the saved switches and sends the ticked ones', async () => {
    const user = userEvent.setup();
    const action = actionReturning(OK);
    render(<BrandToolsForm action={action} tools={['booking']} />);
    await user.click(screen.getByRole('checkbox', { name: /^การจอง/ }));
    await user.click(screen.getByRole('checkbox', { name: /^โฆษณา/ }));
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await screen.findByRole('status');
    expect(sent(action)).toEqual([['tools', 'ads']]);
  });
});
