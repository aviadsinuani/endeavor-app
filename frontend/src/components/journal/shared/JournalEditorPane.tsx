import { useRef, type CSSProperties, type ReactNode } from "react";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { JournalMarkdownToolbar } from "../JournalMarkdownToolbar";
import type { JournalEditorView, JournalWriteMode } from "../themes/types";

export interface JournalEditorPaneProps {
  writeMode: JournalWriteMode;
  editorView: JournalEditorView;
  draftContent: string;
  appendText: string;
  wordCount: number;
  lightToolbar: boolean;
  readClassName: string;
  dividerClassName: string;
  mutedClassName: string;
  editTextareaClassName: string;
  appendTextareaClassName: string;
  previewBoxClassName: string;
  submitButtonClassName: string;
  saveButtonClassName: string;
  editPlaceholder: string;
  appendPlaceholder: string;
  previewEmptyPlaceholder?: string;
  saveLabel: string;
  submitLabel: string;
  submitIcon?: ReactNode;
  footerMetaText?: string;
  formClassName?: string;
  textareaStyle?: CSSProperties;
  appendGutterLabel?: ReactNode;
  onContentChange: (content: string) => void;
  onAppendTextChange: (text: string) => void;
  onAppendSubmit: () => void;
  onFlushSave: () => void;
}

/**
 * Shared Append/Edit Markdown composer & preview pane reused across all 5 theme shells.
 */
export function JournalEditorPane({
  writeMode,
  editorView,
  draftContent,
  appendText,
  wordCount,
  lightToolbar,
  readClassName,
  dividerClassName,
  mutedClassName,
  editTextareaClassName,
  appendTextareaClassName,
  previewBoxClassName,
  submitButtonClassName,
  saveButtonClassName,
  editPlaceholder,
  appendPlaceholder,
  previewEmptyPlaceholder = "Preview appears here...",
  saveLabel,
  submitLabel,
  submitIcon,
  footerMetaText,
  formClassName = "",
  textareaStyle,
  appendGutterLabel,
  onContentChange,
  onAppendTextChange,
  onAppendSubmit,
  onFlushSave,
}: JournalEditorPaneProps) {
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const fullEditRef = useRef<HTMLTextAreaElement | null>(null);

  if (writeMode === "edit") {
    return (
      <div className="space-y-3">
        {editorView === "write" ? (
          <>
            <JournalMarkdownToolbar
              textareaRef={fullEditRef}
              value={draftContent}
              onChange={onContentChange}
              light={lightToolbar}
            />
            <textarea
              ref={fullEditRef}
              rows={12}
              dir="auto"
              value={draftContent}
              onChange={(e) => onContentChange(e.target.value)}
              style={textareaStyle}
              placeholder={editPlaceholder}
              className={editTextareaClassName}
            />
          </>
        ) : (
          <div className={previewBoxClassName}>
            <JournalMarkdownPreview
              content={draftContent}
              className={readClassName}
              emptyPlaceholder="Nothing written yet to preview."
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className={`text-xs tabular-nums ${mutedClassName}`}>
            {footerMetaText ?? `${wordCount} words · autosaves on-device`}
          </span>
          <button
            type="button"
            onClick={onFlushSave}
            className={saveButtonClassName}
          >
            {saveLabel}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onAppendSubmit();
      }}
      className={formClassName || `space-y-3 border-t pt-5 ${dividerClassName}`}
    >
      {editorView === "write" ? (
        <>
          <JournalMarkdownToolbar
            textareaRef={composerRef}
            value={appendText}
            onChange={onAppendTextChange}
            light={lightToolbar}
          />
          {appendGutterLabel}
          <textarea
            ref={composerRef}
            rows={4}
            dir="auto"
            value={appendText}
            onChange={(e) => onAppendTextChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                onAppendSubmit();
              }
            }}
            style={textareaStyle}
            placeholder={appendPlaceholder}
            className={appendTextareaClassName}
          />
        </>
      ) : (
        <div className={previewBoxClassName}>
          <JournalMarkdownPreview
            content={appendText}
            className={readClassName}
            emptyPlaceholder={previewEmptyPlaceholder}
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs tabular-nums ${mutedClassName}`}>
          {footerMetaText ?? `${wordCount} words`}
        </span>
        <button
          type="submit"
          disabled={!appendText.trim()}
          className={submitButtonClassName}
        >
          {submitIcon}
          <span>{submitLabel}</span>
        </button>
      </div>
    </form>
  );
}
