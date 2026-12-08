package com.noveldownloader.app;

import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

@CapacitorPlugin(name = "VolumeKeys")
public class VolumeKeysPlugin extends Plugin {

    private static volatile boolean enabled = false;
    private static WeakReference<VolumeKeysPlugin> activePluginRef = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePluginRef = new WeakReference<>(this);
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        activePluginRef = new WeakReference<>(this);
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    public static boolean isEnabled() {
        return enabled;
    }

    public static void setEnabledStatic(boolean value) {
        enabled = value;
    }

    /**
     * Dispatches a hardware volume button press to the Capacitor WebView
     * so the Reader screen can turn pages without changing system volume.
     */
    public static boolean dispatchVolumeKey(Bridge bridge, String direction) {
        Bridge targetBridge = bridge;
        if (targetBridge == null) {
            VolumeKeysPlugin plugin = activePluginRef.get();
            if (plugin != null) {
                targetBridge = plugin.getBridge();
            }
        }
        if (targetBridge == null) return false;
        WebView webView = targetBridge.getWebView();
        if (webView == null) return false;

        final String quotedDir = JSONObject.quote(direction);
        final String js =
            "window.dispatchEvent(new CustomEvent('novel-volume-key', { detail: { direction: " +
            quotedDir +
            " } }));";
        webView.post(() -> webView.evaluateJavascript(js, null));
        return true;
    }
}
