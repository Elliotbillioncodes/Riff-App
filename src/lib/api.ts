import type { DashboardState, FrameworkId, RepEvent, RepPipelineStatus, RepRecord } from '../types';

const SESSION_STORAGE_KEY = 'riff_session_token';

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null) {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage restriction errors
  }
}

let inMemoryToken: string | null = typeof window !== 'undefined' ? readStoredToken() : null;
let sessionRefreshHook: (() => Promise<string | null>) | null = null;
let inFlightRefresh: Promise<string | null> | null = null;

export function registerSessionRefreshHook(hook: (() => Promise<string | null>) | null) {
  sessionRefreshHook = hook;
}

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
  if (typeof window !== 'undefined') {
    writeStoredToken(token);
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

async function rawApiFetch<T>(path: string, init: RequestInit = {}): Promise<{ res: Response; data: Record<string, unknown> }> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (init.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, data };
}

async function refreshSessionToken(): Promise<string | null> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    try {
      if (sessionRefreshHook) {
        return await sessionRefreshHook();
      }
      const res = await rawApiFetch<{ token: string; dashboard: DashboardState }>('/api/session', {
        method: 'POST',
      });
      if (res.res.ok && typeof res.data.token === 'string') {
        setAuthToken(res.data.token);
        return res.data.token;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, allowAuthRetry = true): Promise<T> {
  let { res, data } = await rawApiFetch<T>(path, init);

  if (
    res.status === 401 &&
    allowAuthRetry &&
    !path.startsWith('/api/session')
  ) {
    const refreshedToken = await refreshSessionToken();
    if (refreshedToken) {
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
      ({ res, data } = await rawApiFetch<T>(path, {
        ...init,
        headers: retryHeaders,
      }));
    }
  }

  if (!res.ok) {
    const err = new Error(
      typeof data.error === 'string' && data.error ? data.error : `Request failed (${res.status})`
    ) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = typeof data.code === 'string' ? data.code : undefined;
    throw err;
  }
  return data as T;
}

export async function initSession() {
  const res = await apiFetch<{ token: string; dashboard: DashboardState }>(
    '/api/session',
    {
      method: 'POST',
    },
    false
  );
  setAuthToken(res.token);
  return res.dashboard;
}

export async function signInWithFirebaseToken(idToken: string) {
  const res = await apiFetch<{ token: string; dashboard: DashboardState }>(
    '/api/session/firebase',
    {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    },
    false
  );
  setAuthToken(res.token);
  return res.dashboard;
}

export async function restoreFromCloudSnapshot(snapshot: {
  profile: Record<string, unknown> | null;
  reps: Record<string, unknown>[];
  coachFixes: Record<string, unknown>[];
  ideas: Record<string, unknown>[];
  scripts: Record<string, unknown>[];
}) {
  return apiFetch<{ restored: boolean; dashboard: DashboardState }>('/api/session/restore', {
    method: 'POST',
    body: JSON.stringify(snapshot),
  });
}

export async function logoutSession() {
  await apiFetch<{ ok: boolean }>(
    '/api/session/logout',
    {
      method: 'POST',
    },
    false
  ).catch(() => {});
  setAuthToken(null);
}

export async function fetchDashboard() {
  return apiFetch<DashboardState>('/api/dashboard');
}

export async function saveOnboarding(answers: string[], startingRung: number) {
  return apiFetch<DashboardState>('/api/onboarding', {
    method: 'POST',
    body: JSON.stringify({ answers, startingRung }),
  });
}

function extensionForMime(mimeType: string): string {
  const clean = mimeType.split(';')[0].trim().toLowerCase();
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  if (clean.includes('aac')) return 'aac';
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('wav')) return 'wav';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  return 'webm';
}

export async function submitRep(payload: {
  promptId: string | null;
  ideaId: string | null;
  scriptId?: string | null;
  targetFixId?: string | null;
  promptText: string;
  audioBlob: Blob;
  mimeType: string;
  bitrate: number;
  durationSec: number;
  targetDurationSec: number;
  longestPauseSec: number;
  waveformPeaks: number[];
  frameworkId: FrameworkId;
  weanStageUsed: 1 | 2 | 3;
  completed: boolean;
  clientRequestId: string;
}) {
  const form = new FormData();
  const ext = extensionForMime(payload.mimeType);
  form.append('audio', payload.audioBlob, `recording.${ext}`);
  form.append('mimeType', payload.mimeType);
  form.append('bitrate', String(payload.bitrate));
  form.append('promptText', payload.promptText);
  if (payload.promptId) form.append('promptId', payload.promptId);
  if (payload.ideaId) form.append('ideaId', payload.ideaId);
  if (payload.scriptId) form.append('scriptId', payload.scriptId);
  if (payload.targetFixId) form.append('targetFixId', payload.targetFixId);
  form.append('durationSec', String(payload.durationSec));
  form.append('targetDurationSec', String(payload.targetDurationSec));
  form.append('longestPauseSec', String(payload.longestPauseSec));
  form.append('waveformPeaks', JSON.stringify(payload.waveformPeaks));
  form.append('frameworkId', payload.frameworkId);
  form.append('weanStageUsed', String(payload.weanStageUsed));
  form.append('completed', String(payload.completed));
  form.append('clientRequestId', payload.clientRequestId);

  return apiFetch<{ rep_id: string; status: RepPipelineStatus; rep: RepRecord; dashboard: DashboardState }>(
    '/api/reps',
    {
      method: 'POST',
      body: form,
    }
  );
}

