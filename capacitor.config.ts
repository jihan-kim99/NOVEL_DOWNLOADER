import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.noveldownloader.app",
  appName: "Novel Downloader",
  webDir: "out",
  plugins: {
    CapacitorHttp: {
      // Keep global fetch unpatched; we call CapacitorHttp.request() explicitly
      enabled: false,
    },
    CapacitorCookies: {
      enabled: true,
    },
    SystemBars: {
      // Disable Capacitor's automatic decorView inset padding and keep system bars
      // visible on launch; MainActivity + SystemBarsControlPlugin manage insets for
      // Library/Downloader and toggle immersive fullscreen only while reading.
      insetsHandling: "disable",
      hidden: false,
    },
  },
};

export default config;
