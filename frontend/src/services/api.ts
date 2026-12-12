import type {
  AuthResponse,
  Collaborator,
  CollaboratorRoleType,
  InviteCreateResponse,
  InviteRedeemResponse,
  NoteItem,
  NoteListResponse,
  RestoreVersionResponse,
  SnapshotVersion,
  SocketTicketResponse,
  User,
  Workspace,
} from '../types/api';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/+$/, '');
const STORAGE_KEY = 'syncnote_auth_v2';

export interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAuth;
  } catch {
    return null;
  }
}

export function saveStoredAuth(auth: AuthResponse): StoredAuth {
  const stored: StoredAuth = {
    accessToken: auth.access_token,
    refreshToken: auth.refresh_token,
    user: auth.user,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  return stored;
}

export function clearStoredAuth(): void {
  localStorage.removeItem(STORAGE_KEY);
}

let refreshInFlight: Promise<StoredAuth | null> | null = null;

async function refreshTokens(): Promise<StoredAuth | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const current = loadStoredAuth();
    if (!current?.refreshToken) return null;
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: current.refreshToken }),
    });
    if (!res.ok) {
      clearStoredAuth();
      return null;
    }
    const data = (await res.json()) as AuthResponse;
    return saveStoredAuth(data);
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const auth = loadStoredAuth();
  const headers = new Headers(options.headers || {});
  if (auth?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${auth.accessToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && retryOn401 && auth?.refreshToken) {
    const refreshed = await refreshTokens();
    if (refreshed) {
      return request<T>(path, options, false);
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const msg =
      typeof parsed === 'object' && parsed && 'detail' in parsed
        ? typeof (parsed as { detail: unknown }).detail === 'string'
          ? (parsed as { detail: string }).detail
          : 'Request failed'
        : `HTTP ${res.status}`;
    throw new ApiError(res.status, msg, parsed);
  }

  return parsed as T;
}

export const api = {
  async register(email: string, username: string, password: string): Promise<StoredAuth> {
    const data = await request<AuthResponse>(
      '/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ email, username, password }),
      },
      false
    );
    return saveStoredAuth(data);
  },

  async login(email: string, password: string): Promise<StoredAuth> {
    const data = await request<AuthResponse>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
      false
    );
    return saveStoredAuth(data);
  },

  async startDemo(username?: string): Promise<StoredAuth> {
    const data = await request<AuthResponse>(
      '/auth/demo',
      {
        method: 'POST',
        body: JSON.stringify(username ? { username } : {}),
      },
      false
    );
    return saveStoredAuth(data);
  },

  async logout(): Promise<void> {
    const current = loadStoredAuth();
    if (current?.refreshToken) {
      try {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: current.refreshToken }),
        });
      } catch {
        // Best effort
      }
    }
    clearStoredAuth();
  },

  me(): Promise<User> {
    return request<User>('/me');
  },

  listWorkspaces(): Promise<Workspace[]> {
    return request<Workspace[]>('/workspaces');
  },

  listWorkspaceNotes(
    workspaceId: string,
    params: { q?: string; tag?: string; pinned?: boolean; archived?: boolean } = {}
  ): Promise<NoteListResponse> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.tag) qs.set('tag', params.tag);
    if (params.pinned !== undefined) qs.set('pinned', String(params.pinned));
    if (params.archived !== undefined) qs.set('archived', String(params.archived));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<NoteListResponse>(`/workspaces/${workspaceId}/notes${suffix}`);
  },

  listSharedNotes(q?: string): Promise<NoteListResponse> {
    const suffix = q ? `?q=${encodeURIComponent(q)}` : '';
    return request<NoteListResponse>(`/notes/shared${suffix}`);
  },

  createNote(workspaceId: string, title: string, tags: string[] = []): Promise<NoteItem> {
    return request<NoteItem>(`/workspaces/${workspaceId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ title, tags }),
    });
  },

  getNote(noteId: string): Promise<NoteItem> {
    return request<NoteItem>(`/notes/${noteId}`);
  },

  patchNote(
    noteId: string,
    payload: { base_version: number; title?: string; archived?: boolean }
  ): Promise<NoteItem> {
    return request<NoteItem>(`/notes/${noteId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteNote(noteId: string): Promise<void> {
    return request<void>(`/notes/${noteId}`, { method: 'DELETE' });
  },

  pinNote(noteId: string, pinned: boolean): Promise<NoteItem> {
    return request<NoteItem>(`/notes/${noteId}/pin`, {
      method: 'PUT',
      body: JSON.stringify({ pinned }),
    });
  },

  updateTags(noteId: string, tags: string[]): Promise<NoteItem> {
    return request<NoteItem>(`/notes/${noteId}/tags`, {
      method: 'PUT',
      body: JSON.stringify({ tags }),
    });
  },

  listCollaborators(noteId: string): Promise<Collaborator[]> {
    return request<Collaborator[]>(`/notes/${noteId}/collaborators`);
  },

  grantCollaborator(
    noteId: string,
    email: string,
    permission: CollaboratorRoleType
  ): Promise<Collaborator> {
    return request<Collaborator>(`/notes/${noteId}/collaborators`, {
      method: 'POST',
      body: JSON.stringify({ email, permission }),
    });
  },

  revokeCollaborator(noteId: string, userId: string): Promise<void> {
    return request<void>(`/notes/${noteId}/collaborators/${userId}`, {
      method: 'DELETE',
    });
  },

  createInvite(
    noteId: string,
    permission: CollaboratorRoleType
  ): Promise<InviteCreateResponse> {
    return request<InviteCreateResponse>(`/notes/${noteId}/invites`, {
      method: 'POST',
      body: JSON.stringify({ permission, expires_in_hours: 24, max_uses: 10 }),
    });
  },

  redeemInvite(token: string): Promise<InviteRedeemResponse> {
    return request<InviteRedeemResponse>('/invites/redeem', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  },

  issueSocketTicket(noteId: string): Promise<SocketTicketResponse> {
    return request<SocketTicketResponse>(`/notes/${noteId}/socket-ticket`, {
      method: 'POST',
    });
  },

  listVersions(noteId: string): Promise<SnapshotVersion[]> {
    return request<SnapshotVersion[]>(`/notes/${noteId}/versions`);
  },

  createVersionCheckpoint(noteId: string, label?: string): Promise<SnapshotVersion> {
    return request<SnapshotVersion>(`/notes/${noteId}/versions`, {
      method: 'POST',
      body: JSON.stringify({ label: label || null }),
    });
  },

  restoreVersion(
    noteId: string,
    versionId: string,
    label?: string
  ): Promise<RestoreVersionResponse> {
    return request<RestoreVersionResponse>(
      `/notes/${noteId}/versions/${versionId}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({ label: label || null }),
      }
    );
  },

  async exportNote(noteId: string, format: 'md' | 'txt'): Promise<{ blob: Blob; filename: string }> {
    const auth = loadStoredAuth();
    const res = await fetch(`${API_BASE}/notes/${noteId}/export?format=${format}`, {
      headers: auth?.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {},
    });
    if (!res.ok) {
      throw new ApiError(res.status, 'Export failed');
    }
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `note.${format}`;
    return { blob: await res.blob(), filename };
  },
};
