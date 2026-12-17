'use client';

import { useState, type ReactNode } from 'react';
import { Button } from './components';

/** Copies a caption for pasting into a post, and says whether the browser allowed it. */
export function CopyButton({
  text,
  label,
}: {
  readonly text: string;
  readonly label: string;
}): ReactNode {
  const [result, setResult] = useState('');
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => {
              setResult('คัดลอกแล้ว');
            },
            () => {
              setResult('คัดลอกไม่ได้ ลองเลือกข้อความแล้วคัดลอกเอง');
            },
          );
        }}
      >
        {label}
      </Button>
      <span role="status" className="text-sm text-slate-600">
        {result}
      </span>
    </span>
  );
}
