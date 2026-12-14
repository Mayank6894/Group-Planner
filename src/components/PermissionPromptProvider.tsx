import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Bell, Cloud, Mic, ShieldAlert, X } from 'lucide-react';
import { connectGoogleWorkspace, getWorkspaceAccessToken } from '../firebase';
import { requestNotificationPermission } from '../utils/notifications';

export type PermissionKind = 'notification' | 'microphone' | 'workspace';

interface PendingPrompt {
  kind: PermissionKind;
  title: string;
  reason: string;
  blocked: boolean;
  errorText: string;
  busy: boolean;
}

interface PermissionContextValue {
  ensureNotificationPermission: (reason?: string) => Promise<boolean>;
  ensureMicrophonePermission: (reason?: string) => Promise<MediaStream | null>;
  ensureWorkspacePermission: (reason?: string) => Promise<boolean>;
}

const PermissionContext = createContext<PermissionContextValue | null>(null);

export function usePermissionPrompt(): PermissionContextValue {
  const ctx = useContext(PermissionContext);
  if (!ctx) {
    throw new Error('usePermissionPrompt must be used inside PermissionPromptProvider');
  }
  return ctx;
}

export const PermissionPromptProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [prompt, setPrompt] = useState<PendingPrompt | null>(null);
  const resolverRef = useRef<((value: unknown) => void) | null>(null);

  const finishPrompt = useCallback((value: unknown) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPrompt(null);
    if (resolve) resolve(value);
  }, []);

  const ensureNotificationPermission = useCallback(async (reason?: string): Promise<boolean> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return false;
    }
    if (Notification.permission === 'granted') {
      return true;
    }

    const isDenied = Notification.permission === 'denied';
    return new Promise<boolean>((resolve) => {
      resolverRef.current = (v) => resolve(Boolean(v));
      setPrompt({
        kind: 'notification',
        title: isDenied ? 'Notifications Are Blocked in Browser' : 'Allow Reminder Push Alerts',
        reason:
          reason ||
          'Enable notifications so you never miss scheduled reminders, daily medicine timings, or group nudges.',
        blocked: isDenied,
        errorText: '',
        busy: false,
      });
    });
  }, []);

  const ensureMicrophonePermission = useCallback(async (reason?: string): Promise<MediaStream | null> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return null;
    }

    let permState: PermissionState | 'unknown' = 'unknown';
    try {
      if (navigator.permissions?.query) {
        const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        permState = status.state;
      }
    } catch {
      permState = 'unknown';
    }

    if (permState === 'granted') {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        // Fall through to modal prompt if stream acquisition fails
      }
    }

    return new Promise<MediaStream | null>((resolve) => {
      resolverRef.current = (v) => resolve((v as MediaStream | null) ?? null);
      setPrompt({
        kind: 'microphone',
        title: permState === 'denied' ? 'Microphone Access Is Blocked' : 'Allow Microphone Access',
        reason:
          reason ||
          'Microphone permission is required to record voice notes and create reminders by speaking.',
        blocked: permState === 'denied',
        errorText: '',
        busy: false,
      });
    });
  }, []);

  const ensureWorkspacePermission = useCallback(async (reason?: string): Promise<boolean> => {
    if (getWorkspaceAccessToken()) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      resolverRef.current = (v) => resolve(Boolean(v));
      setPrompt({
        kind: 'workspace',
        title: 'Allow Google Workspace Access',
        reason:
          reason ||
          'Connect your Google account permissions (Calendar, Contacts, Gmail, Drive) only when you choose to use this feature.',
        blocked: false,
        errorText: '',
        busy: false,
      });
    });
  }, []);

  const handleAllow = async () => {
    if (!prompt || prompt.busy) return;
    setPrompt((prev) => (prev ? { ...prev, busy: true, errorText: '' } : null));

    if (prompt.kind === 'notification') {
      try {
        const res = await requestNotificationPermission();
        if (res === 'granted') {
          finishPrompt(true);
          return;
        }
        setPrompt((prev) =>
          prev
            ? {
                ...prev,
                busy: false,
                blocked: true,
                title: 'Notifications Are Blocked in Browser',
                errorText:
                  'Browser permission was declined. Please allow Notifications in your browser address bar site settings, then click Retry.',
              }
            : null
        );
      } catch {
        setPrompt((prev) =>
          prev ? { ...prev, busy: false, errorText: 'Could not request notification permission.' } : null
        );
      }
      return;
    }

    if (prompt.kind === 'microphone') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        finishPrompt(stream);
      } catch {
        setPrompt((prev) =>
          prev
            ? {
                ...prev,
                busy: false,
                blocked: true,
                title: 'Microphone Access Is Blocked',
                errorText:
                  'Please click the lock or site-settings icon in your browser address bar, set Microphone to Allow, then click Retry.',
              }
            : null
        );
      }
      return;
    }

    if (prompt.kind === 'workspace') {
      try {
        await connectGoogleWorkspace();
        finishPrompt(true);
      } catch (err) {
        setPrompt((prev) =>
          prev
            ? {
                ...prev,
                busy: false,
                errorText:
                  err instanceof Error
                    ? err.message
                    : 'Google permission popup was closed or declined. Click Retry to allow access.',
              }
            : null
        );
      }
    }
  };

  const handleDismiss = () => {
    if (!prompt) return;
    finishPrompt(prompt.kind === 'microphone' ? null : false);
  };

  const Icon =
    prompt?.kind === 'notification'
      ? Bell
      : prompt?.kind === 'microphone'
      ? Mic
      : Cloud;

  return (
    <PermissionContext.Provider
      value={{
        ensureNotificationPermission,
        ensureMicrophonePermission,
        ensureWorkspacePermission,
      }}
    >
      {children}

      {prompt && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="jit-perm-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DDE5DF] rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    prompt.blocked
                      ? 'bg-[#FDF6EB] text-[#9C5C1A] border border-[#EED3A7]'
                      : 'bg-[#E8F1EC] text-[#2D6A5E]'
                  }`}
                >
                  {prompt.blocked ? <ShieldAlert className="w-5 h-5" /> : <Icon className="w-5 h-5" />}
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[#2D6A5E]">Permission Needed</p>
                  <h2 id="jit-perm-title" className="text-base font-semibold text-[#1A2421]">
                    {prompt.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Close permission prompt"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-[#4F625B] hover:bg-[#EFF4F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-[#4F625B] leading-relaxed">{prompt.reason}</p>

            {prompt.blocked && (
              <div className="rounded-2xl bg-[#FDF6EB] border border-[#EED3A7] p-3.5 text-xs text-[#7B4814] space-y-1">
                <p className="font-semibold">How to enable in your browser:</p>
                <p>
                  Tap the tune/lock icon next to the website address bar, allow{' '}
                  <strong>{prompt.kind === 'notification' ? 'Notifications' : 'Microphone'}</strong>, and tap Retry below.
                </p>
              </div>
            )}

            {prompt.errorText && (
              <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2">
                {prompt.errorText}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleDismiss}
                className="px-4 py-2 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
              >
                Not Now
              </button>
              <button
                type="button"
                disabled={prompt.busy}
                onClick={() => void handleAllow()}
                className="px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer"
              >
                {prompt.busy
                  ? 'Requesting...'
                  : prompt.blocked
                  ? 'Retry Permission'
                  : 'Allow Permission'}
              </button>
            </div>
          </div>
        </div>
      )}
    </PermissionContext.Provider>
  );
};
