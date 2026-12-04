import { playbookGuide } from '@agency-os/onboarding/contract';

/**
 * Wording every prompt shares about the brand's business-model playbook (ADR 0049): the
 * conversions, CTA wording and channels come from the playbook, and the claim rules from the
 * brand's claim packs, never from one vertical.
 */

/** Every playbook as text, from the onboarding contract. */
export const PLAYBOOK_GUIDE = playbookGuide();

/** The claim rules by pack, for every prompt that writes copy for the brand. */
export const CLAIM_PACK_RULES = `Claim rules by the brand's claimPacks (get_brand_profile; a brand with businessModel null has health_wellness):
- Always: never make a claim the profile's guardrails.prohibitedClaims or playbook.prohibitedClaimSeeds forbid, never guarantee results, and avoid every voice.avoidTerms word.
- health_wellness: no cure or treatment of any illness or symptom, no effect on a named medical condition (insomnia/นอนไม่หลับ, depression, pain, blood pressure), no replacing medical care, no guaranteed or numeric results, no pseudo-science as fact. Describe the experience instead. For health questions (pregnancy, conditions, medication), say to consult a doctor first unless the brand's own material says more.
- financial_return: savings, payback and returns only as estimates with the assumptions behind them (โดยประมาณ, ประมาณการ, ขึ้นอยู่กับการใช้ไฟจริง); never a guaranteed payback (คืนทุนแน่นอน), a zero electricity bill (ค่าไฟเป็นศูนย์), a guaranteed return (การันตีผลตอบแทน) or a guaranteed buyback.
- regulated_finance: never guaranteed or risk-free returns (ไม่มีความเสี่ยง, risk-free).`;
