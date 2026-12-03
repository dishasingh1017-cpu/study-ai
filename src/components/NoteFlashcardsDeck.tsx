import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  RotateCw,
  Shuffle,
  CheckCircle2,
  Bookmark,
  Sparkles,
  Quote,
  RefreshCw,
} from 'lucide-react';
import type { NoteFlashcard } from '../types';

interface NoteFlashcardsDeckProps {
  noteId: string;
  flashcards: NoteFlashcard[];
  generating?: boolean;
  onToggleMastered: (cardId: string) => Promise<void>;
  onRegenerateFlashcards: () => Promise<void>;
}

export function NoteFlashcardsDeck({
  noteId,
  flashcards,
  generating = false,
  onToggleMastered,
  onRegenerateFlashcards,
}: NoteFlashcardsDeckProps) {
  const [filterMode, setFilterMode] = useState<'all' | 'review'>('all');
  const [shuffledOrder, setShuffledOrder] = useState<string[] | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [updatingCardId, setUpdatingCardId] = useState<string | null>(null);

  useEffect(() => {
    setShuffledOrder(null);
    setCurrentIndex(0);
    setFlipped(false);
  }, [noteId]);

  const orderedCards = useMemo(() => {
    const base =
      shuffledOrder && shuffledOrder.length === flashcards.length
        ? shuffledOrder
            .map((id) => flashcards.find((c) => c.id === id))
            .filter((c): c is NoteFlashcard => Boolean(c))
        : flashcards;
    if (filterMode === 'review') {
      const pending = base.filter((c) => !c.mastered);
      return pending.length > 0 ? pending : base;
    }
    return base;
  }, [flashcards, shuffledOrder, filterMode]);

  useEffect(() => {
    if (currentIndex >= orderedCards.length) {
      setCurrentIndex(0);
      setFlipped(false);
    }
  }, [orderedCards.length, currentIndex]);

  const masteredCount = flashcards.filter((c) => c.mastered).length;
  const unmasteredCount = flashcards.length - masteredCount;
  const masteryPct = flashcards.length > 0 ? Math.round((masteredCount / flashcards.length) * 100) : 0;

  if (flashcards.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-8 text-center space-y-3">
        <div className="w-10 h-10 rounded-xl bg-[#3F7D7A]/12 dark:bg-[#529995]/15 flex items-center justify-center mx-auto">
          <Sparkles className="w-5 h-5 text-[#3F7D7A] dark:text-[#529995]" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
            No flashcards generated for this note yet
          </p>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] max-w-md mx-auto">
            Create interactive flashcards highlighting the most important lines and simple-language answers from this lecture.
          </p>
        </div>
        <button
          type="button"
          disabled={generating}
          onClick={() => void onRegenerateFlashcards()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] text-white text-xs font-medium disabled:opacity-60"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {generating ? 'Creating Flashcards...' : 'Generate Flashcards Now'}
        </button>
      </div>
    );
  }

  const activeCard = orderedCards[currentIndex] ?? orderedCards[0];

  const goPrev = () => {
    setFlipped(false);
    setCurrentIndex((prev) => (prev === 0 ? orderedCards.length - 1 : prev - 1));
  };

  const goNext = () => {
    setFlipped(false);
    setCurrentIndex((prev) => (prev + 1) % orderedCards.length);
  };

  const handleShuffle = () => {
    const ids = flashcards.map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    setShuffledOrder(ids);
    setCurrentIndex(0);
    setFlipped(false);
  };

  const handleMasterToggle = async (card: NoteFlashcard) => {
    setUpdatingCardId(card.id);
    try {
      await onToggleMastered(card.id);
    } finally {
      setUpdatingCardId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Progress & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-lg bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151] text-xs">
            <button
              type="button"
              onClick={() => {
                setFilterMode('all');
                setCurrentIndex(0);
                setFlipped(false);
              }}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors tabular-nums ${
                filterMode === 'all'
                  ? 'bg-white dark:bg-[#1F2937] text-[#1F2937] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              All ({flashcards.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterMode('review');
                setCurrentIndex(0);
                setFlipped(false);
              }}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors tabular-nums ${
                filterMode === 'review'
                  ? 'bg-white dark:bg-[#1F2937] text-[#1F2937] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              Need Review ({unmasteredCount})
            </button>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#5B8C6A] dark:text-[#6FA37E]">
            {masteredCount}/{flashcards.length} mastered ({masteryPct}%)
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleShuffle}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#475569] dark:text-[#94A3B8] hover:bg-[#F7F8FA] dark:hover:bg-[#111827]"
          >
            <Shuffle className="w-3.5 h-3.5 text-[#3F7D7A] dark:text-[#529995]" />
            Shuffle
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => void onRegenerateFlashcards()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#475569] dark:text-[#94A3B8] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C9A227] ${generating ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Mastery progress bar */}
      <div className="h-1.5 w-full rounded-full bg-[#F7F8FA] dark:bg-[#111827] overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${masteryPct}%` }}
          transition={{ duration: 0.35 }}
          className="h-full rounded-full bg-[#5B8C6A] dark:bg-[#6FA37E]"
        />
      </div>

      {/* Main Interactive Flip Card */}
      {activeCard && (
        <div className="space-y-3">
          <motion.button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            whileTap={{ scale: 0.995 }}
            aria-label={flipped ? 'Show question front' : 'Flip card to reveal important line'}
            className={`w-full text-left rounded-xl border p-6 min-h-[220px] flex flex-col justify-between transition-colors ${
              flipped
                ? 'border-[#3F7D7A]/60 dark:border-[#529995]/60 bg-[#3F7D7A]/6 dark:bg-[#529995]/10'
                : 'border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] hover:border-[#3F7D7A]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#3F7D7A] dark:text-[#529995]">
                <Bookmark className="w-3.5 h-3.5" />
                {activeCard.tag || 'Key Line'} · Card {currentIndex + 1} of {orderedCards.length}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                <RotateCw className="w-3 h-3" />
                {flipped ? 'Click to see question' : 'Click to flip'}
              </span>
            </div>

            <AnimatePresence mode="wait">
              {!flipped ? (
                <motion.div
                  key={`${activeCard.id}-front`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                  className="py-5 space-y-2"
                >
                  <p className="text-[11px] font-medium uppercase tracking-wide text-[#6B7280] dark:text-[#9CA3AF]">
                    Question / Recall Prompt
                  </p>
                  <p className="text-base sm:text-lg font-semibold text-[#1F2937] dark:text-[#F3F4F6] leading-snug">
                    {activeCard.front}
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key={`${activeCard.id}-back`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                  className="py-3 space-y-3 w-full"
                >
                  <div className="rounded-lg border border-[#C9A227]/40 bg-[#C9A227]/10 dark:bg-[#D9B443]/12 p-3 flex items-start gap-2.5">
                    <Quote className="w-4 h-4 text-[#C9A227] dark:text-[#D9B443] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-[#C9A227] dark:text-[#D9B443]">
                        Most Important Line
                      </p>
                      <p className="text-sm font-semibold text-[#1F2937] dark:text-[#F3F4F6] mt-0.5 leading-snug">
                        {activeCard.highlightLine}
                      </p>
                    </div>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] mb-0.5">
                      Simple Explanation
                    </p>
                    <p className="text-sm text-[#1F2937] dark:text-[#F3F4F6] leading-relaxed">
                      {activeCard.back}
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E5E7EB]/70 dark:border-[#374151]/70 w-full">
              <span className={activeCard.mastered ? 'text-[#5B8C6A] dark:text-[#6FA37E] font-medium' : 'text-[#6B7280] dark:text-[#9CA3AF]'}>
                {activeCard.mastered ? '✓ Learned' : 'Tap card to check important line'}
              </span>
              <span className="font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                {flipped ? 'ANSWER' : 'PROMPT'}
              </span>
            </div>
          </motion.button>

          {/* Interactive Deck Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={goPrev}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-xs font-medium hover:bg-[#F7F8FA] dark:hover:bg-[#111827]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#3F7D7A]/40 bg-[#3F7D7A]/10 dark:bg-[#529995]/15 text-xs font-medium text-[#3F7D7A] dark:text-[#529995]"
              >
                <RotateCw className="w-3.5 h-3.5" />
                {flipped ? 'Show Question' : 'Reveal Line'}
              </button>
              <button
                type="button"
                onClick={goNext}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-xs font-medium hover:bg-[#F7F8FA] dark:hover:bg-[#111827]"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              disabled={updatingCardId === activeCard.id}
              onClick={() => void handleMasterToggle(activeCard)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                activeCard.mastered
                  ? 'bg-[#5B8C6A] text-white hover:bg-[#4A7557]'
                  : 'border border-[#5B8C6A]/50 text-[#5B8C6A] dark:text-[#6FA37E] hover:bg-[#5B8C6A]/10'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {activeCard.mastered ? 'Learned (Click to Reset)' : 'Mark Learned'}
            </button>
          </div>
        </div>
      )}

      {/* Important Lines Quick Index */}
      <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#374151] space-y-2">
        <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
          Most Important Lines Quick List (Click any card to jump)
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {orderedCards.map((card, idx) => {
            const isCurrent = idx === currentIndex;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  setCurrentIndex(idx);
                  setFlipped(true);
                }}
                className={`text-left p-2.5 rounded-lg border transition-colors flex items-start gap-2 ${
                  isCurrent
                    ? 'border-[#3F7D7A] dark:border-[#529995] bg-[#3F7D7A]/6 dark:bg-[#529995]/10'
                    : 'border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] hover:border-[#3F7D7A]/40'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-md text-[10px] font-mono tabular-nums font-semibold flex items-center justify-center shrink-0 mt-0.5 ${
                    card.mastered
                      ? 'bg-[#5B8C6A] text-white'
                      : 'bg-[#3F7D7A]/12 dark:bg-[#529995]/15 text-[#3F7D7A] dark:text-[#529995]'
                  }`}
                >
                  {card.mastered ? '✓' : idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6] line-clamp-2">
                    {card.highlightLine}
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate mt-0.5">
                    {card.tag || 'Key Line'}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
