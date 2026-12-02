# Engineering Standards — Agency OS

> **สถานะ:** v1.0 · มีผลบังคับใช้ 2026-12-01
> **ใช้กับ:** โค้ด, schema, infra และ prompt ทุกชิ้นใน Agency OS ไม่มีข้อยกเว้น
> **การเบี่ยงเบนจากมาตรฐาน:** ต้องมี ADR ใน `docs/adr/` และได้รับการอนุมัติก่อน merge
> **เป้าหมาย:** ระบบระดับ enterprise ที่ปลอดภัย ถูกต้อง ดูแลได้ยาวและเร็ว ไม่ใช่แค่ "ใช้งานได้"

---

## 1. ลำดับความสำคัญเมื่อต้องเลือก

1. **Security & data integrity** — ข้อมูลลูกค้าต้องไม่รั่ว ไม่ปน และไม่เสียหาย
2. **Correctness** — ทำงานถูกต้องในทุกกรณี รวมถึงกรณีขอบและกรณีผิดพลาด
3. **Maintainability** — คนที่มาทีหลังอ่าน แก้ และทดสอบได้ง่าย
4. **Performance** — ผ่าน performance budget ในข้อ 7
5. **Delivery speed** — เร็วได้ด้วยการจัดลำดับงาน ไม่ใช่ด้วยการลดคุณภาพ

ถ้า quality gate ไม่ผ่าน **วันส่งงานเลื่อนได้ แต่คุณภาพลดไม่ได้**

---

## 2. สถาปัตยกรรม

- **Modular monolith** แบ่งตาม bounded context (เช่น `identity-access`, `tenancy`, `brand-brain`, `conversation`, `booking`, `pipeline`) แยกเป็น service ก็ต่อเมื่อมีตัวเลขยืนยันว่าจำเป็น และต้องมี ADR
- **Hexagonal architecture** ภายในแต่ละ module:
  - `domain/` — entity, value object และ domain rule เป็นโค้ดบริสุทธิ์ ไม่มี I/O ไม่ import framework
  - `application/` — use case ที่ประสานงาน domain กับ port ตรวจสิทธิ์ และกำหนดขอบเขต transaction
  - `infrastructure/` — adapter ไปยัง DB, API ภายนอก, LLM และ queue
  - `interface/` — HTTP route, Temporal workflow/activity และ CLI
- **Dependency rule** บังคับด้วย `dependency-cruiser` ใน CI: `domain` ห้าม import `application` หรือ `infrastructure` และ module ห้าม import ไส้ในของ module อื่น ใช้ได้เฉพาะ public API ของ module นั้น
- **ห้ามเข้าถึงตารางของ module อื่นโดยตรง** สื่อสารผ่าน application service หรือ domain event (transactional outbox)
- **I/O ภายนอกทุกอย่างผ่าน port** เพื่อให้เปลี่ยน adapter และ mock ใน unit test ได้
- **Config** อ่านจาก environment และ validate ด้วย Zod ตอน start ถ้าผิดให้ fail ทันที ห้ามอ่าน `process.env` กระจายในโค้ด
- **Composition root** เดียวต่อ app ประกอบ dependency อย่างชัดเจน ไม่ใช้ service locator หรือ global singleton

---

## 3. TypeScript

- `strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`
- ESLint `typescript-eslint` ชุด `strict-type-checked` + `stylistic-type-checked` และ Prettier ห้ามมี warning ค้าง
- ห้ามใช้ `any`, `as` ที่ไม่ผ่านการตรวจ, non-null assertion (`!`) และ `@ts-ignore` (ใช้ `@ts-expect-error` พร้อมเหตุผลได้เฉพาะใน test)
- **Branded types** สำหรับ ID ทุกชนิด (`TenantId`, `BrandId`, `BookingId`) เพื่อกันการส่ง ID ผิดประเภท
- **เงิน** เก็บเป็นจำนวนเต็มหน่วยย่อย (สตางค์) คู่กับรหัสสกุลเงิน ห้ามใช้ floating point
- **เวลา** เก็บเป็น UTC (`timestamptz`) แสดงผลเป็น `Asia/Bangkok` และ inject `Clock` เสมอ ห้ามเรียก `new Date()` ตรงใน domain/application
- **Error handling:** ความล้มเหลวที่คาดได้ใช้ `Result<T, E>` แบบมี type ส่วน exception ใช้เฉพาะ bug หรือสถานะที่กู้คืนไม่ได้ มี error code catalog กลาง และห้ามส่งรายละเอียดภายในหรือ stack trace ให้ client
- Validate input ทุกจุดที่ข้อมูลเข้าระบบ (HTTP, webhook, queue, ผลลัพธ์จาก LLM และ API ภายนอก) ด้วย Zod
- ฟังก์ชันสั้น ทำหน้าที่เดียว ตั้งชื่อตามภาษาธุรกิจ (ubiquitous language) และคอมเมนต์อธิบาย "ทำไม" ไม่ใช่ "ทำอะไร"

