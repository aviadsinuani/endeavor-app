import type { RefObject } from "react";

interface JournalMarkdownToolbarProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  light?: boolean;
}

interface SnippetAction {
  label: string;
  title: string;
  className?: string;
  apply: (
    value: string,
    start: number,
    end: number
  ) => { nextValue: string; selStart: number; selEnd: number };
}

function wrapSelection(
  before: string,
  after: string,
  placeholder: string
): SnippetAction["apply"] {
  return (value, start, end) => {
    const selected = value.slice(start, end) || placeholder;
    const nextValue = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`;
    const selStart = start + before.length;
    const selEnd = selStart + selected.length;
    return { nextValue, selStart, selEnd };
  };
}

function prefixLine(prefix: string): SnippetAction["apply"] {
  return (value, start, end) => {
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const selected = value.slice(lineStart, end);
    const prefixed = selected
      ? selected
          .split("\n")
          .map((line) => `${prefix}${line}`)
          .join("\n")
      : prefix;
    const nextValue = `${value.slice(0, lineStart)}${prefixed}${value.slice(end)}`;
    const cursor = lineStart + prefixed.length;
    return { nextValue, selStart: cursor, selEnd: cursor };
  };
}

const ACTIONS: SnippetAction[] = [
  { label: "H2", title: "Heading", apply: prefixLine("## ") },
  {
    label: "B",
    title: "Bold",
    className: "font-bold",
    apply: wrapSelection("**", "**", "bold"),
  },
  {
    label: "I",
    title: "Italic",
    className: "italic",
    apply: wrapSelection("*", "*", "italic"),
  },
  {
    label: "S",
    title: "Strikethrough",
    className: "line-through",
    apply: wrapSelection("~~", "~~", "strike"),
  },
  { label: "Quote", title: "Blockquote", apply: prefixLine("> ") },
  { label: "• List", title: "Bullet list", apply: prefixLine("- ") },
  { label: "☑ Task", title: "Task checkbox", apply: prefixLine("- [ ] ") },
  {
    label: "Code",
    title: "Inline code",
    apply: wrapSelection("`", "`", "code"),
  },
];

export function JournalMarkdownToolbar({
  textareaRef,
  value,
  onChange,
  light = false,
}: JournalMarkdownToolbarProps) {
  const btnCls = light
    ? "min-h-9 px-2.5 py-1 rounded-lg border border-black/15 bg-black/[0.03] text-[#3a2e22] hover:bg-black/10 active:scale-95 transition"
    : "min-h-9 px-2.5 py-1 rounded-lg border border-white/14 bg-white/[0.04] text-[#cbd5e1] hover:text-white hover:bg-white/12 active:scale-95 transition";

  function handleAction(action: SnippetAction) {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const { nextValue, selStart, selEnd } = action.apply(value, start, end);
    onChange(nextValue);

    window.requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(selStart, selEnd);
    });
  }

  return (
    <div
      role="toolbar"
      aria-label="Markdown formatting"
      className="flex flex-wrap items-center gap-1 font-mono text-[11px]"
    >
      {ACTIONS.map((action) => (
        <button
          key={action.label}
          type="button"
          title={action.title}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => handleAction(action)}
          className={`${btnCls} ${action.className ?? ""}`.trim()}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
