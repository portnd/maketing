/** Mirrors the CHECK constraint on core.memberships.role. */
export const ROLES = [
  'agency_owner',
  'strategist',
  'creative',
  'engineer',
  'performance',
  'ops',
  'client_admin',
  'client_approver',
  'client_viewer',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'tenant.read',
  'audit.verify',
  'approval.read',
  'approval.decide',
  'brand.read',
  'brand.write',
  'brand.profile.approve',
  'brand.erase',
  'analytics.read',
  'analytics.manage',
  'booking.read',
  'booking.write',
  'booking.manage',
  'booking.customer.read',
  'pipeline.read',
  'pipeline.write',
  'pipeline.approve',
  'content.read',
  'content.write',
  'content.approve',
  'feedback.read',
  'feedback.write',
  'feedback.approve',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Role → permission grants. Deny by default: a permission not listed here is
 * not granted, and every new permission must be added explicitly per role.
 */
/*
 * Brand Brain (ADR 0024):
 * - brand.read: everyone on the account reads brand knowledge and searches it.
 * - brand.write: people who author brand material (agency strategy and creative, the client admin).
 * - brand.profile.approve: the sign-off ACTION_PLAN §8.1 requires: the Creative Director side
 *   (agency_owner, creative) and the client side (client_admin, client_approver).
 * - brand.erase: PDPA erasure. The client is the data controller, so its admin can erase; the
 *   agency owner can act on a client's written instruction.
 *
 * Analytics (ADR 0028, 0034):
 * - analytics.read: everyone who reads the brand sees its data connections and their sync state,
 *   its reports (daily, SEO, weekly summary) and the anomalies found on its metrics.
 * - analytics.manage: connecting, pausing and resuming data sources and acknowledging anomalies:
 *   the people who run the account's marketing (agency_owner, strategist, performance) and the
 *   client's admin, whose accounts they are.
 *
 * Booking (ADR 0032):
 * - booking.read: the schedule, catalogue and free slots, without personal data (a booking shows a
 *   customer id only). Everyone who runs or follows the account; not creative, whose work does not
 *   need the client's appointments.
 * - booking.write: requesting, confirming, rescheduling, cancelling and closing bookings, and
 *   adding customers (write-only: their data is sealed and not shown back). The booking desk: ops
 *   on the agency side, the client admin on the client side, and the agency owner.
 * - booking.manage: services, prices, providers, areas, working hours, time off and the
 *   cancellation policy. The same people: they run the client's operations.
 * - booking.customer.read: opens customers' personal data (name, phone, LINE ID, home address),
 *   every read audited. Only those who must contact the customer or send a provider to the home
 *   (ACTION_PLAN §3.3, §8.4 "accessible only to those assigned"): ops, the client admin and the
 *   agency owner. Strategy, performance and engineering work from bookings without it.
 *
 * B2B pipeline (ADR 0036). Contacts are personal data, so access follows need, not seniority:
 * - pipeline.read: the people who run the brand's sales and its account (agency_owner,
 *   strategist, creative, ops) and the client, whose pipeline it is (client_admin,
 *   client_approver, client_viewer). Not engineer or performance: operating the platform and
 *   buying media need no prospect names, emails or phone numbers.
 * - pipeline.write: records accounts, contacts, deals, drafts and opt-outs and marks what was
 *   sent: the people who do the selling (agency_owner, strategist, ops) and client_admin. Not
 *   creative: copy is drafted in chat and reviewed, deals and opt-outs are sales records.
 * - pipeline.approve: signs off outreach and proposals before a person sends them (ACTION_PLAN
 *   §4.4, L2): agency_owner and strategist for the agency, client_admin and client_approver
 *   for the client, whose name and prices go out. Not ops or creative: proposals commit prices.
 *
 * Content (ADR 0037, autonomy L1: AI drafts, a person approves everything):
 * - content.read: everyone who reads the brand sees its content board, calendar and results.
 * - content.write: the people who author brand material (as brand.write): drafting, submitting
 *   for review, scheduling, marking published and recording results.
 * - content.approve: the sign-off before anything goes out, by the same people who approve the
 *   Brand Profile (brand.profile.approve): the Creative Director side (agency_owner, creative)
 *   and the client side (client_admin, client_approver).
 *
 * Feedback Loop (ADR 0038). Questions are stored de-identified; an approved gap document becomes
 * knowledge Brand Brain answers customers from:
 * - feedback.read: everyone who reads the brand sees the weekly groups, topics and drafts.
 * - feedback.write: records unanswered questions, names and merges topics, drafts and submits gap
 *   documents: the people who author brand material (as brand.write) and ops, who answer
 *   customers on LINE and at the booking desk and so hear what the documents lack.
 * - feedback.approve: lets a drafted document into Brand Brain. A new permission rather than
 *   brand.write: brand.write is the authors' permission (strategist and client_admin draft with
 *   it), while this is a sign-off on facts and claims the agent will repeat to customers. It
 *   mirrors brand.profile.approve and content.approve: the Creative Director side (agency_owner,
 *   creative) and the client side (client_admin, client_approver), whose business it describes.
 *   client_approver signs off without being able to write, as for the Brand Profile.
 */
const GRANTS: Readonly<Record<Role, readonly Permission[]>> = {
  agency_owner: [
    'tenant.read',
    'audit.verify',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'brand.profile.approve',
    'brand.erase',
    'analytics.read',
    'analytics.manage',
    'booking.read',
    'booking.write',
    'booking.manage',
    'booking.customer.read',
    'pipeline.read',
    'pipeline.write',
    'pipeline.approve',
    'content.read',
    'content.write',
    'content.approve',
    'feedback.read',
    'feedback.write',
    'feedback.approve',
  ],
  strategist: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'analytics.read',
    'analytics.manage',
    'booking.read',
    'pipeline.read',
    'pipeline.write',
    'pipeline.approve',
    'content.read',
    'content.write',
    'feedback.read',
    'feedback.write',
  ],
  creative: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'brand.profile.approve',
    'analytics.read',
    'pipeline.read',
    'content.read',
    'content.write',
    'content.approve',
    'feedback.read',
    'feedback.write',
    'feedback.approve',
  ],
  // Engineers operate the platform; they do not approve or author client-facing material.
  engineer: [
    'tenant.read',
    'audit.verify',
    'approval.read',
    'brand.read',
    'analytics.read',
    'booking.read',
    'content.read',
    'feedback.read',
  ],
  performance: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'analytics.read',
    'analytics.manage',
    'booking.read',
    'content.read',
    'feedback.read',
  ],
  // Ops runs the booking desk (the schedule, the catalogue, contacting customers) and keeps the
  // B2B pipeline's records; it does not approve outreach or proposals.
  ops: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'analytics.read',
    'booking.read',
    'booking.write',
    'booking.manage',
    'booking.customer.read',
    'pipeline.read',
    'pipeline.write',
    'content.read',
    'feedback.read',
    'feedback.write',
  ],
  client_admin: [
    'tenant.read',
    'audit.verify',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'brand.profile.approve',
    'brand.erase',
    'analytics.read',
    'analytics.manage',
    'booking.read',
    'booking.write',
    'booking.manage',
    'booking.customer.read',
    'pipeline.read',
    'pipeline.write',
    'pipeline.approve',
    'content.read',
    'content.write',
    'content.approve',
    'feedback.read',
    'feedback.write',
    'feedback.approve',
  ],
  client_approver: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.profile.approve',
    'analytics.read',
    'booking.read',
    'pipeline.read',
    'pipeline.approve',
    'content.read',
    'content.approve',
    'feedback.read',
    'feedback.approve',
  ],
  client_viewer: [
    'tenant.read',
    'approval.read',
    'brand.read',
    'analytics.read',
    'booking.read',
    'pipeline.read',
    'content.read',
    'feedback.read',
  ],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function roleGrants(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}
