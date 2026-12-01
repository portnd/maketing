import type { ReactNode } from 'react';
import type { ProfileVersion } from '../server/api/client';
import { Card } from './components';
import { formatPrice } from './format';

type Profile = ProfileVersion['profile'];

const FORMALITY: Readonly<Record<Profile['voice']['formality'], string>> = {
  casual: 'เป็นกันเอง',
  friendly: 'อบอุ่น เป็นมิตร',
  professional: 'มืออาชีพ',
  formal: 'ทางการ',
};

const AUDIENCE: Readonly<Record<Profile['offers'][number]['audience'], string>> = {
  b2b: 'องค์กร (B2B)',
  b2c: 'บุคคล (B2C)',
  both: 'ทั้งองค์กรและบุคคล',
};

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-4">
      <dt className="text-sm font-medium text-slate-600">{label}</dt>
      <dd className="text-sm whitespace-pre-wrap text-slate-900 sm:col-span-3">{children}</dd>
    </div>
  );
}

function List({
  items,
  empty = '-',
}: {
  readonly items: readonly string[];
  readonly empty?: string;
}) {
  if (items.length === 0) return <>{empty}</>;
  return (
    <ul className="list-disc space-y-0.5 pl-5">
      {items.map((item, index) => (
        <li key={`${String(index)}-${item}`}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * A brand profile for review before approval. Everything in it may come from model output, so it
 * is rendered as text only.
 */
export function ProfileView({ profile }: { readonly profile: Profile }): ReactNode {
  return (
    <div className="space-y-6">
      <Card title="ตัวตนของแบรนด์">
        <dl className="divide-y divide-slate-100">
          <Row label="ชื่อ">{profile.identity.name}</Row>
          <Row label="สโลแกน">{profile.identity.tagline ?? '-'}</Row>
          <Row label="จุดยืน">{profile.identity.positioning}</Row>
          <Row label="เรื่องราว">{profile.identity.story ?? '-'}</Row>
        </dl>
      </Card>
      <Card title="น้ำเสียงในการสื่อสาร">
        <dl className="divide-y divide-slate-100">
          <Row label="ลักษณะ">
            <List items={profile.voice.traits} />
          </Row>
          <Row label="ระดับภาษา">{FORMALITY[profile.voice.formality]}</Row>
          <Row label="คำที่ควรใช้">
            <List items={profile.voice.preferredTerms} />
          </Row>
          <Row label="คำที่ห้ามใช้">
            <List items={profile.voice.avoidTerms} />
          </Row>
          <Row label="ภาษา">
            <List items={profile.voice.languages} />
          </Row>
        </dl>
      </Card>
      <Card title="บริการและราคา">
        {profile.offers.length === 0 ? (
          <p className="text-sm text-slate-500">-</p>
        ) : (
          <ul className="space-y-3">
            {profile.offers.map((offer, index) => (
              <li
                key={`${String(index)}-${offer.name}`}
                className="rounded-md border border-slate-200 p-3"
              >
                <p className="font-medium">{offer.name}</p>
                <p className="text-xs text-slate-500">
                  {AUDIENCE[offer.audience]}
                  {offer.price === undefined ? '' : ` · ${formatPrice(offer.price)}`}
                </p>
                <p className="mt-1 text-sm whitespace-pre-wrap">{offer.description}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="กลุ่มเป้าหมายและพื้นที่ให้บริการ">
        <dl className="divide-y divide-slate-100">
          <Row label="กลุ่มเป้าหมาย">
            {profile.audiences.length === 0 ? (
              '-'
            ) : (
              <ul className="space-y-1">
                {profile.audiences.map((audience, index) => (
                  <li key={`${String(index)}-${audience.name}`}>
                    <span className="font-medium">{audience.name}</span>: {audience.description}
                  </li>
                ))}
              </ul>
            )}
          </Row>
          <Row label="พื้นที่ให้บริการ">
            <List items={profile.serviceAreas} />
          </Row>
        </dl>
      </Card>
      <Card title="ข้อห้ามและข้อความที่ต้องมี">
        <dl className="divide-y divide-slate-100">
          <Row label="ห้ามกล่าวอ้าง">
            <List items={profile.guardrails.prohibitedClaims} />
          </Row>
          <Row label="ข้อความที่ต้องแสดง">
            <List items={profile.guardrails.requiredDisclaimers} />
          </Row>
        </dl>
      </Card>
    </div>
  );
}
