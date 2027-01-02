import React, { useMemo, useState } from 'react';
import {
  Award,
  BellRing,
  Clock,
  FileText,
  Moon,
  Music,
  Save,
  Sun,
  Trash2,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { APP_VERSION, useStore } from '../context/StoreContext';
import type { Language, TestMode } from '../types';
import { formatDuration, formatShortDate } from '../utils/testHelpers';
import { ConfirmDialog } from './ConfirmDialog';

interface ProfileViewProps {
  onViewAttempt: (attemptId: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ onViewAttempt }) => {
  const {
    store,
    browserNotifPermission,
    requestBrowserNotifications,
    updateProfile,
    updateSettings,
    toggleTheme,
    deleteAttempt,
    clearHistory,
    pushToast,
  } = useStore();
  const [name, setName] = useState(store.profile.name);
  const [targetExam, setTargetExam] = useState(store.profile.targetExam);
  const [preferredLanguage, setPreferredLanguage] = useState<Language>(store.profile.preferredLanguage);
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const summary = useMemo(() => {
    const atts = store.attempts;
    const totalStudySec = atts.reduce((sum, a) => sum + a.timeTakenSeconds, 0);
    const bestPct = atts.length > 0 ? Math.max(...atts.map((a) => a.percentage)) : 0;
    const avgPct = atts.length > 0 ? atts.reduce((sum, a) => sum + a.percentage, 0) / atts.length : 0;
    return { totalStudySec, bestPct, avgPct };
  }, [store.attempts]);

  const progressTrend = useMemo(() => {
    return [...store.attempts]
      .reverse()
      .slice(-15)
      .map((a, i) => ({
        idx: `#${i + 1}`,
        title: a.title,
        score: Number(a.percentage.toFixed(1)),
      }));
  }, [store.attempts]);

  const filteredAttempts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return store.attempts;
    return store.attempts.filter(
      (a) => a.title.toLowerCase().includes(q) || a.mode.toLowerCase().includes(q)
    );
  }, [store.attempts, search]);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      pushToast('warning', 'Student name cannot be empty.');
      return;
    }
    updateProfile({ name: name.trim(), targetExam: targetExam.trim(), preferredLanguage });
    pushToast('success', 'Profile saved.');
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Profile & History
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Manage your student profile, sound & voice preferences, theme, and review complete test history.
        </p>
      </div>

      {/* Overview Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Best Score</span>
            <Award className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {summary.bestPct.toFixed(1)}%
          </div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Average Score</span>
            <Award className="w-4 h-4 text-blue-500" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {summary.avgPct.toFixed(1)}%
          </div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Total Study Time</span>
            <Clock className="w-4 h-4 text-purple-500" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {formatDuration(summary.totalStudySec)}
          </div>
        </div>
      </div>

      {/* Profile + Preferences */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveProfile} className="glass-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Student Profile</h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Student Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Target Exam / Goal
            </label>
            <input
              type="text"
              value={targetExam}
              onChange={(e) => setTargetExam(e.target.value)}
              maxLength={60}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Preferred Language
            </label>
            <select
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value as Language)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi (हिंदी)</option>
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg"
          >
            <Save className="w-4 h-4" />
            Save Profile
          </button>
        </form>

        <div className="glass-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Persistent Settings</h2>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">Theme</div>
              <div className="text-xs text-slate-500">Switch between Dark Navy and crisp Light mode</div>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100"
            >
              {store.settings.theme === 'dark' ? <Moon className="w-4 h-4 text-sky-400" /> : <Sun className="w-4 h-4 text-amber-500" />}
              {store.settings.theme === 'dark' ? 'Dark' : 'Light'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">Sound Effects</div>
              <div className="text-xs text-slate-500">Correct, wrong, and completion WebAudio tones</div>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ soundEnabled: !store.settings.soundEnabled })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                store.settings.soundEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {store.settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {store.settings.soundEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">Voice Feedback</div>
              <div className="text-xs text-slate-500">Spoken Hindi & English feedback via browser speech</div>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ voiceEnabled: !store.settings.voiceEnabled })}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                store.settings.voiceEnabled
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {store.settings.voiceEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800 gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Include Answers in PDF</span>
              </div>
              <div className="text-xs text-slate-500">Show correct answers & explanations inside downloaded PDFs</div>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ pdfIncludeAnswers: !store.settings.pdfIncludeAnswers })}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
                store.settings.pdfIncludeAnswers
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {store.settings.pdfIncludeAnswers ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800 gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                <span>Show Videos in Class</span>
              </div>
              <div className="text-xs text-slate-500">Display class study videos & saved local clips in class pages</div>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ showVideosInClass: !store.settings.showVideosInClass })}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
                store.settings.showVideosInClass
                  ? 'bg-purple-600 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {store.settings.showVideosInClass ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800 gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span>Background Music (Video)</span>
              </div>
              <div className="text-xs text-slate-500">Soft background pad inside Question Video Generator</div>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ backgroundMusicEnabled: !store.settings.backgroundMusicEnabled })}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
                store.settings.backgroundMusicEnabled
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {store.settings.backgroundMusicEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800 gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                <BellRing className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span>Browser Notifications</span>
              </div>
              <div className="text-xs text-slate-500">
                In-app bell works always; closed-app background push is not guaranteed.
              </div>
            </div>
            {browserNotifPermission === 'granted' ? (
              <span className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                Enabled
              </span>
            ) : browserNotifPermission === 'unsupported' ? (
              <span className="px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-200 dark:bg-slate-800 text-slate-500 shrink-0">
                In-App Only
              </span>
            ) : (
              <button
                type="button"
                onClick={requestBrowserNotifications}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors shrink-0 whitespace-nowrap"
              >
                {browserNotifPermission === 'denied' ? 'Blocked' : 'Enable'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Default Mode
              </label>
              <select
                value={store.settings.defaultMode}
                onChange={(e) => updateSettings({ defaultMode: e.target.value as TestMode })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value="practice">Practice Mode</option>
                <option value="exam">Exam Mode</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Auto-Next Delay
              </label>
              <select
                value={store.settings.autoAdvanceSeconds}
                onChange={(e) => updateSettings({ autoAdvanceSeconds: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value={0}>Manual (Off)</option>
                <option value={1.5}>1.5 seconds</option>
                <option value={2}>2 seconds</option>
                <option value={3}>3 seconds</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Progress Line Chart */}
      {progressTrend.length > 0 && (
        <div className="glass-card rounded-2xl p-6">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-4">Score Progress Trend</h2>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={progressTrend} margin={{ top: 8, right: 16, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                <XAxis dataKey="idx" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(val) => [`${val ?? 0}%`, 'Score']}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid #1e293b',
                    borderRadius: '10px',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
                <Line type="monotone" dataKey="score" stroke="#38bdf8" strokeWidth={2.5} dot={{ r: 4, fill: '#8b5cf6' }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* History Table */}
      <div className="glass-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Complete Test History ({store.attempts.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tests..."
              className="flex-1 sm:flex-none min-w-0 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
            {store.attempts.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="px-3 py-1.5 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/15 whitespace-nowrap"
              >
                Clear History
              </button>
            )}
          </div>
        </div>

        {filteredAttempts.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">
            No completed tests match your search.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 text-left font-medium">Test Name</th>
                  <th className="py-2.5 text-left font-medium">Mode</th>
                  <th className="py-2.5 text-left font-medium hidden sm:table-cell">Date</th>
                  <th className="py-2.5 text-right font-medium">Score</th>
                  <th className="py-2.5 text-right font-medium hidden md:table-cell">Time</th>
                  <th className="py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                {filteredAttempts.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35">
                    <td className="py-3 pr-3 font-medium text-slate-900 dark:text-white">{a.title}</td>
                    <td className="py-3 pr-3 text-xs text-slate-500 capitalize">{a.mode}</td>
                    <td className="py-3 pr-3 text-xs text-slate-500 hidden sm:table-cell whitespace-nowrap">
                      {formatShortDate(a.completedAt)}
                    </td>
                    <td className="py-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {a.percentage.toFixed(1)}% ({a.grade})
                    </td>
                    <td className="py-3 text-right font-mono-num text-xs text-slate-500 hidden md:table-cell whitespace-nowrap">
                      {formatDuration(a.timeTakenSeconds)}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onViewAttempt(a.id)}
                        className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline"
                      >
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          deleteAttempt(a.id);
                          pushToast('info', 'Attempt deleted.');
                        }}
                        className="text-slate-400 hover:text-rose-500 align-middle"
                        aria-label="Delete attempt"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* About & Developer */}
      <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">SMART TEST AI</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Learn • Practice • Test • Improve
          </p>
        </div>
        <div className="text-xs font-semibold text-blue-600 dark:text-sky-400">
          Developer: EZAAN • {APP_VERSION}
        </div>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title="Clear All Test History?"
        description="All saved test attempts and dashboard statistics will reset to zero. Your question bank will remain untouched."
        confirmLabel="Clear History"
        danger
        onConfirm={() => {
          clearHistory();
          setConfirmClear(false);
          pushToast('info', 'Test history cleared.');
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
};
