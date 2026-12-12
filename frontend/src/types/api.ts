export type RoleType = 'owner' | 'editor' | 'viewer';
export type CollaboratorRoleType = 'editor' | 'viewer';

export interface User {
  id: string;
  email: string | null;
  username: string;
  is_guest: boolean;
  expires_at: string | null;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export interface Workspace {
  id: string;
  owner_id: string;
  name: string;
  created_at: string;
}

export interface NoteItem {
  id: string;
  workspace_id: string;
  owner_id: string;
  owner_username: string;
  title: string;
  metadata_version: number;
  archived_at: string | null;
  current_generation: number;
  plain_text_preview: string;
  last_edited_by: string | null;
  last_edited_by_username: string | null;
  created_at: string;
  updated_at: string;
  role: RoleType;
  pinned: boolean;
  tags: string[];
}

export interface NoteListResponse {
  items: NoteItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface Collaborator {
  user_id: string;
  username: string;
  email: string | null;
  permission: RoleType;
  granted_at: string;
}

export interface InviteCreateResponse {
  invite_id: string;
  note_id: string;
  permission: CollaboratorRoleType;
  token: string;
  expires_at: string;
  max_uses: number | null;
}

export interface InviteRedeemResponse {
  note_id: string;
  permission: RoleType;
}

export interface SocketTicketResponse {
  ticket: string;
  ws_url: string;
  note_id: string;
  generation: number;
  role: RoleType;
  expires_in: number;
}

export interface SnapshotVersion {
  id: string;
  note_id: string;
  generation: number;
  covered_sequence: number;
  plain_text_preview: string;
  label: string | null;
  is_history_checkpoint: boolean;
  created_by: string | null;
  created_by_username: string | null;
  created_at: string;
}

export interface RestoreVersionResponse {
  note: NoteItem;
  pre_restore_snapshot_id: string;
  restored_from_snapshot_id: string;
  new_generation: number;
}
