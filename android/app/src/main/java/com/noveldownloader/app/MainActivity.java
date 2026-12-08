package com.noveldownloader.app;

import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final Pattern URL_PATTERN = Pattern.compile("(https?://\\S+)");
    private String pendingSharedText = null;
    private boolean wasImeVisible = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(InternalBrowserPlugin.class);
        registerPlugin(VolumeKeysPlugin.class);
        super.onCreate(savedInstanceState);
        setupImmersiveFullscreen();
        applyImmersiveFullscreen();
        handleShareIntent(getIntent());
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveFullscreen();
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
        applyImmersiveFullscreen();
        deliverPendingSharedText();
    }

    @SuppressWarnings("deprecation")
    private void setupImmersiveFullscreen() {
        Window window = getWindow();
        if (window == null) return;

        // Extend edge-to-edge behind status bar, navigation bar, and display cutouts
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
        decorView.setBackgroundColor(Color.BLACK);
        decorView.setPadding(0, 0, 0, 0);

        // Zero out system bar and display cutout padding so neither bar takes space
        // or exposes a gray strip, while preserving soft keyboard (IME) bottom inset.
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, insets) -> {
            boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
            Insets imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime());
            int bottomPadding = imeVisible ? imeInsets.bottom : 0;

            if (
                v.getPaddingLeft() != 0 ||
                v.getPaddingTop() != 0 ||
                v.getPaddingRight() != 0 ||
                v.getPaddingBottom() != bottomPadding
            ) {
                v.setPadding(0, 0, 0, bottomPadding);
            }

            boolean imeJustClosed = wasImeVisible && !imeVisible;
            wasImeVisible = imeVisible;
            if (imeJustClosed) {
                v.post(this::applyImmersiveFullscreen);
            }

            return new WindowInsetsCompat.Builder(insets)
                .setInsets(
                    WindowInsetsCompat.Type.systemBars() |
                    WindowInsetsCompat.Type.displayCutout(),
                    Insets.NONE
                )
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build();
        });
        ViewCompat.requestApplyInsets(decorView);
    }

    private void applyImmersiveFullscreen() {
        Window window = getWindow();
        if (window == null) return;
        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, decorView);
        if (controller == null) return;
        controller.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        );
        controller.hide(WindowInsetsCompat.Type.systemBars());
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
