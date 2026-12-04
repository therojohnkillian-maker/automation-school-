/**
 * M4 Equipment protection, and the trainer's open access to every section.
 */
import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = 'http://localhost:4173/automation-school-/';
const executablePath = process.env.CHROME_PATH || undefined;
test.setTimeout(180_000);

async function open() {
  const dir = mkdtempSync(join(tmpdir(), 'as-m4-'));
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

test('trainer: nothing is locked; M4 lessons, steps, placement and templates open straight away', async () => {
  const { p, errors, close } = await open();
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Learn' }).click();
  await expect(p.locator('.lesson-list li', { hasText: 'Locked' })).toHaveCount(0);
  await expect(p.locator('.lesson-list li', { hasText: 'Motor protection: overload relays and thermistors' }).getByRole('link', { name: 'Start' })).toBeVisible();
  await p.goto(`${BASE}#/learn/m4-l3/prove`);
  await expect(p.getByText('Trainer view: every step is open')).toBeVisible();
  await expect(p.locator('.quiz > li').first()).toBeVisible();
  await p.goto(`${BASE}#/placement/m4`);
  await expect(p.locator('.quiz > li').first()).toBeVisible();
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Templates' }).click();
  await expect(p.getByText(/Pass M0 Safety/)).toHaveCount(0);
  expect(errors).toEqual([]);
  await close();
});

test('M4 L1: fix the breaker settings so the motor starts and the cables are protected', async () => {
  const { p, errors, close } = await open();
  await p.goto(`${BASE}#/learn/m4-l1/build`);
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByRole('alert')).toContainText('F1 must carry the heater current');
  await p.getByLabel('Rated current In').first().selectOption('16');
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByRole('alert')).toContainText('type C or D');
  await p.getByLabel('Curve (type)').nth(1).selectOption('C');
  await p.getByLabel('Rated current In').nth(1).selectOption('10');
  await p.getByRole('button', { name: 'Check my wiring' }).click();
  await expect(p.getByText(/checks passed/)).toBeVisible();
  expect(errors).toEqual([]);
  await close();
});

test('M4 L2 show: earthed frame, RCD test button; L3: thermistor chain measured', async () => {
  const { p, errors, close } = await open();
  await p.goto(`${BASE}#/learn/m4-l2/show`);
  await probe(p, 'H1:PE', 'SUP:PE', 'AC volts');
  await expect(p.getByTestId('meter-reading')).toHaveText('0 V~');
  await probe(p, 'H1:L', 'H1:PE', 'AC volts');
  await expect(p.getByTestId('meter-reading')).toHaveText('231 V~');
  await p.locator('[data-control="Q1:test"]').click();
  await expect(p.locator('.tasks li').nth(2)).toContainText('Done');
  await p.locator('[data-control="Q1:toggle"]').click();
  await expect(p.getByRole('button', { name: 'Next: Build ▶' })).toBeEnabled();
  await p.goto(`${BASE}#/learn/m4-l3/show`);
  await p.locator('[data-control="S1:press"]').click();
  await expect(p.locator('.tasks li').first()).toContainText('Done', { timeout: 10_000 });
  await probe(p, 'F3:T1', 'F3:T2', 'Resistance');
  await expect(p.getByTestId('meter-reading')).toHaveText('250.0 Ω');
  expect(errors).toEqual([]);
  await close();
});
