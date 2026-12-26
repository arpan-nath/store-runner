/** API `BarcodeDetector`, absente des types DOM de TypeScript. */
interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats: () => Promise<string[]>;
}

const FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
  "code_39",
  "code_93",
  "itf",
  "codabar",
  "qr_code",
  "data_matrix",
];

const SCAN_INTERVAL_MS = 150;

/** `HTMLMediaElement.HAVE_CURRENT_DATA` */
const HAVE_CURRENT_DATA = 2;

export type CameraFailure = "unsupported" | "denied" | "noCamera";

export interface CameraScanOptions {
  video: HTMLVideoElement;
  onScanning: () => void;
  /** Appelé une seule fois, caméra déjà coupée. */
  onCode: (code: string) => void;
  onFailure: (reason: CameraFailure) => void;
}

async function createDetector(): Promise<BarcodeDetectorLike | null> {
  const { BarcodeDetector } = globalThis as { BarcodeDetector?: BarcodeDetectorConstructor };
  if (!BarcodeDetector) return null;
  try {
    // Certains navigateurs de bureau exposent l'API sans aucun format.
    const supported = await BarcodeDetector.getSupportedFormats();
    const formats = FORMATS.filter((format) => supported.includes(format));
    return formats.length > 0 ? new BarcodeDetector({ formats }) : null;
  } catch {
    return null;
  }
}

/** Lance la caméra arrière et lit les codes. Retourne l'arrêt, qui libère la caméra. */
export function startCameraScan({
  video,
  onScanning,
  onCode,
  onFailure,
}: CameraScanOptions): () => void {
  let stopped = false;
  let stream: MediaStream | undefined;
  let timer: number | undefined;

  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };

  const fail = (reason: CameraFailure) => {
    if (stopped) return;
    stop();
    onFailure(reason);
  };

  const scanFrame = async (detector: BarcodeDetectorLike) => {
    if (video.readyState >= HAVE_CURRENT_DATA) {
      try {
        const code = (await detector.detect(video)).find((x) => x.rawValue.trim())?.rawValue;
        if (stopped) return;
        if (code) {
          stop();
          onCode(code.trim());
          return;
        }
      } catch {
        // Image illisible à cet instant : la suivante sera tentée.
      }
    }
    if (!stopped) timer = window.setTimeout(() => void scanFrame(detector), SCAN_INTERVAL_MS);
  };

  const start = async () => {
    const detector = await createDetector();
    if (stopped) return;
    // `mediaDevices` n'existe pas hors contexte sécurisé (HTTP).
    if (!detector || !navigator.mediaDevices?.getUserMedia) {
      fail("unsupported");
      return;
    }
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      if (stopped) {
        // Fermé pendant la demande d'autorisation.
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = opened;
      video.srcObject = opened;
      await video.play();
    } catch (error) {
      const denied = error instanceof DOMException && error.name === "NotAllowedError";
      fail(denied ? "denied" : "noCamera");
      return;
    }
    if (stopped) return;
    onScanning();
    void scanFrame(detector);
  };

  void start();
  return stop;
}
