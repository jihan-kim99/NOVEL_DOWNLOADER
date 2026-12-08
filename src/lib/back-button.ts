export interface NativeBackEventDetail {
  canGoBack?: boolean;
}

export type BackButtonHandler = (detail: NativeBackEventDetail) => boolean;

const handlerStack: BackButtonHandler[] = [];
let listenerAttached = false;

function handleNativeBackEvent(event: Event): void {
  const detail =
    (event as CustomEvent<NativeBackEventDetail>).detail || {};

  // Invoke most recently registered handlers first (LIFO: modals/drawers before navigation)
  for (let i = handlerStack.length - 1; i >= 0; i--) {
    const handler = handlerStack[i];
    try {
      if (handler(detail)) {
        event.preventDefault();
        return;
      }
    } catch {
      // Continue down stack if a handler throws
    }
  }
}

function ensureListener(): void {
  if (listenerAttached || typeof window === "undefined") return;
  window.addEventListener("novel-back-button", handleNativeBackEvent);
  listenerAttached = true;
}

/**
 * Registers an Android back-button handler on a LIFO stack.
 * Return `true` to consume the back press (preventing fallback / app exit),
 * or `false` to pass it to the next handler down the stack.
 */
export function registerBackButtonHandler(
  handler: BackButtonHandler
): () => void {
  ensureListener();
  handlerStack.push(handler);
  return () => {
    const idx = handlerStack.lastIndexOf(handler);
    if (idx !== -1) {
      handlerStack.splice(idx, 1);
    }
  };
}
