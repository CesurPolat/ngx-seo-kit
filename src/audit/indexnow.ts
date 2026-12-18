export interface IndexNowOptions {
  host: string;
  key: string;
  keyLocation?: string;
  urls: readonly string[];
  endpoint?: string;
  dryRun?: boolean;
}

export interface IndexNowPayload {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

export interface IndexNowResult {
  dryRun: boolean;
  endpoint: string;
  status?: number;
  accepted: boolean;
  payload: IndexNowPayload;
}

const INDEXNOW_KEY_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;

export function buildIndexNowPayload(options: IndexNowOptions): IndexNowPayload {
  const host = options.host.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!host) throw new Error('IndexNow requires a valid host.');
  if (!INDEXNOW_KEY_PATTERN.test(options.key)) {
    throw new Error('IndexNow key must be 8-128 alphanumeric or hyphen characters.');
  }
  if (options.urls.length === 0) {
    throw new Error('IndexNow requires at least one URL.');
  }
  if (options.urls.length > 10_000) {
    throw new Error('IndexNow supports at most 10,000 URLs per submission.');
  }

  const urlList = options.urls.map((raw) => {
    const parsed = new URL(raw);
    if (parsed.hostname.toLowerCase() !== host.toLowerCase()) {
      throw new Error(`IndexNow URL "${raw}" does not match host "${host}".`);
    }
    return parsed.toString();
  });

  const keyLocation = options.keyLocation ?? `https://${host}/${options.key}.txt`;
  return { host, key: options.key, keyLocation, urlList };
}

export async function submitIndexNow(options: IndexNowOptions): Promise<IndexNowResult> {
  const endpoint = options.endpoint ?? 'https://api.indexnow.org/indexnow';
  const payload = buildIndexNowPayload(options);
  if (options.dryRun) {
    return { dryRun: true, endpoint, accepted: true, payload };
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  return {
    dryRun: false,
    endpoint,
    status: response.status,
    accepted: response.status === 200 || response.status === 202,
    payload,
  };
}
