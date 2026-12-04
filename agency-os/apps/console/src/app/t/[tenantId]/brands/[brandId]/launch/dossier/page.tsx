import { redirect } from 'next/navigation';

/** The dossier moved to the brand research tab (ADR 0047); old links land there. */
export default async function LaunchDossierRedirect({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<never> {
  const { tenantId, brandId } = await params;
  redirect(`/t/${tenantId}/brands/${brandId}/research/dossier`);
}
