/**
 * Interview practice: paste, PDF and photo job adverts, the HR interviewer, the report, offline use and AI mode (mocked).
 */
import { test, expect, chromium, type Page, type BrowserContext } from '@playwright/test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = 'http://localhost:4173/automation-school-/';
const executablePath = process.env.CHROME_PATH || undefined;
const POST = readFileSync(new URL('../fixtures/job-post.txt', import.meta.url), 'utf8');
test.setTimeout(180_000);

const GOOD =
  'When I was on site at my last job, my role was to keep the plant running. I checked the drawings, isolated and locked off, proved dead, then measured and tested ' +
  'the circuit step by step. I found a loose terminal, fixed it, tested the loop with the operator and recorded the result, which meant the line was back in an hour. ' +
  'I learned to always follow the permit and to communicate with the team.';

async function open(viewport = { width: 1366, height: 900 }) {
  const dir = mkdtempSync(join(tmpdir(), 'as-int-'));
  const ctx = await chromium.launchPersistentContext(dir, { viewport, executablePath });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE);
  await p.getByText('I understand this app is for training only').click();
  await p.getByRole('button', { name: 'Create trainer profile' }).click();
  await expect(p.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return { p, ctx, errors, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function toNew(p: Page) {
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Interview' }).click();
  await p.getByRole('link', { name: 'Start a new practice interview' }).click();
}

async function answerAll(p: Page) {
  const report = p.getByRole('heading', { name: 'Interview report' });
  for (let guard = 0; guard < 60; guard++) {
    await expect(p.getByText(/is thinking/)).toHaveCount(0, { timeout: 20_000 });
    if (await report.isVisible()) return;
    const box = p.getByLabel('Your answer');
    const follow = await p.getByRole('button', { name: 'Answer follow-up' }).isVisible();
    const filled = await box
      .fill(follow ? 'I would add that I checked the result and told my supervisor. Do you offer training? What are the next steps?' : `${GOOD} What does a typical day look like? What training do you offer?`, { timeout: 5000 })
      .then(() => true, () => false);
    if (!filled) continue;
    await p.getByRole('button', { name: follow ? 'Answer follow-up' : 'Send answer' }).click();
    await expect(report.or(box.and(p.locator('textarea:placeholder-shown')))).toBeVisible({ timeout: 20_000 });
  }
  throw new Error('interview did not finish');
}

async function makeFile(ctx: BrowserContext, kind: 'pdf' | 'png'): Promise<Buffer> {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 900, height: 1100 });
  const html = `<html><body style="font: 22px Arial; padding: 30px; line-height: 1.4; white-space: pre-wrap">${POST.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</body></html>`;
  await page.setContent(html);
  const buf = kind === 'pdf' ? await page.pdf({ format: 'A4' }) : await page.screenshot({ fullPage: true });
  await page.close();
  return buf;
}

