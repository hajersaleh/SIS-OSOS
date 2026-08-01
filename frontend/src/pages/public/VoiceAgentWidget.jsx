/**
 * VoiceAgentWidget — live ElevenLabs Conversational AI agent (EduAgent1).
 * Uses @elevenlabs/react's context-based useConversation hook over WebRTC.
 * The agent is public (no signed URL/API key needed client-side), so the
 * browser connects directly with just the agent id — consistent with this
 * page's no-login model. Configurable via VITE_ELEVENLABS_AGENT_ID, falling
 * back to the agent id supplied at integration time.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, PhoneOff, X, Sparkles } from 'lucide-react';
import { ConversationProvider, useConversation } from '@elevenlabs/react';

const AGENT_ID = import.meta.env.VITE_ELEVENLABS_AGENT_ID || 'agent_7801kxtectsff4y96y2xqzk7r2f9';

/* Animated vector recreation of the supplied mascot GIF (rounded glowing-eyed
   head, headset-mic boom, bell-shaped body, waving arm, hover glow) — the
   source GIF's raw bytes aren't accessible as a project asset (no tool can
   pull a pasted chat image to disk), so this is drawn + CSS-animated to match
   its liveliness rather than embedded. Drop a real file at e.g.
   /public/assets/voice-agent-bot.gif and swap this for an <img> tag if
   pixel-exact art is needed later. */
export function RobotIcon({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className="sis-bot-svg">
      <ellipse className="sis-bot-glow" cx="50" cy="90" rx="20" ry="6" fill="#5fd4ff" />
      <g className="sis-bot-body-group">
        <path className="sis-bot-arm-left" d="M34,63 C27,67 25,75 28,81" stroke="#eef0f8" strokeWidth="7" strokeLinecap="round" fill="none" />
        <path className="sis-bot-arm-right" d="M66,61 C74,57 79,49 77,41" stroke="#eef0f8" strokeWidth="7" strokeLinecap="round" fill="none" />
        <path d="M32,58 C32,80 40,92 50,92 C60,92 68,80 68,58 C68,50 60,46 50,46 C40,46 32,50 32,58 Z" fill="#eef0f8" />
        <circle cx="50" cy="34" r="26" fill="#eef0f8" />
        <circle cx="26" cy="34" r="5" fill="#eef0f8" />
        <circle cx="74" cy="34" r="5" fill="#eef0f8" />
        <path d="M70,29 C79,33 79,45 68,47" stroke="#c7ccdc" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <circle cx="68" cy="47" r="2.6" fill="#c7ccdc" />
        <rect x="26" y="23" width="48" height="25" rx="12.5" fill="#171a24" />
        <g className="sis-bot-eyes">
          <rect x="34" y="30" width="9" height="12" rx="4.5" fill="#4fd1ff" />
          <rect x="57" y="30" width="9" height="12" rx="4.5" fill="#4fd1ff" />
        </g>
        <path d="M40,42 Q50,48 60,42" stroke="#4fd1ff" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      </g>
    </svg>
  );
}

function VoiceAgentPanel({ open, onOpenChange }) {
  const { t } = useTranslation();
  const [error, setError] = useState(null);
  const [requestingMic, setRequestingMic] = useState(false);

  const conversation = useConversation({
    onConnect: () => setError(null),
    onError: (err) => setError(typeof err === 'string' ? err : err?.message || t('portal.voice.connectionError')),
  });

  const isConnecting = requestingMic || conversation.status === 'connecting';
  const isConnected = conversation.status === 'connected';

  async function handleStart() {
    setError(null);
    setRequestingMic(true);
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setRequestingMic(false);
      setError(t('portal.voice.micPermissionDenied'));
      return;
    }
    setRequestingMic(false);
    try {
      await conversation.startSession({ agentId: AGENT_ID, connectionType: 'webrtc' });
    } catch (err) {
      setError(err?.message || t('portal.voice.connectionError'));
    }
  }

  function handleToggleOpen() {
    if (open && isConnected) {
      conversation.endSession();
    }
    onOpenChange(!open);
  }

  const statusLabel = isConnected
    ? (conversation.isSpeaking ? t('portal.voice.speaking') : t('portal.voice.listening'))
    : isConnecting
      ? t('portal.voice.connecting')
      : t('portal.voice.tapToTalk');

  return (
    <div className="sis-portal-voice-widget">
      {open && (
        <div className="sis-portal-voice-panel" role="dialog" aria-label={t('portal.voice.title')}>
          <div className="sis-portal-voice-panel-head">
            <span className="sis-portal-voice-avatar"><Sparkles size={18} color="#fff" /></span>
            <div>
              <div className="sis-portal-voice-title">{t('portal.voice.title')}</div>
              <div className="sis-portal-voice-status">
                <span className={`sis-portal-voice-status-dot ${isConnected ? 'is-live' : ''}`} />
                {statusLabel}
              </div>
            </div>
          </div>
          <p className="sis-portal-voice-body">{t('portal.voice.description')}</p>
          <div className={`sis-portal-voice-waveform ${isConnected ? 'is-live' : ''}`} aria-hidden="true">
            {Array.from({ length: 18 }).map((_, i) => (
              <span key={i} style={{ animationDelay: `${i * 0.08}s` }} />
            ))}
          </div>

          {error && <div className="sis-portal-voice-error" role="alert">{error}</div>}

          {isConnected ? (
            <button type="button" className="sis-portal-voice-mic is-live" onClick={() => conversation.endSession()}>
              <PhoneOff size={15} /> {t('portal.voice.endConversation')}
            </button>
          ) : (
            <button
              type="button"
              className="sis-portal-voice-mic is-active"
              onClick={handleStart}
              disabled={isConnecting}
            >
              <Mic size={15} /> {isConnecting ? t('portal.voice.connecting') : t('portal.voice.tapToTalk')}
            </button>
          )}
        </div>
      )}

      <div className="sis-portal-voice-trigger-row">
        {!open && (
          <span className="sis-portal-voice-label" aria-hidden="true">
            {t('portal.voice.talkIndicator')}
          </span>
        )}
        <button
          type="button"
          className="sis-portal-voice-fab"
          onClick={handleToggleOpen}
          aria-label={t('portal.voice.title')}
        >
          <span className="sis-portal-voice-ring" aria-hidden="true" />
          {open ? <X size={24} /> : <RobotIcon size={40} />}
        </button>
      </div>
    </div>
  );
}

export default function VoiceAgentWidget({ open, onOpenChange }) {
  return (
    <ConversationProvider>
      <VoiceAgentPanel open={open} onOpenChange={onOpenChange} />
    </ConversationProvider>
  );
}
