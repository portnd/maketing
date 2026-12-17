'use client';

import type { ReactNode } from 'react';
import { IDLE, type FormState } from '../../server/actions/form-state';
import { BRAND_TOOLS } from '../../server/actions/inputs';
import type { Brand } from '../../server/api/client';
import { Button } from '../components';
import { FormNotice } from './form-notice';
import { useActionForm, type FormAction } from './use-action-form';

const TOOL: Readonly<Record<(typeof BRAND_TOOLS)[number], readonly [string, string]>> = {
  booking: ['การจอง', 'รับจองคิวผ่านระบบนี้ ถ้าแบรนด์จองผ่าน LINE อย่างเดียวไม่ต้องเปิด'],
  pipeline: ['ลูกค้าองค์กร', 'ติดตามบริษัทที่กำลังคุย ใบเสนอราคา และดีล'],
  ads: ['โฆษณา', 'ดูผลและงบโฆษณา ใช้ได้เมื่อเชื่อมบัญชีโฆษณาแล้ว'],
};

/** Switches the extra tools in this brand's menus (ADR 0056), for the team and the client. */
export function BrandToolsForm({
  action,
  tools,
}: {
  readonly action: FormAction<FormState>;
  readonly tools: Brand['tools'];
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE, null);
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-3"
      aria-label="เครื่องมือที่แบรนด์ใช้"
      noValidate
    >
      {BRAND_TOOLS.map((tool) => {
        const [name, about] = TOOL[tool];
        return (
          <label key={tool} className="flex items-start gap-3 py-1 text-sm">
            <input
              type="checkbox"
              name="tools"
              value={tool}
              defaultChecked={tools.includes(tool)}
              aria-describedby={`tool-${tool}`}
              className="mt-0.5 size-5 accent-accent"
            />
            <span>
              <span className="block font-medium text-slate-900">{name}</span>
              <span id={`tool-${tool}`} className="block text-slate-600">
                {about}
              </span>
            </span>
          </label>
        );
      })}
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึก'}
      </Button>
    </form>
  );
}
