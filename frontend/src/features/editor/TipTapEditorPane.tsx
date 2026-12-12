import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Archive,
  ArchiveRestore,
  Bold,
  CheckSquare,
  Code,
  Download,
  FileCode2,
  Heading1,
  Heading2,
  History,
  Italic,
  Link2,
  List,
  ListOrdered,
  Lock,
  Menu,
  MoreVertical,
  PanelRight,
  Quote,
  Redo2,
  Share2,
  Strikethrough,
  Tag as TagIcon,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../../services/api';
import {
  pickUserColor,
  SyncNoteYjsProvider,
  type SyncStatusSnapshot,
} from '../collaboration/yjsProvider';
import type { NoteItem, RoleType, User, Workspace } from '../../types/api';

interface TipTapEditorPaneProps {
  note: NoteItem;
  workspace: Workspace | null;
  user: User;
  rightRailOpen: boolean;
  onToggleLeftMobile: () => void;
  onToggleRightRail: () => void;
  onOpenShare: () => void;
  onNoteUpdated: (updated: NoteItem) => void;
  onNoteDeleted: (noteId: string) => void;
  onReloadNote: (noteId: string) => void;
  onSyncStatusChange: (status: SyncStatusSnapshot) => void;
  onWordCountChange: (count: number) => void;
  onCheckpointSaved: () => void;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function TipTapEditorPane({
  note,
  workspace,
  user,
  rightRailOpen,
  onToggleLeftMobile,
  onToggleRightRail,
  onOpenShare,
  onNoteUpdated,
  onNoteDeleted,
  onReloadNote,
  onSyncStatusChange,
  onWordCountChange,
  onCheckpointSaved,
}: TipTapEditorPaneProps) {
  const [effectiveRole, setEffectiveRole] = useState<RoleType>(note.role);
  const [titleDraft, setTitleDraft] = useState(note.title);
  const [tagInput, setTagInput] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEffectiveRole(note.role);
  }, [note.id, note.role]);

  useEffect(() => {
    setTitleDraft(note.title);
  }, [note.id, note.title]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const provider = useMemo(() => {
    return new SyncNoteYjsProvider({
      noteId: note.id,
      generation: note.current_generation,
      userId: user.id,
      username: user.username,
      role: note.role,
      fetchTicket: () => api.issueSocketTicket(note.id),
      onStatus: onSyncStatusChange,
      onRoleChanged: (nextRole) => {
        setEffectiveRole(nextRole);
      },
      onGenerationInvalidated: () => {
        onReloadNote(note.id);
      },
    });
    // Recreate cleanly only on note or generation switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, note.current_generation, user.id]);

  useEffect(() => {
    return () => {
      provider.destroy();
    };
  }, [provider]);

  const canEdit = effectiveRole === 'owner' || effectiveRole === 'editor';

  const editor = useEditor(
    {
      editable: canEdit,
      extensions: [
        StarterKit.configure({
          history: false,
        }),
        Collaboration.configure({
          document: provider.doc,
        }),
        CollaborationCursor.configure({
          provider: { awareness: provider.awareness },
          user: {
            name: user.username,
            color: pickUserColor(user.id),
          },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Link.configure({
          openOnClick: true,
          HTMLAttributes: {
            rel: 'noopener noreferrer nofollow',
            target: '_blank',
          },
        }),
        Placeholder.configure({
          placeholder: 'Start writing your collaborative note...',
        }),
      ],
      onUpdate: ({ editor: ed }) => {
        const text = ed.getText().trim();
        onWordCountChange(text ? text.split(/\s+/).length : 0);
      },
    },
    [provider]
  );

  useEffect(() => {
    if (editor) {
      editor.setEditable(canEdit);
      const text = editor.getText().trim();
      onWordCountChange(text ? text.split(/\s+/).length : 0);
    }
  }, [editor, canEdit, onWordCountChange]);

  async function saveTitleIfChanged() {
    const cleaned = titleDraft.trim();
    if (!cleaned || cleaned === note.title || !canEdit) {
      setTitleDraft(note.title);
      return;
    }
    setBannerError(null);
    try {
      const updated = await api.patchNote(note.id, {
        base_version: note.metadata_version,
        title: cleaned,
      });
      onNoteUpdated(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setBannerError('Title was modified elsewhere; refreshed latest metadata.');
        onReloadNote(note.id);
      } else {
        setBannerError(err instanceof ApiError ? err.message : 'Unable to save title.');
        setTitleDraft(note.title);
      }
    }
  }

  async function handleAddTag(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tagInput.trim().toLowerCase();
    if (!cleaned || !canEdit) return;
    if (note.tags.includes(cleaned)) {
      setTagInput('');
      setAddingTag(false);
      return;
    }
    try {
      const updated = await api.updateTags(note.id, [...note.tags, cleaned]);
      onNoteUpdated(updated);
      setTagInput('');
      setAddingTag(false);
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : 'Unable to add tag.');
    }
  }

  async function handleRemoveTag(tagToRemove: string) {
    if (!canEdit) return;
    try {
      const updated = await api.updateTags(
        note.id,
        note.tags.filter((t) => t !== tagToRemove)
      );
      onNoteUpdated(updated);
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : 'Unable to remove tag.');
    }
  }

  async function handleExport(format: 'md' | 'txt') {
    setMenuOpen(false);
    try {
      const { blob, filename } = await api.exportNote(note.id, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : 'Export failed.');
    }
  }

  async function handleSaveCheckpoint() {
    setMenuOpen(false);
    try {
      await api.createVersionCheckpoint(note.id, `Checkpoint by ${user.username}`);
      onCheckpointSaved();
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : 'Failed to save snapshot.');
    }
  }

  async function handleArchiveToggle() {
    setMenuOpen(false);
    try {
      const updated = await api.patchNote(note.id, {
        base_version: note.metadata_version,
        archived: !note.archived_at,
      });
      onNoteUpdated(updated);
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : 'Unable to update archive state.');
    }
  }

  async function handleDelete() {
    setMenuOpen(false);
    if (!window.confirm(`Permanently delete "${note.title}"? This cannot be undone.`)) {
      return;
    }
    try {
      await api.deleteNote(note.id);
      onNoteDeleted(note.id);
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : 'Unable to delete note.');
    }
  }

  function promptLink() {
    if (!editor || !canEdit) return;
    const prev = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt('Enter URL (https://...)', prev || 'https://');
    if (url === null) return;
    if (url.trim() === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    if (!/^https?:\/\//i.test(url.trim())) {
      setBannerError('Links must start with http:// or https://');
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
  }

  const toolbarBtn = (active: boolean) =>
    `p-1.5 rounded-md transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
      active
        ? 'bg-[#203C59] text-white'
        : 'text-[#52647A] hover:bg-[#F4F6F8] hover:text-[#1A2634]'
    }`;

  return (
    <main className="flex-1 min-w-0 h-full bg-white flex flex-col">
      {/* Top Bar */}
      <header className="px-4 sm:px-6 py-3 border-b border-[#DDE4EB] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onToggleLeftMobile}
            aria-label="Open workspace sidebar"
            className="lg:hidden p-1.5 rounded-lg border border-[#DDE4EB] text-[#52647A] hover:bg-[#F4F6F8] cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            <div className="text-sm sm:text-base font-semibold text-[#1A2634] truncate">
              {note.title}
            </div>
            <div className="text-xs text-[#52647A] truncate">
              Last edited {formatRelativeTime(note.updated_at)}
              {note.last_edited_by_username ? ` by ${note.last_edited_by_username}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {effectiveRole === 'viewer' ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F4F6F8] border border-[#DDE4EB] text-xs font-medium text-[#52647A]">
              <span>Read Only</span>
              <Lock className="w-3 h-3" />
            </span>
          ) : (
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full bg-[#F4F6F8] border border-[#DDE4EB] text-xs font-medium text-[#203C59] capitalize">
              {effectiveRole}
            </span>
          )}

          {effectiveRole === 'owner' && (
            <button
              type="button"
              onClick={onOpenShare}
              className="px-3.5 py-1.5 rounded-lg bg-[#203C59] hover:bg-[#182E45] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleRightRail}
            title={rightRailOpen ? 'Hide details panel' : 'Show details panel'}
            aria-label="Toggle details panel"
            className={`p-1.5 rounded-lg border transition cursor-pointer ${
              rightRailOpen
                ? 'bg-[#F4F6F8] border-[#203C59]/30 text-[#203C59]'
                : 'border-[#DDE4EB] text-[#52647A] hover:bg-[#F4F6F8]'
            }`}
          >
            <PanelRight className="w-4 h-4" />
          </button>

          {/* More Actions Menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="More note actions"
              className="p-1.5 rounded-lg border border-[#DDE4EB] text-[#52647A] hover:bg-[#F4F6F8] cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 mt-1.5 w-48 bg-white border border-[#DDE4EB] rounded-xl shadow-lg py-1 z-30 text-xs">
                {canEdit && (
                  <button
                    type="button"
                    onClick={handleSaveCheckpoint}
                    className="w-full px-3 py-2 text-left text-[#1A2634] hover:bg-[#F4F6F8] flex items-center gap-2 cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5 text-[#203C59]" />
                    <span>Save History Snapshot</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExport('md')}
                  className="w-full px-3 py-2 text-left text-[#1A2634] hover:bg-[#F4F6F8] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#52647A]" />
                  <span>Export Markdown (.md)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('txt')}
                  className="w-full px-3 py-2 text-left text-[#1A2634] hover:bg-[#F4F6F8] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#52647A]" />
                  <span>Export Plain Text (.txt)</span>
                </button>
                {effectiveRole === 'owner' && (
                  <>
                    <div className="my-1 border-t border-[#DDE4EB]" />
                    <button
                      type="button"
                      onClick={handleArchiveToggle}
                      className="w-full px-3 py-2 text-left text-[#1A2634] hover:bg-[#F4F6F8] flex items-center gap-2 cursor-pointer"
                    >
                      {note.archived_at ? (
                        <>
                          <ArchiveRestore className="w-3.5 h-3.5 text-[#52647A]" />
                          <span>Restore from Archive</span>
                        </>
                      ) : (
                        <>
                          <Archive className="w-3.5 h-3.5 text-[#52647A]" />
                          <span>Archive Note</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="w-full px-3 py-2 text-left text-red-600 hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Note</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Formatting Toolbar */}
      <div
        role="toolbar"
        aria-label="Document formatting"
        className="px-4 sm:px-6 py-2 border-b border-[#DDE4EB] bg-white flex items-center gap-1 flex-wrap"
      >
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
          title="Heading 1"
          aria-label="Heading 1"
          className={toolbarBtn(Boolean(editor?.isActive('heading', { level: 1 })))}
        >
          <Heading1 className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          title="Heading 2"
          aria-label="Heading 2"
          className={toolbarBtn(Boolean(editor?.isActive('heading', { level: 2 })))}
        >
          <Heading2 className="w-4 h-4" />
        </button>

        <span className="w-px h-4 bg-[#DDE4EB] mx-1" />

        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleBold().run()}
          title="Bold"
          aria-label="Bold"
          className={toolbarBtn(Boolean(editor?.isActive('bold')))}
        >
          <Bold className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
          title="Italic"
          aria-label="Italic"
          className={toolbarBtn(Boolean(editor?.isActive('italic')))}
        >
          <Italic className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
          title="Strikethrough"
          aria-label="Strikethrough"
          className={toolbarBtn(Boolean(editor?.isActive('strike')))}
        >
          <Strikethrough className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleCode().run()}
          title="Inline Code"
          aria-label="Inline Code"
          className={toolbarBtn(Boolean(editor?.isActive('code')))}
        >
          <Code className="w-4 h-4" />
        </button>

        <span className="w-px h-4 bg-[#DDE4EB] mx-1" />

        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
          title="Bullet List"
          aria-label="Bullet List"
          className={toolbarBtn(Boolean(editor?.isActive('bulletList')))}
        >
          <List className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          title="Numbered List"
          aria-label="Numbered List"
          className={toolbarBtn(Boolean(editor?.isActive('orderedList')))}
        >
          <ListOrdered className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleTaskList().run()}
          title="Checklist"
          aria-label="Checklist"
          className={toolbarBtn(Boolean(editor?.isActive('taskList')))}
        >
          <CheckSquare className="w-4 h-4" />
        </button>

        <span className="w-px h-4 bg-[#DDE4EB] mx-1" />

        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          title="Blockquote"
          aria-label="Blockquote"
          className={toolbarBtn(Boolean(editor?.isActive('blockquote')))}
        >
          <Quote className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
          title="Code Block"
          aria-label="Code Block"
          className={toolbarBtn(Boolean(editor?.isActive('codeBlock')))}
        >
          <FileCode2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={promptLink}
          title="Insert Link"
          aria-label="Insert Link"
          className={toolbarBtn(Boolean(editor?.isActive('link')))}
        >
          <Link2 className="w-4 h-4" />
        </button>

        <span className="w-px h-4 bg-[#DDE4EB] mx-1" />

        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().undo().run()}
          title="Undo"
          aria-label="Undo"
          className={toolbarBtn(false)}
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canEdit || !editor}
          onClick={() => editor?.chain().focus().redo().run()}
          title="Redo"
          aria-label="Redo"
          className={toolbarBtn(false)}
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      {bannerError && (
        <div
          role="alert"
          className="px-6 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-800 flex items-center justify-between"
        >
          <span>{bannerError}</span>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-amber-900 font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* White Document Canvas */}
      <div className="flex-1 overflow-y-auto px-6 sm:px-12 py-8">
        <div className="max-w-3xl mx-auto">
          {/* Breadcrumb & Tags */}
          <div className="flex items-center flex-wrap gap-2 text-xs text-[#52647A] mb-3">
            <span>/{workspace?.name || 'Workspace'}</span>
            {note.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F4F6F8] border border-[#DDE4EB] text-[#203C59]"
              >
                <TagIcon className="w-2.5 h-2.5" />
                <span>{tag}</span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Remove tag ${tag}`}
                    className="hover:text-red-600 cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </span>
            ))}
            {canEdit &&
              (addingTag ? (
                <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    autoFocus
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onBlur={() => {
                      if (!tagInput.trim()) setAddingTag(false);
                    }}
                    placeholder="tag name"
                    className="w-24 px-2 py-0.5 rounded border border-[#203C59] text-xs focus:outline-none"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="text-[11px] text-[#52647A] hover:text-[#203C59] cursor-pointer"
                >
                  + Tag
                </button>
              ))}
          </div>

          {/* Editable Title */}
          <input
            type="text"
            value={titleDraft}
            readOnly={!canEdit}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={saveTitleIfChanged}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            aria-label="Note title"
            className="w-full text-2xl sm:text-3xl font-bold text-[#102438] bg-transparent border-b border-transparent focus:border-[#DDE4EB] focus:outline-none pb-2 mb-5"
          />

          {/* TipTap Collaborative Canvas */}
          <div className="syncnote-editor">
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>
    </main>
  );
}