---

## 4. Database (PostgreSQL)

### 4.1 Migration
- **SQL-first**: migration เป็นไฟล์ SQL ที่มีเลขลำดับ ผ่าน code review และเดินหน้าอย่างเดียว (forward-only)
- เปลี่ยน schema แบบ **expand → migrate → contract** เพื่อไม่ให้ระบบหยุด
- Lint migration ด้วย `squawk` ใน CI (กันการ lock ตารางนาน, การเพิ่ม column แบบ NOT NULL ที่ไม่ปลอดภัย และการสร้าง index แบบไม่ `CONCURRENTLY`)
- Type ของ query generate จาก schema จริง (Kysely + codegen) ห้ามเขียน type ซ้ำด้วยมือ

### 4.2 Naming & Structure
- `snake_case`, ชื่อตารางเป็นพหูพจน์, PK `id uuid` (UUIDv7 สร้างใน application เพื่อ index locality ที่ดี)
- ทุกตารางของลูกค้ามี `tenant_id uuid NOT NULL` และทุกตารางมี `created_at` / `updated_at timestamptz NOT NULL`
- Soft delete (`deleted_at`) ใช้เฉพาะที่มีเหตุผลทางธุรกิจหรือกฎหมาย
- ใช้ `NOT NULL` เป็นค่าเริ่มต้น, FK ทุกความสัมพันธ์พร้อม `ON DELETE` ที่ระบุชัด, `CHECK` constraint สำหรับ invariant และ unique constraint ต้องรวม `tenant_id`
- ค่าที่เป็นชุดตัวเลือกใช้ lookup table หรือ `CHECK` ไม่ใช้ PG `ENUM` เพราะแก้ไขภายหลังยาก
- ข้อมูล time-series ขนาดใหญ่ (เช่น performance รายวัน) ทำ partition รายเดือน

### 4.3 Multi-tenancy & Row-Level Security
- เปิด `ENABLE` และ `FORCE ROW LEVEL SECURITY` ทุกตารางของลูกค้า
- Application เชื่อมต่อด้วย role ที่ **ไม่มี** `BYPASSRLS` และไม่ใช่ owner ของตาราง
- กำหนด tenant ด้วย `set_config('app.tenant_id', $1, true)` ภายใน transaction เท่านั้น
- **Tenant isolation test suite** วนตรวจทุกตารางที่มี `tenant_id` อัตโนมัติ ตารางใหม่ที่ไม่มี policy จะทำให้ CI fail

### 4.4 Performance & Safety
- ทุก FK ต้องมี index และ composite index ขึ้นต้นด้วย `tenant_id`
- Query ใหม่ที่อยู่บน hot path ต้องแนบผล `EXPLAIN (ANALYZE, BUFFERS)` ใน PR
- ห้าม `SELECT *`, ห้าม N+1 และใช้ keyset pagination แทน `OFFSET`
- Transaction ต้องสั้น **ห้ามเรียก network (API, LLM) ระหว่าง transaction** ใช้ outbox แทน
- ตั้ง `statement_timeout`, `lock_timeout` และ `idle_in_transaction_session_timeout` ต่อ role
- ใช้ connection pooler (RDS Proxy หรือ PgBouncer) และกำหนดขนาด pool อย่างตั้งใจ

### 4.5 ข้อมูลส่วนบุคคลและข้อมูลอ่อนไหว
- ทุก column ที่เป็นข้อมูลส่วนบุคคลต้องติด tag ใน data catalog (`docs/data-catalog.md`) พร้อมระยะเวลาเก็บและฐานทางกฎหมาย (PDPA)
- OAuth token, API key และข้อมูลอ่อนไหวเข้ารหัสระดับ application ด้วย envelope encryption (AWS KMS)
- มีงานอัตโนมัติสำหรับลบ/ทำให้ไม่ระบุตัวตนตาม retention policy และรองรับคำขอลบข้อมูลของเจ้าของข้อมูล

---

## 5. Security

