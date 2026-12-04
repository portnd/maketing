import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AcceptInvitationForm } from '../../ui/forms/provisioning-forms';
import { acceptInvitationAction, previewInvitationAction } from '../provisioning-actions';

export const metadata: Metadata = { title: 'รับคำเชิญ', referrer: 'no-referrer' };

/**
 * Accepting a one-time invite link (ADR 0045). Public: the invitee has no account yet. The token
 * is in the link's fragment (`/invite#…`), read in the browser and posted to a Server Action, so
 * it never appears in a URL the server sees.
 */
export default function InvitePage(): ReactNode {
  return (
    <main className="mx-auto mt-16 max-w-lg px-4">
      <h1 className="mb-6 text-2xl font-semibold">Agency OS · รับคำเชิญ</h1>
      <AcceptInvitationForm preview={previewInvitationAction} accept={acceptInvitationAction} />
    </main>
  );
}
