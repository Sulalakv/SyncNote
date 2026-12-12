import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  RotateCcw,
  Save,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type { Collaborator, NoteItem, SnapshotVersion } from '../../types/api';
import type { SyncStatusSnapshot } from '../collaboration/yjsProvider';

interface RightDetailsRailProps {
  note: NoteItem;
  versions: SnapshotVersion[];
  collaborators: Collaborator[];
  wordCount: number;
  syncStatus: SyncStatusSnapshot;
  restoringId: string | null;
  onSaveCheckpoint: () => void;
  onRestoreVersion: (version: SnapshotVersion) => void;
  onCloseMobile?: () => void;
}

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RightDetailsRail({
  note,
  versions,
  collaborators,
  wordCount,
  syncStatus,
  restoringId,
  onSaveCheckpoint,
  onRestoreVersion,
  onCloseMobile,
}: RightDetailsRailProps) {
  const [historyOpen, setHistoryOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(true);

  const canEdit = note.role === 'owner' || note.role === 'editor';
  const isOwner = note.role === 'owner';

  const statusVisual = (() => {
    switch (syncStatus.state) {
      case 'saved':
        return {
          dot: 'bg-[#16845B]',
          label: 'Connected: Saved',
          sub: syncStatus.lastSavedAt ? `Saved ${formatTimestamp(syncStatus.lastSavedAt)}` : null,
        };
      case 'synced':
        return {
          dot: 'bg-[#16845B]',
          label: 'Connected: WebSocket Live Sync',
          sub: null,
        };
      case 'connected_syncing':
        return {
          dot: 'bg-[#B7791F]',
          label: 'Syncing changes...',
          sub: null,
        };
      case 'connecting':
        return {
          dot: 'bg-[#B7791F]',
          label: 'Connecting to room...',
          sub: null,
        };
      case 'offline':
        return {
          dot: 'bg-[#B7791F]',
          label: 'Offline — queued locally',
          sub: syncStatus.errorMessage,
        };
      case 'revoked':
        return {
          dot: 'bg-red-600',
          label: 'Access Revoked',
          sub: syncStatus.errorMessage,
        };
      case 'generation_invalidated':
        return {
          dot: 'bg-[#B7791F]',
          label: 'Reloading restored revision...',
          sub: null,
        };
    }
  })();

  return (
    <aside
      aria-label="Activity and document history"
      className="w-[300px] shrink-0 h-full bg-white border-l border-[#DDE4EB] flex flex-col"
    >
      <div className="px-4 py-3.5 border-b border-[#DDE4EB] flex items-center justify-between">
        <span className="text-sm font-semibold text-[#1A2634]">Activity & Details</span>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close details panel"
            className="lg:hidden p-1 rounded text-[#52647A] hover:bg-[#F4F6F8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#DDE4EB]">
        {/* Document History */}
        <section className="p-4">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-semibold text-[#1A2634] cursor-pointer"
            >
              {historyOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#52647A]" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#52647A]" />
              )}
              <History className="w-3.5 h-3.5 text-[#203C59]" />
              <span>Document History</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={onSaveCheckpoint}
                title="Save named snapshot"
                className="text-[11px] font-medium text-[#203C59] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Save className="w-3 h-3" />
                <span>Save</span>
              </button>
            )}
          </div>

          {historyOpen && (
            <div className="space-y-2.5">
              {versions.length === 0 ? (
                <p className="text-xs text-[#52647A]">
                  No saved snapshots yet. Edits are persisted incrementally and compacted
                  automatically.
                </p>
              ) : (
                versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="rounded-xl border border-[#DDE4EB] bg-[#F9FAFB] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#1A2634] truncate">
                          {ver.label || `Recovery Snapshot (seq ${ver.covered_sequence})`}
                        </div>
                        <div className="text-[11px] text-[#52647A]">
                          {ver.created_by_username || 'System'} • Gen #{ver.generation}
                        </div>
                        <div className="text-[10px] text-[#52647A] flex items-center gap-1 mt-0.5">
                          <Clock className="w-2.5 h-2.5" />
                          <span>{formatTimestamp(ver.created_at)}</span>
                        </div>
                      </div>
                      {isOwner && (
                        <button
                          type="button"
                          disabled={restoringId === ver.id}
                          onClick={() => onRestoreVersion(ver)}
                          title="Restore this revision"
                          className="shrink-0 px-2 py-1 rounded-md border border-[#DDE4EB] bg-white hover:bg-[#203C59] hover:text-white text-[11px] font-medium text-[#203C59] inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{restoringId === ver.id ? '...' : 'Restore'}</span>
                        </button>
                      )}
                    </div>
                    {ver.plain_text_preview && (
                      <p className="text-[11px] text-[#52647A] line-clamp-2 border-t border-[#DDE4EB] pt-1.5">
                        {ver.plain_text_preview}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* Note Metadata & Collaborators */}
        <section className="p-4">
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-[#1A2634] mb-3 cursor-pointer"
          >
            {detailsOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#52647A]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#52647A]" />
            )}
            <Shield className="w-3.5 h-3.5 text-[#203C59]" />
            <span>Document Metadata</span>
          </button>

          {detailsOpen && (
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-[#52647A]">Your Role</dt>
                <dd className="font-semibold text-[#1A2634] capitalize">{note.role}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#52647A]">Word Count</dt>
                <dd className="font-medium text-[#1A2634]">{wordCount}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#52647A]">Revision / Gen</dt>
                <dd className="font-medium text-[#1A2634]">
                  v{note.metadata_version} • Gen #{note.current_generation}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#52647A]">Owner</dt>
                <dd className="font-medium text-[#1A2634]">{note.owner_username}</dd>
              </div>
            </dl>
          )}
        </section>

        <section className="p-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1A2634] mb-2.5">
            <Users className="w-3.5 h-3.5 text-[#203C59]" />
            <span>Access List ({collaborators.length})</span>
          </div>
          <div className="space-y-1.5">
            {collaborators.map((c) => (
              <div key={c.user_id} className="flex items-center justify-between text-xs">
                <span className="text-[#1A2634] truncate">{c.username}</span>
                <span className="text-[11px] text-[#52647A] capitalize">{c.permission}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Truthful Connection & Persistence Pill */}
      <div className="p-3.5 border-t border-[#DDE4EB] bg-[#F4F6F8]">
        <div
          role="status"
          aria-live="polite"
          className="px-3 py-2 rounded-xl bg-white border border-[#DDE4EB] shadow-xs"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-[#1A2634]">
            <span className={`w-2 h-2 rounded-full shrink-0 ${statusVisual.dot}`} />
            <span className="truncate">{statusVisual.label}</span>
          </div>
          {statusVisual.sub && (
            <div className="text-[10px] text-[#52647A] mt-0.5 truncate">{statusVisual.sub}</div>
          )}
        </div>
      </div>
    </aside>
  );
}
