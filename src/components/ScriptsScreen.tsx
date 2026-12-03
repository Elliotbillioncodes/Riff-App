import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, EyeOff, FileText, Loader2, Play, Trash2, Upload } from 'lucide-react';
import { createScript, deleteScript } from '../lib/api';
import { formatTime } from '../lib/audio';
import type { DashboardState, ScriptItem } from '../types';

interface ScriptsScreenProps {
  dashboard: DashboardState;
  onPracticeScript: (script: ScriptItem, mode: 'blind' | 'cues') => void;
  onDashboardUpdate: (dashboard: DashboardState) => void;
}

const MAX_FILE_BYTES = 50 * 1024;

export function ScriptsScreen({
  dashboard,
  onPracticeScript,
  onDashboardUpdate,
}: ScriptsScreenProps) {
  const { scripts } = dashboard;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadTextFile = async (file: File) => {
    setError(null);
    if (file.size > MAX_FILE_BYTES) {
      setError('Script files must be 50 KB or smaller.');
      return;
    }
    const lowerName = file.name.toLowerCase();
    const isTextLike =
      file.type.startsWith('text/') ||
      lowerName.endsWith('.txt') ||
      lowerName.endsWith('.md') ||
      lowerName.endsWith('.markdown');
    if (!isTextLike) {
      setError('Upload a plain text (.txt) or Markdown (.md) file.');
      return;
    }

    try {
      const text = await file.text();
      setContent(text.slice(0, 15000));
      if (!title.trim()) {
        const cleanName = file.name.replace(/\.(txt|md|markdown)$/i, '').replace(/[-_]+/g, ' ').trim();
        setTitle(cleanName.slice(0, 120));
      }
    } catch {
      setError('Could not read the selected file.');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadTextFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      loadTextFile(file);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    setError(null);
    setSaving(true);
    try {
      const res = await createScript({ title: title.trim(), content: content.trim() });
      setTitle('');
      setContent('');
      onDashboardUpdate(res.dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save script.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await deleteScript(id);
      if (expandedId === id) setExpandedId(null);
      onDashboardUpdate(res.dashboard);
    } catch {
      // ignore
    }
  };

  const liveWordCount = content.trim() ? content.trim().split(/\s+/).filter(Boolean).length : 0;

  return (
    <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 pt-6 pb-28 md:pb-14 space-y-8">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#F4F4F6]">
          Script Memorizer
        </h1>
        <p className="text-sm text-[#A1A1AA] mt-1">
          Upload or paste a script you want to learn by heart. Deliver it blind without looking, then see exactly which lines slipped.
        </p>
      </div>

      {/* Upload / Paste Form */}
      <form
        onSubmit={handleSave}
        className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label htmlFor="script-title" className="text-xs font-medium text-[#A1A1AA]">
            Add a script (.txt, .md, or paste)
          </label>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.markdown,text/plain,text/markdown"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#0E0E10] border border-white/10 text-xs font-medium text-[#1CB0F6] inline-flex items-center gap-2 hover:border-[#1CB0F6]/50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload .txt / .md</span>
            </button>
          </div>
        </div>

        <input
          id="script-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Script title (e.g. Q4 Product Pitch, Keynote Opener)"
          className="w-full min-h-[46px] bg-[#0E0E10] border border-white/10 rounded-xl px-4 text-sm text-[#F4F4F6] placeholder:text-[#52525B] focus:outline-none focus:border-[#1CB0F6]"
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl transition-colors ${
            dragging ? 'ring-2 ring-[#1CB0F6]/60' : ''
          }`}
        >
          <textarea
            rows={5}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Paste your script here, or drag and drop a .txt / .md file..."
            className="w-full bg-[#0E0E10] border border-white/10 rounded-xl p-4 text-sm leading-relaxed text-[#F4F4F6] placeholder:text-[#52525B] focus:outline-none focus:border-[#1CB0F6]"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="font-mono text-xs text-[#71717A] tabular-nums">
            {liveWordCount} words
          </span>
          <button
            type="submit"
            disabled={saving || content.trim().length < 10}
            className="min-h-[46px] px-5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-sm font-semibold inline-flex items-center gap-2 hover:bg-[#49C3FF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            <span>{saving ? 'Preparing cues...' : 'Save script'}</span>
          </button>
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-400">
            {error}
          </p>
        )}
      </form>

      {/* Saved Scripts Library */}
      {scripts.length === 0 ? (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-8 text-center text-sm text-[#A1A1AA]">
          No scripts saved yet. Upload a text file or paste a speech above to drill it from memory.
        </div>
      ) : (
        <div className="space-y-3">
          {scripts.map((script) => {
            const isExpanded = expandedId === script.id;
            return (
              <div
                key={script.id}
                className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <h2 className="font-display text-lg font-semibold text-[#F4F4F6] truncate">
                      {script.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#A1A1AA] font-mono tabular-nums">
                      <span>{script.word_count} words</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTime(script.estimated_duration_sec)} target</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {script.attempts} {script.attempts === 1 ? 'attempt' : 'attempts'}
                      </span>
                      {script.best_recall_pct !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#1CB0F6]">{script.best_recall_pct}% best recall</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPracticeScript(script, 'blind')}
                      className="min-h-[44px] px-4 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#49C3FF] cursor-pointer whitespace-nowrap"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Practice blind</span>
                    </button>

                    {script.cue_bullets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onPracticeScript(script, 'cues')}
                        className="min-h-[44px] px-3.5 rounded-xl bg-[#0E0E10] border border-white/10 text-xs font-medium text-[#E4E4E7] inline-flex items-center gap-1.5 hover:border-[#1CB0F6]/50 cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 text-[#1CB0F6]" />
                        <span>Cues</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDelete(script.id)}
                      aria-label={`Delete ${script.title}`}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-[#0E0E10] border border-white/10 text-[#71717A] hover:text-rose-400 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Expandable Script Preview (for studying before a blind run) */}
                <div className="pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : script.id)}
                    className="min-h-[36px] text-xs text-[#A1A1AA] hover:text-[#F4F4F6] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>{isExpanded ? 'Hide script text' : 'Study script before recording'}</span>
                    {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>

                  {isExpanded && (
                    <p className="mt-3 text-sm leading-relaxed text-[#D4D4D8] whitespace-pre-wrap bg-[#0E0E10] border border-white/[0.06] rounded-xl p-4">
                      {script.content}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
