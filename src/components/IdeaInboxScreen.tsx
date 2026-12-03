import { useRef, useState, type FormEvent } from 'react';
import { Loader2, Mic, Play, Plus, Square, Trash2 } from 'lucide-react';
import { createIdea, deleteIdea } from '../lib/api';
import { blobToBase64, getSupportedAudioMimeType } from '../lib/audio';
import type { DashboardState, IdeaItem } from '../types';

interface IdeaInboxScreenProps {
  dashboard: DashboardState;
  onPracticeIdea: (idea: IdeaItem) => void;
  onDashboardUpdate: (dashboard: DashboardState) => void;
}

export function IdeaInboxScreen({
  dashboard,
  onPracticeIdea,
  onDashboardUpdate,
}: IdeaInboxScreenProps) {
  const { ideas } = dashboard;

  const [rawText, setRawText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const handleSaveTextIdea = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = rawText.trim();
    if (!cleaned) return;

    setError(null);
    setSubmitting(true);
    try {
      const res = await createIdea({ rawText: cleaned });
      setRawText('');
      onDashboardUpdate(res.dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save idea.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleVoiceIdea = async () => {
    if (recordingVoice) {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      return;
    }

    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = getSupportedAudioMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        setRecordingVoice(false);
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: actualMime });
        setSubmitting(true);
        try {
          const audioBase64 = await blobToBase64(blob);
          const res = await createIdea({ audioBase64, mimeType: actualMime });
          onDashboardUpdate(res.dashboard);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not transcribe voice note.');
        } finally {
          setSubmitting(false);
        }
      };

      recorder.start(250);
      setRecordingVoice(true);
    } catch {
      setError('Microphone permission is required for voice notes.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await deleteIdea(id);
      onDashboardUpdate(res.dashboard);
    } catch {
      // ignore
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 pt-6 pb-28 md:pb-14 space-y-8">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#F4F4F6]">
          Idea Inbox
        </h1>
        <p className="text-sm text-[#A1A1AA] mt-1">
          Drop something you learned or want to pitch. Riff turns it into an unscripted speaking prompt.
        </p>
      </div>

      {/* Add Idea Form */}
      <form
        onSubmit={handleSaveTextIdea}
        className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 space-y-4"
      >
        <label htmlFor="idea-input" className="block text-xs font-medium text-[#A1A1AA]">
          New topic, concept, or pitch
        </label>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            id="idea-input"
            type="text"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder='e.g. "compound interest", "why we lost that deal"'
            className="flex-1 min-h-[48px] bg-[#0E0E10] border border-white/10 rounded-xl px-4 text-sm text-[#F4F4F6] placeholder:text-[#52525B] focus:outline-none focus:border-[#1CB0F6]"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleVoiceIdea}
              disabled={submitting}
              aria-label={recordingVoice ? 'Stop voice note' : 'Record voice note'}
              className={`min-h-[48px] min-w-[48px] px-4 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                recordingVoice
                  ? 'bg-[#1CB0F6] border-[#1CB0F6] text-[#0E0E10]'
                  : 'bg-[#0E0E10] border-white/10 text-[#E4E4E7] hover:border-[#1CB0F6]/50'
              }`}
            >
              {recordingVoice ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4 text-[#1CB0F6]" />
                  <span className="sm:hidden">Voice</span>
                </>
              )}
            </button>

            <button
              type="submit"
              disabled={submitting || !rawText.trim()}
              className="flex-1 sm:flex-initial min-h-[48px] px-5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#49C3FF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>Convert</span>
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-xs text-rose-400">
            {error}
          </p>
        )}
      </form>

      {/* Saved Ideas List */}
      {ideas.length === 0 ? (
        <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-8 text-center text-sm text-[#A1A1AA]">
          Your Idea Inbox is empty. Add a topic or voice note above to turn it into a speaking prompt.
        </div>
      ) : (
        <div className="space-y-3">
          {ideas.map((idea) => (
            <div
              key={idea.id}
              className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="min-w-0 space-y-1">
                <div className="text-xs text-[#71717A] truncate">Note: {idea.raw_text}</div>
                <div className="font-display text-base sm:text-lg font-medium text-[#F4F4F6]">
                  {idea.generated_prompt}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onPracticeIdea(idea)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#49C3FF] cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Practice</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(idea.id)}
                  aria-label="Delete idea"
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-[#0E0E10] border border-white/10 text-[#71717A] hover:text-rose-400 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
