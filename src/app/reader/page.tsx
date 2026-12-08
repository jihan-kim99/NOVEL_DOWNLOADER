import { Suspense } from "react";
import { ReaderScreen } from "../../components/ReaderScreen";

export default function ReaderPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#16181e] text-zinc-200 flex items-center justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />
        </div>
      }
    >
      <ReaderScreen />
    </Suspense>
  );
}
