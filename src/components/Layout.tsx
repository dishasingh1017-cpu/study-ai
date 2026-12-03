import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import {
  LayoutDashboard,
  Bot,
  CalendarDays,
  CheckSquare,
  Youtube,
  BrainCircuit,
  Settings,
  Sun,
  Moon,
  Bell,
  LogOut,
  X,
  MessageSquarePlus,
  User,
  ChevronDown,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { AppNotification, AvailabilityBlock, Note, Task } from '../types';
import { formatDateTimeIST } from '../utils/time';
import { AssistantPanel } from './AssistantPanel';

export type PageKey =
  | 'dashboard'
  | 'assistant'
  | 'calendar'
  | 'tasks'
  | 'lectures'
  | 'practice'
  | 'settings';

interface LayoutProps {
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  notifications: AppNotification[];
  tasks: Task[];
  notes: Note[];
  availabilityBlocks: AvailabilityBlock[];
  onMarkAllRead: () => Promise<void>;
  onRefreshData: () => Promise<void>;
  onAskAssistantPrompt: (prompt: string) => void;
  assistantOpen: boolean;
  setAssistantOpen: (open: boolean) => void;
  assistantInitialPrompt: string | null;
  onConsumeInitialPrompt: () => void;
  children: React.ReactNode;
}

export function Layout({
  activePage,
  onNavigate,
  notifications,
  tasks,
  notes,
  availabilityBlocks,
  onMarkAllRead,
  onRefreshData,
  onAskAssistantPrompt,
  assistantOpen,
  setAssistantOpen,
  assistantInitialPrompt,
  onConsumeInitialPrompt,
  children,
}: LayoutProps) {
  const { t } = useTranslation();
  const { user, toggleTheme, logout } = useAuth();
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const initials = (user?.name || user?.email || 'S')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'S';

  const navItems: Array<{
    key: PageKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    accentClass: string;
  }> = [
    { key: 'dashboard', label: t('nav.dashboard'), icon: LayoutDashboard, accentClass: 'text-[#3F7D7A] dark:text-[#529995]' },
    { key: 'assistant', label: t('nav.assistant'), icon: Bot, accentClass: 'text-[#475569] dark:text-[#94A3B8]' },
    { key: 'calendar', label: t('nav.calendar'), icon: CalendarDays, accentClass: 'text-[#5B8C6A] dark:text-[#6FA37E]' },
    { key: 'tasks', label: t('nav.tasks'), icon: CheckSquare, accentClass: 'text-[#C9A227] dark:text-[#D9B443]' },
    { key: 'lectures', label: t('nav.lectures'), icon: Youtube, accentClass: 'text-[#B5656A] dark:text-[#CA7B80]' },
    { key: 'practice', label: t('nav.practice'), icon: BrainCircuit, accentClass: 'text-[#3F7D7A] dark:text-[#529995]' },
    { key: 'settings', label: t('nav.settings'), icon: Settings, accentClass: 'text-[#6B7280] dark:text-[#9CA3AF]' },
  ];

  const unreadCount = notifications.filter((n) => !n.read).length;
  const currentLabel = navItems.find((i) => i.key === activePage)?.label ?? 'StudyPilot';

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] dark:bg-[#111827] text-[#1F2937] dark:text-[#F3F4F6]">
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937]">
        <div className="h-16 flex items-center gap-2.5 px-6 border-b border-[#E5E7EB] dark:border-[#374151]">
          <div className="w-7 h-7 rounded-lg bg-[#3F7D7A] dark:bg-[#529995] flex items-center justify-center text-white">
            <Bot className="w-4 h-4" />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="text-lg font-semibold tracking-tight text-[#1F2937] dark:text-[#F3F4F6] whitespace-nowrap shrink-0"
          >
            StudyPilot
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#3F7D7A]/10 dark:bg-[#529995]/15 text-[#1F2937] dark:text-[#F3F4F6]'
                    : 'text-[#6B7280] dark:text-[#9CA3AF] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] hover:text-[#1F2937] dark:hover:text-[#F3F4F6]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? item.accentClass : ''}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E5E7EB] dark:border-[#374151] space-y-3">
          <div className="text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate">
            {user?.name} · {user?.dailyHours}h/day · IST
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] hover:text-[#1F2937] dark:hover:text-[#F3F4F6] transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('common.signOut')}</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 pb-16 lg:pb-0">
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 dark:bg-[#1F2937]/95 backdrop-blur border-b border-[#E5E7EB] dark:border-[#374151] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden text-base font-semibold tracking-tight text-[#1F2937] dark:text-[#F3F4F6] whitespace-nowrap">
              StudyPilot
            </span>
            <span className="lg:hidden text-[#E5E7EB] dark:text-[#374151]">/</span>
            <h1 className="text-sm sm:text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6] truncate">
              {currentLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void toggleTheme()}
              aria-label="Toggle light or dark theme"
              className="p-2 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-[#475569] dark:text-[#94A3B8] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] transition-colors"
            >
              {user?.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setNotifOpen((v) => !v);
                }}
                aria-label="Notifications"
                className="relative p-2 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-[#475569] dark:text-[#94A3B8] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#B5656A] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] shadow-lg z-40 overflow-hidden"
                  >
                    <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] dark:border-[#374151]">
                      <span className="text-sm font-semibold">Reminders &amp; Alerts</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void onMarkAllRead()}
                          className="text-xs font-medium text-[#3F7D7A] dark:text-[#529995] hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#E5E7EB] dark:divide-[#374151]">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                          No reminders yet. Alerts appear here before task deadlines.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className={`p-3.5 space-y-1.5 ${
                              !n.read ? 'bg-[#3F7D7A]/5 dark:bg-[#529995]/10' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                                {n.title}
                              </p>
                              <span className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF] shrink-0">
                                {formatDateTimeIST(n.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
                              {n.body}
                            </p>
                            {n.kind === 'missed' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNotifOpen(false);
                                  onAskAssistantPrompt(
                                    `My task "${n.title.replace('Missed deadline: ', '').replace('Deadline nikal gaya: ', '')}" was missed. Reschedule karun? Please move it into upcoming free slots.`,
                                  );
                                }}
                                className="text-xs font-medium text-[#3F7D7A] dark:text-[#529995] hover:underline"
                              >
                                {n.actionLabel ?? 'Reschedule with AI'}
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(false);
                  setProfileOpen((v) => !v);
                }}
                aria-label="My Profile"
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6] transition-colors"
              >
                <span className="w-6 h-6 rounded-md bg-[#3F7D7A]/15 dark:bg-[#529995]/20 text-[#3F7D7A] dark:text-[#529995] font-semibold flex items-center justify-center shrink-0">
                  {initials}
                </span>
                <span className="hidden sm:inline max-w-[110px] truncate">My Profile</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3AF]" />
              </button>

              <AnimatePresence>
                {profileOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 mt-2 w-64 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] shadow-lg z-40 overflow-hidden"
                  >
                    <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-[#374151] space-y-0.5">
                      <p className="text-sm font-semibold text-[#1F2937] dark:text-[#F3F4F6] truncate">
                        {user?.name || 'Student'}
                      </p>
                      <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate">
                        {user?.email}
                      </p>
                    </div>
                    <div className="p-1.5 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          onNavigate('settings');
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] transition-colors"
                      >
                        <User className="w-3.5 h-3.5 text-[#3F7D7A] dark:text-[#529995]" />
                        <span>My Profile &amp; Settings</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          void logout();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#B5656A] dark:text-[#CA7B80] hover:bg-[#B5656A]/10 transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign Out / Switch Account</span>
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          <motion.div
            key={activePage}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            {children}
          </motion.div>
        </main>
      </div>

      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white dark:bg-[#1F2937] border-t border-[#E5E7EB] dark:border-[#374151] flex items-center justify-around px-1"
      >
        {navItems.slice(0, 6).map((item) => {
          const Icon = item.icon;
          const active = activePage === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.key)}
              className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-medium transition-colors ${
                active
                  ? 'text-[#3F7D7A] dark:text-[#529995]'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[54px]">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
      </nav>

      {activePage !== 'assistant' && (
        <button
          type="button"
          onClick={() => setAssistantOpen(true)}
          aria-label="Open AI Study Assistant"
          className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] dark:hover:bg-[#64ACA8] text-white text-sm font-medium shadow-md transition-transform active:scale-95"
        >
          <MessageSquarePlus className="w-4 h-4" />
          <span className="hidden sm:inline whitespace-nowrap">Ask StudyPilot</span>
        </button>
      )}

      <AnimatePresence>
        {assistantOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAssistantOpen(false)}
              className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full max-w-lg bg-[#F7F8FA] dark:bg-[#111827] h-full p-3 sm:p-4 flex flex-col shadow-xl"
            >
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">
                  Quick Planner Drawer
                </span>
                <button
                  type="button"
                  onClick={() => setAssistantOpen(false)}
                  className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#1F2937] dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6]"
                  aria-label="Close drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <AssistantPanel
                  compact
                  tasks={tasks}
                  notes={notes}
                  availabilityBlocks={availabilityBlocks}
                  onPlanApplied={onRefreshData}
                  initialPrompt={assistantInitialPrompt}
                  onConsumeInitialPrompt={onConsumeInitialPrompt}
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
