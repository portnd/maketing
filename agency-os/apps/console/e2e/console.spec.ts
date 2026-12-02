import { expect, test, type Page } from '@playwright/test';
import { E2E } from './env';

/** Signs in on the development Keycloak's own login page, as a person would. */
async function signIn(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await expect(page).toHaveURL(
    /localhost:58180\/realms\/agency-os\/protocol\/openid-connect\/auth/,
  );
  await page.locator('#username').fill(E2E.username);
  await page.locator('#password').fill(E2E.password);
  await page.locator('#kc-login').click();
}

test('a team member signs in, manages a Brand Brain document and signs out', async ({
  page,
  context,
}) => {
  // Any Content-Security-Policy violation (a blocked script, style or form) fails the journey.
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text());
  });

  await signIn(page);

  // One tenant: the console goes straight to it.
  await expect(page).toHaveURL(/\/t\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'แบรนด์', level: 1 })).toBeVisible();
  await expect(page.getByText('E2E tenant · เจ้าของเอเจนซี่')).toBeVisible();

  // The browser holds only an opaque, HttpOnly session cookie, and no token reaches the page.
  // Only the console's cookies: on localhost the browser also keeps Keycloak's (another port).
  const cookies = await context.cookies(`${E2E.consoleUrl}/auth/callback`);
  const session = cookies.find((cookie) => cookie.name === 'aos_session');
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Lax');
  expect(session?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(cookies.some((cookie) => cookie.value.startsWith('eyJ'))).toBe(false);
  expect(await page.content()).not.toContain('eyJ');

  // Security headers on every page.
  const response = await page.reload();
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toMatch(
    /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
  );
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('same-origin');
  expect(headers['x-powered-by']).toBeUndefined();

  // Create a brand.
  const brandName = `แบรนด์ทดสอบ ${String(Date.now())}`;
  await page.getByLabel('ชื่อแบรนด์').fill(brandName);
  await page.getByRole('button', { name: 'สร้างแบรนด์' }).click();
  await expect(page.getByRole('status')).toContainText(`สร้างแบรนด์ "${brandName}" แล้ว`);
  await page.getByRole('link', { name: brandName }).click();
  await expect(page.getByRole('heading', { name: brandName, level: 1 })).toBeVisible();

  // Validation errors appear on the field and keep what was typed.
  await page.getByLabel('เนื้อหา').fill('คอร์ส Sound Healing สำหรับองค์กร ราคา 15,000 บาทต่อครั้ง');
  await page.getByRole('button', { name: 'เพิ่มเอกสาร' }).click();
  await expect(page.getByText('กรุณากรอกชื่อเอกสาร')).toBeVisible();
  await expect(page.getByLabel('เนื้อหา')).toHaveValue(/ราคา 15,000 บาท/);

  // Add the document; without a worker in this test it stays waiting to be embedded.
  await page.getByLabel('ชื่อเอกสาร').fill('บริการสำหรับองค์กร');
  await page.getByRole('button', { name: 'เพิ่มเอกสาร' }).click();
  await expect(page.getByRole('status')).toContainText('เพิ่มเอกสาร "บริการสำหรับองค์กร" แล้ว');
  const item = page.getByRole('listitem').filter({ hasText: 'บริการสำหรับองค์กร' });
  await expect(item).toContainText('กำลังเตรียมให้ค้นหา');
  await expect(item).toContainText('เอกสารบริการ');

  // Erase it (PDPA): permanent, with a legal reason.
  await item.getByText('ลบ', { exact: true }).click();
  await expect(item).toContainText('กู้คืนไม่ได้');
  await item.getByLabel('เหตุผลในการลบ').selectOption('ingested_in_error');
  await item.getByRole('button', { name: 'ยืนยันการลบถาวร' }).click();
  await expect(page.getByText('ยังไม่มีเอกสาร')).toBeVisible();

  // The other sections render for a new brand.
  await page.getByRole('link', { name: 'โปรไฟล์แบรนด์' }).click();
  await expect(page.getByText('ยังไม่มีโปรไฟล์')).toBeVisible();
  await page.getByRole('link', { name: 'คิวอนุมัติ' }).click();
  await expect(page.getByRole('heading', { name: 'คิวอนุมัติ', level: 1 })).toBeVisible();

  // Sign out ends the console session and the single sign-on session.
  await page.getByRole('button', { name: 'ออกจากระบบ' }).click();
  await expect(page).toHaveURL(`${E2E.consoleUrl}/auth/signed-out`);
  await expect(page.getByRole('heading', { name: 'ออกจากระบบแล้ว' })).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'aos_session')).toBe(false);
  await page.goto('/');
  await expect(page.locator('#username')).toBeVisible();
  expect(violations).toEqual([]);
});

