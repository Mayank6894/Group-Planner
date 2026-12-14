import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'toolbar' | 'card' | 'menu';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'toolbar' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          variant === 'card'
            ? 'inline-flex items-center gap-2 rounded-xl bg-[#2D6A5E] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#24574D] transition-colors whitespace-nowrap shrink-0 min-h-[44px]'
            : variant === 'menu'
              ? 'w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer'
              : 'inline-flex items-center gap-2 rounded-xl border border-[#C9D7CE] bg-white px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] transition-colors whitespace-nowrap shrink-0 min-h-[40px]'
        }
      >
        <Download className={variant === 'menu' ? 'w-3.5 h-3.5 text-[#2D6A5E]' : 'w-4 h-4 text-[#2D6A5E]'} />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'menu'
              ? 'w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer'
              : 'inline-flex items-center gap-2 rounded-xl border border-[#C9D7CE] bg-white px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] transition-colors whitespace-nowrap shrink-0 min-h-[40px]'
          }
        >
          <Smartphone className={variant === 'menu' ? 'w-3.5 h-3.5 text-[#2D6A5E]' : 'w-4 h-4 text-[#2D6A5E]'} />
          <span>Install on iPhone</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-[#DDE5DF] p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#1A2421]">Install Group Planner on iPhone or iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install guide"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#4F625B] hover:bg-[#EFF4F0]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-[#4F625B] list-decimal list-inside">
                <li>Tap the <strong className="text-[#1A2421]">Share</strong> icon in Safari at the bottom of your screen.</li>
                <li>Scroll down and tap <strong className="text-[#1A2421]">Add to Home Screen</strong>.</li>
                <li>Open Group Planner from your home screen for full-screen sync and offline access.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-[#2D6A5E] py-2.5 text-sm font-medium text-white hover:bg-[#24574D] transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
