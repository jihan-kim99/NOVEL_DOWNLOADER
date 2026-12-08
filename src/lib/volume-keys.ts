import { Capacitor, registerPlugin } from "@capacitor/core";

export type VolumeKeyDirection = "up" | "down";

interface VolumeKeysPluginInterface {
  setEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
}

const VolumeKeysPlugin = registerPlugin<VolumeKeysPluginInterface>("VolumeKeys");

export function isNativeVolumeKeysAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.isPluginAvailable("VolumeKeys")
    );
  } catch {
    return false;
  }
}

/**
 * Enables or disables native Android hardware volume button interception.
 * When enabled, Volume Down / Volume Up will fire 'novel-volume-key' events
 * instead of adjusting device volume.
 */
export async function setNativeVolumeKeysEnabled(
  enabled: boolean
): Promise<void> {
  if (!isNativeVolumeKeysAvailable()) return;
  try {
    await VolumeKeysPlugin.setEnabled({ enabled });
  } catch {
    // Ignore if plugin is unavailable on current platform
  }
}

/**
 * Subscribes to hardware volume button events from both:
 * 1. Native Android Capacitor bridge ('novel-volume-key' custom event)
 * 2. Web/Desktop/Bluetooth remote media keys ('AudioVolumeDown' / 'AudioVolumeUp')
 */
export function subscribeVolumeKeys(
  onVolumeKey: (direction: VolumeKeyDirection) => void
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const handleNativeEvent = (e: Event) => {
    const detail = (e as CustomEvent<{ direction?: string }>).detail;
    if (detail?.direction === "down" || detail?.direction === "up") {
      onVolumeKey(detail.direction);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      (e.target instanceof HTMLElement && e.target.isContentEditable)
    ) {
      return;
    }

    if (e.key === "AudioVolumeDown" || e.key === "VolumeDown") {
      e.preventDefault();
      if (!e.repeat) onVolumeKey("down");
    } else if (e.key === "AudioVolumeUp" || e.key === "VolumeUp") {
      e.preventDefault();
      if (!e.repeat) onVolumeKey("up");
    }
  };

  window.addEventListener("novel-volume-key", handleNativeEvent);
  window.addEventListener("keydown", handleKeyDown);

  return () => {
    window.removeEventListener("novel-volume-key", handleNativeEvent);
    window.removeEventListener("keydown", handleKeyDown);
  };
}
