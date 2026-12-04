// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { programView } from '../../test/launch-fixtures';
import { ProgramStatus } from './research-view';

afterEach(cleanup);

describe('ProgramStatus', () => {
  it('shows a program collecting research with its prompt, and no decision form', () => {
    render(<ProgramStatus view={programView()} decide={<p>decide</p>} />);
    const stages = screen.getByRole('list', { name: 'ขั้นของงานวิจัยแบรนด์' });
    expect(within(stages).getByText(/กำลังเก็บข้อมูลวิจัย · ขั้นปัจจุบัน/)).toBeTruthy();
    expect(screen.getByText('ขอบเขตงานวิจัยฉบับที่ 1')).toBeTruthy();
    expect(
      screen.getByText('งานวิจัยทำใน Claude ด้วยพรอมต์ research_market_and_audience'),
    ).toBeTruthy();
    expect(screen.queryByText('decide')).toBeNull();
  });

  it('shows submitted research waiting with the decision form', () => {
    render(
      <ProgramStatus
        view={programView(
          {
            stage: 'submitted',
            openGate: 'research_approved',
            openApprovalId: '01938f3e-0000-7000-8000-0000000000f1',
            submittedDossierVersion: 2,
          },
          { prompt: null, waitingOn: 'research_approval' },
        )}
        decide={<p>decide</p>}
      />,
    );
    expect(screen.getByText('รออนุมัติ: Research Dossier')).toBeTruthy();
    expect(screen.getByText(/รอ agency_owner หรือ strategist/)).toBeTruthy();
    expect(screen.getByText('decide')).toBeTruthy();
    expect(screen.getByText(/Dossier ที่ส่งล่าสุด ฉบับที่ 2/)).toBeTruthy();
  });

  it('shows approved research shared with every engine', () => {
    render(
      <ProgramStatus
        view={programView(
          { stage: 'approved', submittedDossierVersion: 2, approvedDossierVersion: 2 },
          { prompt: null },
        )}
        decide={null}
      />,
    );
    expect(screen.getByText(/Dossier ที่อนุมัติ ฉบับที่ 2/)).toBeTruthy();
    expect(screen.getByText(/ทุก engine/)).toBeTruthy();
  });

  it('explains research not started yet', () => {
    render(<ProgramStatus view={{ ...programView(), program: null, scope: null }} decide={null} />);
    expect(screen.getByText(/ยังไม่เริ่มงานวิจัยแบรนด์/)).toBeTruthy();
    expect(screen.queryByText(/ขั้นปัจจุบัน/)).toBeNull();
  });
});
