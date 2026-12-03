import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Pause, Play, RefreshCw } from 'lucide-react';
import { fetchAuthenticatedAudioBlobUrl } from '../lib/api';
import type { FillerOccurrence } from '../types';
import { formatTime } from '../lib/audio';

export interface AudioSeekRequest {
  timeSec: number;
  nonce: number;
}

interface WaveformPlayerProps {
  audioUrl: string | null;
  peaks: number[];
  durationSec: number;
  fillerList?: FillerOccurrence[];
  compact?: boolean;
  label?: string;
  seekRequest?: AudioSeekRequest | null;
  downloadFileName?: string;
}

function extensionForAudioMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  return 'webm';
}

export function WaveformPlayer({
  audioUrl,
  peaks,
  durationSec,
  fillerList = [],
  compact = false,
  label,
  seekRequest = null,
  downloadFileName = 'riff-recording',
}: WaveformPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const ownedBlobUrlRef = useRef<string | null>(null);

  const [resolvedBlobUrl, setResolvedBlobUrl] = useState<string | null>(null);
  const [resolvedMimeType, setResolvedMimeType] = useState<string>('audio/webm');
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [resolvedDuration, setResolvedDuration] = useState(Math.max(1, durationSec));
  const [hoveredFiller, setHoveredFiller] = useState<{ word: string; timeSec: number } | null>(null);

  useEffect(() => {
    setResolvedDuration(Math.max(1, durationSec));
    setCurrentTime(0);
    setPlaying(false);
    pendingSeekRef.current = null;
  }, [audioUrl, durationSec]);

  useEffect(() => {
    if (ownedBlobUrlRef.current) {
      URL.revokeObjectURL(ownedBlobUrlRef.current);
      ownedBlobUrlRef.current = null;
    }

    if (!audioUrl) {
      setResolvedBlobUrl(null);
      setLoadingAudio(false);
      setAudioError(null);
      return;
    }

    if (audioUrl.startsWith('blob:') || audioUrl.startsWith('data:')) {
      setResolvedBlobUrl(audioUrl);
      setLoadingAudio(false);
      setAudioError(null);
      return;
    }

    let cancelled = false;
    setLoadingAudio(true);
    setAudioError(null);
    setResolvedBlobUrl(null);

    void fetchAuthenticatedAudioBlobUrl(audioUrl)
      .then(({ blobUrl, mimeType }) => {
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        ownedBlobUrlRef.current = blobUrl;
        setResolvedMimeType(mimeType);
        setResolvedBlobUrl(blobUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setAudioError(err instanceof Error ? err.message : 'Could not load audio.');
      })
      .finally(() => {
        if (!cancelled) setLoadingAudio(false);
      });

    return () => {
      cancelled = true;
      if (ownedBlobUrlRef.current) {
        URL.revokeObjectURL(ownedBlobUrlRef.current);
        ownedBlobUrlRef.current = null;
      }
    };
  }, [audioUrl, reloadNonce]);

  const applyPendingSeekAndPlay = useCallback(async (el: HTMLAudioElement) => {
    if (pendingSeekRef.current === null) return;
    const rawTarget = pendingSeekRef.current;
    pendingSeekRef.current = null;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : resolvedDuration;
    const clampedSec = Math.max(0, Math.min(maxDur, rawTarget));
    el.currentTime = clampedSec;
    setCurrentTime(clampedSec);
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  }, [resolvedDuration]);

  useEffect(() => {
    if (!seekRequest) return;
    const targetSec = Math.max(0, Math.min(resolvedDuration, seekRequest.timeSec));
    pendingSeekRef.current = targetSec;
    setCurrentTime(targetSec);

    const el = audioRef.current;
    if (el && resolvedBlobUrl && el.readyState >= 1) {
      void applyPendingSeekAndPlay(el);
    }
  }, [seekRequest, resolvedBlobUrl, resolvedDuration, applyPendingSeekAndPlay]);

  const bars = useMemo(() => {
    if (peaks.length > 0) return peaks;
    return Array.from({ length: 56 }, (_, i) => 0.18 + ((Math.sin(i * 0.7) + 1) * 0.25));
  }, [peaks]);

  // Flatten filler occurrences onto bar indices
  const fillerMarkers = useMemo(() => {
    const markers: { barIdx: number; word: string; pos: number }[] = [];
    for (const item of fillerList) {
      for (const pos of item.positions || []) {
        const idx = Math.min(bars.length - 1, Math.max(0, Math.round(pos * (bars.length - 1))));
        markers.push({ barIdx: idx, word: item.word, pos });
      }
    }
    return markers;
  }, [fillerList, bars.length]);

  const fillerBarSet = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of fillerMarkers) {
      if (!map.has(m.barIdx)) {
        map.set(m.barIdx, m.word);
      }
    }
    return map;
  }, [fillerMarkers]);

  const progress = Math.min(1, Math.max(0, currentTime / Math.max(resolvedDuration, 0.1)));

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !resolvedBlobUrl) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const seekToRatio = (ratio: number) => {
    const el = audioRef.current;
    const clamped = Math.min(1, Math.max(0, ratio));
    const targetSec = clamped * resolvedDuration;
    setCurrentTime(targetSec);
    if (el && Number.isFinite(el.duration) && el.duration > 0) {
      el.currentTime = clamped * el.duration;
    } else if (el) {
      el.currentTime = targetSec;
    }
  };

  const downloadExt = extensionForAudioMime(resolvedMimeType);

  return (
    <div className={`bg-[#16161A] border border-white/[0.08] rounded-2xl ${compact ? 'p-4' : 'p-5 sm:p-6'}`}>
      {resolvedBlobUrl && (
        <audio
          ref={audioRef}
          src={resolvedBlobUrl}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (Number.isFinite(el.duration) && el.duration > 0) {
              setResolvedDuration(el.duration);
            }
            if (pendingSeekRef.current !== null) {
              void applyPendingSeekAndPlay(el);
            }
          }}
          onCanPlay={(e) => {
            if (pendingSeekRef.current !== null) {
              void applyPendingSeekAndPlay(e.currentTarget);
            }
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
          }}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
        />
      )}

      {label && (
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-medium text-[#A1A1AA]">{label}</span>
          <span className="font-mono text-xs text-[#A1A1AA] tabular-nums">
            {formatTime(currentTime)} / {formatTime(resolvedDuration)}
          </span>
        </div>
      )}

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!resolvedBlobUrl || loadingAudio}
          aria-label={loadingAudio ? 'Loading audio' : playing ? 'Pause playback' : 'Play recording'}
          className="min-h-[44px] min-w-[44px] h-12 w-12 shrink-0 rounded-full bg-[#1CB0F6] text-[#0E0E10] flex items-center justify-center hover:bg-[#49C3FF] active:scale-[0.97] transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          {loadingAudio ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : playing ? (
            <Pause className="w-5 h-5 fill-current" />
          ) : (
            <Play className="w-5 h-5 fill-current ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0">
          <div
            role="slider"
            aria-label="Audio playback timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(resolvedDuration)}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / Math.max(rect.width, 1);
              seekToRatio(ratio);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') seekToRatio(progress + 0.05);
              if (e.key === 'ArrowLeft') seekToRatio(progress - 0.05);
            }}
            className="relative flex items-center gap-[2px] sm:gap-[3px] h-14 cursor-pointer select-none group"
          >
            {bars.map((amp, idx) => {
              const ratio = idx / Math.max(bars.length - 1, 1);
              const isPast = ratio <= progress;
              const fillerWord = fillerBarSet.get(idx);
              const heightPct = Math.max(14, Math.min(100, Math.round(amp * 100)));

              return (
                <div
                  key={idx}
                  onMouseEnter={() => {
                    if (fillerWord) {
                      setHoveredFiller({ word: fillerWord, timeSec: ratio * resolvedDuration });
                    }
                  }}
                  onMouseLeave={() => {
                    if (hoveredFiller) setHoveredFiller(null);
                  }}
                  className="relative flex-1 h-full flex items-center justify-center"
                >
                  <div
                    style={{ height: `${heightPct}%` }}
                    className={`w-full rounded-full transition-colors duration-150 ${
                      fillerWord
                        ? 'bg-[#1CB0F6]'
                        : isPast
                        ? 'bg-[#F4F4F6]'
                        : 'bg-white/15 group-hover:bg-white/25'
                    }`}
                  />
                  {fillerWord && (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-1.5 w-1.5 h-1.5 rounded-full bg-[#1CB0F6]"
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 mt-2 text-xs text-[#71717A]">
            {!label ? (
              <span className="font-mono tabular-nums text-[#A1A1AA] shrink-0">
                {formatTime(currentTime)} / {formatTime(resolvedDuration)}
              </span>
            ) : (
              <span className="truncate">
                {hoveredFiller
                  ? `Filler "${hoveredFiller.word}" at ${formatTime(hoveredFiller.timeSec)}`
                  : fillerMarkers.length > 0
                  ? `${fillerMarkers.length} filler marker${fillerMarkers.length === 1 ? '' : 's'} highlighted`
                  : 'Tap waveform to seek'}
              </span>
            )}

            <div className="flex items-center gap-3 min-w-0">
              {!label && fillerMarkers.length > 0 && (
                <span className="text-[#1CB0F6]/90 truncate">
                  {hoveredFiller
                    ? `"${hoveredFiller.word}" · ${formatTime(hoveredFiller.timeSec)}`
                    : `${fillerMarkers.length} filler${fillerMarkers.length === 1 ? '' : 's'} marked`}
                </span>
              )}

              {audioError && audioUrl && (
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Reload audio</span>
                </button>
              )}

              {resolvedBlobUrl && (
                <a
                  href={resolvedBlobUrl}
                  download={`${downloadFileName}.${downloadExt}`}
                  aria-label="Download audio recording"
                  title="Download audio recording"
                  className="text-[#A1A1AA] hover:text-[#1CB0F6] inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Save audio</span>
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
