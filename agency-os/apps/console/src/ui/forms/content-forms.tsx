'use client';

import type { ReactNode } from 'react';
import { IDLE, type FormState } from '../../server/actions/form-state';
import {
  CONTENT_AUDIENCES,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_GOALS,
  CONTENT_LANGUAGES,
  HOOK_TYPES,
  isoToBangkokLocal,
} from '../../server/actions/content-inputs';
import type { ContentItem } from '../../server/api/client';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import {
  contentAudienceLabel,
  contentChannelLabel,
  contentFormatLabel,
  contentGoalLabel,
  contentLanguageLabel,
  hookTypeLabel,
} from '../content-labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Content Engine forms (ADR 0037). The editor creates an idea (no body yet) or a draft and edits
 * either; the reviewer approves or sends back with a comment; the team schedules, marks published
 * with the live URL and records results. The API checks every value again.
 */

type Editable = Pick<
  ContentItem,
  | 'format'
  | 'channel'
  | 'audience'
  | 'language'
  | 'title'
  | 'body'
  | 'hashtags'
  | 'mediaNotes'
  | 'mediaLinks'
  | 'plannedAt'
> &
  Partial<
    Pick<
      ContentItem,
      'goal' | 'hook' | 'hookType' | 'trendSignalIds' | 'variantGroup' | 'variantLabel'
    >
  >;

const NONE = '';
const orNone = (labelOf: (value: string) => string) => (value: string) =>
  value === NONE ? '— ไม่ระบุ —' : labelOf(value);

