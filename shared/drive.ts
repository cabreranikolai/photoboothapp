export interface DriveStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
}
export interface DriveUpload {
  sessionId: string;
  status: 'queued' | 'uploading' | 'ready' | 'failed';
  owner: string;
  fileId?: string;
  uploaded?: boolean;
  url?: string;
  error?: string;
  attempts: number;
  nextAttempt: number;
}
export interface DriveShare {
  status: DriveUpload['status'] | 'disabled';
  qr?: string;
  error?: string;
}
export interface DriveAPI {
  driveStatus(): Promise<DriveStatus>;
  importDriveCredentials(): Promise<DriveStatus>;
  connectDrive(): Promise<DriveStatus>;
  disconnectDrive(): Promise<DriveStatus>;
  sessionShare(id: string): Promise<DriveShare>;
  retryShare(id: string): Promise<void>;
}
