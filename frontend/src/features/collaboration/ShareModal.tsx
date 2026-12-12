import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Trash2, UserPlus, X } from 'lucide-react';
import { api, ApiError } from '../../services/api';
import type { Collaborator, CollaboratorRoleType, NoteItem } from '../../types/api';

interface ShareModalProps {
  note: NoteItem;
  onClose: () => void;
  onChanged: () => void;
}

export function ShareModal({ note, onClose, onChanged }: ShareModalProps) {
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [email, setEmail] = useState('');
  const [emailRole, setEmailRole] = useState<CollaboratorRoleType>('editor');
  const [inviteRole, setInviteRole] = useState<CollaboratorRoleType>('editor');
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refreshList() {
    try {
      const list = await api.listCollaborators(note.id);
      setCollaborators(list);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void refreshList();
  }, [note.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleGrantEmail(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.grantCollaborator(note.id, email.trim(), emailRole);
      setEmail('');
      await refreshList();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add collaborator.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(userId: string) {
    setError(null);
    setBusy(true);
    try {
      await api.revokeCollaborator(note.id, userId);
      await refreshList();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to revoke collaborator.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateInvite() {
    setError(null);
    setBusy(true);
    try {
      const res = await api.createInvite(note.id, inviteRole);
      const url = `${window.location.origin}/?invite=${encodeURIComponent(res.token)}`;
      setInviteUrl(url);
      setCopied(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create invite link.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    if (!inviteUrl) return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-dialog-title"
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#DDE4EB] rounded-2xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#DDE4EB] flex items-center justify-between">
          <div>
            <h2 id="share-dialog-title" className="text-base font-semibold text-[#1A2634]">
              Share "{note.title}"
            </h2>
            <p className="text-xs text-[#52647A]">
              Manage editor/viewer permissions and invite links.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1.5 rounded-lg text-[#52647A] hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Share Invite Link (works across any second browser or demo guest) */}
          <div className="rounded-xl bg-[#F4F6F8] border border-[#DDE4EB] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#1A2634]">
                <Link2 className="w-4 h-4 text-[#203C59]" />
                <span>Shareable Invite Link (24h expiry)</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Invite permission"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as CollaboratorRoleType)}
                  className="text-xs bg-white border border-[#DDE4EB] rounded-md px-2 py-1 text-[#1A2634]"
                >
                  <option value="editor">Can edit</option>
                  <option value="viewer">Read only</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCreateInvite}
                  className="px-3 py-1 rounded-md bg-[#203C59] hover:bg-[#182E45] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  Generate Link
                </button>
              </div>
            </div>

            {inviteUrl && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  readOnly
                  value={inviteUrl}
                  aria-label="Generated invite URL"
                  className="flex-1 text-xs bg-white border border-[#DDE4EB] rounded-md px-2.5 py-1.5 text-[#1A2634]"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-2.5 py-1.5 rounded-md border border-[#DDE4EB] bg-white hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16845B]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Direct Email Grant */}
          <form onSubmit={handleGrantEmail} className="space-y-2">
            <label className="block text-xs font-semibold text-[#52647A]">
              Invite Registered User by Email
            </label>
            <div className="flex gap-2">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="flex-1 px-3 py-1.5 rounded-lg border border-[#DDE4EB] text-xs focus:outline-none focus:ring-2 focus:ring-[#203C59]/25"
              />
              <select
                aria-label="Collaborator role"
                value={emailRole}
                onChange={(e) => setEmailRole(e.target.value as CollaboratorRoleType)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DDE4EB] text-xs bg-white"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-[#203C59] hover:bg-[#182E45] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          </form>

          {/* Collaborator List */}
          <div>
            <div className="text-xs font-semibold text-[#52647A] mb-2">
              People with Access ({collaborators.length})
            </div>
            <div className="divide-y divide-[#DDE4EB] border border-[#DDE4EB] rounded-xl max-h-48 overflow-y-auto">
              {collaborators.map((c) => (
                <div key={c.user_id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1A2634] truncate">
                      {c.username}
                    </div>
                    <div className="text-[11px] text-[#52647A] truncate">
                      {c.email || 'Guest account'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F4F6F8] border border-[#DDE4EB] text-[#203C59] capitalize">
                      {c.permission}
                    </span>
                    {c.permission !== 'owner' && (
                      <button
                        type="button"
                        onClick={() => handleRevoke(c.user_id)}
                        title="Revoke access"
                        aria-label={`Revoke ${c.username}`}
                        className="p-1 rounded text-[#52647A] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