function Select({
  id,
  name,
  label,
  options,
  defaultValue,
  labelOf,
  error,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly options: readonly string[];
  readonly defaultValue: string;
  readonly labelOf: (value: string) => string;
  readonly error: string | undefined;
}): ReactNode {
  return (
    <Field id={id} label={label} error={error}>
      <select
        id={id}
        name={name}
        defaultValue={defaultValue}
        className={INPUT_CLASS}
        {...describedBy(id, error)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labelOf(option)}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function ContentEditorForm({
  action,
  item,
  submitLabel,
}: {
  readonly action: FormAction<FormState>;
  /** The saved item to edit; a new item when absent. */
  readonly item?: Editable;
  readonly submitLabel: string;
}): ReactNode {
  // A new item clears after saving (the page moves on); an edit keeps what was typed.
  const { state, pending, formRef, onSubmit } = useActionForm(
    action,
    IDLE,
    item === undefined ? 'success' : null,
  );
  const prefix = item === undefined ? 'new-content' : 'edit-content';
  const id = (name: string) => `${prefix}-${name}`;
  const error = (name: string) => fieldError(state, name);
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-4"
      aria-label={item === undefined ? 'สร้างคอนเทนต์' : 'แก้ไขคอนเทนต์'}
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          id={id('format')}
          name="format"
          label="รูปแบบ"
          options={CONTENT_FORMATS}
          defaultValue={item?.format ?? 'caption'}
          labelOf={contentFormatLabel}
          error={error('format')}
        />
        <Select
          id={id('channel')}
          name="channel"
          label="ช่องทาง"
          options={CONTENT_CHANNELS}
          defaultValue={item?.channel ?? 'instagram'}
          labelOf={contentChannelLabel}
          error={error('channel')}
        />
        <Select
          id={id('audience')}
          name="audience"
          label="กลุ่มเป้าหมาย"
          options={CONTENT_AUDIENCES}
          defaultValue={item?.audience ?? 'b2c'}
          labelOf={contentAudienceLabel}
          error={error('audience')}
        />
        <Select
          id={id('language')}
          name="language"
          label="ภาษา"
          options={CONTENT_LANGUAGES}
          defaultValue={item?.language ?? 'th'}
          labelOf={contentLanguageLabel}
          error={error('language')}
        />
      </div>
      <Field id={id('title')} label="หัวข้อ" error={error('title')}>
        <input
          id={id('title')}
          name="title"
          maxLength={200}
          defaultValue={item?.title ?? ''}
          className={INPUT_CLASS}
          {...describedBy(id('title'), error('title'))}
        />
      </Field>
      <Field
        id={id('body')}
        label="เนื้อหา (Markdown)"
        hint={
          item === undefined
            ? 'เว้นว่างไว้เพื่อบันทึกเป็นไอเดีย ห้ามกล่าวอ้างว่ารักษาโรคหรือรับประกันผล'
            : 'ห้ามกล่าวอ้างว่ารักษาโรคหรือรับประกันผล ใส่ข้อความกำกับตามที่แบรนด์กำหนด'
        }
        error={error('body')}
      >
        <textarea
          id={id('body')}
          name="body"
          rows={10}
          maxLength={50_000}
          defaultValue={item?.body ?? ''}
          className={INPUT_CLASS}
          {...describedBy(id('body'), error('body'))}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id={id('hashtags')}
          label="แฮชแท็ก"
          hint="คั่นด้วยช่องว่างหรือจุลภาค ไม่เกิน 30 อัน"
          error={error('hashtags')}
        >
          <input
            id={id('hashtags')}
            name="hashtags"
            defaultValue={(item?.hashtags ?? []).map((tag) => `#${tag}`).join(' ')}
            className={INPUT_CLASS}
            {...describedBy(id('hashtags'), error('hashtags'))}
          />
        </Field>
        <Field
          id={id('plannedAt')}
          label="วันเวลาที่วางแผนเผยแพร่ (เวลาไทย)"
          error={error('plannedAt')}
        >
          <input
            id={id('plannedAt')}
            name="plannedAt"
            type="datetime-local"
            defaultValue={isoToBangkokLocal(item?.plannedAt)}
            className={INPUT_CLASS}
            {...describedBy(id('plannedAt'), error('plannedAt'))}
          />
        </Field>
      </div>
      <Field
        id={id('mediaNotes')}
        label="บันทึกสื่อ"
        hint="ฟุตเทจหรือภาพที่จะใช้ เช่น คลิป session จริงวันที่ เวลา"
        error={error('mediaNotes')}
      >
        <textarea
          id={id('mediaNotes')}
          name="mediaNotes"
          rows={2}
          maxLength={2_000}
          defaultValue={item?.mediaNotes ?? ''}
          className={INPUT_CLASS}
          {...describedBy(id('mediaNotes'), error('mediaNotes'))}
        />
      </Field>
      <Field
        id={id('mediaLinks')}
        label="ลิงก์สื่อ"
        hint="https:// บรรทัดละหนึ่งลิงก์ ไม่เกิน 10 ลิงก์"
        error={error('mediaLinks')}
      >
        <textarea
          id={id('mediaLinks')}
          name="mediaLinks"
          rows={2}
          defaultValue={(item?.mediaLinks ?? []).join('\n')}
          className={INPUT_CLASS}
          {...describedBy(id('mediaLinks'), error('mediaLinks'))}
        />
      </Field>
      <fieldset className="space-y-3 rounded-md border border-slate-200 p-3">
        <legend className="px-1 text-sm font-medium text-slate-700">
          บรีฟสำหรับการเติบโต (เป้าหมายลีด ฮุก เทรนด์ และการทดสอบ A/B)
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            id={id('goal')}
            name="goal"
            label="เป้าหมายลีด"
            options={[NONE, ...CONTENT_GOALS]}
            defaultValue={item?.goal ?? NONE}
            labelOf={orNone(contentGoalLabel)}
            error={error('goal')}
          />
          <Select
            id={id('hookType')}
            name="hookType"
            label="ประเภทฮุก"
            options={[NONE, ...HOOK_TYPES]}
            defaultValue={item?.hookType ?? NONE}
            labelOf={orNone(hookTypeLabel)}
            error={error('hookType')}
          />
        </div>
        <Field id={id('hook')} label="ฮุก (ประโยคเปิด)" hint="ไม่เกิน 300 ตัวอักษร" error={error('hook')}>
          <input
            id={id('hook')}
            name="hook"
            maxLength={300}
            defaultValue={item?.hook ?? ''}
            className={INPUT_CLASS}
            {...describedBy(id('hook'), error('hook'))}
          />
        </Field>
        <Field
          id={id('trendSignalIds')}
          label="รหัสเทรนด์ที่ใช้"
          hint="คัดลอกจากแท็บเติบโต คั่นด้วยช่องว่างหรือจุลภาค ไม่เกิน 5 รายการ"
          error={error('trendSignalIds')}
        >
          <input
            id={id('trendSignalIds')}
            name="trendSignalIds"
            defaultValue={(item?.trendSignalIds ?? []).join(' ')}
            className={INPUT_CLASS}
            {...describedBy(id('trendSignalIds'), error('trendSignalIds'))}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id={id('variantGroup')}
            label="กลุ่มทดสอบ A/B"
            hint="เช่น ny-hook ใช้ชื่อเดียวกันกับทุกเวอร์ชัน"
            error={error('variantGroup')}
          >
            <input
              id={id('variantGroup')}
              name="variantGroup"
              maxLength={60}
              defaultValue={item?.variantGroup ?? ''}
              className={INPUT_CLASS}
              {...describedBy(id('variantGroup'), error('variantGroup'))}
            />
          </Field>
          <Field
            id={id('variantLabel')}
            label="เวอร์ชัน"
            hint="เช่น a หรือ b"
            error={error('variantLabel')}
          >
            <input
              id={id('variantLabel')}
              name="variantLabel"
              maxLength={20}
              defaultValue={item?.variantLabel ?? ''}
              className={INPUT_CLASS}
              {...describedBy(id('variantLabel'), error('variantLabel'))}
            />
          </Field>
        </div>
      </fieldset>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : submitLabel}
      </Button>
    </form>
  );
}