- เป้าหมาย **OWASP ASVS Level 2** ทั้งระบบ และ **Level 3** สำหรับ authentication, authorization, secrets และการเข้ารหัส
- **Authentication:** OIDC ผ่าน managed IdP, บังคับ MFA สำหรับพนักงาน, session อายุสั้น และรองรับ SSO/SCIM สำหรับลูกค้าองค์กร
- **Authorization:** deny by default ทุก use case ตรวจทั้ง role และ tenant scope และมี authorization test ครบทุก endpoint (ทั้งกรณีอนุญาตและไม่อนุญาต)
- Query แบบ parameterized เท่านั้น, encode output, ตั้ง CSP แบบ strict, security headers ครบ และป้องกัน CSRF สำหรับ cookie-based auth
- **Secrets:** ห้ามอยู่ในโค้ดหรือไฟล์ที่ commit ใช้ AWS Secrets Manager พร้อม rotation และ `gitleaks` scan ทุก commit
- **Webhook:** ตรวจ signature, กัน replay ด้วย timestamp + nonce และประมวลผลแบบ idempotent
- **Rate limiting** ต่อ tenant, ต่อผู้ใช้ และต่อ IP พร้อมจำกัดขนาด request
- **Audit log** แบบ append-only และ tamper-evident (hash chain) บันทึกทุกการกระทำของคนและ agent ที่มีผลต่อข้อมูล เงิน หรือการเผยแพร่
- **Supply chain:** lockfile, Renovate, `osv-scanner`, SBOM ต่อ release, pin GitHub Actions ด้วย commit SHA และ scan container ด้วย Trivy
- **Infra:** IaC scan ด้วย Checkov, least-privilege IAM, encryption at rest และ in transit ทุกที่ และไม่มี resource สาธารณะโดยไม่ได้ตั้งใจ

### 5.1 Security สำหรับ LLM และ Agent
- เนื้อหาจากภายนอกทั้งหมด (เว็บ, แชตลูกค้า, อีเมล, ไฟล์) เป็น **untrusted data** ห้ามให้ข้อความในนั้นสั่งการ agent ได้ (ป้องกัน prompt injection)
- Agent แต่ละตัวมี **tool allowlist** ของตัวเอง และใช้สิทธิ์น้อยที่สุด
- ห้ามใส่ secret ใน prompt และลดข้อมูลส่วนบุคคลให้เหลือเท่าที่จำเป็น (redact ก่อนส่งเมื่อทำได้)
- Output ของ LLM ที่นำไปใช้ต่อต้อง validate ด้วย schema เสมอ
- การกระทำที่ออกสู่ภายนอก (ส่งข้อความ, เผยแพร่, ใช้เงิน) ต้องผ่าน approval gate ตาม autonomy level และมี kill switch แยกต่อ tenant ต่อ agent

---

## 6. Testing — ทุกฟังก์ชันต้องมีเทสต์ ทุกครั้ง

**กฎ:** ฟังก์ชันที่เขียนเสร็จต้องมีเทสต์ใน change เดียวกัน รันผ่าน และรายงานผลจริง PR ที่ไม่มีเทสต์จะไม่ถูก merge

| ชั้น | เครื่องมือ | ข้อกำหนด |
|---|---|---|
| Unit | Vitest | ทุก exported function และ use case ครอบคลุม happy path, edge case และ error case |
| Property-based | fast-check | logic เรื่องเงิน, ตารางเวลา, availability, dedupe และ parser |
| Integration | Vitest + Testcontainers | ใช้ Postgres, Valkey และ Temporal test environment จริง **ห้าม mock DB** |
| Tenant isolation | suite อัตโนมัติ | ทุกตารางที่มี `tenant_id` |
| Authorization | suite ต่อ endpoint | ทั้งกรณีที่ต้องอนุญาตและต้องปฏิเสธ |
| Contract | recorded fixtures (MSW) | ทุก connector + smoke test กับ API จริงใน staging ตามรอบเวลา |
| E2E | Playwright | user journey สำคัญ เช่น จองผ่าน LINE, อนุมัติงาน และดูรายงาน |
| Performance | k6 | endpoint และ workflow สำคัญก่อนปล่อย engine ใหม่ |
| Mutation | Stryker | package ของ domain หลัก (รันทุกคืน) |
| LLM eval | eval harness + golden dataset | ทุก agent มี ≥ 50 เคสพร้อม threshold ถ้าคะแนนตกต่ำกว่าเกณฑ์จะ merge ไม่ได้ (ข้อยกเว้นตาม ADR 0030: ระหว่างที่ไม่มี agent ฝั่ง server ทำงานใน production ให้รัน eval เองผ่าน `llm-evals.yml` ก่อนเปิด agent และหลังแก้ prompt, dataset หรือ runtime) |

**เกณฑ์ขั้นต่ำ**
- Coverage รวม ≥ 85% (lines และ branches) และห้ามลดลงจาก main
- Package ของ domain ≥ 95% coverage และ mutation score ≥ 80%
- เทสต์ต้อง deterministic: inject `Clock` และ `Random`, ไม่ใช้ network จริงใน unit/integration และไม่มี flaky test (เทสต์ที่ flaky ต้องแก้ภายใน 24 ชั่วโมง)
- ตั้งชื่อเทสต์ตามพฤติกรรม เช่น `rejects booking when practitioner is unavailable`

