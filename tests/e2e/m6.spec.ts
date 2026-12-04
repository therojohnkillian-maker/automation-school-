/** M6 PLC programming: ladder editor, monitoring, forcing, and template T6. */
import { test, expect, chromium } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = 'http://localhost:4173/automation-school-/';
const executablePath = process.env.CHROME_PATH || undefined;
const SHOTS = process.env.SHOTS;
test.setTimeout(180_000);

async function open(width = 1366) {
  const dir = mkdtempSync(join(tmpdir(), 'as-m6-'));
  const ctx = await chromium.launchPersistentContext(dir, { viewport: { width, height: 900 }, executablePath });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE);
  await p.getByText('I understand this app is for training only').click();
  await p.getByRole('button', { name: 'Create trainer profile' }).click();
  await expect(p.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return { p, errors, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('M6 L1: finish the start/stop rung in the ladder editor and pass the checks', async () => {
  const { p, errors, close } = await open();
  await p.goto(`${BASE}#/learn/m6-l1/build`);
  await p.getByRole('button', { name: 'Check my program' }).click();
  await expect(p.getByRole('alert')).toContainText('seal-in');
  // Seal-in: parallel branch on START, tag KM1.
  await p.getByRole('button', { name: 'NO contact START' }).click();
  await p.getByRole('button', { name: '+ parallel branch' }).click();
  await p.getByLabel('Contact tag').fill('KM1');
  // STOP and OL_OK in series (NO contacts: the buttons are wired NC).
  const rung1 = p.getByRole('region', { name: 'Rung 1' });
  await rung1.getByRole('button', { name: '+ contact in series' }).click();
  await p.getByLabel('Contact tag').fill('STOP');
  await rung1.getByRole('button', { name: '+ contact in series' }).click();
  await p.getByLabel('Contact tag').fill('OL_OK');
  await p.getByRole('button', { name: 'Download to PLC and RUN' }).click();
  await expect(p.locator('.plc-mode.run')).toBeVisible();
  const start = p.locator('[data-control="M:START"]');
  await start.dispatchEvent('pointerdown');
  await p.waitForTimeout(300);
  await start.dispatchEvent('pointerup');
  await expect(p.getByRole('button', { name: /output COIL KM1, rung TRUE/ })).toBeVisible();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/m6-build.png`, fullPage: true });
  await p.getByRole('button', { name: 'Check my program' }).click();
  await expect(p.getByText(/checks passed/)).toBeVisible();
  await p.getByRole('button', { name: 'Next: write it on your own' }).click();
  await expect(p.getByText('Part 2 of 2')).toBeVisible();
  expect(errors).toEqual([]);
  await close();
});

test('M6 L2 show and break: monitor timers, force an input, phone layout', async () => {
  const { p, errors, close } = await open(412);
  await p.goto(`${BASE}#/learn/m6-l2/show`);
  const start = p.locator('[data-control="M:START"]');
  await start.dispatchEvent('pointerdown');
  await p.waitForTimeout(300);
  await start.dispatchEvent('pointerup');
  await expect(p.locator('.tasks li.done')).toHaveCount(1);
  await expect(p.locator('.tasks li.done')).toHaveCount(2, { timeout: 8000 });
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/m6-show-phone.png`, fullPage: true });
  await p.goto(`${BASE}#/learn/m6-l2/break`);
  await p.getByRole('button', { name: 'Force I0.2 TRUE' }).click();
  await expect(p.locator('tr.forced')).toHaveCount(1);
  await p.getByRole('button', { name: 'Remove force on I0.2' }).click();
  await expect(p.locator('tr.forced')).toHaveCount(0);
  await p.getByRole('button', { name: 'I found the fault…' }).click();
  await expect(p.getByRole('dialog')).toContainText('Counter C1 preset is 50');
  expect(errors).toEqual([]);
  await close();
});

test('T6 duty/standby: program, test sheet and break tabs work', async () => {
  const { p, errors, close } = await open();
  await p.goto(`${BASE}#/templates/t6-duty-standby`);
  await expect(p.getByRole('heading', { name: /T6 · Duty\/standby pump station/ })).toBeVisible();
  await p.getByRole('tab', { name: 'Program' }).click();
  await p.locator('[data-control="M:AUTO"]').click();
  await expect(p.getByRole('button', { name: /S1 AUTO: ON/ })).toBeVisible();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/t6-program.png`, fullPage: true });
  await p.getByRole('tab', { name: 'Test sheet' }).click();
  await p.locator('#ts-r1').selectOption('yes');
  await p.locator('li', { has: p.locator('#ts-r1') }).getByRole('button', { name: 'Check' }).click();
  await expect(p.locator('li', { has: p.locator('#ts-r1') }).getByText('Pass')).toBeVisible();
  await p.getByRole('tab', { name: 'Break it' }).click();
  await expect(p.getByRole('button', { name: 'I found the fault…' })).toBeVisible();
  await p.getByRole('tab', { name: 'Model answer' }).click();
  await p.getByRole('button', { name: 'Show the model answer' }).click();
  await expect(p.getByText('Model program')).toBeVisible();
  expect(errors).toEqual([]);
  await close();
});
