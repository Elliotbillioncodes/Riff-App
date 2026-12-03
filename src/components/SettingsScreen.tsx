import { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  Camera,
  Check,
  Cloud,
  FileJson,
  FileText,
  LogOut,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { deleteAllRecordings, updateSettings } from '../lib/api';
import {
  downloadDailyReminderIcs,
  exportPracticeHistoryJson,
  exportPracticeHistoryMarkdown,
  getNotificationStatus,
  requestNotificationPermission,
  sendTestReminderNotification,
  type NotificationStatus,
} from '../lib/notifications';
import type { DashboardState } from '../types';

interface SettingsScreenProps {
  dashboard: DashboardState;
  onDashboardUpdate: (dashboard: DashboardState) => void;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  signingIn: boolean;
  syncingCloud: boolean;
  authError: string | null;
}

export function SettingsScreen({
  dashboard,
  onDashboardUpdate,
  onGoogleSignIn,
  onSignOut,
  signingIn,
  syncingCloud,
  authError,
}: SettingsScreenProps) {
  const { user } = dashboard;
  const [reminderTime, setReminderTime] = useState(user.reminder_time);
  const [cameraDefault, setCameraDefault] = useState(user.camera_default);
  const [savedToast, setSavedToast] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notifStatus, setNotifStatus] = useState<NotificationStatus>(() => getNotificationStatus());
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);
  const isSignedIn = Boolean(user.firebase_uid);

  useEffect(() => {
    setReminderTime(user.reminder_time);
    setCameraDefault(user.camera_default);
  }, [user.reminder_time, user.camera_default]);

  const handleSave = async (nextReminder: string, nextCam: boolean) => {
    setReminderTime(nextReminder);
    setCameraDefault(nextCam);
    try {
      const res = await updateSettings({ reminderTime: nextReminder, cameraDefault: nextCam });
      onDashboardUpdate(res.dashboard);
      setSavedToast(true);
      window.setTimeout(() => setSavedToast(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleEnableNotifications = async () => {
    setNotifFeedback(null);
    const next = await requestNotificationPermission();
    setNotifStatus(next);
    if (next === 'granted') {
      sendTestReminderNotification();
      setNotifFeedback('Browser nudges enabled.');
    } else if (next === 'denied') {
      setNotifFeedback('Notifications are blocked in your browser site settings.');
    }
  };

  const handleTestNotification = () => {
    const sent = sendTestReminderNotification();
    setNotifFeedback(
      sent ? 'Test notification sent.' : 'Could not show notification in this browser window.'
    );
    window.setTimeout(() => setNotifFeedback(null), 3000);
  };

  const handleDeleteAll = async () => {
    setDeleting(true);
    try {
      const res = await deleteAllRecordings();
      onDashboardUpdate(res.dashboard);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto px-4 sm:px-6 pt-6 pb-28 md:pb-14 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#F4F4F6]">
            Settings
          </h1>
          <p className="text-sm text-[#A1A1AA] mt-1">Account backup, practice preferences, and data</p>
        </div>
        {savedToast && (
          <span className="text-xs text-[#1CB0F6] inline-flex items-center gap-1">
            <Check className="w-3.5 h-3.5" /> Saved
          </span>
        )}
      </div>

      {/* Account & Cloud Persistence */}
      <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {isSignedIn && user.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={user.display_name || 'Profile'}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-xl object-cover border border-white/10 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-[#1D1D22] border border-white/10 flex items-center justify-center shrink-0">
                {isSignedIn ? (
                  <UserCheck className="w-5 h-5 text-[#1CB0F6]" />
                ) : (
                  <Cloud className="w-5 h-5 text-[#1CB0F6]" />
                )}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F4F4F6] truncate">
                {isSignedIn ? user.display_name || 'Signed-in speaker' : 'Save your progress across devices'}
              </div>
              <div className="text-xs text-[#A1A1AA] truncate">
                {isSignedIn
                  ? `${user.email || 'Google account linked'} · ${syncingCloud ? 'Syncing...' : 'Cloud backup active'}`
                  : 'Sign in with Google so your Ladder levels, fluency trend, and fixes are kept every time you return.'}
              </div>
            </div>
          </div>

          {isSignedIn ? (
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="min-h-[42px] px-4 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#D4D4D8] hover:text-[#F4F4F6] hover:border-white/30 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              disabled={signingIn}
              className="min-h-[42px] px-4 rounded-xl bg-[#1CB0F6] text-[#0E0E10] text-xs font-semibold hover:bg-[#49C3FF] disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{signingIn ? 'Connecting...' : 'Continue with Google'}</span>
            </button>
          )}
        </div>

        {authError && (
          <p role="alert" className="text-xs text-rose-400">
            {authError}
          </p>
        )}
      </div>

      {/* Membership Status */}
      <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 flex items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-sm font-semibold text-[#F4F4F6]">
            Free · Full Access
          </div>
          <p className="text-xs text-[#A1A1AA]">
            Unlimited reps, all 9 Ladder levels (15s–20min), Coach Fixes Vault, Idea Inbox, and Script Memorizer included.
          </p>
        </div>
      </div>

      {/* Practice Preferences */}
      <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl divide-y divide-white/[0.06]">
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Bell className="w-4 h-4 text-[#A1A1AA]" />
              <div>
                <div className="text-sm font-medium text-[#F4F4F6]">Daily reminder time</div>
                <div className="text-xs text-[#A1A1AA]">
                  {notifStatus === 'granted'
                    ? 'Browser nudge active when app is open'
                    : notifStatus === 'denied'
                    ? 'Browser notifications blocked · use calendar reminder below'
                    : 'Get a browser nudge or add a recurring calendar alert'}
                </div>
              </div>
            </div>
            <input
              type="time"
              aria-label="Daily reminder time"
              value={reminderTime}
              onChange={(e) => handleSave(e.target.value, cameraDefault)}
              className="min-h-[44px] bg-[#0E0E10] border border-white/10 rounded-xl px-3 font-mono text-sm text-[#F4F4F6] focus:outline-none focus:border-[#1CB0F6]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pl-7">
            {notifStatus === 'default' && (
              <button
                type="button"
                onClick={() => void handleEnableNotifications()}
                className="min-h-[36px] px-3.5 rounded-xl bg-[#1CB0F6]/15 border border-[#1CB0F6]/35 text-xs font-medium text-[#1CB0F6] hover:bg-[#1CB0F6]/25 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Enable browser nudges</span>
              </button>
            )}

            {notifStatus === 'granted' && (
              <button
                type="button"
                onClick={handleTestNotification}
                className="min-h-[36px] px-3.5 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] hover:border-[#1CB0F6]/50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5 text-[#1CB0F6]" />
                <span>Test nudge</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => downloadDailyReminderIcs(reminderTime)}
              className="min-h-[36px] px-3.5 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] hover:border-[#1CB0F6]/50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-[#1CB0F6]" />
              <span>Add daily calendar (.ics)</span>
            </button>

            {notifFeedback && (
              <span className="text-xs text-[#1CB0F6]">{notifFeedback}</span>
            )}
          </div>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Camera className="w-4 h-4 text-[#A1A1AA]" />
            <div>
              <div className="text-sm font-medium text-[#F4F4F6]">Camera on by default</div>
              <div className="text-xs text-[#A1A1AA]">Off reduces friction for daily reps</div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={cameraDefault}
            onClick={() => handleSave(reminderTime, !cameraDefault)}
            className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer ${
              cameraDefault ? 'bg-[#1CB0F6]' : 'bg-white/15'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-[#0E0E10] transition-transform ${
                cameraDefault ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Data & Portability */}
      <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 space-y-3">
        <div>
          <div className="text-sm font-medium text-[#F4F4F6]">Export your practice data</div>
          <div className="text-xs text-[#A1A1AA] mt-0.5">
            Download all transcripts, coach fixes, scripts, and fluency metrics anytime.
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => exportPracticeHistoryMarkdown(dashboard)}
            className="min-h-[40px] px-4 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] hover:border-[#1CB0F6]/50 inline-flex items-center gap-2 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#1CB0F6]" />
            <span>Export transcripts (.md)</span>
          </button>
          <button
            type="button"
            onClick={() => exportPracticeHistoryJson(dashboard)}
            className="min-h-[40px] px-4 rounded-xl bg-[#0E0E10] border border-white/15 text-xs font-medium text-[#E4E4E7] hover:border-[#1CB0F6]/50 inline-flex items-center gap-2 cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5 text-[#1CB0F6]" />
            <span>Export archive (.json)</span>
          </button>
        </div>
      </div>

      {/* Danger Zone: Delete Recordings */}
      <div className="bg-[#16161A] border border-white/[0.08] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-[#F4F4F6]">Delete all recordings</div>
            <div className="text-xs text-[#A1A1AA]">
              Permanently remove all audio files, transcripts, and rep history.
            </div>
          </div>
          {!confirmDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="min-h-[44px] px-4 rounded-xl bg-[#0E0E10] border border-rose-500/30 text-xs font-medium text-rose-400 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap"
            >
              Delete all
            </button>
          )}
        </div>

        {confirmDelete && (
          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3">
            <span className="text-xs text-rose-400">Are you sure? This cannot be undone.</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[40px] px-3 rounded-lg text-xs text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAll}
                disabled={deleting}
                className="min-h-[40px] px-4 rounded-lg bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deleting ? 'Deleting...' : 'Confirm delete'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
