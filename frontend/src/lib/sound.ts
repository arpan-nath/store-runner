/** Carillon KDS à deux tons, généré par la Web Audio API (aucun fichier audio). */

let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return null;
  if (context) return context;
  try {
    context = new window.AudioContext();
    return context;
  } catch {
    return null;
  }
}

/** À appeler depuis un geste utilisateur : les navigateurs bloquent l'audio avant. */
export async function unlockAudio(): Promise<boolean> {
  const ctx = getContext();
  if (!ctx) return false;
  try {
    if (ctx.state !== "running") await ctx.resume();
  } catch {
    return false;
  }
  return isAudioUnlocked();
}

export function isAudioUnlocked(): boolean {
  return context?.state === "running";
}

function playTone(ctx: AudioContext, frequency: number, start: number, duration: number): void {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

const MIN_GAP_SECONDS = 0.5;
let lastChimeAt = Number.NEGATIVE_INFINITY;

/** Sans effet tant que l'audio n'est pas débloqué. Une rafale ne sonne qu'une fois. */
export function playChime(): void {
  try {
    if (!context || !isAudioUnlocked()) return;
    const now = context.currentTime;
    if (now - lastChimeAt < MIN_GAP_SECONDS) return;
    lastChimeAt = now;
    playTone(context, 880, now, 0.35);
    playTone(context, 1318.5, now + 0.18, 0.55);
  } catch {
    // Un navigateur peut encore bloquer l'audio après le déverrouillage.
  }
}
