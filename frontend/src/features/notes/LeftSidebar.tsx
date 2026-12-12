import {
  Archive,
  Boxes,
  Clock,
  FileText,
  Inbox,
  LogOut,
  Pin,
  Plus,
  Search,
  Star,
  Tag,
  Users,
  X,
} from 'lucide-react';
import type { NoteItem, User, Workspace } from '../../types/api';
import type { OnlineParticipant } from '../collaboration/yjsProvider';

export type NavFilter = 'all' | 'shared' | 'recent' | 'pinned' | 'archived';

interface LeftSidebarProps {
  user: User;
  workspace: Workspace | null;
  notes: NoteItem[];
  activeNoteId: string | null;
  navFilter: NavFilter;
  searchQuery: string;
  selectedTag: string | null;
  availableTags: string[];
  participants: OnlineParticipant[];
  loadingNotes: boolean;
  onSelectFilter: (filter: NavFilter) => void;
  onSearchChange: (value: string) => void;
  onSelectTag: (tag: string | null) => void;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => void;
  onTogglePin: (note: NoteItem) => void;
  onLogout: () => void;
  onCloseMobile?: () => void;
}

export function LeftSidebar({
  user,
  workspace,
  notes,
  activeNoteId,
  navFilter,
  searchQuery,
  selectedTag,
  availableTags,
  participants,
  loadingNotes,
  onSelectFilter,
  onSearchChange,
  onSelectTag,
  onSelectNote,
  onCreateNote,
  onTogglePin,
  onLogout,
  onCloseMobile,
}: LeftSidebarProps) {
  const navItems: { id: NavFilter; label: string; icon: typeof Inbox }[] = [
    { id: 'all', label: 'Inbox', icon: Inbox },
    { id: 'shared', label: 'Shared with Me', icon: Users },
    { id: 'recent', label: 'Recent', icon: Clock },
    { id: 'pinned', label: 'Starred', icon: Star },
    { id: 'archived', label: 'Archived', icon: Archive },
  ];

  // Deduplicate participants by userId while preserving order
  const uniqueParticipants: OnlineParticipant[] = [];
  const seenUsers = new Set<string>();
  for (const p of participants) {
    if (!seenUsers.has(p.userId)) {
      seenUsers.add(p.userId);
      uniqueParticipants.push(p);
    }
  }

  return (
    <aside
      aria-label="Workspace navigation"
      className="w-[268px] shrink-0 h-full bg-[#F4F6F8] border-r border-[#DDE4EB] flex flex-col select-none"
    >
      {/* Workspace Header */}
      <div className="px-4 py-3.5 flex items-center justify-between border-b border-[#DDE4EB]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#203C59] text-white flex items-center justify-center shrink-0">
            <Boxes className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#1A2634] truncate">
              {workspace?.name || 'My Workspace'}
            </div>
            {user.is_guest && (
              <div className="text-[11px] font-medium text-[#B7791F]">Demo Session</div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
            className="p-1.5 rounded-md text-[#52647A] hover:text-[#1A2634] hover:bg-slate-200/60 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="lg:hidden p-1.5 rounded-md text-[#52647A] hover:bg-slate-200/60 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Quick-find Search & New Note */}
      <div className="p-3 space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#52647A] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Quick-find"
            aria-label="Search accessible notes"
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-white border border-[#DDE4EB] text-xs text-[#1A2634] placeholder:text-[#52647A] focus:outline-none focus:ring-2 focus:ring-[#203C59]/25 focus:border-[#203C59]"
          />
        </div>
        <button
          type="button"
          onClick={onCreateNote}
          className="w-full py-1.5 px-3 rounded-lg bg-[#203C59] hover:bg-[#182E45] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Note</span>
        </button>
      </div>

      {/* Navigation Filters */}
      <nav className="px-2 space-y-0.5" aria-label="Note filters">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = navFilter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectFilter(item.id)}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                active
                  ? 'bg-[#DDE4EB]/80 text-[#203C59] font-semibold'
                  : 'text-[#52647A] hover:bg-slate-200/50 hover:text-[#1A2634]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Tags Filter */}
      {availableTags.length > 0 && (
        <div className="px-3 pt-3 pb-1">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#52647A] mb-1.5">
            <span>Tags</span>
            {selectedTag && (
              <button
                type="button"
                onClick={() => onSelectTag(null)}
                className="text-[10px] text-[#203C59] hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {availableTags.map((tag) => {
              const active = selectedTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onSelectTag(active ? null : tag)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition cursor-pointer ${
                    active
                      ? 'bg-[#203C59] text-white border-[#203C59]'
                      : 'bg-white text-[#52647A] border-[#DDE4EB] hover:border-[#203C59]/40'
                  }`}
                >
                  <Tag className="w-2.5 h-2.5" />
                  <span>{tag}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Notes List */}
      <div className="flex-1 overflow-y-auto px-2 pt-3 pb-2 space-y-1">
        <div className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[#52647A] mb-1">
          Notes ({notes.length})
        </div>

        {loadingNotes ? (
          <div className="px-2 py-4 text-xs text-[#52647A]">Loading notes...</div>
        ) : notes.length === 0 ? (
          <div className="px-2 py-4 text-xs text-[#52647A]">No notes match this view.</div>
        ) : (
          notes.map((note) => {
            const isSelected = note.id === activeNoteId;
            return (
              <div
                key={note.id}
                className={`group flex items-start gap-2 px-2.5 py-2 rounded-lg border transition cursor-pointer ${
                  isSelected
                    ? 'bg-white border-[#DDE4EB] shadow-xs'
                    : 'border-transparent hover:bg-white/70'
                }`}
                onClick={() => onSelectNote(note.id)}
              >
                <FileText
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                    isSelected ? 'text-[#203C59]' : 'text-[#52647A]'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`text-xs truncate ${
                        isSelected ? 'font-semibold text-[#1A2634]' : 'font-medium text-[#1A2634]'
                      }`}
                    >
                      {note.title}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin(note);
                      }}
                      title={note.pinned ? 'Unpin note' : 'Pin note'}
                      aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                      className={`p-0.5 rounded transition cursor-pointer ${
                        note.pinned
                          ? 'text-[#B7791F]'
                          : 'text-transparent group-hover:text-[#52647A] hover:text-[#203C59]'
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                  </div>
                  {note.plain_text_preview && (
                    <p className="text-[11px] text-[#52647A] truncate mt-0.5">
                      {note.plain_text_preview}
                    </p>
                  )}
                  {note.role !== 'owner' && (
                    <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-[#DDE4EB]/70 text-[#203C59] font-medium capitalize">
                      {note.role}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Real Active Presence (Live Yjs Awareness) */}
      <div className="p-3 border-t border-[#DDE4EB] bg-[#EDF1F5]">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#52647A] mb-2">
          Active in Note ({uniqueParticipants.length || 1})
        </div>
        <div className="space-y-1.5 max-h-36 overflow-y-auto">
          {uniqueParticipants.length === 0 ? (
            <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg bg-white/80 border border-[#DDE4EB]">
              <div className="w-6 h-6 rounded-full bg-[#203C59] text-white text-[11px] font-semibold flex items-center justify-center">
                {user.username.slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[#1A2634] truncate">
                  {user.username} (You)
                </div>
                <div className="flex items-center gap-1 text-[10px] text-[#16845B]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#16845B]" />
                  <span>Online</span>
                </div>
              </div>
            </div>
          ) : (
            uniqueParticipants.map((p) => (
              <div
                key={p.userId}
                className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg bg-white/90 border border-[#DDE4EB]"
              >
                <div
                  className="w-6 h-6 rounded-full text-white text-[11px] font-semibold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: p.color }}
                >
                  {p.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[#1A2634] truncate">
                    {p.name}
                    {p.userId === user.id ? ' (You)' : ''}
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-[#16845B]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16845B]" />
                    <span className="capitalize">{p.role}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
