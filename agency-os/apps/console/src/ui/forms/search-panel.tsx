'use client';

import type { ReactNode } from 'react';
import type { SearchState } from '../../server/actions/handlers';
import { Button, describedBy, EmptyState, INPUT_CLASS } from '../components';
import { formatScore } from '../format';
import { documentKindLabel } from '../labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

const IDLE_SEARCH: SearchState = { status: 'idle' };

export function SearchPanel({ action }: { readonly action: FormAction<SearchState> }): ReactNode {
  // Keep the query in the box after searching, so it can be refined.
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE_SEARCH, null);
  const queryError = fieldError(state, 'query');
  return (
    <div className="space-y-5">
      <form
        ref={formRef}
        onSubmit={onSubmit}
        className="flex flex-wrap gap-3"
        noValidate
        role="search"
      >
        <label htmlFor="search-query" className="sr-only">
          สิ่งที่ต้องการค้นหา
        </label>
        <input
          id="search-query"
          name="query"
          required
          maxLength={1000}
          placeholder="เช่น ราคาคอร์สสำหรับองค์กร"
          className={`${INPUT_CLASS} min-w-64 flex-1`}
          {...describedBy('search-query', queryError)}
        />
        <Button type="submit" disabled={pending}>
          {pending ? 'กำลังค้นหา…' : 'ค้นหา'}
        </Button>
        {queryError === undefined ? null : (
          <p id="search-query-error" className="w-full text-xs text-red-700">
            {queryError}
          </p>
        )}
      </form>
      <FormNotice state={state} />
      {state.status === 'results' ? (
        state.hits.length === 0 ? (
          <EmptyState>ไม่พบเนื้อหาที่เกี่ยวข้องกับ &quot;{state.query}&quot;</EmptyState>
        ) : (
          <ol className="space-y-3" aria-label="ผลการค้นหา">
            {state.hits.map((hit, index) => (
              <li
                key={`${hit.documentId}-${String(index)}`}
                className="rounded-md border border-slate-200 p-4"
              >
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-800">{hit.documentTitle}</span>
                  <span>· {documentKindLabel(hit.documentKind)}</span>
                  <span>· ความใกล้เคียง {formatScore(hit.score)}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm text-slate-800">{hit.content}</p>
              </li>
            ))}
          </ol>
        )
      ) : null}
    </div>
  );
}