test('a team member connects Search Console to a brand, then pauses and resumes it', async ({
  page,
}) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/t\/[0-9a-f-]{36}$/);
  const brandName = `แบรนด์ข้อมูล ${String(Date.now())}`;
  await page.getByLabel('ชื่อแบรนด์').fill(brandName);
  await page.getByRole('button', { name: 'สร้างแบรนด์' }).click();
  await page.getByRole('link', { name: brandName }).click();
  await page.getByRole('link', { name: 'ข้อมูลการตลาด' }).click();
  await expect(page.getByText('ยังไม่ได้เชื่อมแหล่งข้อมูล')).toBeVisible();
  await expect(page.getByText('sync@agency-os-e2e.iam.gserviceaccount.com')).toHaveCount(2);

  // A wrong format is explained on the field, without a round trip to the API.
  await page.getByLabel('Property ของ Search Console').fill('example.com');
  await page.getByRole('button', { name: 'เชื่อม Search Console' }).click();
  await expect(
    page.getByText('ใช้รูปแบบ https://example.com/ หรือ sc-domain:example.com'),
  ).toBeVisible();

  const property = `sc-domain:e2e-${String(Date.now())}.example.com`;
  await page.getByLabel('Property ของ Search Console').fill(property);
  await page.getByRole('button', { name: 'เชื่อม Search Console' }).click();
  await expect(page.getByRole('status')).toContainText('เชื่อม Search Console แล้ว');
  const item = page.getByRole('listitem').filter({ hasText: property });
  await expect(item).toContainText('ดึงข้อมูลอยู่');
  await expect(item).toContainText('รอดึงข้อมูลครั้งแรก');

  await item.getByRole('button', { name: 'หยุดดึงข้อมูล' }).click();
  await expect(item).toContainText('หยุดไว้');
  await item.getByRole('button', { name: 'ดึงข้อมูลต่อ' }).click();
  await expect(item).toContainText('ดึงข้อมูลอยู่');

  // GA4: a Measurement ID (G-…) is the classic mistake; the form says what to use instead.
  await page.getByLabel('Property ID ของ GA4').fill('G-ABC123');
  await page.getByRole('button', { name: 'เชื่อม GA4' }).click();
  await expect(page.getByText(/ใช้ Property ID ที่เป็นตัวเลข/)).toBeVisible();
  const propertyId = String(Date.now()).slice(-9);
  await page.getByLabel('Property ID ของ GA4').fill(propertyId);
  await page.getByRole('button', { name: 'เชื่อม GA4' }).click();
  const ga4 = page.getByRole('listitem').filter({ hasText: `properties/${propertyId}` });
  await expect(ga4).toContainText('Google Analytics 4');
  await expect(ga4).toContainText('รอดึงข้อมูลครั้งแรก');

  // The report tab: nothing synced yet, so the week is flagged incomplete and nothing is anomalous.
  await page.getByRole('link', { name: 'รายงาน', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'สรุปรายสัปดาห์' })).toBeVisible();
  await expect(page.getByText('ข้อมูลสัปดาห์นี้ยังไม่ครบ', { exact: false })).toBeVisible();
  await expect(page.getByText('ยังไม่มีข้อมูล', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('rowheader', { name: 'คลิกจาก Google Search' })).toBeVisible();
  await expect(page.getByText('ไม่มีความผิดปกติที่รอรับทราบ')).toBeVisible();
  await page.getByRole('link', { name: '← สัปดาห์ก่อน' }).click();
  await expect(page).toHaveURL(/\/reports\?week=\d{4}-\d{2}-\d{2}$/);
});

test('returns to the page the user asked for, but never to another site', async ({ page }) => {
  await signIn(page, `/auth/login?returnTo=${encodeURIComponent('https://evil.example/')}`);
  await expect(page).toHaveURL(/localhost:53000\/t\/[0-9a-f-]{36}$/);

  const tenantPath = new URL(page.url()).pathname;
  await page.context().clearCookies();
  await signIn(page, `${tenantPath}/approvals`);
  await expect(page).toHaveURL(`${E2E.consoleUrl}${tenantPath}/approvals`);
});

test('refuses a callback that this browser did not start', async ({ page }) => {
  await page.goto('/auth/callback?code=forged&state=forged');
  await expect(page).toHaveURL(/\/auth\/error\?reason=expired$/);
  await expect(page.getByText('ขั้นตอนเข้าสู่ระบบหมดเวลาหรือถูกเปิดซ้ำ')).toBeVisible();
});

test('signs out only on POST', async ({ request }) => {
  const response = await request.get('/auth/logout', { maxRedirects: 0 });
  expect(response.status()).toBe(405);
});

test('shows the not-found page for a tenant the user does not belong to', async ({ page }) => {
  await signIn(page, '/t/01938f3e-0000-7000-8000-00000000dead');
  await expect(page.getByRole('heading', { name: 'ไม่พบหน้านี้' })).toBeVisible();
});