test('paste an advert, check what was found, run a 5-question interview and read the report', async () => {
  const { p, errors, close } = await open();
  await toNew(p);
  await p.getByLabel('Job advert text').fill(POST);
  await p.getByRole('button', { name: /Next: check what Naledi found/ }).click();
  await expect(p.getByLabel('Job title')).toHaveValue('Instrumentation and Automation Technician');
  await expect(p.getByLabel('Company')).toHaveValue('Riverside Minerals (Pty) Ltd');
  await expect(p.getByText('Instrumentation and control loops')).toBeVisible();
  await expect(p.getByText(/asks for 3 years/)).toBeVisible();
  await expect(p.getByText('(suggested for this advert)')).toBeVisible();
  await p.getByRole('radio', { name: /^Hard/ }).check();
  await p.getByLabel(/Number of questions/).fill('5');
  await expect(p.getByText('Number of questions: 5')).toBeVisible();
  await p.getByLabel(/Show feedback after each answer/).check();
  await p.getByRole('button', { name: 'Start the interview' }).click();
  await expect(p.getByText(/Hello, I'm Naledi/)).toBeVisible();
  await expect(p.getByText('Question 1 of 5')).toBeVisible();
  await expect(p.getByText('Tell me about yourself.')).toBeVisible();
  // A one-line answer gets a follow-up question from the interviewer.
  await p.getByLabel('Your answer').fill('I am a technician.');
  await p.getByRole('button', { name: 'Send answer' }).click();
  await expect(p.getByRole('button', { name: 'Answer follow-up' })).toBeVisible();
  // Reopening the page keeps the follow-up waiting.
  const here = p.url();
  await p.waitForTimeout(500); // let the save to the device finish
  await p.reload();
  await p.getByRole('button', { name: /^SD Trainer/ }).click();
  await p.goto(here);
  await expect(p.getByRole('button', { name: 'Answer follow-up' })).toBeVisible({ timeout: 10_000 });
  await p.getByRole('button', { name: 'Skip follow-up' }).click();
  await expect(p.locator('.feedback')).toContainText(/Needs work|Good|Strong/);
  await p.getByRole('button', { name: 'Skip question' }).click();
  await answerAll(p);
  await expect(p.getByRole('heading', { name: /^Overall: \d+%/ })).toBeVisible();
  await expect(p.locator('.report-list > li')).toHaveCount(5);
  await expect(p.getByText('Not answered.').or(p.getByText('Skipped.')).first()).toBeVisible();
  await p.locator('.report-list details summary').first().click();
  await expect(p.locator('.report-list details').first()).toContainText(/minute|role|skills/);
  await p.getByRole('link', { name: 'All interviews' }).click();
  await expect(p.locator('.people li')).toContainText('Instrumentation and Automation Technician');
  await expect(p.locator('.people li')).toContainText(/score \d+%/);
  expect(errors).toEqual([]);
  await close();
});

test('read the advert from a PDF and from a photo (on-device text recognition)', async () => {
  const { p, ctx, errors, close } = await open();
  const pdf = await makeFile(ctx, 'pdf');
  const png = await makeFile(ctx, 'png');
  await toNew(p);
  await p.locator('#post-file').setInputFiles({ name: 'advert.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(p.getByText(/Read \d+ words from advert.pdf/)).toBeVisible({ timeout: 30_000 });
  await expect(p.getByLabel('Job advert text')).toHaveValue(/Instrumentation and Automation Technician/);
  await p.getByLabel('Job advert text').fill('');
  await p.locator('#post-file').setInputFiles({ name: 'advert.png', mimeType: 'image/png', buffer: png });
  await expect(p.getByText(/Read \d+ words from advert.png/)).toBeVisible({ timeout: 120_000 });
  await expect(p.getByLabel('Job advert text')).toHaveValue(/Instrumentation/);
  await p.getByRole('button', { name: /Next: check what Naledi found/ }).click();
  await expect(p.getByText('PLC programming')).toBeVisible();
  expect(errors).toEqual([]);
  await close();
});

test('works offline on a phone', async () => {
  const { p, ctx, errors, close } = await open({ width: 412, height: 900 });
  await p.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, { timeout: 30_000 }).catch(() => undefined);
  await ctx.setOffline(true);
  await p.reload();
  await p.getByRole('button', { name: /^SD Trainer/ }).click();
  await expect(p.getByText(/Everything still works and saves on this device/)).toBeVisible();
  await toNew(p);
  await p.getByLabel('Job advert text').fill(POST);
  await p.getByRole('button', { name: /Next: check what Naledi found/ }).click();
  await p.getByLabel(/Number of questions/).fill('5');
  await p.getByRole('button', { name: 'Start the interview' }).click();
  await answerAll(p);
  await expect(p.getByRole('heading', { name: /^Overall/ })).toBeVisible();
  await ctx.setOffline(false);
  expect(errors).toEqual([]);
  await close();
});

test('AI mode: trainer switches it on; questions and feedback come from the (mocked) API; failures fall back to offline', async () => {
  const { p, errors, close } = await open();
  let calls = 0;
  let fail = false;
  await p.route('https://api.anthropic.com/v1/messages', async (route) => {
    calls++;
    const body = route.request().postDataJSON() as { messages: { content: { type: string; text?: string }[] }[] };
    expect(route.request().headers()['x-api-key']).toBe('sk-ant-test-key-0123456789abcdef');
    if (fail) return route.fulfill({ status: 500, body: '{}' });
    const prompt = body.messages[0].content.map((c) => c.text ?? '').join('');
    const json = prompt.includes('Write exactly')
      ? {
          title: 'Instrument Technician',
          company: 'Riverside Minerals',
          questions: [
            { category: 'motivation', text: 'Tell me about yourself.', keyPoints: [{ label: 'Background', any: ['site'] }, { label: 'Goal', any: ['learn'] }], model: 'Give a short summary of your background, skills and why this role fits you well.' },
            { category: 'technical', text: 'How would you check a HART pressure transmitter?', keyPoints: [{ label: 'Isolate', any: ['isolat'] }, { label: 'Points', any: ['points'] }], model: 'Permit, isolate and vent, connect a calibrator, check several points up and down, adjust, record.' },
            { category: 'safety', text: 'What do you do before opening an Ex d enclosure?', keyPoints: [{ label: 'Permit', any: ['permit'] }, { label: 'Gas test', any: ['gas'] }], model: 'Get the permit, isolate, gas test, wait for the enclosure to cool and follow the certificate.' },
            { category: 'behavioural', text: 'Tell me about a time you worked under pressure.', keyPoints: [{ label: 'Situation', any: ['when'] }, { label: 'Result', any: ['result'] }], model: 'Use STAR with a real breakdown example, showing you stayed safe and methodical.' },
            { category: 'closing', text: 'Do you have any questions for us?', keyPoints: [{ label: 'Role', any: ['training'] }, { label: 'Next', any: ['next steps'] }], model: 'Ask about the team, training and the next steps in the process.' },
          ],
        }
      : { score: 72, strengths: ['Clear safety steps'], improve: ['Give a measured result'], followUp: calls === 3 ? 'What exactly did you measure?' : null };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(json) }] }) });
  });
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await p.getByLabel('Anthropic API key').fill('sk-ant-test-key-0123456789abcdef');
  await p.getByRole('button', { name: 'Save key' }).click();
  await p.getByLabel(/Allow AI mode/).check();
  await expect(p.getByText('Saved on this device.')).toBeVisible();
  await toNew(p);
  await p.getByLabel('Job advert text').fill(POST);
  await p.getByRole('button', { name: /Next: check what Naledi found/ }).click();
  await p.getByLabel(/Number of questions/).fill('5');
  await p.getByLabel(/Use AI mode for this interview/).check();
  await p.getByRole('button', { name: 'Start the interview' }).click();
  await expect(p.getByText('AI mode', { exact: false }).first()).toBeVisible();
  await expect(p.getByText('Tell me about yourself.')).toBeVisible();
  await p.getByLabel('Your answer').fill(GOOD);
  await p.getByRole('button', { name: 'Send answer' }).click();
  await expect(p.getByText('How would you check a HART pressure transmitter?')).toBeVisible();
  await p.getByLabel('Your answer').fill(GOOD);
  await p.getByRole('button', { name: 'Send answer' }).click();
  await expect(p.getByText('What exactly did you measure?')).toBeVisible();
  await answerAll(p);
  await expect(p.locator('.report-list')).toContainText('Clear safety steps');
  await expect(p.locator('.report-list')).toContainText('AI: 72%');
  // The API failing: the offline interviewer takes over.
  fail = true;
  await toNew(p);
  await p.getByLabel('Job advert text').fill(POST);
  await p.getByRole('button', { name: /Next: check what Naledi found/ }).click();
  await p.getByLabel(/Use AI mode for this interview/).check();
  await p.getByRole('button', { name: 'Start the interview' }).click();
  await expect(p.getByText(/Using the offline interviewer instead/)).toBeVisible();
  await expect(p.getByText(/offline$/).or(p.getByText(/· offline/)).first()).toBeVisible({ timeout: 10_000 });
  // The key is never in a backup.
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  const dl = p.waitForEvent('download');
  await p.getByRole('button', { name: /Back up now|Download backup|Back up/ }).first().click();
  const file = await (await dl).path();
  const text = readFileSync(file!, 'utf8');
  expect(text).not.toContain('sk-ant-test-key');
  expect(text).toContain('"interviews"');
  expect(errors).toEqual([]);
  await close();
});
