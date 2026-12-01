import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { buttonClass } from '../../../ui/components';

export const metadata: Metadata = { title: 'เข้าสู่ระบบไม่สำเร็จ' };

const MESSAGES: Readonly<Record<string, string>> = {
  expired: 'ขั้นตอนเข้าสู่ระบบหมดเวลาหรือถูกเปิดซ้ำ กรุณาเริ่มใหม่',
  denied: 'การเข้าสู่ระบบถูกยกเลิก',
  failed: 'ไม่สามารถยืนยันการเข้าสู่ระบบได้ กรุณาลองใหม่',
};

export default async function LoginErrorPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly reason?: string | string[] }>;
}): Promise<ReactNode> {
  const { reason } = await searchParams;
  const message = (typeof reason === 'string' ? MESSAGES[reason] : undefined) ?? MESSAGES['failed'];
  return (
    <main className="mx-auto mt-24 max-w-md rounded-lg border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold">เข้าสู่ระบบไม่สำเร็จ</h1>
      <p className="mt-2 text-sm text-slate-600">{message}</p>
      <a href="/auth/login" className={`${buttonClass()} mt-6`}>
        เข้าสู่ระบบอีกครั้ง
      </a>
    </main>
  );
}
