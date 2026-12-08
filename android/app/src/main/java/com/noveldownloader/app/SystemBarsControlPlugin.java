package com.noveldownloader.app;

import android.app.Activity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemBarsControl")
public class SystemBarsControlPlugin extends Plugin {

    @PluginMethod
    public void setMode(PluginCall call) {
        final JSObject data = call.getData();
        final Boolean visible = (data.has("visible") && !data.isNull("visible"))
            ? call.getBoolean("visible")
            : null;
        final Boolean overlay = (data.has("overlay") && !data.isNull("overlay"))
            ? call.getBoolean("overlay")
            : null;
        final String backgroundColor =
            (data.has("backgroundColor") && !data.isNull("backgroundColor"))
                ? call.getString("backgroundColor")
                : null;
        final Boolean isDark = (data.has("isDark") && !data.isNull("isDark"))
            ? call.getBoolean("isDark")
            : null;

        Activity activity = getActivity();
        if (!(activity instanceof MainActivity)) {
            JSObject ret = new JSObject();
            ret.put("visible", visible != null ? visible : true);
            ret.put("overlay", overlay != null ? overlay : false);
            ret.put("top", 0);
            ret.put("bottom", 0);
            ret.put("left", 0);
            ret.put("right", 0);
            call.resolve(ret);
            return;
        }

        final MainActivity mainActivity = (MainActivity) activity;
        mainActivity.runOnUiThread(() -> {
            JSObject state = mainActivity.updateSystemBars(
                visible,
                overlay,
                backgroundColor,
                isDark
            );
            call.resolve(state);
        });
    }
}
