import { Suspense } from "react";
import { DownloaderScreen } from "../../components/DownloaderScreen";

export default function DownloaderPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#111318] text-zinc-200 flex items-center justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />
        </div>
      }
    >
      <DownloaderScreen />
    </Suspense>
  );
}
