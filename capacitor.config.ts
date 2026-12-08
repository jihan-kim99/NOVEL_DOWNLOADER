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
      // Disable Capacitor's automatic decorView inset padding (which leaves gray
      // top/bottom bars) and hide both system bars on launch; MainActivity enforces
      // true edge-to-edge immersive fullscreen.
      insetsHandling: "disable",
      hidden: true,
    },
  },
};

export default config;
