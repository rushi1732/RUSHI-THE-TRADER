import type { NotificationItem } from '../../../shared/types';

const FEMALE_VOICE_PATTERNS = [
  /zira/i,
  /aria/i,
  /jenny/i,
  /samantha/i,
  /victoria/i,
  /karen/i,
  /moira/i,
  /tessa/i,
  /fiona/i,
  /serena/i,
  /google uk english female/i,
  /google us english/i,
  /natural.*female/i,
  /female/i,
];

class AlertAudioService {
  private readonly deliveredKeys = new Set<string>();
  private voiceEnabled = false;
  private browserNotificationsEnabled = true;

  setVoiceEnabled(enabled: boolean): void {
    this.voiceEnabled = enabled;
    if (enabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      // Prime voice list
      window.speechSynthesis.getVoices();
    }
  }

  setBrowserNotificationsEnabled(enabled: boolean): void {
    this.browserNotificationsEnabled = enabled;
  }

  async requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    return Notification.requestPermission();
  }

  seedExisting(items: NotificationItem[]): void {
    for (const item of items) {
      this.deliveredKeys.add(item.dedupKey);
    }
  }

  dispatch(item: NotificationItem): boolean {
    if (this.deliveredKeys.has(item.dedupKey)) return false;
    this.deliveredKeys.add(item.dedupKey);

    if (
      this.browserNotificationsEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(item.title, {
          body: item.message,
          tag: item.dedupKey,
        });
      } catch {
        // Ignore browser notification restrictions
      }
    }

    if (this.voiceEnabled) {
      this.speakFemale(item.voiceText);
    }
    return true;
  }

  speakFemale(text: string): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const synth = window.speechSynthesis;
      const voices = synth.getVoices();
      const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));

      let chosen: SpeechSynthesisVoice | undefined;
      for (const pat of FEMALE_VOICE_PATTERNS) {
        chosen = englishVoices.find((v) => pat.test(v.name));
        if (chosen) break;
      }
      if (!chosen) chosen = englishVoices[0] || voices[0];

      const utter = new SpeechSynthesisUtterance(text);
      if (chosen) utter.voice = chosen;
      utter.lang = chosen?.lang || 'en-US';
      utter.rate = 0.98;
      utter.pitch = 1.08;
      utter.volume = 0.9;
      synth.speak(utter);
    } catch {
      // Ignore synthesis unavailability
    }
  }
}

export const alertAudio = new AlertAudioService();
