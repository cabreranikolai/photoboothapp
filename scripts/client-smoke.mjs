import { _electron as electron } from 'playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
const testQR = process.argv.includes('--qr');
const root = path.resolve('artifacts/client-smoke');
await mkdir(root, { recursive: true });
const env = { ...process.env, LUMA_TEST_DATA: path.join(root, `userdata-${Date.now()}`) };
delete env.ELECTRON_RUN_AS_NODE;
async function until(page, predicate) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await page.evaluate(predicate)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for guest state.');
}
const app = await electron.launch({
  ...(process.env.LUMA_TEST_EXE ? { executablePath: process.env.LUMA_TEST_EXE } : {}),
  args: [
    ...(process.env.LUMA_TEST_EXE ? [] : ['.']),
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
  env,
});
try {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1;
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: 'Save template', exact: true }).click();
  await until(page, async () => (await window.studio.listTemplates()).length === 1);
  if (testQR)
    await app.evaluate(({ ipcMain, app }) => {
      app.testShare = { status: 'queued' };
      ipcMain.removeHandler('drive:share');
      ipcMain.handle('drive:share', () => app.testShare);
    });
  await page.evaluate(async () => {
    const settings = await window.studio.getCaptureSettings();
    await window.studio.saveCaptureSettings({
      ...settings,
      source: 'demo',
      eventName: 'Guest celebration',
      countdown: 1,
      delay: 0,
      autoPrint: false,
    });
    const [t] = await window.studio.listTemplates();
    await window.studio.saveTemplate({
      ...t,
      id: crypto.randomUUID(),
      name: 'Evening celebration',
      background: '#cddacb',
    });
  });
  await page.reload();
  const toggle = page.getByRole('switch', { name: 'Client Side', exact: true });
  await toggle.check();
  await page.getByRole('button', { name: 'Tap to start', exact: true }).click();
  await page.getByRole('heading', { name: 'Choose your frame' }).waitFor();
  assert.equal(await page.locator('.sidebar').isVisible(), false);
  await page.getByRole('button', { name: 'Select frame Evening celebration', exact: true }).click();
  await page.getByRole('button', { name: 'Start photoshoot', exact: true }).click();
  await page.locator('.countdown').waitFor();
  assert.equal(await toggle.isDisabled(), true);
  await page
    .getByRole('heading', { name: 'Your photo is saved.', exact: true })
    .waitFor({ timeout: 30000 });
  if (testQR) {
    await page.getByRole('heading', { name: 'Preparing your download…', exact: true }).waitFor();
    assert.equal(
      await page.locator('.client-cooldown').innerText(),
      'Preparing download — you can continue below',
    );
    const qr = await QRCode.toDataURL(
      'https://drive.google.com/file/d/test-session-only/view?resourcekey=test',
    );
    await app.evaluate(({ app }, qr) => {
      app.testShare = { status: 'ready', qr };
    }, qr);
    await page.getByRole('heading', { name: 'Scan to download your photo', exact: true }).waitFor();
    assert.equal(await page.locator('.download-qr').getAttribute('src'), qr);
    assert.equal(await page.locator('.download-qr').evaluate((img) => img.naturalWidth > 0), true);
  } else {
    await page.getByRole('heading', { name: 'Photo saved on this booth', exact: true }).waitFor();
  }
  let sessions = await page.evaluate(() => window.studio.listSessions());
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].status, 'complete');
  assert.equal(sessions[0].template.name, 'Evening celebration');
  assert.equal(sessions[0].shots.length, 4);
  await page.screenshot({ path: path.join(root, 'client-complete.png'), fullPage: true });
  await page.getByRole('button', { name: 'Next customer', exact: true }).click();
  await page.getByRole('button', { name: 'Tap to start', exact: true }).waitFor();
  assert.equal(await page.locator('img[alt="Final composition at print resolution"]').count(), 0);
  assert.equal(await page.locator('.client-shot-strip img').count(), 0);
  assert.equal(await page.locator('.download-qr').count(), 0);
  if (testQR)
    await app.evaluate(({ app }) => {
      app.testShare = { status: 'disabled' };
    });
  await page.screenshot({ path: path.join(root, 'client-welcome.png'), fullPage: true });
  await toggle.uncheck();
  await page.evaluate(async () => {
    const s = await window.studio.getCaptureSettings();
    await window.studio.saveCaptureSettings({ ...s, source: 'webcam', mirror: true });
  });
  await toggle.check();
  await page.getByRole('button', { name: 'Tap to start', exact: true }).click();
  await page.getByRole('button', { name: 'Select frame The good times', exact: true }).click();
  await until(page, () => document.querySelector('video')?.videoWidth > 0);
  await page.getByRole('button', { name: 'Start photoshoot', exact: true }).click();
  await page
    .getByRole('heading', { name: 'Your photo is saved.', exact: true })
    .waitFor({ timeout: 30000 });
  await page.getByRole('heading', { name: 'Photo saved on this booth', exact: true }).waitFor();
  await page.clock.install();
  await page.clock.runFor(31000);
  await page.getByRole('button', { name: 'Tap to start', exact: true }).waitFor();
  sessions = await page.evaluate(() => window.studio.listSessions());
  assert.equal(sessions.length, 2);
  assert.equal(sessions.filter((s) => s.status === 'complete').length, 2);
  assert.notEqual(sessions[0].id, sessions[1].id);
  assert.equal(sessions.find((s) => s.source === 'webcam').mirror, true);
  await toggle.uncheck();
  assert.equal(await page.locator('.sidebar').isVisible(), true);
  assert.deepEqual(errors, []);
  console.log(
    'Client flow passed: header toggle, frame selection, demo and test-webcam capture, save, disconnected QR state, manual next, timed cooldown, and no previous customer image after reset.',
  );
} catch (error) {
  console.error(error);
  const page = await app.firstWindow();
  console.error((await page.locator('body').innerText()).slice(-5000));
  await page.screenshot({ path: path.join(root, 'failure.png'), fullPage: true });
  throw error;
} finally {
  await app.close();
}
