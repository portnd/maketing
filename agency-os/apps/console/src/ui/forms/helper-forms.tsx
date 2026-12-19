'use client';

import { useState, type ReactNode } from 'react';
import type { HelperKeyState } from '../../server/actions/content-production-handlers';
import { DEFAULT_HELPER_NAME } from '../../server/actions/content-inputs';
import { IDLE } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Connecting the computer that starts Claude (ADR 0062). The key comes back from the API only in
 * that answer, so it is shown here once, with a copy button, and never again.
 */

/** The new computer's key: copy it into the helper on that computer. */
export function HelperKeyNotice({ state }: { readonly state: HelperKeyState }): ReactNode {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  if (state.status !== 'connected') return <FormNotice state={state} />;
  return (
    <div role="status" className="space-y-2 rounded-md bg-ok-soft px-3 py-3 text-sm text-ok">
      <p className="font-semibold">{state.message}</p>
      <p>ใช้ครั้งเดียว ปิดหน้านี้แล้วจะไม่เห็นอีก</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          aria-label="รหัสของเครื่อง"
          value={state.token}
          className={`${INPUT_CLASS} font-mono text-xs`}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
        />
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            navigator.clipboard.writeText(state.token).then(
              () => {
                setCopied('yes');
              },
              () => {
                setCopied('no');
              },
            );
          }}
        >
          {copied === 'yes' ? 'คัดลอกแล้ว' : 'คัดลอกรหัส'}
        </Button>
      </div>
      {copied === 'no' ? <p>คัดลอกไม่ได้ ลองเลือกรหัสแล้วคัดลอกเอง</p> : null}
    </div>
  );
}

export function ConnectHelperForm({
  action,
}: {
  readonly action: FormAction<HelperKeyState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm<HelperKeyState>(
    action,
    IDLE,
    'connected',
  );
  const error = fieldError(state, 'name');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <Field
        id="helper-name"
        label="ชื่อเครื่อง"
        hint="ไว้ดูว่าเครื่องไหนเป็นเครื่องไหน เว้นว่างได้"
        error={error}
      >
        <input
          id="helper-name"
          name="name"
          maxLength={80}
          placeholder={DEFAULT_HELPER_NAME}
          className={INPUT_CLASS}
          {...describedBy('helper-name', error)}
        />
      </Field>
      <HelperKeyNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังเชื่อม…' : 'เชื่อมเครื่องที่มี Claude'}
      </Button>
    </form>
  );
}
