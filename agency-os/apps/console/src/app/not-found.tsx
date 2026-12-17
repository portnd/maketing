import type { ReactNode } from 'react';
import Link from 'next/link';
import { buttonClass } from '../ui/components';

export default function NotFound(): ReactNode {
  return (
    <main className="mx-auto mt-24 w-[calc(100%-2rem)] max-w-md rounded-lg border border-line bg-panel p-8 text-center">
      <h1 className="text-xl font-semibold">ไม่พบหน้านี้</h1>
      <p className="mt-2 text-sm text-muted">ข้อมูลอาจถูกลบไปแล้ว หรือคุณไม่มีสิทธิ์เข้าถึง</p>
      <Link href="/" className={`${buttonClass('secondary')} mt-6`}>
        กลับหน้าแรก
      </Link>
    </main>
  );
}