export async function getRep(id: string) {
  return apiFetch<{ rep_id: string; status: RepPipelineStatus; rep: RepRecord }>(`/api/reps/${id}`);
}

export async function getRepEvents(id: string) {
  return apiFetch<{ rep_id: string; status: RepPipelineStatus; events: RepEvent[] }>(`/api/reps/${id}/events`);
}

export async function updateRepTopic(id: string, promptText: string) {
  return apiFetch<{ rep: RepRecord; dashboard: DashboardState }>(`/api/reps/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ promptText }),
  });
}

export async function retryRepAnalysis(id: string) {
  return apiFetch<{ rep_id: string; status: RepPipelineStatus; rep: RepRecord; dashboard: DashboardState }>(
    `/api/reps/${id}/analyze`,
    {
      method: 'POST',
    }
  );
}

export async function retryRepFeedback(id: string) {
  return apiFetch<{ rep_id: string; status: RepPipelineStatus; rep: RepRecord; dashboard: DashboardState }>(
    `/api/reps/${id}/retry-feedback`,
    {
      method: 'POST',
    }
  );
}

export async function deleteAllRecordings() {
  return apiFetch<{ ok: boolean; dashboard: DashboardState }>('/api/reps', {
    method: 'DELETE',
  });
}

export async function createIdea(payload: {
  rawText?: string;
  audioBase64?: string;
  mimeType?: string;
}) {
  return apiFetch<{ ideaId: string; generatedPrompt: string; dashboard: DashboardState }>(
    '/api/ideas',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteIdea(id: string) {
  return apiFetch<{ ok: boolean; dashboard: DashboardState }>(`/api/ideas/${id}`, {
    method: 'DELETE',
  });
}

export async function createScript(payload: { title: string; content: string }) {
  return apiFetch<{ scriptId: string; dashboard: DashboardState }>('/api/scripts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteScript(id: string) {
  return apiFetch<{ ok: boolean; dashboard: DashboardState }>(`/api/scripts/${id}`, {
    method: 'DELETE',
  });
}

export async function condenseScriptBullets(scriptText: string) {
  return apiFetch<{ bullets: string[] }>('/api/wean/bullets', {
    method: 'POST',
    body: JSON.stringify({ scriptText }),
  });
}

export async function updateWeanStage(stage: 1 | 2 | 3) {
  return apiFetch<{ dashboard: DashboardState }>('/api/wean/stage', {
    method: 'POST',
    body: JSON.stringify({ stage }),
  });
}

export async function updateSettings(payload: { reminderTime: string; cameraDefault: boolean }) {
  return apiFetch<{ dashboard: DashboardState }>('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function acknowledgeStreakMilestone(milestoneDays: number) {
  return apiFetch<{ ok: boolean; dashboard: DashboardState }>('/api/streak/acknowledge', {
    method: 'POST',
    body: JSON.stringify({ milestoneDays }),
  });
}

export async function toggleFixResolved(id: string, resolved: boolean) {
  return apiFetch<{ ok: boolean; dashboard: DashboardState }>(`/api/fixes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ resolved }),
  });
}

export async function deleteCoachFix(id: string) {
  return apiFetch<{ ok: boolean; dashboard: DashboardState }>(`/api/fixes/${id}`, {
    method: 'DELETE',
  });
}

export async function fetchAuthenticatedAudioBlobUrl(path: string): Promise<{
  blobUrl: string;
  mimeType: string;
}> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let message = `Audio unavailable (${res.status})`;
    try {
      const data = await res.json();
      if (data && typeof data.error === 'string' && data.error) {
        message = data.error;
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  return {
    blobUrl: URL.createObjectURL(blob),
    mimeType: blob.type || res.headers.get('content-type') || 'audio/webm',
  };
}

