import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { BarChart3, FileText, Lightbulb, Mic, Settings, Target } from 'lucide-react';
import {
  fetchDashboard,
  getAuthToken,
  initSession,
  logoutSession,
  registerSessionRefreshHook,
  restoreFromCloudSnapshot,
  signInWithFirebaseToken,
  submitRep,
} from './lib/api';
import {
  listPendingUploads,
  removePendingUpload,
  type PendingRepUploadRecord,
} from './lib/pendingUploadDb';
import { clearLatestRepVideo } from './lib/ephemeralMediaDb';
import { checkAndTriggerDailyReminder } from './lib/notifications';
import { IMPROMPTU_DECK_CARDS, type DeckTopic } from './lib/constants';
import {
  auth,
  fetchCloudSnapshot,
  signInWithGoogleAccount,
  signOutFirebaseAccount,
  subscribeToAuth,
  syncDashboardToFirestore,
  testConnection,
} from './lib/firebase';
import type {
  CoachFixItem,
  DashboardState,
  FrameworkId,
  IdeaItem,
  LadderRungInfo,
  RepRecord,
  ScriptItem,
} from './types';
import { OnboardingScreen } from './components/OnboardingScreen';
import { HomeScreen } from './components/HomeScreen';
import { DeckScreen } from './components/DeckScreen';
import { RecordingScreen } from './components/RecordingScreen';
import { FeedbackScreen } from './components/FeedbackScreen';
import { FixesScreen } from './components/FixesScreen';
import { LadderScreen } from './components/LadderScreen';
import { IdeaInboxScreen } from './components/IdeaInboxScreen';
import { ScriptsScreen } from './components/ScriptsScreen';
import { SettingsScreen } from './components/SettingsScreen';

