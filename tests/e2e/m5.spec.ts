/** M5 VFDs: commissioning from factory settings, control wiring, and template T5. */
import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = 'http://localhost:4173/automation-school-/';
const executablePath = process.env.CHROME_PATH || undefined;
test.setTimeout(180_000);

async function open() {
  const dir = mkdtempSync(join(tmpdir(), 'as-m5-'));
  const ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 1366, height: 900 }, executablePath });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE);
  await p.getByText('I understand this app is for training only').click();
  await p.getByRole('button', { name: 'Create trainer profile' }).click();
  await expect(p.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return { p, errors, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const probe = async (p: Page, a: string, b: string, mode: string) => {
  await p.getByRole('button', { name: mode, exact: true }).click();
  await p.locator(`[data-term="${a}"]`).first().click();
  await p.locator(`[data-term="${b}"]`).first().click();
};
const fill = async (p: Page, label: string, value: string) => {
  const f = p.getByLabel(label, { exact: true });
  await f.fill(value);
  await f.blur();
};

test('M5 L1: commission the drive from factory settings', async () => {
  const { p, errors, close } = await open();
  await p.goto(`${BASE}#/learn/m5-l1/build`);
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByRole('alert')).toContainText('4.6 A');
  await fill(p, 'Motor rated current', '4.6');
  await fill(p, 'Motor rated speed', '1430');
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByRole('alert')).toContainText('acceleration');
  await fill(p, 'Acceleration time (0 → rated Hz)', '10');
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByRole('alert')).toContainText('overvoltage');
  await fill(p, 'Deceleration time (rated Hz → 0)', '20');
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByText(/checks passed/)).toBeVisible();
  expect(errors).toEqual([]);
  await close();
});

test('M5 L2 show: run switch, speed pot voltage on AI1; T5 opens with its test sheet', async () => {
  const { p, errors, close } = await open();
  await p.goto(`${BASE}#/learn/m5-l2/show`);
  await p.locator('[data-control="S1:toggle"]').click();
  await expect(p.locator('.tasks li').first()).toContainText('Done', { timeout: 15_000 });
  await probe(p, 'T1:AI1', 'T1:AGND', 'DC volts');
  await expect(p.getByTestId('meter-reading')).toHaveText(/4\.9 V=|5\.0 V=/);
  await expect(p.locator('.tasks li').nth(1)).toContainText('Done');
  await p.goto(`${BASE}#/templates/t5-vfd-pid`);
  await expect(p.getByText(/washdown pump/i).first()).toBeVisible();
  await p.getByRole('tab', { name: 'Test sheet' }).click();
  await expect(p.locator('#ts-r1')).toBeVisible();
  await p.getByRole('tab', { name: 'Model answer' }).click();
  await p.getByRole('button', { name: 'Show the model answer' }).click();
  await expect(p.locator('table.matrix')).toContainText('40.8 Hz');
  expect(errors).toEqual([]);
  await close();
});
