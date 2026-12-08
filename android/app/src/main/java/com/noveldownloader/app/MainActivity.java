package com.noveldownloader.app;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final Pattern URL_PATTERN = Pattern.compile("(https?://\\S+)");
    private String pendingSharedText = null;
    private boolean wasImeVisible = false;
    private OnBackPressedCallback backPressedCallback = null;

    // System bars state: visible & natively inset by default (Library / Downloader).
    // Reader sets overlaySystemBars=true and toggles systemBarsVisible based on HUD state.
    private boolean systemBarsVisible = true;
    private boolean overlaySystemBars = false;
    private boolean isDarkTheme = true;
    private int themeBgColor = Color.parseColor("#111318");
    private Insets lastStableBarInsets = Insets.NONE;
    private Insets lastVisibleBarInsets = Insets.NONE;
    private int lastImeBottom = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(InternalBrowserPlugin.class);
        registerPlugin(VolumeKeysPlugin.class);
        registerPlugin(SystemBarsControlPlugin.class);
        super.onCreate(savedInstanceState);
        setupBackNavigation();
        setupSystemBars();
        applySystemBarsState();
        View decorView = getWindow() != null ? getWindow().getDecorView() : null;
        if (decorView != null) {
            decorView.post(this::applySystemBarsState);
        }
        handleShareIntent(getIntent());
    }

    private void setupBackNavigation() {
        backPressedCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleNativeBackPress();
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backPressedCallback);
    }

    private void handleNativeBackPress() {
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) {
            finishOrExitApp();
            return;
        }

        final boolean canGoBack = webView.canGoBack();
        final String js =
            "(function(){" +
            "var ev = new CustomEvent('novel-back-button', { cancelable: true, detail: { canGoBack: " +
            canGoBack +
            " } });" +
            "window.dispatchEvent(ev);" +
            "return ev.defaultPrevented ? 'handled' : 'unhandled';" +
            "})();";

        webView.evaluateJavascript(js, value -> {
            if ("\"handled\"".equals(value)) {
                return;
            }
            if (webView.canGoBack()) {
                webView.goBack();
            } else {
                finishOrExitApp();
            }
        });
    }

    private void finishOrExitApp() {
        if (backPressedCallback != null) {
            backPressedCallback.setEnabled(false);
        }
        getOnBackPressedDispatcher().onBackPressed();
        if (backPressedCallback != null && !isFinishing() && !isDestroyed()) {
            backPressedCallback.setEnabled(true);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applySystemBarsState();
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        View decorView = getWindow() != null ? getWindow().getDecorView() : null;
        if (decorView != null) {
            decorView.post(this::applySystemBarsState);
        }
    }

    @Override
    public void onDestroy() {
        VolumeKeysPlugin.setEnabledStatic(false);
        super.onDestroy();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (VolumeKeysPlugin.isEnabled()) {
            int keyCode = event.getKeyCode();
            if (
                keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ||
                keyCode == KeyEvent.KEYCODE_VOLUME_UP
            ) {
                if (
                    event.getAction() == KeyEvent.ACTION_DOWN &&
                    event.getRepeatCount() == 0
                ) {
                    String direction =
                        keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ? "down" : "up";
                    VolumeKeysPlugin.dispatchVolumeKey(getBridge(), direction);
                }
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (backPressedCallback != null) {
            backPressedCallback.setEnabled(true);
        }
        applySystemBarsState();
        deliverPendingSharedText();
    }

    public JSObject updateSystemBars(
        Boolean visible,
        Boolean overlay,
        String backgroundColorHex,
        Boolean dark
    ) {
        if (visible != null) {
            this.systemBarsVisible = visible;
        }
        if (overlay != null) {
            this.overlaySystemBars = overlay;
        }
        if (dark != null) {
            this.isDarkTheme = dark;
        }
        if (backgroundColorHex != null && !backgroundColorHex.trim().isEmpty()) {
            try {
                this.themeBgColor = Color.parseColor(backgroundColorHex.trim());
            } catch (IllegalArgumentException ignored) {
                // Keep previous background color if parsing fails
            }
        }

        applySystemBarsState();
        pushSafeAreaInsetsToWebView();

        int[] safeCss = getEffectiveCssSafeInsets();
        JSObject ret = new JSObject();
        ret.put("visible", this.systemBarsVisible);
        ret.put("overlay", this.overlaySystemBars);
        ret.put("top", safeCss[0]);
        ret.put("bottom", safeCss[1]);
        ret.put("left", safeCss[2]);
        ret.put("right", safeCss[3]);
        return ret;
    }

    @SuppressWarnings("deprecation")
    private void setupSystemBars() {
        Window window = getWindow();
        if (window == null) return;

        // Extend edge-to-edge so we control bar backgrounds, insets, and fullscreen cleanly
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            window.setAttributes(lp);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        View decorView = window.getDecorView();
        decorView.setBackgroundColor(themeBgColor);
        decorView.setPadding(0, 0, 0, 0);

        View contentView = findViewById(android.R.id.content);
        if (contentView == null) {
            contentView = decorView;
        }
        contentView.setBackgroundColor(themeBgColor);

        ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, insets) -> {
            Insets stableBars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars()
            );
            Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            lastStableBarInsets = Insets.max(stableBars, cutout);
            lastVisibleBarInsets = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() |
                WindowInsetsCompat.Type.displayCutout()
            );

            boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
            Insets imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime());
            lastImeBottom = imeVisible ? imeInsets.bottom : 0;

            applyContentPadding(v);
            pushSafeAreaInsetsToWebView();

            boolean imeJustClosed = wasImeVisible && !imeVisible;
            wasImeVisible = imeVisible;
            if (imeJustClosed && !systemBarsVisible) {
                v.post(this::applySystemBarsState);
            }

            // Explicitly zero insets passed down to WebView (avoiding Chromium safe-area bugs)
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(
                    WindowInsetsCompat.Type.systemBars() |
                    WindowInsetsCompat.Type.displayCutout(),
                    Insets.NONE
                )
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build();
        });
        ViewCompat.requestApplyInsets(contentView);
    }

    private void applyContentPadding(View contentView) {
        int left;
        int top;
        int right;
        int bottom;

        if (overlaySystemBars) {
            // Reader mode: keep WebView full-screen so toggling bars never reflows pages
            left = 0;
            top = 0;
            right = 0;
            bottom = lastImeBottom;
        } else {
            // Library / Downloader: keep content cleanly below status bar & above nav bar
            Insets bars = systemBarsVisible
                ? Insets.max(lastVisibleBarInsets, lastStableBarInsets)
                : lastVisibleBarInsets;
            left = bars.left;
            top = bars.top;
            right = bars.right;
            bottom = Math.max(bars.bottom, lastImeBottom);
        }

        if (
            contentView.getPaddingLeft() != left ||
            contentView.getPaddingTop() != top ||
            contentView.getPaddingRight() != right ||
            contentView.getPaddingBottom() != bottom
        ) {
            contentView.setPadding(left, top, right, bottom);
        }
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarsState() {
        Window window = getWindow();
        if (window == null) return;

        if (systemBarsVisible) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        }

        View decorView = window.getDecorView();
        decorView.setBackgroundColor(themeBgColor);
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(themeBgColor);
        }

        window.setStatusBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && !isDarkTheme && systemBarsVisible) {
            window.setNavigationBarColor(Color.argb(128, 0, 0, 0));
        } else {
            window.setNavigationBarColor(Color.TRANSPARENT);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDarkTheme);
            controller.setAppearanceLightNavigationBars(!isDarkTheme);
            if (systemBarsVisible) {
                controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
                );
                controller.show(WindowInsetsCompat.Type.systemBars());
            } else {
                controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
                controller.hide(WindowInsetsCompat.Type.systemBars());
            }
        }

        if (contentView != null) {
            applyContentPadding(contentView);
            ViewCompat.requestApplyInsets(contentView);
        }
    }

    private int[] getEffectiveCssSafeInsets() {
        if (!overlaySystemBars) {
            return new int[] { 0, 0, 0, 0 };
        }
        float density = getResources().getDisplayMetrics().density;
        if (density <= 0f) density = 1f;
        int top = (int) Math.ceil(lastStableBarInsets.top / density);
        int bottom = lastImeBottom > 0
            ? 0
            : (int) Math.ceil(lastStableBarInsets.bottom / density);
        int left = (int) Math.ceil(lastStableBarInsets.left / density);
        int right = (int) Math.ceil(lastStableBarInsets.right / density);
        return new int[] { top, bottom, left, right };
    }

    private void pushSafeAreaInsetsToWebView() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        int[] safeCss = getEffectiveCssSafeInsets();
        final String js = String.format(
            Locale.US,
            "(function(){var s=document.documentElement&&document.documentElement.style;if(!s)return;" +
            "s.setProperty('--android-safe-top','%dpx');" +
            "s.setProperty('--android-safe-bottom','%dpx');" +
            "s.setProperty('--android-safe-left','%dpx');" +
            "s.setProperty('--android-safe-right','%dpx');})();",
            safeCss[0],
            safeCss[1],
            safeCss[2],
            safeCss[3]
        );
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            String shared = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (shared != null && !shared.trim().isEmpty()) {
                Matcher matcher = URL_PATTERN.matcher(shared);
                pendingSharedText = matcher.find() ? matcher.group(1) : shared.trim();
                deliverPendingSharedText();
            }
        }
    }

    private void deliverPendingSharedText() {
        if (pendingSharedText == null || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        final String quoted = JSONObject.quote(pendingSharedText);
        final String js =
            "window.__SHARED_NOVEL_URL__ = " + quoted + ";" +
            "window.dispatchEvent(new CustomEvent('novel-shared-url', { detail: " + quoted + " }));";

        webView.post(() -> webView.evaluateJavascript(js, null));
        // Also retry shortly in case WebView is still hydrating on cold launch
        webView.postDelayed(() -> webView.evaluateJavascript(js, null), 1200);
        pendingSharedText = null;
    }
}
