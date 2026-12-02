import { redirect } from 'next/navigation';

/** `/portal` alone: the home page picks the tenant (or goes straight to the only one). */
export default function PortalIndexPage(): never {
  redirect('/');
}
