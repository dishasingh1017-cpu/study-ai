import { useMemo, useState } from 'react';
import { Sparkles, CheckCircle2, XCircle, BrainCircuit, BarChart3, ListChecks } from 'lucide-react';
import { apiRequest } from '../services/api';
import { createPracticeSetDoc, submitPracticeSetDoc } from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Note, PracticeQuestion, PracticeSet } from '../types';

interface PracticePageProps {
  notes: Note[];
  practiceSets: PracticeSet[];
  onRefresh: () => Promise<void>;
}

export function PracticePage({ notes, practiceSets, onRefresh }: PracticePageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [selectedNoteId, setSelectedNoteId] = useState<string>(notes[0]?.id ?? '');
  const [generating, setGenerating] = useState(false);
  const [activeSetId, setActiveSetId] = useState<string | null>(practiceSets[0]?.id ?? null);
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, number>>({});
  const [shortAnswers, setShortAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const activeSet = practiceSets.find((p) => p.id === activeSetId) ?? practiceSets[0] ?? null;

  const completedHistory = useMemo(
    () =>
      practiceSets
        .filter((p) => typeof p.score === 'number')
        .slice(0, 10)
        .reverse(),
    [practiceSets],
  );

  const handleGenerate = async () => {
    if (!user) return;
    const note = notes.find((n) => n.id === selectedNoteId) ?? notes[0];
    if (!note) {
      showToast('Create or save a lecture note first.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiRequest<{ questions: PracticeQuestion[] }>('/api/practice/generate', {
        method: 'POST',
        body: JSON.stringify({
          noteTitle: note.title,
          noteContent: `${note.summary}\n\n${note.keyPoints.join('\n')}\n\n${note.formulasAndDefinitions.join('\n')}\n\n${note.content}`,
          language: note.language,
        }),
      });
      const newId = await createPracticeSetDoc({
        userId: user.uid,
        noteId: note.id,
        noteTitle: note.title,
        questions: res.questions,
      });
      await onRefresh();
      setActiveSetId(newId);
      setMcqAnswers({});
      setShortAnswers({});
      showToast('Daily practice set ready!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate practice set.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmit = async () => {
    if (!activeSet) return;
    setSubmitting(true);
    try {
      const score = await submitPracticeSetDoc(activeSet, mcqAnswers, shortAnswers);
      await onRefresh();
      showToast(`Scored ${score}% on "${activeSet.noteTitle}".`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to grade practice set.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#3F7D7A]/12 dark:bg-[#529995]/15 flex items-center justify-center">
              <BrainCircuit className="w-4 h-4 text-[#3F7D7A] dark:text-[#529995]" />
            </div>
            <h2 className="text-base font-semibold">New Practice Set</h2>
          </div>
          {notes.length === 0 ? (
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              No notes available yet. Visit Lectures &amp; Notes to generate your first study note.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">
                  Source Note
                </label>
                <select
                  value={selectedNoteId || notes[0]?.id}
                  onChange={(e) => setSelectedNoteId(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
                >
                  {notes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="w-full py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                {generating ? 'Creating Quiz...' : 'Generate Daily Practice Set'}
              </button>
            </div>
          )}
        </section>

        <section className="lg:col-span-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#5B8C6A]/12 dark:bg-[#6FA37E]/15 flex items-center justify-center">
                <BarChart3 className="w-4 h-4 text-[#5B8C6A] dark:text-[#6FA37E]" />
              </div>
              <h2 className="text-base font-semibold">Score History</h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
              {completedHistory.length} completed set(s)
            </span>
          </div>

          {completedHistory.length === 0 ? (
            <div className="h-36 flex items-center justify-center text-xs text-[#6B7280] dark:text-[#9CA3AF] border border-dashed border-[#E5E7EB] dark:border-[#374151] rounded-xl">
              Complete a practice set to see your accuracy trend here.
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <svg viewBox="0 0 560 150" className="w-full h-36" role="img" aria-label="Practice score history chart">
                {[0, 50, 100].map((val) => {
                  const y = 120 - (val / 100) * 95;
                  return (
                    <g key={val}>
                      <line x1="36" y1={y} x2="540" y2={y} stroke="currentColor" className="text-[#E5E7EB] dark:text-[#374151]" strokeDasharray="3 3" />
                      <text x="6" y={y + 4} className="fill-[#6B7280] dark:fill-[#9CA3AF] text-[10px] font-mono">
                        {val}%
                      </text>
                    </g>
                  );
                })}
                {completedHistory.map((item, idx) => {
                  const score = item.score ?? 0;
                  const slotW = 500 / Math.max(1, completedHistory.length);
                  const barW = Math.min(34, slotW * 0.55);
                  const x = 44 + idx * slotW + (slotW - barW) / 2;
                  const h = Math.max(4, (score / 100) * 95);
                  const y = 120 - h;
                  const barFill = score >= 75 ? '#5B8C6A' : score >= 50 ? '#3F7D7A' : '#C9A227';
                  return (
                    <g key={item.id}>
                      <rect x={x} y={y} width={barW} height={h} rx="4" fill={barFill} />
                      <text x={x + barW / 2} y={y - 5} textAnchor="middle" className="fill-[#1F2937] dark:fill-[#F3F4F6] text-[10px] font-mono tabular-nums">
                        {score}%
                      </text>
                      <text x={x + barW / 2} y="138" textAnchor="middle" className="fill-[#6B7280] dark:fill-[#9CA3AF] text-[10px] font-mono">
                        {item.date.slice(5)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </section>
      </div>

      {practiceSets.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <aside className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-4 space-y-2">
            <div className="flex items-center gap-2 mb-2">
              <ListChecks className="w-4 h-4 text-[#475569] dark:text-[#94A3B8]" />
              <h3 className="text-sm font-semibold">Practice Sets</h3>
            </div>
            {practiceSets.map((ps) => (
              <button
                key={ps.id}
                type="button"
                onClick={() => setActiveSetId(ps.id)}
                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                  activeSet?.id === ps.id
                    ? 'border-[#3F7D7A] dark:border-[#529995] bg-[#3F7D7A]/5 dark:bg-[#529995]/10'
                    : 'border-[#E5E7EB] dark:border-[#374151] hover:bg-[#F7F8FA] dark:hover:bg-[#111827]'
                }`}
              >
                <p className="text-xs font-semibold truncate">{ps.noteTitle}</p>
                <p className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
                  {ps.date} · {ps.score !== null ? `Score: ${ps.score}%` : 'In progress'}
                </p>
              </button>
            ))}
          </aside>

          {activeSet && (
            <section className="lg:col-span-3 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-5">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] dark:border-[#374151] pb-3">
                <div>
                  <h3 className="text-base font-semibold">{activeSet.noteTitle}</h3>
                  <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] font-mono tabular-nums">
                    {activeSet.questions.length} questions · {activeSet.date}
                  </p>
                </div>
                {activeSet.score !== null && (
                  <span className="text-lg font-semibold font-mono tabular-nums text-[#3F7D7A] dark:text-[#529995]">
                    {activeSet.score}%
                  </span>
                )}
              </div>

              <div className="space-y-5">
                {activeSet.questions.map((q, idx) => {
                  const graded = activeSet.score !== null;
                  if (q.kind === 'mcq') {
                    const chosen = graded ? q.userAnswerIndex : mcqAnswers[q.id];
                    return (
                      <div key={q.id} className="space-y-2.5 pb-4 border-b border-[#E5E7EB] dark:border-[#374151] last:border-b-0">
                        <p className="text-sm font-medium">
                          {idx + 1}. {q.question}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {q.options.map((opt, oIdx) => {
                            const selected = chosen === oIdx;
                            const isCorrectOpt = q.correctIndex === oIdx;
                            let style = 'border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827]';
                            if (graded) {
                              if (isCorrectOpt) style = 'border-[#5B8C6A] bg-[#5B8C6A]/10 text-[#5B8C6A] dark:text-[#6FA37E]';
                              else if (selected) style = 'border-[#B5656A] bg-[#B5656A]/10 text-[#B5656A] dark:text-[#CA7B80]';
                            } else if (selected) {
                              style = 'border-[#3F7D7A] bg-[#3F7D7A]/10 text-[#3F7D7A] dark:text-[#529995]';
                            }
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                disabled={graded}
                                onClick={() => setMcqAnswers((prev) => ({ ...prev, [q.id]: oIdx }))}
                                className={`text-left px-3.5 py-2.5 rounded-xl border text-xs font-medium transition-colors ${style}`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                        {graded && (
                          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] flex items-start gap-1.5">
                            {q.userAnswerIndex === q.correctIndex ? (
                              <CheckCircle2 className="w-4 h-4 text-[#5B8C6A] shrink-0" />
                            ) : (
                              <XCircle className="w-4 h-4 text-[#B5656A] shrink-0" />
                            )}
                            <span>{q.explanation}</span>
                          </p>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div key={q.id} className="space-y-2 pb-4 border-b border-[#E5E7EB] dark:border-[#374151] last:border-b-0">
                      <p className="text-sm font-medium">
                        {idx + 1}. {q.question}
                      </p>
                      <textarea
                        rows={3}
                        disabled={graded}
                        value={graded ? q.userAnswer ?? '' : shortAnswers[q.id] ?? ''}
                        onChange={(e) => setShortAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="Write your short answer here..."
                        className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2 text-sm"
                      />
                      {graded && (
                        <div className="rounded-xl bg-[#F7F8FA] dark:bg-[#111827] p-3 text-xs space-y-1">
                          <p className="font-medium text-[#3F7D7A] dark:text-[#529995]">{q.aiFeedback}</p>
                          <p className="text-[#6B7280] dark:text-[#9CA3AF]">
                            <strong>Model answer:</strong> {q.sampleAnswer}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeSet.score === null && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmit()}
                  className="px-5 py-2.5 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium disabled:opacity-60"
                >
                  {submitting ? 'Checking Answers...' : 'Submit & Grade'}
                </button>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
