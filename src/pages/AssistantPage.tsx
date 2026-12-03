import { Trash2, Clock } from 'lucide-react';
import { AssistantPanel } from '../components/AssistantPanel';
import { deleteAvailabilityBlockDoc } from '../services/firestoreService';
import { useToast } from '../context/ToastContext';
import type { AvailabilityBlock, Note, Task } from '../types';
import { formatDateTimeIST } from '../utils/time';

interface AssistantPageProps {
  tasks: Task[];
  notes: Note[];
  availabilityBlocks: AvailabilityBlock[];
  onRefresh: () => Promise<void>;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
}

export function AssistantPage({
  tasks,
  notes,
  availabilityBlocks,
  onRefresh,
  initialPrompt,
  onConsumeInitialPrompt,
}: AssistantPageProps) {
  const { showToast } = useToast();

  const handleDeleteBlock = async (id: string) => {
    try {
      await deleteAvailabilityBlockDoc(id);
      await onRefresh();
      showToast('Availability block removed.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove block.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 h-[calc(100vh-11rem)] min-h-[540px]">
      <div className="lg:col-span-3 h-full min-h-0">
        <AssistantPanel
          tasks={tasks}
          notes={notes}
          availabilityBlocks={availabilityBlocks}
          onPlanApplied={onRefresh}
          initialPrompt={initialPrompt}
          onConsumeInitialPrompt={onConsumeInitialPrompt}
        />
      </div>

      <aside className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 flex flex-col gap-4 overflow-y-auto">
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
            <Clock className="w-3.5 h-3.5 text-[#3F7D7A] dark:text-[#529995]" />
            <span>Saved Busy / Free Blocks</span>
          </div>

          {availabilityBlocks.length === 0 ? (
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              No busy or free overrides yet. Try saying: &ldquo;Kal 11 se 9 busy hun&rdquo;.
            </p>
          ) : (
            <div className="space-y-2">
              {availabilityBlocks.map((b) => (
                <div
                  key={b.id}
                  className="p-3 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6] truncate">
                      {b.kind === 'busy' ? 'Busy' : 'Extra Free'}: {b.reason ?? 'Block'}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
                      {formatDateTimeIST(b.start)} – {formatDateTimeIST(b.end)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBlock(b.id)}
                    aria-label="Remove availability block"
                    className="p-1 text-[#6B7280] hover:text-[#B5656A] dark:text-[#9CA3AF]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
