'use client';

import { useState, useTransition, type ReactNode } from 'react';
import type { ConnectState } from '../../server/actions/content-publishing-handlers';
import { IDLE } from '../../server/actions/form-state';
import { Button, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';

/**
 * Connects a Facebook Page and its Instagram account. The token stays in this form's memory until
 * a Page is connected; the server keeps only that Page's own token, sealed.
 */
export function ChannelConnectForm({
  action,
}: {
  readonly action: (token: string, pageId?: string) => Promise<ConnectState>;
}): ReactNode {
  const [token, setToken] = useState('');
  const [result, setResult] = useState<ConnectState>({ state: IDLE });
  const [pending, startTransition] = useTransition();

  const connect = (pageId?: string) => {
    startTransition(async () => {
      const next = await action(token, pageId);
      setResult(next);
      if (next.state.status === 'success') setToken('');
    });
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        connect();
      }}
    >
      <Field
        id="channel-token"
        label="โทเค็นของเพจ"
        hint="ระบบเก็บเฉพาะสิทธิ์ของเพจที่เลือกแบบเข้ารหัส และยังไม่โพสต์จนกว่าจะกดเปิด"
        error={undefined}
      >
        <input
          id="channel-token"
          type="password"
          autoComplete="off"
          required
          value={token}
          disabled={pending}
          onChange={(event) => {
            setToken(event.target.value);
            setResult({ state: IDLE });
          }}
          className={INPUT_CLASS}
        />
      </Field>
      {result.pages === undefined ? (
        <Button type="submit" disabled={pending}>
          {pending ? 'กำลังตรวจกับ Facebook…' : 'เชื่อมเพจ'}
        </Button>
      ) : (
        <fieldset className="space-y-2" disabled={pending}>
          <legend className="text-sm font-medium text-slate-800">เลือกเพจของแบรนด์นี้</legend>
          {result.pages.map((page) => (
            <Button
              key={page.id}
              variant="secondary"
              className="mr-2"
              onClick={() => {
                connect(page.id);
              }}
            >
              {page.name}
            </Button>
          ))}
        </fieldset>
      )}
      <FormNotice state={result.state} />
    </form>
  );
}
