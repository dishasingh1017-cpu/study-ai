import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { useStudyData } from './hooks/useStudyData';
import { Layout, type PageKey } from './components/Layout';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { AssistantPage } from './pages/AssistantPage';
import { CalendarPage } from './pages/CalendarPage';
import { TasksPage } from './pages/TasksPage';
import { LecturesNotesPage } from './pages/LecturesNotesPage';
import { PracticePage } from './pages/PracticePage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupStatusPage } from './pages/SetupStatusPage';

function StudyPilotShell() {
  const { user, loading: authLoading } = useAuth();
  const {
    tasks,
    notes,
    practiceSets,
    availabilityBlocks,
    notifications,
    loading: dataLoading,
    error,
    refreshAll,
    markAllNotificationsRead,
  } = useStudyData();

  const [activePage, setActivePage] = useState<PageKey>('dashboard');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantPrompt, setAssistantPrompt] = useState<string | null>(null);

  const handleAskAssistant = (prompt: string) => {
    setAssistantPrompt(prompt);
    if (activePage !== 'assistant') {
      setAssistantOpen(true);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] flex items-center justify-center">
        <div className="text-sm text-[#6B7280] dark:text-[#9CA3AF]">Loading StudyPilot...</div>
      </div>
    );
  }

  if (!user || !user.onboarded) {
    return <AuthPage />;
  }

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      notifications={notifications}
      tasks={tasks}
      notes={notes}
      availabilityBlocks={availabilityBlocks}
      onMarkAllRead={markAllNotificationsRead}
      onRefreshData={refreshAll}
      onAskAssistantPrompt={handleAskAssistant}
      assistantOpen={assistantOpen}
      setAssistantOpen={setAssistantOpen}
      assistantInitialPrompt={assistantPrompt}
      onConsumeInitialPrompt={() => setAssistantPrompt(null)}
    >
      {error && (
        <div className="mb-4 rounded-xl border border-[#B5656A]/40 bg-[#B5656A]/10 px-4 py-3 text-xs text-[#B5656A] dark:text-[#CA7B80] flex items-center justify-between">
          <span>Unable to sync study data right now. You can still retry below.</span>
          <button type="button" onClick={() => void refreshAll()} className="underline font-medium">
            Retry
          </button>
        </div>
      )}

      {activePage === 'dashboard' && (
        <DashboardPage
          tasks={tasks}
          loading={dataLoading}
          onRefresh={refreshAll}
          onNavigate={setActivePage}
          onAskAssistant={handleAskAssistant}
        />
      )}

      {activePage === 'assistant' && (
        <AssistantPage
          tasks={tasks}
          notes={notes}
          availabilityBlocks={availabilityBlocks}
          onRefresh={refreshAll}
          initialPrompt={assistantPrompt}
          onConsumeInitialPrompt={() => setAssistantPrompt(null)}
        />
      )}

      {activePage === 'calendar' && <CalendarPage tasks={tasks} onRefresh={refreshAll} />}

      {activePage === 'tasks' && (
        <TasksPage tasks={tasks} onRefresh={refreshAll} onAskAssistant={handleAskAssistant} />
      )}

      {activePage === 'lectures' && <LecturesNotesPage notes={notes} onRefresh={refreshAll} />}

      {activePage === 'practice' && (
        <PracticePage notes={notes} practiceSets={practiceSets} onRefresh={refreshAll} />
      )}

      {activePage === 'settings' && <SettingsPage onRefresh={refreshAll} />}
    </Layout>
  );
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    let displayMsg = error.message;
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed?.error) {
        displayMsg = `Could not complete ${parsed.operationType ?? 'data'} sync (${parsed.error}).`;
      }
    } catch {
      // Keep clean text message
    }
    return { hasError: true, message: displayMsg };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] p-6">
          <div className="max-w-md rounded-xl border border-[#E5E7EB] bg-white p-6 space-y-3">
            <h1 className="text-base font-semibold text-[#1F2937]">Something went wrong</h1>
            <p className="text-xs text-[#6B7280]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-[#3F7D7A] text-white text-xs font-medium"
            >
              Reload StudyPilot
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  if (
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    window.location.pathname === '/setup'
  ) {
    return <SetupStatusPage />;
  }

  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <StudyPilotShell />
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
