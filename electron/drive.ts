import { safeStorage, shell } from 'electron';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { OAuth2Client, CodeChallengeMethod, type Credentials } from 'google-auth-library';
import QRCode from 'qrcode';
import { z } from 'zod';
import { atomicWrite, type Storage } from './storage';
import type { SessionService } from './sessions';
import type { DriveStatus, DriveUpload, DriveShare } from '../shared/drive';

const scope = 'https://www.googleapis.com/auth/drive.file';
const credentialSchema = z.object({
  installed: z.object({
    client_id: z.string().endsWith('.apps.googleusercontent.com'),
    client_secret: z.string().min(1),
  }),
});
type Config = z.infer<typeof credentialSchema>['installed'];
interface Vault {
  config?: Config;
  tokens?: Credentials;
  owner?: string;
  email?: string;
}
const base = 'https://www.googleapis.com/drive/v3';
export class DriveService {
  private vault: Vault = {};
  private busy = false;
  private connecting = false;
  private timer?: ReturnType<typeof setInterval>;
  private file: string;
  constructor(
    private storage: Storage,
    private sessions: SessionService,
  ) {
    this.file = path.join(storage.root, 'google-drive.encrypted');
  }
  async init() {
    try {
      this.vault = JSON.parse(safeStorage.decryptString(await fs.readFile(this.file)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('Cannot unlock Google Drive settings for this Windows user.');
    }
    for (const job of this.jobs())
      if (job.status === 'uploading') {
        job.status = 'queued';
        await this.saveJob(job);
      }
    this.timer = setInterval(() => void this.pump().catch(() => {}), 5000);
    this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
  }
  status(): DriveStatus {
    return {
      configured: !!this.vault.config,
      connected: !!this.vault.tokens?.refresh_token,
      email: this.vault.email,
    };
  }
  private async saveVault() {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Windows credential encryption is unavailable.');
    await atomicWrite(this.file, safeStorage.encryptString(JSON.stringify(this.vault)));
  }
  async importCredentials(filename: string) {
    if (this.busy || this.connecting) throw new Error('Wait for the current Drive operation.');
    if ((await fs.stat(filename)).size > 65536) throw new Error('Invalid Google credential file.');
    let config: Config;
    try {
      config = credentialSchema.parse(JSON.parse(await fs.readFile(filename, 'utf8'))).installed;
    } catch {
      throw new Error('Choose a valid Google OAuth JSON for a Desktop app.');
    }
    this.vault = { config };
    await this.saveVault();
    return this.status();
  }
  async connect() {
    if (this.busy || this.connecting) throw new Error('Wait for the current Drive operation.');
    const config = this.vault.config;
    if (!config) throw new Error('Import the Desktop OAuth JSON first.');
    this.connecting = true;
    const server = createServer();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Cannot start Google sign-in.');
      const redirect = `http://127.0.0.1:${address.port}/oauth2callback`;
      const client = new OAuth2Client(config.client_id, config.client_secret, redirect);
      const state = randomBytes(32).toString('hex');
      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
      const codePromise = new Promise<string>((resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Google sign-in timed out. Try connecting again.')),
          180000,
        );
        server.on('request', (req, res) => {
          const url = new URL(req.url ?? '/', redirect);
          if (url.pathname !== '/oauth2callback' || url.searchParams.get('state') !== state) {
            res.writeHead(400).end('Invalid sign-in response.');
            return;
          }
          const code = url.searchParams.get('code');
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(
            code
              ? 'Return to Luma Photobooth to finish connecting.'
              : 'Sign-in cancelled. Return to Luma Photobooth.',
          );
          if (code) resolve(code);
          else reject(new Error('Google sign-in was cancelled.'));
        });
      });
      const url = client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: [scope],
        state,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      });
      // Attach handlers before opening the browser, including its failure path.
      const [code] = await Promise.all([codePromise, shell.openExternal(url)]);
      const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirect });
      if (!tokens.refresh_token)
        throw new Error('Google did not grant offline access. Connect again.');
      client.setCredentials(tokens);
      const { data } = await client.request<{
        user: { permissionId: string; emailAddress: string };
      }>({
        url: `${base}/about?fields=user(permissionId,emailAddress)`,
        timeout: 30000,
      });
      this.vault = { config, tokens, owner: data.user.permissionId, email: data.user.emailAddress };
      await this.saveVault();
      return this.status();
    } catch (e) {
      // Library errors may contain credentials and authorization headers; never send them over IPC.
      throw new Error(
        e instanceof Error && /cancelled|timed out|offline access/.test(e.message)
          ? e.message
          : 'Google connection failed. Check your test-user setup, Drive API, and internet, then try again.',
      );
    } finally {
      if (timeout) clearTimeout(timeout);
      server.close();
      server.closeAllConnections();
      this.connecting = false;
    }
  }
  async disconnect() {
    if (this.busy || this.connecting) throw new Error('Wait for the current Drive operation.');
    this.vault = { config: this.vault.config };
    await this.saveVault();
    return this.status();
  }
  private jobs() {
    return this.storage.records<DriveUpload>('drive-upload');
  }
  private saveJob(job: DriveUpload) {
    return this.storage.putRecord('drive-upload', job.sessionId, job);
  }
  async enqueue(id: string) {
    const session = this.sessions.get(id);
    if (session.status !== 'complete') throw new Error('Save the framed image first.');
    if (!this.status().connected || !this.vault.owner) return;
    if (!this.jobs().some((j) => j.sessionId === id))
      await this.saveJob({
        sessionId: id,
        status: 'queued',
        owner: this.vault.owner,
        attempts: 0,
        nextAttempt: 0,
      });
    void this.pump().catch(() => {});
  }
  async retry(id: string) {
    this.sessions.get(id);
    if (!this.status().connected) throw new Error('Connect Google Drive in Camera Settings first.');
    const job = this.jobs().find((j) => j.sessionId === id);
    if (!job) return this.enqueue(id);
    if (job.owner !== this.vault.owner)
      throw new Error('Connect the original Google account for this upload.');
    if (job.status === 'ready' || job.status === 'uploading') return;
    job.status = 'queued';
    job.nextAttempt = 0;
    job.attempts = 0;
    await this.saveJob(job);
    void this.pump().catch(() => {});
  }
  async share(id: string): Promise<DriveShare> {
    this.sessions.get(id);
    const job = this.jobs().find((j) => j.sessionId === id);
    if (!job) return { status: 'disabled' };
    return {
      status: job.status,
      error: job.error,
      qr:
        job.status === 'ready' && job.url
          ? await QRCode.toDataURL(job.url, { width: 300, margin: 4, errorCorrectionLevel: 'M' })
          : undefined,
    };
  }
  private async request<T = any>(
    url: string,
    method = 'GET',
    data?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> {
    const config = this.vault.config!;
    const client = new OAuth2Client(config.client_id, config.client_secret);
    client.setCredentials(this.vault.tokens!);
    try {
      const result = await client.request<T>({
        url,
        method: method as 'GET',
        data,
        headers,
        timeout: 90000,
        retry: false,
      });
      this.vault.tokens = { ...this.vault.tokens, ...client.credentials };
      await this.saveVault();
      return result.data;
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status;
      throw Object.assign(
        new Error(
          status === 401
            ? 'Google sign-in expired. Reconnect in Camera Settings.'
            : status === 403
              ? 'Google denied this request. Check Drive storage, API access, and sharing permissions.'
              : `Drive request failed${status ? ` (${status})` : ''}. Check the internet connection; the photo is saved locally.`,
        ),
        { status },
      );
    }
  }
  async pump() {
    if (this.busy || this.connecting || !this.status().connected) return;
    const job = this.jobs()
      .reverse()
      .find(
        (j) =>
          j.owner === this.vault.owner &&
          ['queued', 'failed'].includes(j.status) &&
          j.nextAttempt <= Date.now() &&
          j.attempts < 6,
      );
    if (!job) return;
    this.busy = true;
    try {
      job.status = 'uploading';
      job.error = undefined;
      job.attempts++;
      await this.saveJob(job);
      const s = this.sessions.get(job.sessionId);
      let folder = this.storage
        .records<{ owner: string; id: string }>('drive-folder')
        .find((f) => f.owner === job.owner);
      if (!folder) {
        folder = {
          owner: job.owner,
          id: (await this.request(`${base}/files/generateIds?count=1&space=drive&type=files`))
            .ids[0],
        };
        await this.storage.putRecord('drive-folder', job.owner, folder);
      }
      try {
        await this.request(`${base}/files`, 'POST', {
          id: folder.id,
          name: 'Luma Photobooth',
          mimeType: 'application/vnd.google-apps.folder',
        });
      } catch (e) {
        if ((e as { status?: number }).status !== 409) throw e;
      }
      // Reserve and persist the ID before creation: retries cannot create duplicate photos.
      if (!job.fileId) {
        job.fileId = (
          await this.request(`${base}/files/generateIds?count=1&space=drive&type=files`)
        ).ids[0];
        await this.saveJob(job);
      }
      if (!job.uploaded) {
        try {
          await this.request(`${base}/files`, 'POST', {
            id: job.fileId,
            name: `${s.eventName}-${s.id}.png`,
            mimeType: 'image/png',
            parents: [folder.id],
          });
        } catch (e) {
          if ((e as { status?: number }).status !== 409) throw e;
        }
        await this.request(
          `https://www.googleapis.com/upload/drive/v3/files/${job.fileId}?uploadType=media`,
          'PATCH',
          await this.sessions.output(job.sessionId),
          { 'Content-Type': 'image/png' },
        );
        job.uploaded = true;
        await this.saveJob(job);
      }
      await this.request(`${base}/files/${job.fileId}/permissions`, 'POST', {
        type: 'anyone',
        role: 'reader',
        allowFileDiscovery: false,
      });
      const file = await this.request(`${base}/files/${job.fileId}?fields=webViewLink`);
      const url = new URL(file.webViewLink);
      if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com')
        throw new Error('Drive returned an invalid viewing link.');
      job.url = url.href;
      job.status = 'ready';
    } catch (e) {
      job.status = 'failed';
      job.error = e instanceof Error ? e.message : 'Upload failed. Retry from session history.';
      job.nextAttempt = Date.now() + Math.min(300000, 10000 * 2 ** job.attempts);
    } finally {
      try {
        await this.saveJob(job);
      } finally {
        this.busy = false;
      }
    }
  }
}