function shuffleCards(cards: DeckTopic[]): DeckTopic[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

type TabView = 'today' | 'fixes' | 'ladder' | 'ideas' | 'scripts' | 'settings';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabView>('today');
  const [todayMode, setTodayMode] = useState<'daily' | 'deck'>('daily');
  const [selectedFramework, setSelectedFramework] = useState<FrameworkId>('prep');
  const [activeIdea, setActiveIdea] = useState<IdeaItem | null>(null);
  const [customTopic, setCustomTopic] = useState<string | null>(null);
  const [activeScript, setActiveScript] = useState<ScriptItem | null>(null);
  const [scriptMode, setScriptMode] = useState<'blind' | 'cues'>('blind');
  const [deckCards, setDeckCards] = useState<DeckTopic[]>(() => shuffleCards(IMPROMPTU_DECK_CARDS));
  const [deckDrawIndex, setDeckDrawIndex] = useState<number | null>(null);
  const [activeDeckTopic, setActiveDeckTopic] = useState<DeckTopic | null>(null);
  const [lastRepWasDeck, setLastRepWasDeck] = useState(false);
  const [activeFix, setActiveFix] = useState<CoachFixItem | null>(null);
  const [activeFixDurationSec, setActiveFixDurationSec] = useState<15 | 30>(15);
  const [practiceRung, setPracticeRung] = useState<LadderRungInfo | null>(null);

  const [signingIn, setSigningIn] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [activeFeedbackRep, setActiveFeedbackRep] = useState<RepRecord | null>(null);
  const [pendingUploads, setPendingUploads] = useState<PendingRepUploadRecord[]>([]);
  const [recoveringUploadId, setRecoveringUploadId] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const syncedUidRef = useRef<string | null>(null);
  const syncChainRef = useRef<Promise<void>>(Promise.resolve());

  const queueCloudSync = (dash: DashboardState) => {
    const fbUser = auth?.currentUser;
    if (!fbUser || !fbUser.emailVerified || !dash.user.firebase_uid || dash.user.firebase_uid !== fbUser.uid) {
      return;
    }
    syncChainRef.current = syncChainRef.current
      .then(async () => {
        setSyncingCloud(true);
        await syncDashboardToFirestore(fbUser, dash);
      })
      .catch((err) => {
        console.error('Background cloud sync error:', err);
      })
      .finally(() => {
        setSyncingCloud(false);
      });
  };

  const applyDashboard = (nextDash: DashboardState) => {
    setDashboard(nextDash);
    queueCloudSync(nextDash);
  };

  const linkOrRestoreFirebaseUser = async (
    fbUser: NonNullable<typeof auth>['currentUser'],
    explicitIdToken?: string
  ) => {
    if (!fbUser || !fbUser.emailVerified) return;
    if (syncedUidRef.current === fbUser.uid && !explicitIdToken) return;
    syncedUidRef.current = fbUser.uid;
    try {
      const idToken = explicitIdToken || (await fbUser.getIdToken());
      let dash = await signInWithFirebaseToken(idToken);
      if (!dash.user.onboarded && dash.reps.length === 0) {
        const snapshot = await fetchCloudSnapshot(fbUser.uid).catch(() => null);
        if (snapshot && snapshot.profile) {
          const restored = await restoreFromCloudSnapshot(snapshot);
          dash = restored.dashboard;
        }
      }
      setDashboard(dash);
      queueCloudSync(dash);
    } catch (err) {
      syncedUidRef.current = null;
      throw err;
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      const { user: fbUser, idToken } = await signInWithGoogleAccount();
      await linkOrRestoreFirebaseUser(fbUser, idToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in could not complete.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    syncedUidRef.current = null;
    await signOutFirebaseAccount().catch(() => {});
    await logoutSession();
    const freshDash = await initSession();
    setDashboard(freshDash);
    setActiveFeedbackRep(null);
    setActiveTab('today');
  };

  const loadSession = async () => {
    setBooting(true);
    setBootError(null);
    try {
      void testConnection();
      const dash = await initSession();
      setDashboard(dash);
      if (auth?.currentUser && auth.currentUser.emailVerified) {
        await linkOrRestoreFirebaseUser(auth.currentUser).catch(() => {});
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Unable to start session.');
    } finally {
      setBooting(false);
    }
  };

  useEffect(() => {
    registerSessionRefreshHook(async () => {
      try {
        const fbUser = auth?.currentUser;
        if (fbUser && fbUser.emailVerified) {
          const idToken = await fbUser.getIdToken(true);
          await signInWithFirebaseToken(idToken);
          return getAuthToken();
        }
        await initSession();
        return getAuthToken();
      } catch {
        return null;
      }
    });

    void loadSession();
    const unsub = subscribeToAuth((fbUser) => {
      if (fbUser && fbUser.emailVerified) {
        void linkOrRestoreFirebaseUser(fbUser).catch(() => {});
      } else if (!fbUser) {
        syncedUidRef.current = null;
      }
    });
    return () => {
      unsub();
      registerSessionRefreshHook(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasPendingRepsInDashboard = Boolean(
    dashboard?.reps.some((r) =>
      r.status === 'RECORDED' ||
      r.status === 'UPLOADED' ||
      r.status === 'TRANSCRIBED' ||
      r.status === 'COACHED'
    )
  );

  // Load crash-recovered unsent recordings from IndexedDB for current user
  useEffect(() => {
    const uid = dashboard?.user.id;
    if (!uid) {
      setPendingUploads([]);
      return;
    }
    let cancelled = false;
    void listPendingUploads(uid).then((items) => {
      if (!cancelled) setPendingUploads(items);
    });
    return () => {
      cancelled = true;
    };
  }, [dashboard?.user.id, isRecording]);

  const handleRecoverPendingUpload = async (item: PendingRepUploadRecord) => {
    setRecoveringUploadId(item.clientRequestId);
    setRecoveryError(null);
    try {
      const res = await submitRep(item);
      await removePendingUpload(item.clientRequestId);
      await clearLatestRepVideo(item.userId).catch(() => {});
      setPendingUploads((prev) => prev.filter((p) => p.clientRequestId !== item.clientRequestId));
      applyDashboard(res.dashboard);
      setActiveFeedbackRep(res.rep);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : 'Could not upload recovered recording.');
    } finally {
      setRecoveringUploadId(null);
    }
  };

  const handleDiscardPendingUpload = async (clientRequestId: string) => {
    await removePendingUpload(clientRequestId);
    setPendingUploads((prev) => prev.filter((p) => p.clientRequestId !== clientRequestId));
    setRecoveryError(null);
  };

  // When FeedbackScreen is closed while a rep is still processing in the background,
  // refresh the dashboard periodically until all jobs settle.
  useEffect(() => {
    if (activeFeedbackRep || !hasPendingRepsInDashboard) return;
    let cancelled = false;
    const id = window.setInterval(async () => {
      try {
        const fresh = await fetchDashboard();
        if (!cancelled) {
          applyDashboard(fresh);
        }
      } catch {
        // ignore transient poll failures
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFeedbackRep, hasPendingRepsInDashboard]);

  // Check daily speaking reminder time cleanly (deduplicated once per local day)
  useEffect(() => {
    if (!dashboard?.user.onboarded) return;
    const reminderTime = dashboard.user.reminder_time;
    const todayRepDone = dashboard.todayRepDone;

    const runCheck = () => {
      checkAndTriggerDailyReminder(reminderTime, todayRepDone);
    };

    runCheck();
    const intervalId = window.setInterval(runCheck, 30_000);
    window.addEventListener('focus', runCheck);
    document.addEventListener('visibilitychange', runCheck);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', runCheck);
      document.removeEventListener('visibilitychange', runCheck);
    };
  }, [dashboard?.user.onboarded, dashboard?.user.reminder_time, dashboard?.todayRepDone]);

  if (booting) {
    return (
      <div className="min-h-screen bg-[#0E0E10] flex items-center justify-center">
        <span className="font-display text-xl font-bold text-[#F4F4F6] tracking-tight">Riff</span>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="min-h-screen bg-[#0E0E10] text-[#F4F4F6] flex flex-col items-center justify-center px-6">
        <div className="w-full max-w-sm bg-[#16161A] border border-white/[0.08] rounded-2xl p-6 text-center space-y-4">
          <div className="font-display text-xl font-bold tracking-tight">Riff</div>
          <p className="text-sm text-[#A1A1AA]">{bootError || 'Could not load your speaking gym.'}</p>
          <button
            type="button"
            onClick={() => void loadSession()}
            className="w-full min-h-[44px] rounded-xl bg-[#1CB0F6] text-[#0E0E10] font-semibold text-sm hover:bg-[#49C3FF] transition-colors cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!dashboard.user.onboarded) {
    return (
      <OnboardingScreen
        onComplete={(dash) => applyDashboard(dash)}
        onGoogleSignIn={handleGoogleSignIn}
        signingIn={signingIn}
        authError={authError}
      />
    );
  }

  const promptText = activeFix
    ? activeFix.prompt_text || dashboard.todayPrompt.text
    : activeDeckTopic
    ? activeDeckTopic.topic
    : activeScript
    ? `Deliver "${activeScript.title}" from memory, no script.`
    : customTopic
    ? customTopic
    : activeIdea
    ? activeIdea.generated_prompt
    : dashboard.todayPrompt.text;
  const promptId = activeFix || activeDeckTopic || activeScript || customTopic || activeIdea ? null : dashboard.todayPrompt.id;
  const ideaId = activeFix || customTopic ? null : activeIdea ? activeIdea.id : null;

  const handleStartFixDrill = (fix: CoachFixItem, durationSec: 15 | 30) => {
    setActiveDeckTopic(null);
    setActiveScript(null);
    setActiveIdea(null);
    setCustomTopic(null);
    setSelectedFramework(fix.framework_used || 'prep');
    setActiveFix(fix);
    setActiveFixDurationSec(durationSec);
    setActiveFeedbackRep(null);
    setIsRecording(true);
  };

  const handleShuffleDeck = () => {
    setDeckCards(shuffleCards(IMPROMPTU_DECK_CARDS));
    setDeckDrawIndex(null);
  };

  const handleDrawNextDeckCard = () => {
    if (deckDrawIndex === null) {
      setDeckDrawIndex(0);
      return;
    }
    if (deckDrawIndex + 1 < deckCards.length) {
      setDeckDrawIndex(deckDrawIndex + 1);
      return;
    }
    setDeckCards(shuffleCards(IMPROMPTU_DECK_CARDS));
    setDeckDrawIndex(0);
  };

  const handleTryAgain = () => {
    const prevFixId = activeFeedbackRep?.target_fix_id;
    const prevScriptId = activeFeedbackRep?.script_id;
    if (prevFixId) {
      const matchedFix = dashboard.coachFixes.find((f) => f.id === prevFixId) || null;
      if (matchedFix) {
        handleStartFixDrill(
          matchedFix,
          activeFeedbackRep?.target_duration_sec === 30 ? 30 : 15
        );
        return;
      }
    }
    setActiveFix(null);
    if (prevScriptId) {
      const matched = dashboard.scripts.find((s) => s.id === prevScriptId) || null;
      setActiveScript(matched);
      setScriptMode('blind');
      setActiveDeckTopic(null);
      setCustomTopic(null);
    } else if (lastRepWasDeck && activeFeedbackRep) {
      setActiveScript(null);
      setCustomTopic(null);
      setActiveDeckTopic({
        id: 'deck-retry',
        topic: activeFeedbackRep.prompt_text,
        angle: 'Impromptu',
      });
    } else if (activeFeedbackRep && activeFeedbackRep.prompt_text !== dashboard.todayPrompt.text) {
      setActiveScript(null);
      setActiveDeckTopic(null);
      setCustomTopic(activeFeedbackRep.prompt_text);
    }
    setActiveFeedbackRep(null);
    setIsRecording(true);
  };

  return (
    <div className="min-h-screen bg-[#0E0E10] text-[#F4F4F6]">
      {/* Desktop Top Bar (3-Zone Contract) & Compact Mobile Header */}
      <header className="sticky top-0 z-30 h-14 bg-[#0E0E10]/90 backdrop-blur-md border-b border-white/[0.07]">
        <div className="w-full max-w-5xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark only */}
          <button
            type="button"
            onClick={() => {
              setActiveFeedbackRep(null);
              setActiveTab('today');
            }}
            className="font-display text-lg font-bold tracking-tight text-[#F4F4F6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Riff
          </button>

          {/* Zone 2: Clean single-line text nav links (Desktop) */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'fixes', label: 'Fixes' },
                { id: 'ladder', label: 'Ladder' },
                { id: 'ideas', label: 'Ideas' },
                { id: 'scripts', label: 'Scripts' },
                { id: 'settings', label: 'Settings' },
              ] as const
            ).map((item) => {
              const active = !activeFeedbackRep && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveFeedbackRep(null);
                    setActiveTab(item.id);
                  }}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-[#1CB0F6] underline underline-offset-8 decoration-2'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F6]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Account status + Primary Record action */}
          <div className="flex items-center gap-2 shrink-0">
            {!dashboard.user.firebase_uid ? (
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={signingIn}
                className="hidden sm:inline-flex min-h-[38px] px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/10 text-xs font-medium text-[#D4D4D8] hover:text-[#F4F4F6] hover:border-[#1CB0F6]/50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {signingIn ? 'Connecting...' : 'Sign in'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveFeedbackRep(null);
                  setActiveTab('settings');
                }}
                title={dashboard.user.email || 'Account'}
                className="hidden sm:inline-flex min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/10 text-xs font-medium text-[#D4D4D8] hover:border-white/25 items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="w-5 h-5 rounded-md bg-[#1CB0F6]/20 text-[#1CB0F6] font-mono text-[11px] font-bold flex items-center justify-center uppercase">
                  {(dashboard.user.display_name || dashboard.user.email || 'R').slice(0, 1)}
                </span>
                <span className="max-w-[96px] truncate">
                  {(dashboard.user.display_name || 'Account').split(' ')[0]}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveFix(null);
                setPracticeRung(null);
                setActiveDeckTopic(null);
                setActiveScript(null);
                setActiveFeedbackRep(null);
                setIsRecording(true);
              }}
              className="btn-tactile-amber min-h-[38px] px-4 py-1.5 rounded-lg bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold hover:bg-[#49C3FF] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Record rep
            </button>
          </div>
        </div>
      </header>

      {/* Main Active Screen */}
      <main>
        {pendingUploads.length > 0 && !activeFeedbackRep && !isRecording && (
          <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-4">
            <div className="bg-[#16161A] border border-[#1CB0F6]/45 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-mono font-semibold text-[#1CB0F6]">
                  Unsent recording recovered ({Math.round(pendingUploads[0].durationSec)}s)
                </div>
                <p className="text-xs text-[#D4D4D8] truncate mt-0.5">
                  &ldquo;{pendingUploads[0].promptText}&rdquo;
                </p>
                {recoveryError && (
                  <p role="alert" className="text-xs text-rose-400 mt-1">
                    {recoveryError}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleRecoverPendingUpload(pendingUploads[0])}
                  disabled={recoveringUploadId === pendingUploads[0].clientRequestId}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold hover:bg-[#49C3FF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {recoveringUploadId === pendingUploads[0].clientRequestId
                    ? 'Uploading...'
                    : 'Upload & analyze'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDiscardPendingUpload(pendingUploads[0].clientRequestId)}
                  disabled={recoveringUploadId === pendingUploads[0].clientRequestId}
                  className="min-h-[36px] px-3 rounded-xl bg-[#0E0E10] border border-white/15 text-xs text-[#A1A1AA] hover:text-[#F4F4F6] disabled:opacity-50 cursor-pointer"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={activeFeedbackRep ? `feedback-${activeFeedbackRep.id}` : activeTab === 'today' ? `today-${todayMode}` : activeTab}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
        {activeFeedbackRep ? (
          <FeedbackScreen
            rep={activeFeedbackRep}
            coachFixes={dashboard.coachFixes}
            onRepProgress={(progressRep) => {
              setActiveFeedbackRep(progressRep);
            }}
            onRepUpdated={(updatedRep, dash) => {
              setActiveFeedbackRep(updatedRep);
              applyDashboard(dash);
            }}
            onStartFixDrill={handleStartFixDrill}
            onOpenFixesVault={() => {
              setActiveFeedbackRep(null);
              setActiveTab('fixes');
            }}
            onTryAgain={handleTryAgain}
            onDone={() => {
              const wasScript = Boolean(activeFeedbackRep.script_id);
              const wasFixDrill = Boolean(activeFeedbackRep.target_fix_id);
              setActiveFeedbackRep(null);
              if (wasFixDrill) {
                setActiveTab('fixes');
              } else if (wasScript) {
                setActiveTab('scripts');
              } else if (lastRepWasDeck) {
                setActiveTab('today');
                setTodayMode('deck');
              } else {
                setActiveTab('today');
              }
            }}
          />
        ) : activeTab === 'today' ? (
          <>
            <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-4 flex items-center justify-between gap-4">
              <div
                role="tablist"
                aria-label="Practice mode"
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#16161A] border border-white/[0.08]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={todayMode === 'daily'}
                  onClick={() => setTodayMode('daily')}
                  className={`min-h-[36px] px-4 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    todayMode === 'daily'
                      ? 'bg-[#1D1D22] text-[#1CB0F6]'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F6]'
                  }`}
                >
                  Daily prompt
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={todayMode === 'deck'}
                  onClick={() => setTodayMode('deck')}
                  className={`min-h-[36px] px-4 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    todayMode === 'deck'
                      ? 'bg-[#1D1D22] text-[#1CB0F6]'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F6]'
                  }`}
                >
                  Topic deck · 60s
                </button>
              </div>
            </div>

            {todayMode === 'daily' ? (
              <HomeScreen
                dashboard={dashboard}
                selectedFramework={selectedFramework}
                onSelectFramework={setSelectedFramework}
                activeIdea={activeIdea}
                onClearActiveIdea={() => setActiveIdea(null)}
                customTopic={customTopic}
                onSetCustomTopic={setCustomTopic}
                onStartRecording={() => {
                  setActiveFix(null);
                  setPracticeRung(null);
                  setActiveDeckTopic(null);
                  setActiveScript(null);
                  setIsRecording(true);
                }}
                onPracticeRung={(rung) => {
                  setActiveFix(null);
                  setActiveDeckTopic(null);
                  setActiveScript(null);
                  setPracticeRung(rung);
                  setActiveFeedbackRep(null);
                  setIsRecording(true);
                }}
                onStartFixDrill={handleStartFixDrill}
                onOpenFixes={() => setActiveTab('fixes')}
                onOpenIdeas={() => setActiveTab('ideas')}
                onOpenScripts={() => setActiveTab('scripts')}
                onOpenDeck={() => setTodayMode('deck')}
                onOpenRepFeedback={(rep) => {
                  setLastRepWasDeck(false);
                  setActiveFeedbackRep(rep);
                }}
                onOpenHistory={() => setActiveTab('ladder')}
                onGoogleSignIn={handleGoogleSignIn}
                signingIn={signingIn}
                onDashboardUpdate={(dash) => applyDashboard(dash)}
              />
            ) : (
              <DeckScreen
                deck={deckCards}
                drawIndex={deckDrawIndex}
                onShuffleDeck={handleShuffleDeck}
                onDrawNext={handleDrawNextDeckCard}
                onStartTalk={(card) => {
                  setActiveFix(null);
                  setPracticeRung(null);
                  setActiveIdea(null);
                  setActiveScript(null);
                  setActiveDeckTopic(card);
                  setActiveFeedbackRep(null);
                  setIsRecording(true);
                }}
              />
            )}
          </>
        ) : activeTab === 'fixes' ? (
          <FixesScreen
            dashboard={dashboard}
            onStartFixDrill={handleStartFixDrill}
            onSelectRep={(rep) => {
              setLastRepWasDeck(false);
              setActiveFeedbackRep(rep);
            }}
            onDashboardUpdate={(dash) => applyDashboard(dash)}
          />
        ) : activeTab === 'ladder' ? (
          <LadderScreen
            dashboard={dashboard}
            onSelectRep={(rep) => {
              setLastRepWasDeck(false);
              setActiveFeedbackRep(rep);
            }}
            onPracticeRung={(rung) => {
              setActiveFix(null);
              setActiveDeckTopic(null);
              setActiveScript(null);
              setPracticeRung(rung);
              setActiveFeedbackRep(null);
              setIsRecording(true);
            }}
            onDashboardUpdate={(dash) => applyDashboard(dash)}
          />
        ) : activeTab === 'ideas' ? (
          <IdeaInboxScreen
            dashboard={dashboard}
            onPracticeIdea={(idea) => {
              setActiveDeckTopic(null);
              setActiveScript(null);
              setCustomTopic(null);
              setActiveIdea(idea);
              setActiveFeedbackRep(null);
              setTodayMode('daily');
              setActiveTab('today');
            }}
            onDashboardUpdate={(dash) => applyDashboard(dash)}
          />
        ) : activeTab === 'scripts' ? (
          <ScriptsScreen
            dashboard={dashboard}
            onPracticeScript={(script, mode) => {
              setActiveIdea(null);
              setPracticeRung(null);
              setActiveScript(script);
              setScriptMode(mode);
              setActiveFeedbackRep(null);
              setIsRecording(true);
            }}
            onDashboardUpdate={(dash) => applyDashboard(dash)}
          />
        ) : (
          <SettingsScreen
            dashboard={dashboard}
            onDashboardUpdate={(dash) => applyDashboard(dash)}
            onGoogleSignIn={handleGoogleSignIn}
            onSignOut={handleSignOut}
            signingIn={signingIn}
            syncingCloud={syncingCloud}
            authError={authError}
          />
        )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Mobile Bottom Tab Bar (64px height, <=15% combined sticky cap) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-[#0E0E10]/95 backdrop-blur-md border-t border-white/[0.08] grid grid-cols-6 items-center"
      >
        {(
          [
            { id: 'today', label: 'Today', Icon: Mic },
            { id: 'fixes', label: 'Fixes', Icon: Target },
            { id: 'ladder', label: 'Ladder', Icon: BarChart3 },
            { id: 'ideas', label: 'Ideas', Icon: Lightbulb },
            { id: 'scripts', label: 'Scripts', Icon: FileText },
            { id: 'settings', label: 'Settings', Icon: Settings },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = !activeFeedbackRep && activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveFeedbackRep(null);
                setActiveTab(id);
              }}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-[#1CB0F6]' : 'text-[#71717A]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] font-medium tracking-tight">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Full-Screen Recording Studio */}
      {isRecording && (
        <RecordingScreen
          user={dashboard.user}
          promptId={promptId}
          ideaId={ideaId}
          activeScript={activeScript}
          scriptMode={scriptMode}
          activeFix={activeFix}
          forcedDurationSec={
            activeFix
              ? activeFixDurationSec
              : activeDeckTopic
              ? 60
              : practiceRung
              ? practiceRung.durationSec
              : undefined
          }
          unscriptedOnly={Boolean(activeDeckTopic)}
          promptText={promptText}
          frameworkId={selectedFramework}
          onCancelBeforeStart={() => {
            setIsRecording(false);
            setActiveFix(null);
            setPracticeRung(null);
            setActiveScript(null);
            setActiveDeckTopic(null);
          }}
          onCompleteRep={(rep, dash) => {
            setLastRepWasDeck(Boolean(activeDeckTopic));
            setIsRecording(false);
            applyDashboard(dash);
            setActiveFeedbackRep(rep);
            setActiveFix(null);
            setPracticeRung(null);
            setActiveIdea(null);
            setActiveScript(null);
            setActiveDeckTopic(null);
          }}
          onDashboardUpdate={(dash) => applyDashboard(dash)}
        />
      )}
    </div>
  );
}