/** Approve, or send back with what to change (the comment is then required). */
export function ContentReviewForm({
  action,
}: {
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'comment');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="ตรวจคอนเทนต์"
      noValidate
    >
      <Field
        id="content-review-comment"
        label="ความเห็นถึงผู้เขียน"
        hint="จำเป็นเมื่อขอให้แก้ไข บอกให้ชัดว่าต้องเปลี่ยนตรงไหน"
        error={error}
      >
        <textarea
          id="content-review-comment"
          name="comment"
          rows={3}
          maxLength={2_000}
          className={INPUT_CLASS}
          {...describedBy('content-review-comment', error)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          อนุมัติ
        </Button>
        <Button
          type="submit"
          name="decision"
          value="request_changes"
          variant="secondary"
          disabled={pending}
        >
          ขอให้แก้ไข
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}

export function ContentScheduleForm({
  action,
  plannedAt,
}: {
  readonly action: FormAction<FormState>;
  readonly plannedAt: string | undefined;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE, null);
  const error = fieldError(state, 'plannedAt');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="ตั้งเวลาเผยแพร่"
      noValidate
    >
      <Field
        id="content-schedule-at"
        label="วันเวลาเผยแพร่ (เวลาไทย)"
        hint="ระบบไม่โพสต์ให้อัตโนมัติ ปฏิทินจะแสดงงานนี้ในเวลาที่ตั้ง"
        error={error}
      >
        <input
          id="content-schedule-at"
          name="plannedAt"
          type="datetime-local"
          defaultValue={isoToBangkokLocal(plannedAt)}
          className={INPUT_CLASS}
          {...describedBy('content-schedule-at', error)}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'ตั้งเวลา'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

export function ContentPublishForm({
  action,
}: {
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const errors = {
    liveUrl: fieldError(state, 'liveUrl'),
    publishedAt: fieldError(state, 'publishedAt'),
  };
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="บันทึกการเผยแพร่"
      noValidate
    >
      <Field
        id="content-live-url"
        label="ลิงก์โพสต์ที่เผยแพร่แล้ว"
        hint="https:// ลิงก์ไปยังโพสต์จริงบนแพลตฟอร์ม"
        error={errors.liveUrl}
      >
        <input
          id="content-live-url"
          name="liveUrl"
          type="url"
          maxLength={2_048}
          className={INPUT_CLASS}
          {...describedBy('content-live-url', errors.liveUrl)}
        />
      </Field>
      <Field
        id="content-published-at"
        label="เผยแพร่เมื่อ (เวลาไทย)"
        hint="เว้นว่างถ้าเพิ่งเผยแพร่"
        error={errors.publishedAt}
      >
        <input
          id="content-published-at"
          name="publishedAt"
          type="datetime-local"
          className={INPUT_CLASS}
          {...describedBy('content-published-at', errors.publishedAt)}
        />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกว่าเผยแพร่แล้ว'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

const METRIC_FIELDS = [
  ['reach', 'การเข้าถึง (reach)'],
  ['engagements', 'การมีส่วนร่วม (ไลก์ คอมเมนต์ แชร์ เซฟ)'],
  ['linkClicks', 'คลิกลิงก์'],
  ['bookings', 'การจองที่มาจากโพสต์นี้'],
] as const;

export function ContentMetricsForm({
  action,
  metrics,
}: {
  readonly action: FormAction<FormState>;
  readonly metrics: ContentItemMetrics | undefined;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE, null);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" aria-label="บันทึกผลลัพธ์" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        {METRIC_FIELDS.map(([name, label]) => {
          const error = fieldError(state, name);
          const fieldId = `content-metric-${name}`;
          return (
            <Field key={name} id={fieldId} label={label} error={error}>
              <input
                id={fieldId}
                name={name}
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                defaultValue={metrics === undefined ? '' : String(metrics[name])}
                className={INPUT_CLASS}
                {...describedBy(fieldId, error)}
              />
            </Field>
          );
        })}
      </div>
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกผลลัพธ์'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

export interface ContentItemMetrics {
  readonly reach: number;
  readonly engagements: number;
  readonly linkClicks: number;
  readonly bookings: number;
}
