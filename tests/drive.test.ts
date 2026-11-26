import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
  shell: { openExternal: vi.fn() },
}));
import { Storage } from '../electron/storage';
import { DriveService } from '../electron/drive';
import type { SessionService } from '../electron/sessions';
import type { DriveUpload } from '../shared/drive';

let root: string, storage: Storage, drive: DriveService;
const id = 'e5dbf2c9-e4dd-49ac-a115-22cc314c39de';
const sessions = {
  get: () => ({ status: 'complete', id, eventName: 'Party' }),
  output: async () => Buffer.from('finished framed image'),
} as unknown as SessionService;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'luma-drive-'));
  storage = new Storage(root);
  await storage.init();
  drive = new DriveService(storage, sessions);
  await writeFile(
    path.join(root, 'google-drive.encrypted'),
    JSON.stringify({
      config: { client_id: 'test.apps.googleusercontent.com', client_secret: 'test' },
      tokens: { refresh_token: 'test-refresh' },
      owner: 'operator',
      email: 'operator@example.com',
    }),
  );
  await drive.init();
  drive.stop();
});
afterEach(async () => {
  drive.stop();
  await rm(root, { recursive: true, force: true });
});
const job = (): DriveUpload => ({
  sessionId: id,
  owner: 'operator',
  status: 'queued',
  attempts: 0,
  nextAttempt: 0,
});
describe('Drive session sharing', () => {
  it('keeps a failed sharing link hidden, retries the same uploaded file, and preserves resource keys', async () => {
    await storage.putRecord('drive-upload', id, job());
    let sequence = 0,
      deny = true;
    const requests: { url: string; data: any }[] = [];
    vi.spyOn(drive as any, 'request').mockImplementation(async (...args: any[]) => {
      const [url, , data] = args;
      requests.push({ url, data });
      if (url.includes('generateIds')) return { ids: [`reserved-${++sequence}`] };
      if (url.endsWith('/permissions') && deny) throw new Error('Sharing denied');
      if (url.includes('fields=webViewLink'))
        return {
          webViewLink: 'https://drive.google.com/file/d/reserved-2/view?resourcekey=important',
        };
      return {};
    });
    await drive.pump();
    expect((await drive.share(id)).status).toBe('failed');
    expect((await drive.share(id)).qr).toBeUndefined();
    const failed = storage.records<DriveUpload>('drive-upload')[0];
    expect(failed.uploaded).toBe(true);
    expect(failed.fileId).toBe('reserved-2');
    deny = false;
    failed.nextAttempt = 0;
    await storage.putRecord('drive-upload', id, failed);
    await drive.pump();
    const ready = storage.records<DriveUpload>('drive-upload')[0];
    expect(ready.url).toContain('resourcekey=important');
    expect((await drive.share(id)).qr).toMatch(/^data:image\/png;base64,/);
    expect(requests.filter((r) => r.url.includes('uploadType=media'))).toHaveLength(1);
    expect(requests.find((r) => r.url.endsWith('/permissions'))?.data).toEqual({
      type: 'anyone',
      role: 'reader',
      allowFileDiscovery: false,
    });
    expect(requests.some((r) => r.url.includes('reserved-1/permissions'))).toBe(false);
  });
  it('does not upload another operator account’s queued images', async () => {
    await storage.putRecord('drive-upload', id, { ...job(), owner: 'other' });
    const request = vi.spyOn(drive as any, 'request');
    await drive.pump();
    expect(request).not.toHaveBeenCalled();
    await expect(drive.retry(id)).rejects.toThrow('original Google account');
  });
  it('resumes an interrupted upload without allocating another file ID', async () => {
    await storage.putRecord('drive-upload', id, {
      ...job(),
      status: 'uploading',
      fileId: 'existing',
    });
    await drive.init();
    drive.stop();
    const request = vi.spyOn(drive as any, 'request').mockImplementation(async (...args: any[]) => {
      const [url, , data] = args;
      if (url.includes('generateIds')) return { ids: ['folder'] };
      if (data?.id === 'existing')
        throw Object.assign(new Error('Already created'), { status: 409 });
      if (url.includes('webViewLink'))
        return { webViewLink: 'https://drive.google.com/file/d/existing/view' };
      return {};
    });
    await drive.pump();
    expect((await drive.share(id)).status).toBe('ready');
    expect(request.mock.calls.filter(([url]) => String(url).includes('generateIds'))).toHaveLength(
      1,
    );
  });
  it('disconnect removes local tokens and does not enqueue subsequent photos', async () => {
    await drive.disconnect();
    await drive.enqueue(id);
    expect(storage.records('drive-upload')).toHaveLength(0);
    expect(await drive.share(id)).toEqual({ status: 'disabled' });
    expect(await readFile(path.join(root, 'google-drive.encrypted'), 'utf8')).not.toContain(
      'test-refresh',
    );
  });
});
