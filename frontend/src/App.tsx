import { useCallback, useEffect, useMemo, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { AuthScreen } from './features/auth/AuthScreen';
import { ShareModal } from './features/collaboration/ShareModal';
import {
  clearUserIndexedDbCaches,
  type SyncStatusSnapshot,
} from './features/collaboration/yjsProvider';
import { TipTapEditorPane } from './features/editor/TipTapEditorPane';
import { RightDetailsRail } from './features/history/RightDetailsRail';
import { LeftSidebar, type NavFilter } from './features/notes/LeftSidebar';
import { api, ApiError, loadStoredAuth, type StoredAuth } from './services/api';
import type { Collaborator, NoteItem, SnapshotVersion, Workspace } from './types/api';

function getInviteTokenFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('invite');
}

export function App() {
  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStoredAuth());
  const [pendingInvite, setPendingInvite] = useState<string | null>(() => getInviteTokenFromUrl());
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [activeNote, setActiveNote] = useState<NoteItem | null>(null);
  const [versions, setVersions] = useState<SnapshotVersion[]>([]);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);

  const [navFilter, setNavFilter] = useState<NavFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [wordCount, setWordCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>({
    state: 'connecting',
    lastSavedAt: null,
    errorMessage: null,
    participants: [],
  });

  const [shareOpen, setShareOpen] = useState(false);
  const [rightRailOpen, setRightRailOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  // Validate stored session on mount
  useEffect(() => {
    if (!auth) return;
    api
      .me()
      .then((user) => {
        setAuth((prev) => (prev ? { ...prev, user } : null));
      })
      .catch(() => {
        setAuth(null);
      });
  }, []);

  const loadWorkspaceAndNotes = useCallback(
    async (wsId?: string, selectNoteId?: string) => {
      setLoadingNotes(true);
      try {
        let targetWsId = wsId || activeWorkspace?.id;
        if (!targetWsId) {
          const list = await api.listWorkspaces();
          setWorkspaces(list);
          if (list.length > 0) {
            setActiveWorkspace(list[0]);
            targetWsId = list[0].id;
          }
        }
        if (!targetWsId) return;

        let fetched: NoteItem[];
        if (navFilter === 'shared') {
          const res = await api.listSharedNotes(searchQuery || undefined);
          fetched = res.items;
        } else {
          const res = await api.listWorkspaceNotes(targetWsId, {
            q: searchQuery || undefined,
            tag: selectedTag || undefined,
            pinned: navFilter === 'pinned' ? true : undefined,
            archived: navFilter === 'archived',
          });
          fetched = res.items;
          if (navFilter === 'recent') {
            fetched = [...fetched].sort(
              (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
            );
          }
        }
        setNotes(fetched);

        if (selectNoteId) {
          const detail = await api.getNote(selectNoteId);
          setActiveNote(detail);
        } else if (!activeNote && fetched.length > 0) {
          const detail = await api.getNote(fetched[0].id);
          setActiveNote(detail);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAuth(null);
        }
      } finally {
        setLoadingNotes(false);
      }
    },
    [activeWorkspace?.id, navFilter, searchQuery, selectedTag, activeNote]
  );

  useEffect(() => {
    if (!auth) return;
    void loadWorkspaceAndNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth?.user.id, navFilter, searchQuery, selectedTag]);

  // Redeem pending invite link once authenticated
  useEffect(() => {
    if (!auth || !pendingInvite) return;
    const token = pendingInvite;
    setPendingInvite(null);
    window.history.replaceState({}, '', window.location.pathname);

    api
      .redeemInvite(token)
      .then(async (res) => {
        showToast(`Joined shared note (${res.permission})`);
        setNavFilter('shared');
        const detail = await api.getNote(res.note_id);
        setActiveNote(detail);
      })
      .catch((err) => {
        showToast(err instanceof ApiError ? err.message : 'Invite link invalid or expired.');
      });
  }, [auth, pendingInvite, showToast]);

  const loadNoteAux = useCallback(async (noteId: string) => {
    try {
      const [vers, collabs] = await Promise.all([
        api.listVersions(noteId),
        api.listCollaborators(noteId),
      ]);
      setVersions(vers);
      setCollaborators(collabs);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!activeNote) {
      setVersions([]);
      setCollaborators([]);
      return;
    }
    void loadNoteAux(activeNote.id);
  }, [activeNote?.id, activeNote?.current_generation, loadNoteAux]);

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      for (const t of n.tags) set.add(t);
    }
    return Array.from(set).sort();
  }, [notes]);

  async function handleSelectNote(noteId: string) {
    setMobileSidebarOpen(false);
    try {
      const detail = await api.getNote(noteId);
      setActiveNote(detail);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Unable to open note.');
    }
  }

  async function handleCreateNote() {
    if (!activeWorkspace) return;
    try {
      const created = await api.createNote(activeWorkspace.id, 'Untitled Note');
      setNavFilter('all');
      setSelectedTag(null);
      setActiveNote(created);
      await loadWorkspaceAndNotes(activeWorkspace.id, created.id);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Unable to create note.');
    }
  }

  async function handleTogglePin(note: NoteItem) {
    try {
      const updated = await api.pinNote(note.id, !note.pinned);
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      if (activeNote?.id === updated.id) setActiveNote(updated);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Unable to update pin.');
    }
  }

  async function handleReloadNote(noteId: string) {
    try {
      const fresh = await api.getNote(noteId);
      setActiveNote(fresh);
      setNotes((prev) => prev.map((n) => (n.id === fresh.id ? fresh : n)));
      await loadNoteAux(noteId);
    } catch {
      setActiveNote(null);
    }
  }

  async function handleSaveCheckpoint() {
    if (!activeNote) return;
    try {
      await api.createVersionCheckpoint(activeNote.id, `Manual save by ${auth?.user.username}`);
      await loadNoteAux(activeNote.id);
      showToast('History snapshot saved.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save snapshot.');
    }
  }

  async function handleRestoreVersion(version: SnapshotVersion) {
    if (!activeNote) return;
    if (
      !window.confirm(
        `Restore "${version.label || 'this snapshot'}"? Your current state will be preserved as a Pre-restore backup.`
      )
    ) {
      return;
    }
    setRestoringId(version.id);
    try {
      const res = await api.restoreVersion(activeNote.id, version.id);
      setActiveNote(res.note);
      setNotes((prev) => prev.map((n) => (n.id === res.note.id ? res.note : n)));
      await loadNoteAux(activeNote.id);
      showToast(`Restored safely into Generation #${res.new_generation}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Restore failed.');
    } finally {
      setRestoringId(null);
    }
  }

  async function handleLogout() {
    const uid = auth?.user.id;
    await api.logout();
    if (uid) {
      await clearUserIndexedDbCaches(uid);
    }
    setAuth(null);
    setWorkspaces([]);
    setActiveWorkspace(null);
    setNotes([]);
    setActiveNote(null);
  }

  if (!auth) {
    return <AuthScreen pendingInviteToken={pendingInvite} onAuthenticated={setAuth} />;
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#F4F6F8] flex flex-col">
      <div className="flex-1 min-h-0 flex relative">
        {/* Desktop Left Sidebar */}
        <div className="hidden lg:block h-full">
          <LeftSidebar
            user={auth.user}
            workspace={activeWorkspace}
            notes={notes}
            activeNoteId={activeNote?.id || null}
            navFilter={navFilter}
            searchQuery={searchQuery}
            selectedTag={selectedTag}
            availableTags={availableTags}
            participants={syncStatus.participants}
            loadingNotes={loadingNotes}
            onSelectFilter={setNavFilter}
            onSearchChange={setSearchQuery}
            onSelectTag={setSelectedTag}
            onSelectNote={handleSelectNote}
            onCreateNote={handleCreateNote}
            onTogglePin={handleTogglePin}
            onLogout={handleLogout}
          />
        </div>

        {/* Mobile Left Sidebar Drawer */}
        {mobileSidebarOpen && (
          <div className="lg:hidden fixed inset-0 z-40 flex">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setMobileSidebarOpen(false)}
            />
            <div className="relative z-10 h-full">
              <LeftSidebar
                user={auth.user}
                workspace={activeWorkspace}
                notes={notes}
                activeNoteId={activeNote?.id || null}
                navFilter={navFilter}
                searchQuery={searchQuery}
                selectedTag={selectedTag}
                availableTags={availableTags}
                participants={syncStatus.participants}
                loadingNotes={loadingNotes}
                onSelectFilter={setNavFilter}
                onSearchChange={setSearchQuery}
                onSelectTag={setSelectedTag}
                onSelectNote={handleSelectNote}
                onCreateNote={handleCreateNote}
                onTogglePin={handleTogglePin}
                onLogout={handleLogout}
                onCloseMobile={() => setMobileSidebarOpen(false)}
              />
            </div>
          </div>
        )}

        {/* Center Document Area */}
        {activeNote ? (
          <TipTapEditorPane
            note={activeNote}
            workspace={activeWorkspace || workspaces[0] || null}
            user={auth.user}
            rightRailOpen={rightRailOpen}
            onToggleLeftMobile={() => setMobileSidebarOpen(true)}
            onToggleRightRail={() => setRightRailOpen((v) => !v)}
            onOpenShare={() => setShareOpen(true)}
            onNoteUpdated={(updated) => {
              setActiveNote(updated);
              void loadWorkspaceAndNotes(activeWorkspace?.id, updated.id);
            }}
            onNoteDeleted={(deletedId) => {
              setActiveNote(null);
              setNotes((prev) => prev.filter((n) => n.id !== deletedId));
              void loadWorkspaceAndNotes(activeWorkspace?.id);
            }}
            onReloadNote={handleReloadNote}
            onSyncStatusChange={setSyncStatus}
            onWordCountChange={setWordCount}
            onCheckpointSaved={() => void loadNoteAux(activeNote.id)}
          />
        ) : (
          <main className="flex-1 bg-white flex flex-col items-center justify-center p-8 text-center">
            <FilePlus2 className="w-10 h-10 text-[#52647A] mb-3" />
            <h2 className="text-base font-semibold text-[#1A2634]">No note selected</h2>
            <p className="text-xs text-[#52647A] mt-1 max-w-xs">
              Select a note from the left workspace rail or create a new collaborative document.
            </p>
            <button
              type="button"
              onClick={handleCreateNote}
              className="mt-4 px-4 py-2 rounded-lg bg-[#203C59] hover:bg-[#182E45] text-white text-xs font-semibold cursor-pointer"
            >
              Create New Note
            </button>
          </main>
        )}

        {/* Desktop Right Rail */}
        {activeNote && rightRailOpen && (
          <div className="hidden xl:block h-full">
            <RightDetailsRail
              note={activeNote}
              versions={versions}
              collaborators={collaborators}
              wordCount={wordCount}
              syncStatus={syncStatus}
              restoringId={restoringId}
              onSaveCheckpoint={handleSaveCheckpoint}
              onRestoreVersion={handleRestoreVersion}
            />
          </div>
        )}

        {/* Tablet/Mobile Right Rail Drawer */}
        {activeNote && rightRailOpen && (
          <div className="xl:hidden fixed inset-0 z-40 flex justify-end pointer-events-none">
            <div className="pointer-events-auto h-full shadow-2xl">
              <RightDetailsRail
                note={activeNote}
                versions={versions}
                collaborators={collaborators}
                wordCount={wordCount}
                syncStatus={syncStatus}
                restoringId={restoringId}
                onSaveCheckpoint={handleSaveCheckpoint}
                onRestoreVersion={handleRestoreVersion}
                onCloseMobile={() => setRightRailOpen(false)}
              />
            </div>
          </div>
        )}
      </div>

      {shareOpen && activeNote && (
        <ShareModal
          note={activeNote}
          onClose={() => setShareOpen(false)}
          onChanged={() => void loadNoteAux(activeNote.id)}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#203C59] text-white text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
