import { useState } from 'react';
import { ArrowRight, Boxes, Lock, Mail, Sparkles, User as UserIcon } from 'lucide-react';
import { api, ApiError, type StoredAuth } from '../../services/api';

interface AuthScreenProps {
  pendingInviteToken: string | null;
  onAuthenticated: (auth: StoredAuth) => void;
}

export function AuthScreen({ pendingInviteToken, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [demoName, setDemoName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const auth =
        mode === 'login'
          ? await api.login(email, password)
          : await api.register(email, username, password);
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemo() {
    setError(null);
    setLoading(true);
    try {
      const auth = await api.startDemo(demoName.trim() || undefined);
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to start demo workspace.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F8] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 bg-white border border-[#DDE4EB] rounded-2xl shadow-sm overflow-hidden">
        {/* Brand & Demo Panel */}
        <div className="bg-[#203C59] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
                <Boxes className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight">SyncNote 2.0</h1>
                <p className="text-xs text-slate-300">Real-Time CRDT Collaborative Workspace</p>
              </div>
            </div>

            <h2 className="text-2xl font-semibold leading-snug mb-3">
              Conflict-free co-editing with scoped access & durable history.
            </h2>
            <p className="text-sm text-slate-200 leading-relaxed mb-6">
              Powered by TipTap, Yjs binary CRDT sync, live collaborator cursors, offline
              IndexedDB recovery, and owner-controlled version restoration.
            </p>

            {pendingInviteToken && (
              <div className="mb-6 rounded-xl bg-white/10 border border-white/20 p-3.5 text-sm">
                <p className="font-semibold text-white">You have a shared note invite</p>
                <p className="text-xs text-slate-200 mt-1">
                  Sign in or launch an isolated guest session to open the shared note immediately.
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-white/10 border border-white/15 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold mb-2">
              <Sparkles className="w-4 h-4 text-emerald-300" />
              <span>Instant Isolated Guest Demo</span>
            </div>
            <p className="text-xs text-slate-200 mb-3">
              Creates a private, expiring workspace with seeded architecture notes. Share any note
              with a second browser to test live co-editing.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={demoName}
                onChange={(e) => setDemoName(e.target.value)}
                placeholder="Display name (optional)"
                aria-label="Guest display name"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-sm text-white placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-white/40"
              />
              <button
                type="button"
                disabled={loading}
                onClick={handleDemo}
                className="px-4 py-2 rounded-lg bg-white text-[#203C59] text-sm font-semibold hover:bg-slate-100 transition disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Try Demo</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Account Form */}
        <div className="p-8 flex flex-col justify-center">
          <div className="flex border-b border-[#DDE4EB] mb-6" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`pb-3 px-4 text-sm font-semibold border-b-2 transition cursor-pointer ${
                mode === 'login'
                  ? 'border-[#203C59] text-[#203C59]'
                  : 'border-transparent text-[#52647A] hover:text-[#1A2634]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`pb-3 px-4 text-sm font-semibold border-b-2 transition cursor-pointer ${
                mode === 'register'
                  ? 'border-[#203C59] text-[#203C59]'
                  : 'border-transparent text-[#52647A] hover:text-[#1A2634]'
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-[#52647A] mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#52647A] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alice@company.com"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-[#DDE4EB] text-sm focus:outline-none focus:ring-2 focus:ring-[#203C59]/25 focus:border-[#203C59]"
                />
              </div>
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-[#52647A] mb-1.5">
                  Display Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-[#52647A] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Alice B."
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-[#DDE4EB] text-sm focus:outline-none focus:ring-2 focus:ring-[#203C59]/25 focus:border-[#203C59]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-[#52647A] mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#52647A] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : '••••••••'}
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-[#DDE4EB] text-sm focus:outline-none focus:ring-2 focus:ring-[#203C59]/25 focus:border-[#203C59]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-[#203C59] hover:bg-[#182E45] text-white text-sm font-semibold transition disabled:opacity-60 cursor-pointer"
            >
              {loading
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In to Workspace'
                  : 'Create Workspace Account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
