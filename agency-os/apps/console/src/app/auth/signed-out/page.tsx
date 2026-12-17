import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { buttonClass } from '../../../ui/components';

export const metadata: Metadata = { title: 'ออกจากระบบแล้ว' };

export default function SignedOutPage(): ReactNode {
  return (
    <main className="mx-auto mt-24 w-[calc(100%-2rem)] max-w-md rounded-lg border border-line bg-panel p-8 text-center">
      <h1 className="text-xl font-semibold">ออกจากระบบแล้ว</h1>
      <p className="mt-2 text-sm text-muted">ปิดหน้าต่างนี้ได้ หรือเข้าสู่ระบบอีกครั้ง</p>
      <a href="/auth/login" className={`${buttonClass()} mt-6`}>
        เข้าสู่ระบบ
      </a>
    </main>
  );
}
