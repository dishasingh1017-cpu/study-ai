export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-3 animate-pulse">
      <div className="h-4 w-1/3 rounded bg-[#E5E7EB] dark:bg-[#374151]" />
      <div className="space-y-2.5 pt-1">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-10 rounded-lg bg-[#F7F8FA] dark:bg-[#111827]" />
        ))}
      </div>
    </div>
  );
}