---

## 7. Performance Budgets

| รายการ | Budget |
|---|---|
| API อ่านข้อมูล | p95 < 200 ms |
| API เขียนข้อมูล | p95 < 400 ms |
| Query DB บน hot path | p95 < 50 ms |
| Webhook ตอบรับ (ack) | < 1 s แล้วประมวลผลต่อแบบ async |
| ตอบแชตลูกค้าผ่าน LINE (รวม LLM) | p95 < 6 s |
| Portal / Console | LCP < 2.5 s, INP < 200 ms, CLS < 0.1 |

- งานที่ใช้เวลาเกิน 1 วินาที หรือเรียก LLM / API ภายนอก ต้องทำเป็น **Temporal workflow** แบบ async
- กลยุทธ์ cache ต้องเขียนชัดพร้อมวิธี invalidate
- LLM: model routing ตามความยากของงาน, prompt caching, batching, streaming และบันทึกต้นทุนทุก call ลง cost ledger

---

## 8. Workflow การพัฒนา

- **Trunk-based development**: branch อายุสั้น, PR เล็ก (แนวทาง < 400 บรรทัด), Conventional Commits
- ทุก PR ต้องผ่าน CI ทั้งหมด และได้ approval ≥ 1 คน ส่วนเรื่อง auth, RLS, secrets, การเงิน และ migration ต้องได้ ≥ 2 คนตาม `CODEOWNERS`
- การตัดสินใจเชิงสถาปัตยกรรมทุกเรื่องต้องมี ADR
- ฟีเจอร์ใหม่ปล่อยผ่าน feature flag และเปิดทีละ tenant
- **Threat model** อัปเดตทุกครั้งที่เพิ่ม engine, connector หรือช่องทางรับข้อมูลใหม่

### 8.1 CI Gates (ทุก PR)
`format` → `lint` → `typecheck` → `dependency-cruiser` → `unit` → `integration` → `coverage gate` → `squawk` → `gitleaks` → `Semgrep` + `CodeQL` → `osv-scanner` → `Checkov` → `build` → `Trivy` (`LLM evals` รันแยกตามสั่งผ่าน `llm-evals.yml` ตาม ADR 0030)

### 8.2 CD
- Deploy ไป staging อัตโนมัติ → E2E + smoke → อนุมัติ → production แบบ rolling/blue-green พร้อม rollback อัตโนมัติเมื่อ health check หรือ SLO ไม่ผ่าน
- Migration รันแยกก่อน deploy app ตามหลัก expand-contract

---

## 9. Observability & Operations

- **OpenTelemetry** สำหรับ traces, metrics และ logs โดยมี correlation ID ต่อเนื่องจาก HTTP → workflow → LLM call → API ภายนอก
- Log เป็น JSON มีโครงสร้าง และ **redact ข้อมูลส่วนบุคคลและ secret อัตโนมัติ**
- LLM tracing ผ่าน Langfuse (prompt, output, ต้นทุน, latency และ eval score)
- **SLO:** availability ≥ 99.9% สำหรับ API และ webhook และ alert ผูกกับ SLO ไม่ใช่ทุก error
- **DR:** RPO ≤ 5 นาที (PITR), RTO ≤ 1 ชั่วโมง, Multi-AZ และทดสอบกู้คืนทุกไตรมาส
- ทุก engine มี runbook และทุก incident มี postmortem แบบ blameless ภายใน 5 วันทำการ
- Penetration test จากภายนอกก่อนเปิดให้ลูกค้าใช้งาน production และทุก 6 เดือน

---

## 10. Definition of Done (ทุก change)

- [ ] โค้ดตามข้อ 2–3 และผ่าน lint/typecheck โดยไม่มี warning
- [ ] **มีเทสต์ครบทุกฟังก์ชันที่เพิ่มหรือแก้ รันผ่านในเครื่องและใน CI**
- [ ] ตรวจ security แล้ว: authorization, tenant isolation, input validation, secrets และ prompt injection (ถ้าเกี่ยวกับ LLM)
- [ ] ตรวจ performance แล้ว: index, N+1, งานช้าแยกไป async และ query plan บน hot path
- [ ] Migration ผ่าน squawk และเป็นแบบ backward-compatible
- [ ] Log, metric และ trace ครบ และไม่มีข้อมูลส่วนบุคคลใน log
- [ ] อัปเดตเอกสาร (README ของ package, OpenAPI, ADR, runbook และ data catalog) ตามที่เกี่ยวข้อง
- [ ] Eval ของ agent ผ่าน threshold (ถ้าเกี่ยวข้อง)

---

### Changelog
- **2026-12-01** — v1.0 มาตรฐานฉบับแรก
