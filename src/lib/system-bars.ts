import { Capacitor, registerPlugin } from "@capacitor/core";

export interface SystemBarsModeOptions {
  /** Whether Android status bar and bottom navigation bar should be visible. */
  visible?: boolean;
  /**
   * When true (Reader), WebView stays edge-to-edge behind system bars so toggling
   * visibility never resizes the viewport or reflows book pages, and CSS variables
   * --android-safe-{top,bottom,left,right} expose the bar + cutout insets for HUD overlays.
   * When false (Library / Downloader), native content view pads clear of system bars.
   */
  overlay?: boolean;
  /** Hex background color (e.g. "#111318") painted behind inset system bar regions. */
  backgroundColor?: string;
  /** Whether the active theme is dark (controls light vs dark status/nav bar icons). */
  isDark?: boolean;
}

export interface SystemBarsStateResult {
  visible: boolean;
  overlay: boolean;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface SystemBarsControlPluginInterface {
  setMode(options: SystemBarsModeOptions): Promise<SystemBarsStateResult>;
}

const SystemBarsControlPlugin = registerPlugin<SystemBarsControlPluginInterface>(
  "SystemBarsControl"
);

export function isNativeSystemBarsControlAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.isPluginAvailable("SystemBarsControl")
    );
  } catch {
    return false;
  }
}

function applySafeAreaCssVars(result: SystemBarsStateResult): void {
  if (typeof document === "undefined") return;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--android-safe-top", `${Math.max(0, result.top || 0)}px`);
  rootStyle.setProperty(
    "--android-safe-bottom",
    `${Math.max(0, result.bottom || 0)}px`
  );
  rootStyle.setProperty("--android-safe-left", `${Math.max(0, result.left || 0)}px`);
  rootStyle.setProperty(
    "--android-safe-right",
    `${Math.max(0, result.right || 0)}px`
  );
}

/**
 * Updates Android status bar & navigation bar visibility and edge-to-edge overlay mode.
 */
export async function setNativeSystemBarsMode(options: {
  visible: boolean;
  overlay: boolean;
}): Promise<void> {
  if (!isNativeSystemBarsControlAvailable()) return;
  try {
    const res = await SystemBarsControlPlugin.setMode(options);
    if (res) {
      applySafeAreaCssVars(res);
    }
  } catch {
    // Ignore when unavailable on non-Android platforms
  }
}

/**
 * Syncs Android system bar background color and light/dark icon contrast with the active theme.
 */
export async function setNativeSystemBarsTheme(options: {
  backgroundColor: string;
  isDark: boolean;
}): Promise<void> {
  if (!isNativeSystemBarsControlAvailable()) return;
  try {
    await SystemBarsControlPlugin.setMode(options);
  } catch {
    // Ignore when unavailable on non-Android platforms
  }
}
