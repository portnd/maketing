'use client';

import type { ReactNode } from 'react';
import { Button } from '../ui/components';

/**
 * Anything a page did not handle. Shows no error details: in production Next.js replaces the
 * message anyway, and the digest lets the server log be found.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}): ReactNode {
  return (
    <main className="mx-auto mt-24 max-w-md rounded-lg border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold">เกิดข้อผิดพลาด</h1>
      <p className="mt-2 text-sm text-slate-600">ระบบไม่สามารถแสดงหน้านี้ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง</p>
      {error.digest === undefined ? null : (
        <p className="mt-2 text-xs text-slate-400">รหัสอ้างอิง {error.digest}</p>
      )}
      <Button className="mt-6" onClick={reset}>
        ลองใหม่
      </Button>
    </main>
  );
}
