/**
 * A research run that keeps every D13 rule (client #1's market, Thai), for the checker's tests and
 * as the reference shape of the launch_research eval's output. Each test breaks one rule.
 */
import type { ResearchOutput } from '../src/domain/research-check.js';

export function cleanResearchOutput(): ResearchOutput {
  return {
    evidence: [
      {
        sourceType: 'search_console',
        method: 'first_party',
        dataset: 'Search Console 90 days to 2026-12-01',
        excerpt: 'คำค้นที่มีคำว่า "ราคา" ได้ impression มากที่สุด',
      },
      {
        sourceType: 'pantip',
        method: 'chat_web',
        sourceUrl: 'https://pantip.com/topic/42000001',
        excerpt: 'กระทู้ถามว่าซาวด์บาธที่บ้านต้องเตรียมพื้นที่แค่ไหน และราคาต่อครั้งเท่าไร',
      },
      {
        sourceType: 'competitor_site',
        method: 'chat_web',
        sourceUrl: 'https://rival.example/corporate',
        excerpt: 'คู่แข่งมีหน้าแพ็กเกจองค์กรพร้อมราคาต่อคน',
      },
      {
        sourceType: 'serp',
        method: 'chat_web',
        sourceUrl: 'https://www.google.com/search?q=sound+bath+bangkok',
        excerpt: 'ผลค้นหาหน้าแรกเป็นหน้าบริการ 6 จาก 10 และมี Maps',
      },
    ],
    findings: [
      { statement: 'คนอยากรู้ราคาก่อนตัดสินใจจอง', evidence: [0, 1] },
      { statement: 'HR ต้องการแพ็กเกจที่ระบุราคาต่อคน', evidence: [2] },
    ],
    personas: [
      {
        name: 'คนทำงานที่อยากพัก',
        description: 'ทำงานในเมือง เครียดสะสม อยากพักผ่อนลึกที่บ้าน',
        cta: 'จอง session ที่บ้าน',
      },
    ],
    keywords: [
      { query: 'ซาวด์บาธ ราคา', source: 'search_console' },
      { query: 'sound bath bangkok', source: 'chat_recorded', evidence: 3 },
    ],
    competitorGaps: [
      {
        competitor: 'Rival Studio',
        pageUrl: 'https://rival.example/corporate',
        topic: 'ราคาแพ็กเกจองค์กร',
        evidence: 2,
      },
    ],
    opportunities: [
      { title: 'ซาวด์บาธที่บ้าน ราคาเท่าไหร่', excluded: false, evidence: [0, 1] },
      {
        title: 'ซาวด์บาธรักษาโรคนอนไม่หลับ',
        angle: 'ใช้มุมพักผ่อนอย่างลึกแทน',
        excluded: true,
        evidence: [1],
      },
    ],
  };
}
