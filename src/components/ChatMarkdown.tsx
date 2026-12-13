import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface ChatMarkdownProps {
  content: string;
}

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|`[^`]+`|\*(?!\s)[^*]+(?<!\s)\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('[') && raw.includes('](')) {
      const linkMatch = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        tokens.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#3F7D7A] dark:text-[#529995] underline underline-offset-2 hover:opacity-80"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        tokens.push(raw);
      }
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 rounded bg-[#E5E7EB]/70 dark:bg-[#374151] font-mono text-[12px] text-[#3F7D7A] dark:text-[#529995]"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={key++} className="italic">
          {raw.slice(1, -1)}
        </em>,
      );
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx));
  }
  return tokens;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="my-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#111827] text-[#F3F4F6] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#1F2937] border-b border-[#374151] text-[11px] font-mono text-[#9CA3AF]">
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 hover:text-white transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-[#6FA37E]" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function ChatMarkdown({ content }: ChatMarkdownProps) {
  const fenceCount = (content.match(/```/g) ?? []).length;
  const normalizedContent = fenceCount % 2 === 1 ? `${content}\n\`\`\`` : content;
  const segments = normalizedContent.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {segments.map((segment, segIdx) => {
        if (!segment) return null;

        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline !== -1 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline !== -1 ? inner.slice(firstNewline + 1).replace(/\n$/, '') : inner;
          return <CodeBlock key={segIdx} language={lang} code={code} />;
        }

        const lines = segment.split('\n');
        const blocks: React.ReactNode[] = [];
        let listItems: { ordered: boolean; items: string[] } | null = null;
        let bKey = 0;

        const flushList = () => {
          if (!listItems) return;
          if (listItems.ordered) {
            blocks.push(
              <ol key={bKey++} className="list-decimal pl-5 space-y-1">
                {listItems.items.map((item, idx) => (
                  <li key={idx}>{renderInline(item)}</li>
                ))}
              </ol>,
            );
          } else {
            blocks.push(
              <ul key={bKey++} className="list-disc pl-5 space-y-1">
                {listItems.items.map((item, idx) => (
                  <li key={idx}>{renderInline(item)}</li>
                ))}
              </ul>,
            );
          }
          listItems = null;
        };

        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) {
            flushList();
            continue;
          }

          const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
          if (headingMatch) {
            flushList();
            const level = headingMatch[1].length;
            blocks.push(
              <p
                key={bKey++}
                className={`font-semibold text-[#1F2937] dark:text-[#F3F4F6] ${
                  level === 1 ? 'text-base pt-1' : 'text-sm pt-0.5'
                }`}
              >
                {renderInline(headingMatch[2])}
              </p>,
            );
            continue;
          }

          const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
          if (ulMatch) {
            if (listItems && listItems.ordered) flushList();
            if (!listItems) listItems = { ordered: false, items: [] };
            listItems.items.push(ulMatch[1]);
            continue;
          }

          const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
          if (olMatch) {
            if (listItems && !listItems.ordered) flushList();
            if (!listItems) listItems = { ordered: true, items: [] };
            listItems.items.push(olMatch[1]);
            continue;
          }

          flushList();
          blocks.push(<p key={bKey++}>{renderInline(trimmed)}</p>);
        }

        flushList();
        return (
          <div key={segIdx} className="space-y-1.5">
            {blocks}
          </div>
        );
      })}
    </div>
  );
}
