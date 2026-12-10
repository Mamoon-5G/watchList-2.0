import crypto from 'node:crypto';
import axios from 'axios';

export interface ServiceAccountConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FirestoreRestDocument {
  name: string;
  id: string;
  data: Record<string, any>;
  updateTime?: string;
}

let cachedToken: { accessToken: string; expiresAt: number; clientEmail: string } | null = null;

function parseServiceAccount(): ServiceAccountConfig | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  if (rawJson) {
    try {
      const decoded = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          projectId: parsed.project_id,
          clientEmail: parsed.client_email,
          privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
        };
      }
    } catch (err) {
      console.error('Invalid FIREBASE_SERVICE_ACCOUNT_KEY:', err);
    }
  }

  const projectId =
    process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }

  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return Date.parse(val.timestampValue);
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map(fromFirestoreValue)
      : [];
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue?.fields);
  }
  return null;
}

function fromFirestoreFields(fields: Record<string, any> | undefined): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function toFirestoreValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: toFirestoreFields(val) } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export class AdminFirestoreClient {
  private readonly sa: ServiceAccountConfig;
  private readonly baseUrl: string;

  constructor(sa: ServiceAccountConfig) {
    this.sa = sa;
    this.baseUrl = `https://firestore.googleapis.com/v1/projects/${sa.projectId}/databases/(default)/documents`;
  }

  private async getAccessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (
      cachedToken &&
      cachedToken.clientEmail === this.sa.clientEmail &&
      cachedToken.expiresAt > now + 120
    ) {
      return cachedToken.accessToken;
    }

    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iss: this.sa.clientEmail,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      })
    );

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    const signature = base64UrlEncode(signer.sign(this.sa.privateKey));
    const assertion = `${header}.${payload}.${signature}`;

    const tokenRes = await axios.post(
      'https://oauth2.googleapis.com/token',
      new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 8000,
      }
    );

    const accessToken = tokenRes.data?.access_token;
    if (!accessToken) {
      throw new Error('Failed to obtain Google OAuth2 access token.');
    }

    cachedToken = {
      accessToken,
      expiresAt: now + Number(tokenRes.data?.expires_in || 3600),
      clientEmail: this.sa.clientEmail,
    };
    return accessToken;
  }

  async getDoc(docPath: string): Promise<FirestoreRestDocument | null> {
    const token = await this.getAccessToken();
    const res = await axios.get(`${this.baseUrl}/${docPath}`, {
      headers: { Authorization: `Bearer ${token}` },
      validateStatus: (s) => s === 200 || s === 404,
      timeout: 8000,
    });
    if (res.status === 404) return null;
    const name: string = res.data.name;
    return {
      name,
      id: name.split('/').pop() || docPath,
      data: fromFirestoreFields(res.data.fields),
      updateTime: res.data.updateTime,
    };
  }

  async listCollection(collectionPath: string): Promise<FirestoreRestDocument[]> {
    const token = await this.getAccessToken();
    const docs: FirestoreRestDocument[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams({ pageSize: '200' });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await axios.get(`${this.baseUrl}/${collectionPath}?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000,
      });
      const rawDocs: any[] = Array.isArray(res.data?.documents) ? res.data.documents : [];
      for (const d of rawDocs) {
        const name: string = d.name;
        docs.push({
          name,
          id: name.split('/').pop() || '',
          data: fromFirestoreFields(d.fields),
          updateTime: d.updateTime,
        });
      }
      pageToken = res.data?.nextPageToken;
    } while (pageToken);

    return docs;
  }

  async patchDoc(
    docPath: string,
    patch: Record<string, any>,
    precondition?: { exists?: boolean; updateTime?: string }
  ): Promise<boolean> {
    const token = await this.getAccessToken();
    const params = new URLSearchParams();
    for (const key of Object.keys(patch)) {
      if (patch[key] !== undefined) {
        params.append('updateMask.fieldPaths', key);
      }
    }
    if (precondition?.exists !== undefined) {
      params.set('currentDocument.exists', String(precondition.exists));
    }
    if (precondition?.updateTime) {
      params.set('currentDocument.updateTime', precondition.updateTime);
    }

    const res = await axios.patch(
      `${this.baseUrl}/${docPath}?${params.toString()}`,
      { fields: toFirestoreFields(patch) },
      {
        headers: { Authorization: `Bearer ${token}` },
        validateStatus: (s) => (s >= 200 && s < 300) || s === 409 || s === 412,
        timeout: 8000,
      }
    );

    if (res.status === 409 || res.status === 412) {
      return false;
    }
    return true;
  }
}

export function isFirebaseAdminConfigured(): boolean {
  return parseServiceAccount() !== null;
}

export function getAdminFirestore(): AdminFirestoreClient | null {
  const sa = parseServiceAccount();
  return sa ? new AdminFirestoreClient(sa) : null;
}
