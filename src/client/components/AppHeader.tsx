import { LogOut, Moon, Sun, UserCheck } from 'lucide-react';
import { WorkspaceUser } from '../../shared/types';
import { BrandLogo } from './BrandLogo';

export type AppPage = 'overview' | 'studio' | 'library' | 'connections' | 'account';

interface AppHeaderProps {
  activePage: AppPage;
  hasCurrentFlow: boolean;
  activeUser: WorkspaceUser | null;
  theme: 'dark' | 'light';
  onNavigate: (page: AppPage) => void;
  onToggleTheme: () => void;
  onSignOut?: () => void;
  rightActions?: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: AppPage; label: string }> = [
  { id: 'overview', label: 'Flows' },
  { id: 'studio', label: 'Studio' },
  { id: 'library', label: 'Library' },
  { id: 'connections', label: 'Connections' },
  { id: 'account', label: 'Account' },
];

/**
 * Shared Apple-style frosted top navigation bar across Flows, Studio, Library, Connections, and Account.
 */
export function AppHeader({
  activePage,
  hasCurrentFlow,
  activeUser,
  theme,
  onNavigate,
  onToggleTheme,
  onSignOut,
  rightActions,
}: AppHeaderProps) {
  return (
    <header className="h-14 px-5 gloss-header flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
      <div className="flex items-center gap-3.5 min-w-0">
        <button
          type="button"
          onClick={() => onNavigate('overview')}
          className="flex items-center gap-2.5 shrink-0 hover:opacity-90 active:scale-[0.98]"
        >
          <BrandLogo />
          <span className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--kn-text)]">Kinatik</span>
        </button>

        <span className="text-[var(--kn-outline-strong)] select-none hidden sm:inline">/</span>

        <nav aria-label="Primary" className="flex items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            if (item.id === 'studio' && !hasCurrentFlow) return null;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`px-2.5 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap ${
                  active
                    ? 'bg-white/[0.09] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] shadow-sm'
                    : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.05]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {rightActions}

        <button
          type="button"
          onClick={onToggleTheme}
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
          className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] border border-[var(--kn-outline-variant)] hover:text-[var(--kn-text)]"
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        <button
          type="button"
          onClick={() => onNavigate('account')}
          title="Account, Providers & Access"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-medium ${
            activePage === 'account'
              ? 'bg-white/[0.09] border-[var(--kn-outline-strong)] text-[var(--kn-text)]'
              : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
          }`}
        >
          <UserCheck size={14} />
          <span className="hidden md:inline">
            {activeUser ? `${activeUser.name} · ${activeUser.role}` : 'Account'}
          </span>
        </button>

        {onSignOut && (
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] border border-[var(--kn-outline-variant)] hover:text-[var(--kn-error)]"
          >
            <LogOut size={14} />
          </button>
        )}
      </div>
    </header>
  );
}
