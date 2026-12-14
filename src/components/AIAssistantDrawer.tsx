import React, { useMemo, useRef, useState } from 'react';
import { Mic, Send, Sparkles, Square, Volume2, Wand2, X } from 'lucide-react';
import { aiAskAssistant, aiParseReminder, aiSpeakText, aiTranscribeAudio } from '../services/aiTools';
import type { ParsedAiReminder } from '../services/aiTools';
import { CATEGORY_LABELS } from '../types';
import type { GroupEvent, UserProfile } from '../types';
import { formatTime12h, getTodayDateString } from '../utils/notifications';
import { usePermissionPrompt } from './PermissionPromptProvider';

interface AIAssistantDrawerProps {
  profile: UserProfile;
  events: GroupEvent[];
  onClose: () => void;
  onCreateFromAi: (parsed: ParsedAiReminder) => void;
}

const QUICK_PROMPTS = [
  'Summarize my reminders for today and what needs urgent attention.',
  'Give me a polite WhatsApp reminder message in Hinglish for my group.',
  'Organize my daily medicine and office tasks in priority order.',
];

export const AIAssistantDrawer: React.FC<AIAssistantDrawerProps> = ({
  profile,
  events,
  onClose,
  onCreateFromAi,
}) => {
  const { ensureMicrophonePermission } = usePermissionPrompt();
  const [activeTab, setActiveTab] = useState<'chat' | 'voice'>('chat');

  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'ai'; text: string }>>([
    {
      role: 'ai',
      text: `Hi ${profile.fullName.split(' ')[0]}! Ask me about your schedule, medicine timings, or message drafts — or switch to "Voice / Text Create" to make a reminder hands-free.`,
    },
  ]);
  const [loadingChat, setLoadingChat] = useState(false);

  // Voice-to-Reminder bar
  const [magicInput, setMagicInput] = useState('');
  const [parsingMagic, setParsingMagic] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [speakingAudioUrl, setSpeakingAudioUrl] = useState<string | null>(null);
  const [loadingTts, setLoadingTts] = useState(false);
  const [error, setError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const todayStr = getTodayDateString();

  const contextSummary = useMemo(() => {
    if (events.length === 0) return 'User currently has 0 reminders.';
    return events
      .slice(0, 25)
      .map((e) => {
        const doneToday = e.lastCompletedDate === todayStr || e.status === 'completed';
        const extras = [
          e.medicineDosage ? `Dosage: ${e.medicineDosage}` : '',
          e.policyNumber ? `Policy: ${e.policyNumber}` : '',
          e.premiumAmount ? `Premium: ${e.premiumAmount}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        return `- [${CATEGORY_LABELS[e.category]}] "${e.title}" | ${e.scheduleType} at ${formatTime12h(
          e.reminderTime
        )} (start ${e.startDate}) | ${e.participantIds.length} synced | ${
          doneToday ? 'Done today' : 'Pending'
        }${extras ? ' | ' + extras : ''}`;
      })
      .join('\n');
  }, [events, todayStr]);

  const handleAsk = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || loadingChat) return;
    setError('');
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setQuestion('');
    setLoadingChat(true);
    try {
      const answer = await aiAskAssistant(q, contextSummary);
      setMessages((prev) => [...prev, { role: 'ai', text: answer }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI assistant.');
    } finally {
      setLoadingChat(false);
    }
  };

  const handleMagicCreate = async (textOverride?: string) => {
    const text = (textOverride ?? magicInput).trim();
    if (!text) return;
    setError('');
    setParsingMagic(true);
    try {
      const parsed = await aiParseReminder(text, todayStr);
      onCreateFromAi(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse that reminder.');
    } finally {
      setParsingMagic(false);
    }
  };

  const handleToggleVoice = async () => {
    setError('');
    if (recordingVoice) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setRecordingVoice(false);
      return;
    }

    const stream = await ensureMicrophonePermission(
      'Microphone access lets you speak your reminder in English, Hindi, or Hinglish so AI can fill it out automatically.'
    );
    if (!stream) {
      return;
    }

    try {
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (recorder.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(chunksRef.current, { type: mime });
        setParsingMagic(true);
        try {
          const transcript = await aiTranscribeAudio(blob);
          setMagicInput(transcript);
          if (transcript.trim()) {
            const parsed = await aiParseReminder(transcript, todayStr);
            onCreateFromAi(parsed);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Voice transcription failed.');
        } finally {
          setParsingMagic(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingVoice(true);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setError('Could not start audio recording. Please type your reminder instead.');
    }
  };

  const handleDailyBriefingTts = async () => {
    setError('');
    setLoadingTts(true);
    try {
      const pending = events.filter((e) => e.lastCompletedDate !== todayStr && e.status === 'active');
      const briefingText =
        pending.length === 0
          ? `Hello ${profile.fullName.split(' ')[0]}. All of your scheduled reminders for today are complete. Have a peaceful day.`
          : `Hello ${profile.fullName.split(' ')[0]}. You have ${pending.length} active reminders. ` +
            pending
              .slice(0, 5)
              .map((e) => `${e.title} at ${formatTime12h(e.reminderTime)}`)
              .join('. ');
      const wavUrl = await aiSpeakText(briefingText);
      setSpeakingAudioUrl(wavUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create audio briefing.');
    } finally {
      setLoadingTts(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white border border-[#DDE5DF] rounded-3xl p-6 sm:p-7 shadow-xl my-6 max-h-[92vh] flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#E8F1EC] text-[#2D6A5E] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-[#2D6A5E]">AI Smart Planner</p>
              <h2 className="text-xl font-semibold text-[#1A2421]">Group Planner AI Assistant</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI assistant"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#4F625B] hover:bg-[#EFF4F0] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean 2-Tab Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFF4F0]">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'chat' ? 'bg-white text-[#1A2421] shadow-sm' : 'text-[#4F625B] hover:text-[#1A2421]'
            }`}
          >
            Ask &amp; Daily Briefing
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('voice')}
            className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'voice' ? 'bg-white text-[#1A2421] shadow-sm' : 'text-[#4F625B] hover:text-[#1A2421]'
            }`}
          >
            Voice / Text Create
          </button>
        </div>

        {activeTab === 'voice' ? (
          <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-5 space-y-4">
            <div>
              <p className="text-sm font-semibold text-[#1A2421]">
                Create Reminder Hands-Free (English / Hindi / Hinglish)
              </p>
              <p className="text-xs text-[#6B7D76] mt-0.5">
                Speak or type naturally and AI will automatically set the category, time, repeat schedule, and starter tasks.
              </p>
            </div>

            <input
              type="text"
              value={magicInput}
              onChange={(e) => setMagicInput(e.target.value)}
              placeholder='e.g. "Daily 8 AM Dad BP medicine" or "Sunday Goa trip hotel split"'
              className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-xs text-[#1A2421]"
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={parsingMagic}
                onClick={() => void handleToggleVoice()}
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap ${
                  recordingVoice
                    ? 'bg-[#9C2F2A] text-white'
                    : 'bg-white border border-[#CED9D2] text-[#1A2421] hover:bg-[#EFF4F0]'
                }`}
              >
                {recordingVoice ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-[#2D6A5E]" />}
                <span>{recordingVoice ? 'Stop & Parse' : 'Speak Reminder'}</span>
              </button>
              <button
                type="button"
                disabled={parsingMagic || !magicInput.trim()}
                onClick={() => void handleMagicCreate()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>{parsingMagic ? 'Creating...' : 'Create with AI'}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[#6B7D76]">Listen to today&apos;s summary or chat below</span>
              <button
                type="button"
                disabled={loadingTts}
                onClick={() => void handleDailyBriefingTts()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#CED9D2] bg-white px-3 py-1.5 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer disabled:opacity-60"
              >
                <Volume2 className="w-3.5 h-3.5 text-[#2D6A5E]" />
                <span>{loadingTts ? 'Preparing voice...' : 'Read Daily Briefing'}</span>
              </button>
            </div>

            {speakingAudioUrl && (
              <audio src={speakingAudioUrl} controls autoPlay className="w-full h-9" />
            )}

            <div className="flex-1 min-h-[220px] max-h-[300px] overflow-y-auto space-y-3 rounded-2xl border border-[#DDE5DF] bg-[#FAFBFA] p-4">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-2xl px-4 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'ml-auto max-w-[85%] bg-[#2D6A5E] text-white'
                      : 'mr-auto max-w-[90%] bg-white border border-[#DDE5DF] text-[#1A2421]'
                  }`}
                >
                  {m.text}
                </div>
              ))}
              {loadingChat && (
                <div className="mr-auto max-w-[70%] rounded-2xl bg-white border border-[#DDE5DF] px-4 py-2.5 text-xs text-[#6B7D76]">
                  Thinking through your reminders...
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => void handleAsk(qp)}
                  className="px-3 py-1.5 rounded-lg bg-[#EFF4F0] text-[11px] font-medium text-[#3C4E48] hover:bg-[#E1EAE4] cursor-pointer text-left"
                >
                  {qp}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk(question);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask anything about your reminders, tasks, policies, or splits..."
                className="flex-1 rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-xs text-[#1A2421]"
              />
              <button
                type="submit"
                disabled={loadingChat || !question.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Ask</span>
              </button>
            </form>
          </>
        )}

        {error && (
          <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2">
            {error}
          </p>
        )}
      </div>
    </div>
  );
};
