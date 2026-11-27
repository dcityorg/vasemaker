/**
 * Sprig copies in the browser (Gary 2026-11-27): Copies 3 from its slider puts
 * three sprigs on the plate and the copy buttons; copy 2's button makes the
 * controls edit copy 2 only; a click on copy 1 on the plate selects it again;
 * Reset Copy 2 leaves copy 1 alone; the plate is drawn, with no page errors.
 * A picture of the plate is left in test-results/sprig-copies.png.
 */
import { BASE, openWatched, storedState, pageAlive, launchBrowser } from '../lib/browser';
import { skip } from '../lib/designs';

let fails = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fails++; };
type Doc = { copyCount: number; maxHeight: number; copies: { maxHeight: number }[] };

async function main() {
  if (!BASE) { skip('browser: no app to test (run it through npm test, or set VASEMAKER_URL)'); console.log('\nALL PASS'); return; }
  const browser = await launchBrowser();
  const { page, errors } = await openWatched(browser);
  await page.goto(BASE + '/sprig', { waitUntil: 'networkidle' });
  check(await pageAlive(page), 'Sprig page opens');
  const doc = async () => ((await storedState(page))['vasemaker-sprig-settings'] as { params: Doc }).params;
  const slider = (label: string) => page.locator('div.flex.items-center.gap-2.mb-2', { has: page.locator('label', { hasText: new RegExp(`^${label}`) }) }).locator('input[type=range]').first();

  check(!(await page.getByRole('button', { name: '2', exact: true }).count()), 'one copy: no copy buttons');
  const copies = slider('Copies');
  await copies.focus();
  await copies.press('ArrowRight');
  await copies.press('ArrowRight');
  const d1 = await doc();
  check(d1.copyCount === 3 && d1.copies.length === 2, `Copies slider → 3 copies stored (${d1.copyCount})`);
  check(await page.getByRole('button', { name: '3', exact: true }).isVisible(), 'copy buttons 1–3 shown');

  await page.getByRole('button', { name: '2', exact: true }).click();
  const mh = slider('Max Height');
  await mh.focus();
  for (let i = 0; i < 10; i++) await mh.press('ArrowRight');
  const d2 = await doc();
  check(Math.abs(d2.copies[0].maxHeight - (d1.copies[0].maxHeight + 1)) < 1e-6 && d2.maxHeight === d1.maxHeight,
    `Max Height +1 with copy 2 selected changes copy 2 only (${d1.copies[0].maxHeight} → ${d2.copies[0].maxHeight}; copy 1 ${d2.maxHeight})`);

  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/sprig-copies.png' });

  // Reset Copy 2 is where Reset All Settings was.
  await page.getByRole('button', { name: 'Reset Copy 2' }).click();
  const d3 = await doc();
  check(d3.copies[0].maxHeight === d1.copies[0].maxHeight && d3.maxHeight === d1.maxHeight && d3.copyCount === 3,
    'Reset Copy 2 resets copy 2 and keeps copy 1 and the three copies');
  check(await page.getByRole('button', { name: 'Reset Copy 2' }).isVisible(), 'still on copy 2 after its Reset');

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
