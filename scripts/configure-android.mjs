import fs from 'node:fs';
import path from 'node:path';

const APP_ID = 'com.hamse.nuuge';
const PKG_PATH = APP_ID.replace(/\./g, path.sep);
const ANDROID_MAIN_DIR = path.resolve(process.cwd(), 'android', 'app', 'src', 'main');
const MANIFEST_PATH = path.join(ANDROID_MAIN_DIR, 'AndroidManifest.xml');
const JAVA_DIR = path.join(ANDROID_MAIN_DIR, 'java', PKG_PATH);
const XML_DIR = path.join(ANDROID_MAIN_DIR, 'res', 'xml');

if (!fs.existsSync(MANIFEST_PATH)) {
  console.error('AndroidManifest.xml not found at:', MANIFEST_PATH);
  process.exit(1);
}

fs.mkdirSync(JAVA_DIR, { recursive: true });
fs.mkdirSync(XML_DIR, { recursive: true });

/* 1. Accessibility Service XML config */
const accessibilityXml = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault|flagRetrieveInteractiveWindows|flagReportViewIds"
    android:canRetrieveWindowContent="true"
    android:notificationTimeout="100"
    android:description="@string/nuuge_accessibility_description" />
`;
fs.writeFileSync(path.join(XML_DIR, 'nuuge_accessibility_service.xml'), accessibilityXml, 'utf8');

/* 2. Ensure strings.xml contains accessibility description */
const valuesDir = path.join(ANDROID_MAIN_DIR, 'res', 'values');
const stringsPath = path.join(valuesDir, 'strings.xml');
fs.mkdirSync(valuesDir, { recursive: true });
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  if (!stringsXml.includes('nuuge_accessibility_description')) {
    stringsXml = stringsXml.replace(
      '</resources>',
      '    <string name="nuuge_accessibility_description">Reads eDahab USSD pop-up messages and confirms PIN prompts while Nuuge is running.</string>\n</resources>',
    );
    fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  }
}

/* 3. Update AndroidManifest.xml with required permissions, queries, and AccessibilityService */
let manifest = fs.readFileSync(MANIFEST_PATH, 'utf8');

const permissions = [
  'android.permission.CALL_PHONE',
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_PHONE_NUMBERS',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
];

for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n\n    <application`,
    );
  }
}

if (!manifest.includes('<queries>')) {
  const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.intent.action.DIAL" />
            <data android:scheme="tel" />
        </intent>
        <intent>
            <action android:name="android.intent.action.CALL" />
            <data android:scheme="tel" />
        </intent>
    </queries>

`;
  manifest = manifest.replace('<application', `${queriesBlock}    <application`);
}

if (!manifest.includes('NuugeUssdAccessibilityService')) {
  const serviceBlock = `
        <service
            android:name=".NuugeUssdAccessibilityService"
            android:exported="true"
            android:label="Nuuge USSD Reader"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/nuuge_accessibility_service" />
        </service>
`;
  manifest = manifest.replace('</application>', `${serviceBlock}    </application>`);
}

fs.writeFileSync(MANIFEST_PATH, manifest, 'utf8');

/* 4. Write NuugeUssdAccessibilityService.java */
const accessibilityServiceJava = `package ${APP_ID};

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class NuugeUssdAccessibilityService extends AccessibilityService {
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static WeakReference<NuugeUssdAccessibilityService> serviceRef = new WeakReference<>(null);
    private static Runnable pendingAction = null;
    private static String lastText = "";
    private static long lastHandledAt = 0L;
    private static boolean pinTypedForCurrentDial = false;

    private Button stopOverlayButton = null;
    private boolean overlayAttached = false;

    private static void cancelPendingAction() {
        if (pendingAction != null) {
            mainHandler.removeCallbacks(pendingAction);
            pendingAction = null;
        }
    }

    public static void resetLastHandled() {
        cancelPendingAction();
        lastText = "";
        lastHandledAt = 0L;
        pinTypedForCurrentDial = false;
    }

    public static void syncLoopState(boolean active, int buysCount) {
        mainHandler.post(() -> {
            NuugeUssdAccessibilityService svc = serviceRef.get();
            if (svc == null) return;
            svc.setKeyboardHidden(active);
            if (active) {
                svc.showOrUpdateOverlay(buysCount);
            } else {
                svc.hideOverlayInternal();
            }
        });
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        serviceRef = new WeakReference<>(this);
        if (MainActivity.isLoopActive()) {
            setKeyboardHidden(true);
            showOrUpdateOverlay(MainActivity.getSessionBuys());
        }
    }

    @Override
    public boolean onUnbind(Intent intent) {
        cancelPendingAction();
        hideOverlayInternal();
        setKeyboardHidden(false);
        serviceRef = new WeakReference<>(null);
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        cancelPendingAction();
        hideOverlayInternal();
        setKeyboardHidden(false);
        serviceRef = new WeakReference<>(null);
        super.onDestroy();
    }

    private void setKeyboardHidden(boolean hidden) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                getSoftKeyboardController().setShowMode(
                    hidden ? AccessibilityService.SHOW_MODE_HIDDEN : AccessibilityService.SHOW_MODE_AUTO
                );
            } catch (Exception ignored) {
                // Ignore if device restricts soft keyboard mode
            }
        }
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        );
    }

    private void showOrUpdateOverlay(int buysCount) {
        try {
            WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
            if (wm == null) return;
            String label = "\u25A0  STOP \u00B7 " + Math.max(0, buysCount);
            if (stopOverlayButton == null) {
                Button btn = new Button(this);
                btn.setTextColor(Color.WHITE);
                btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
                btn.setAllCaps(false);
                btn.setMinWidth(0);
                btn.setMinHeight(0);
                btn.setMinimumWidth(0);
                btn.setMinimumHeight(0);
                btn.setPadding(dp(20), dp(10), dp(20), dp(10));
                GradientDrawable bg = new GradientDrawable();
                bg.setColor(Color.parseColor("#DC2626"));
                bg.setCornerRadius(dp(24));
                bg.setStroke(dp(1), Color.parseColor("#FCA5A5"));
                btn.setBackground(bg);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    btn.setElevation(dp(8));
                }
                btn.setOnClickListener(v -> MainActivity.stopFromNativeOverlay());
                stopOverlayButton = btn;
            }
            stopOverlayButton.setText(label);
            if (!overlayAttached) {
                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT
                );
                params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
                params.y = dp(42);
                wm.addView(stopOverlayButton, params);
                overlayAttached = true;
            }
        } catch (Exception ignored) {
            // Ignore if OEM blocks overlay attachment
        }
    }

    private void hideOverlayInternal() {
        try {
            if (overlayAttached && stopOverlayButton != null) {
                WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
                if (wm != null) {
                    wm.removeViewImmediate(stopOverlayButton);
                }
            }
        } catch (Exception ignored) {
            // Ignore detach errors
        } finally {
            overlayAttached = false;
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || !MainActivity.isLoopActive()) {
            return;
        }
        setKeyboardHidden(true);
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return;
        }
        try {
            CharSequence pkgCs = event.getPackageName();
            String pkg = pkgCs != null ? pkgCs.toString().toLowerCase(Locale.ROOT) : "";
            // Ignore our own Nuuge window
            if (pkg.contains("${APP_ID}")) {
                return;
            }

            List<String> texts = new ArrayList<>();
            collectTexts(root, texts);
            if (texts.isEmpty()) {
                return;
            }

            String joined = String.join(" ", texts).replaceAll("\\\\s+", " ").trim();
            String lower = joined.toLowerCase(Locale.ROOT);
            if (!looksLikeEdahabOrUssd(pkg, lower)) {
                return;
            }

            long now = System.currentTimeMillis();
            if (joined.equals(lastText) && (now - lastHandledAt) < 1200L) {
                return;
            }
            lastText = joined;
            lastHandledAt = now;

            // Safety invariant: evaluate SUCCESS ("ka sarrifatay") before PIN_PROMPT ("ka sarrifanaysaa")
            boolean isSuccess = lower.contains("ka sarrifatay");
            boolean isPinPrompt = !isSuccess && (lower.contains("ka sarrifanaysaa") || lower.contains("geli pin") || lower.contains("pin-kaaga"));
            boolean isFinalPopup = isSuccess
                || lower.contains("kuuguma jiro")
                || lower.contains("xadiga lacagta")
                || lower.contains("dirihu wuxuu gaadhay")
                || lower.contains("connection problem")
                || lower.contains("invalid mmi");

            if (isPinPrompt) {
                if (pinTypedForCurrentDial) {
                    return;
                }
                String pin = MainActivity.getActivePin();
                if (pin == null || pin.isEmpty()) {
                    return;
                }
                pinTypedForCurrentDial = true;
                cancelPendingAction();
                MainActivity.deliverUssdPopup(joined);

                // Step 1: wait calmly (~550ms) for the PIN prompt dialog & EditText to finish appearing before typing PIN without opening soft keyboard
                pendingAction = () -> {
                    pendingAction = null;
                    if (!MainActivity.isLoopActive()) return;
                    setKeyboardHidden(true);
                    AccessibilityNodeInfo activeRoot = getRootInActiveWindow();
                    if (activeRoot == null) return;
                    try {
                        List<String> freshTexts = new ArrayList<>();
                        collectTexts(activeRoot, freshTexts);
                        String freshLower = String.join(" ", freshTexts).toLowerCase(Locale.ROOT);
                        if (freshLower.contains("ka sarrifatay")) {
                            return;
                        }
                        String curPin = MainActivity.getActivePin();
                        if (curPin == null || curPin.isEmpty()) return;
                        AccessibilityNodeInfo editNode = findEditText(activeRoot);
                        if (editNode != null) {
                            try {
                                Bundle args = new Bundle();
                                args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, curPin);
                                boolean okSet = editNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
                                if (!okSet) {
                                    editNode.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
                                    editNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
                                }
                            } finally {
                                if (editNode != activeRoot) {
                                    editNode.recycle();
                                }
                            }
                            // Step 2: wait ~280ms after setting PIN so Android enables & handles Send cleanly
                            pendingAction = () -> {
                                pendingAction = null;
                                if (!MainActivity.isLoopActive()) return;
                                setKeyboardHidden(true);
                                AccessibilityNodeInfo sendRoot = getRootInActiveWindow();
                                if (sendRoot == null) return;
                                try {
                                    List<String> sendTexts = new ArrayList<>();
                                    collectTexts(sendRoot, sendTexts);
                                    String sendLower = String.join(" ", sendTexts).toLowerCase(Locale.ROOT);
                                    if (sendLower.contains("ka sarrifatay")) {
                                        return;
                                    }
                                    clickButtonMatching(sendRoot, new String[]{"send", "dir", "reply", "ok", "yes", "confirm", "submit", "haa"});
                                } finally {
                                    sendRoot.recycle();
                                }
                            };
                            mainHandler.postDelayed(pendingAction, 280L);
                        }
                    } finally {
                        activeRoot.recycle();
                    }
                };
                mainHandler.postDelayed(pendingAction, 550L);
            } else if (isSuccess) {
                cancelPendingAction();
                MainActivity.deliverUssdPopup(joined);
                // Wait ~450ms then click OK on successful receipt pop-up
                pendingAction = () -> {
                    pendingAction = null;
                    if (!MainActivity.isLoopActive()) return;
                    AccessibilityNodeInfo okRoot = getRootInActiveWindow();
                    if (okRoot == null) return;
                    try {
                        clickButtonMatching(okRoot, new String[]{"ok", "dismiss", "close", "cancel"});
                    } finally {
                        okRoot.recycle();
                    }
                };
                mainHandler.postDelayed(pendingAction, 450L);
            } else if (isFinalPopup) {
                cancelPendingAction();
                MainActivity.deliverUssdPopup(joined);
                // Wait ~450ms then click OK on NO_DOLLARS / DAILY_LIMIT / NETWORK pop-up
                pendingAction = () -> {
                    pendingAction = null;
                    if (!MainActivity.isLoopActive()) return;
                    AccessibilityNodeInfo okRoot = getRootInActiveWindow();
                    if (okRoot == null) return;
                    try {
                        clickButtonMatching(okRoot, new String[]{"ok", "dismiss", "cancel", "close"});
                    } finally {
                        okRoot.recycle();
                    }
                };
                mainHandler.postDelayed(pendingAction, 450L);
            } else {
                MainActivity.deliverUssdPopup(joined);
            }
        } finally {
            root.recycle();
        }
    }

    @Override
    public void onInterrupt() {
        cancelPendingAction();
    }

    private static boolean looksLikeEdahabOrUssd(String pkg, String lower) {
        boolean isTelecomPkg = pkg.contains("phone")
            || pkg.contains("telecom")
            || pkg.contains("dialer")
            || pkg.contains("incallui")
            || pkg.contains("telephony")
            || pkg.contains("stk");
        boolean hasKeywords = lower.contains("sarrif")
            || lower.contains("shilling")
            || lower.contains("kuuguma")
            || lower.contains("xadiga")
            || lower.contains("dirihu")
            || lower.contains("invalid mmi")
            || lower.contains("connection problem")
            || lower.contains("ussd code running")
            || lower.contains("tix:")
            || lower.contains("geli pin")
            || lower.contains("pin-kaaga")
            || lower.contains("hadhaag")
            || lower.contains("hadhagu")
            || lower.contains("mahadsanid")
            || lower.contains("guulaysatay")
            || lower.contains("ma hubtaa")
            || lower.contains("fadlan sug")
            || lower.contains("please wait");
        boolean isTelecomError = isTelecomPkg && (
            lower.contains("mmi")
            || lower.contains("ussd")
            || lower.contains("unable to process")
            || lower.contains("network error")
        );
        return hasKeywords || isTelecomError;
    }

    private static void collectTexts(AccessibilityNodeInfo node, List<String> out) {
        if (node == null) return;
        CharSequence cls = node.getClassName();
        boolean isButton = cls != null && cls.toString().toLowerCase(Locale.ROOT).contains("button");
        if (!isButton && node.getText() != null) {
            String s = node.getText().toString().trim();
            if (!s.isEmpty()) out.add(s);
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                collectTexts(child, out);
                child.recycle();
            }
        }
    }

    private static AccessibilityNodeInfo findEditText(AccessibilityNodeInfo node) {
        if (node == null) return null;
        CharSequence cls = node.getClassName();
        if (cls != null && cls.toString().contains("EditText")) {
            return node;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                AccessibilityNodeInfo found = findEditText(child);
                if (found != null) {
                    if (found != child) child.recycle();
                    return found;
                }
                child.recycle();
            }
        }
        return null;
    }

    private static boolean clickButtonMatching(AccessibilityNodeInfo root, String[] labels) {
        if (root == null) return false;
        for (String target : labels) {
            if (clickFirstButtonForLabel(root, target)) {
                return true;
            }
        }
        return false;
    }

    private static boolean clickFirstButtonForLabel(AccessibilityNodeInfo node, String target) {
        if (node == null) return false;
        CharSequence cls = node.getClassName();
        boolean isButton = cls != null && cls.toString().toLowerCase(Locale.ROOT).contains("button");
        if (isButton && node.isClickable() && node.isEnabled()) {
            CharSequence rawTxt = node.getText() != null ? node.getText() : node.getContentDescription();
            if (rawTxt != null) {
                String txt = rawTxt.toString().trim().toLowerCase(Locale.ROOT);
                if (txt.equals(target) || txt.contains(target)) {
                    node.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                    return true;
                }
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                boolean clicked = clickFirstButtonForLabel(child, target);
                child.recycle();
                if (clicked) return true;
            }
        }
        return false;
    }
}
`;
fs.writeFileSync(path.join(JAVA_DIR, 'NuugeUssdAccessibilityService.java'), accessibilityServiceJava, 'utf8');

/* 5. Write MainActivity.java with NuugeAndroid native bridge */
const mainActivityJava = `package ${APP_ID};

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.text.TextUtils;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.List;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private static final int REQ_CALL_PHONE = 1001;
    private static final int REQ_PHONE_STATE = 1002;
    private static final int REQ_NOTIFICATIONS = 1003;

    private static WeakReference<MainActivity> activeRef = new WeakReference<>(null);
    private static volatile String activePin = "";
    private static volatile boolean loopActive = false;
    private static volatile int sessionBuys = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeRef = new WeakReference<>(this);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NuugeJsBridge(), "NuugeAndroid");
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        activeRef = new WeakReference<>(this);
        notifyPermissionsUpdated();
    }

    @Override
    public void onDestroy() {
        activePin = "";
        loopActive = false;
        sessionBuys = 0;
        NuugeUssdAccessibilityService.resetLastHandled();
        NuugeUssdAccessibilityService.syncLoopState(false, 0);
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        notifyPermissionsUpdated();
    }

    private void notifyPermissionsUpdated() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebView wv = getBridge().getWebView();
        wv.post(() -> wv.evaluateJavascript(
            "window.dispatchEvent(new Event('nuuge-permissions-updated'));",
            null
        ));
    }

    private void hideSoftKeyboard() {
        runOnUiThread(() -> {
            try {
                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null && getBridge() != null && getBridge().getWebView() != null) {
                    imm.hideSoftInputFromWindow(getBridge().getWebView().getWindowToken(), 0);
                }
                if (imm != null && getCurrentFocus() != null) {
                    imm.hideSoftInputFromWindow(getCurrentFocus().getWindowToken(), 0);
                }
            } catch (Exception ignored) {
                // Ignore IME errors
            }
        });
    }

    public static boolean isLoopActive() {
        return loopActive;
    }

    public static String getActivePin() {
        return activePin;
    }

    public static int getSessionBuys() {
        return sessionBuys;
    }

    public static void stopFromNativeOverlay() {
        activePin = "";
        loopActive = false;
        sessionBuys = 0;
        NuugeUssdAccessibilityService.resetLastHandled();
        NuugeUssdAccessibilityService.syncLoopState(false, 0);
        MainActivity act = activeRef.get();
        if (act == null) return;
        if (act.getBridge() != null && act.getBridge().getWebView() != null) {
            WebView wv = act.getBridge().getWebView();
            wv.post(() -> wv.evaluateJavascript(
                "if (window.__nuugeStopFromNative) window.__nuugeStopFromNative();",
                null
            ));
        }
        try {
            Intent intent = new Intent(act, MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            act.startActivity(intent);
        } catch (Exception ignored) {
            // Ignore foreground bring error
        }
    }

    public static void deliverUssdPopup(String rawText) {
        MainActivity act = activeRef.get();
        if (act == null || act.getBridge() == null || act.getBridge().getWebView() == null) return;
        String quoted = JSONObject.quote(rawText != null ? rawText : "");
        WebView wv = act.getBridge().getWebView();
        wv.post(() -> wv.evaluateJavascript(
            "if (window.__nuugeOnUssdPopup) window.__nuugeOnUssdPopup(" + quoted + ");",
            null
        ));
    }

    private boolean checkPerm(String perm) {
        return ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isAccessibilityServiceEnabled() {
        try {
            int enabled = Settings.Secure.getInt(getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 0);
            if (enabled != 1) return false;
            String services = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (TextUtils.isEmpty(services)) return false;
            return services.contains(getPackageName() + "/" + NuugeUssdAccessibilityService.class.getName())
                || services.contains(getPackageName() + "/.NuugeUssdAccessibilityService");
        } catch (Exception e) {
            return false;
        }
    }

    private class NuugeJsBridge {
        @JavascriptInterface
        public boolean hasCallPermission() {
            return checkPerm(Manifest.permission.CALL_PHONE);
        }

        @JavascriptInterface
        public boolean requestCallPermission() {
            if (hasCallPermission()) return true;
            runOnUiThread(() -> ActivityCompat.requestPermissions(
                MainActivity.this,
                new String[]{Manifest.permission.CALL_PHONE},
                REQ_CALL_PHONE
            ));
            return false;
        }

        @JavascriptInterface
        public boolean hasPhoneStatePermission() {
            return checkPerm(Manifest.permission.READ_PHONE_STATE);
        }

        @JavascriptInterface
        public boolean requestPhoneStatePermission() {
            if (hasPhoneStatePermission()) return true;
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.READ_PHONE_STATE, Manifest.permission.READ_PHONE_NUMBERS},
                        REQ_PHONE_STATE
                    );
                } else {
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.READ_PHONE_STATE},
                        REQ_PHONE_STATE
                    );
                }
            });
            return false;
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return checkPerm(Manifest.permission.POST_NOTIFICATIONS);
            }
            return true;
        }

        @JavascriptInterface
        public boolean requestNotificationPermission() {
            if (hasNotificationPermission()) return true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_NOTIFICATIONS
                ));
                return false;
            }
            return true;
        }

        @JavascriptInterface
        public boolean hasAccessibilityEnabled() {
            return isAccessibilityServiceEnabled();
        }

        @JavascriptInterface
        public void openAccessibilitySettings() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            });
        }

        @JavascriptInterface
        public void setSessionPin(String pin) {
            if (pin == null || pin.trim().isEmpty()) {
                activePin = "";
                loopActive = false;
                sessionBuys = 0;
                NuugeUssdAccessibilityService.resetLastHandled();
                NuugeUssdAccessibilityService.syncLoopState(false, 0);
            } else {
                activePin = pin.trim();
                loopActive = true;
                hideSoftKeyboard();
                NuugeUssdAccessibilityService.syncLoopState(true, sessionBuys);
            }
        }

        @JavascriptInterface
        public void updateSessionBuys(int buys) {
            sessionBuys = Math.max(0, buys);
            if (loopActive) {
                NuugeUssdAccessibilityService.syncLoopState(true, sessionBuys);
            }
        }

        @JavascriptInterface
        public void showNotification(String title, String body) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
                return;
            }
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                String channelId = "nuuge_alerts";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    NotificationChannel ch = new NotificationChannel(channelId, "Nuuge Alerts", NotificationManager.IMPORTANCE_DEFAULT);
                    nm.createNotificationChannel(ch);
                }
                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(MainActivity.this, channelId)
                    : new Notification.Builder(MainActivity.this);
                builder.setSmallIcon(getApplicationInfo().icon)
                    .setContentTitle(title != null ? title : "Nuuge")
                    .setContentText(body != null ? body : "")
                    .setAutoCancel(true);
                nm.notify((int) (System.currentTimeMillis() & 0x7fff), builder.build());
            } catch (Exception ignored) {
                // Ignore notification errors
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        public String getSimsJson() {
            JSONArray arr = new JSONArray();
            if (!hasPhoneStatePermission()) {
                return "[]";
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm != null) {
                    List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                    if (list != null) {
                        for (SubscriptionInfo info : list) {
                            int subId = info.getSubscriptionId();
                            int slot = info.getSimSlotIndex() + 1;
                            CharSequence carrierCs = info.getCarrierName();
                            String carrier = carrierCs != null && !carrierCs.toString().trim().isEmpty()
                                ? carrierCs.toString().trim()
                                : "Somtel";
                            String num = "";
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                num = sm.getPhoneNumber(subId);
                            } else {
                                num = info.getNumber();
                            }
                            if (num == null) num = "";
                            num = num.trim();
                            String label = num.isEmpty()
                                ? "SIM " + slot + " · " + carrier
                                : "SIM " + slot + " · " + carrier + " (" + num + ")";
                            JSONObject obj = new JSONObject();
                            obj.put("subId", subId);
                            obj.put("slot", slot);
                            obj.put("carrier", carrier);
                            obj.put("number", num);
                            obj.put("label", label);
                            arr.put(obj);
                        }
                    }
                }
            } catch (SecurityException ignored) {
                return "[]";
            } catch (Exception ignored) {
                return "[]";
            }
            return arr.toString();
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        public boolean dialUssd(String ussdCode, int subId) {
            if (ussdCode == null || ussdCode.trim().isEmpty()) return false;
            hideSoftKeyboard();
            NuugeUssdAccessibilityService.resetLastHandled();
            NuugeUssdAccessibilityService.syncLoopState(true, sessionBuys);
            Uri uri = Uri.fromParts("tel", ussdCode.trim(), null);
            boolean canCall = hasCallPermission();
            if (canCall) {
                try {
                    TelecomManager tm = (TelecomManager) getSystemService(Context.TELECOM_SERVICE);
                    if (tm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        Bundle extras = new Bundle();
                        List<PhoneAccountHandle> accounts = tm.getCallCapablePhoneAccounts();
                        if (accounts != null && !accounts.isEmpty()) {
                            PhoneAccountHandle chosen = findHandleForSubId(tm, accounts, subId);
                            if (chosen != null) {
                                extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, chosen);
                            }
                        }
                        tm.placeCall(uri, extras);
                        return true;
                    }
                } catch (Exception ignored) {
                    // Fall through to Intent.ACTION_CALL below
                }
                try {
                    Intent callIntent = new Intent(Intent.ACTION_CALL, uri);
                    callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(callIntent);
                    return true;
                } catch (Exception ignored) {
                    // Fall through to Intent.ACTION_DIAL below
                }
            }
            try {
                Intent dialIntent = new Intent(Intent.ACTION_DIAL, uri);
                dialIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(dialIntent);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        @SuppressLint("MissingPermission")
        private PhoneAccountHandle findHandleForSubId(
            TelecomManager tm,
            List<PhoneAccountHandle> accounts,
            int subId
        ) {
            if (accounts == null || accounts.isEmpty()) return null;
            String target = String.valueOf(subId);
            for (PhoneAccountHandle handle : accounts) {
                if (handle.getId() != null && handle.getId().equals(target)) {
                    return handle;
                }
            }

            String targetIccId = "";
            String targetCarrier = "";
            int targetSlot = -1;
            int activeListIdx = -1;
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm != null && hasPhoneStatePermission()) {
                    List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                    if (list != null) {
                        for (int i = 0; i < list.size(); i++) {
                            SubscriptionInfo info = list.get(i);
                            if (info.getSubscriptionId() == subId) {
                                activeListIdx = i;
                                targetSlot = info.getSimSlotIndex();
                                targetIccId = info.getIccId() != null ? info.getIccId().trim() : "";
                                targetCarrier = info.getCarrierName() != null
                                    ? info.getCarrierName().toString().trim().toLowerCase(Locale.ROOT)
                                    : "";
                                break;
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
                // Continue with best-effort matching
            }

            if (targetIccId.length() >= 6) {
                String iccLower = targetIccId.toLowerCase(Locale.ROOT);
                for (PhoneAccountHandle handle : accounts) {
                    String hid = handle.getId() != null ? handle.getId().toLowerCase(Locale.ROOT) : "";
                    if (hid.equals(iccLower) || hid.contains(iccLower)) {
                        return handle;
                    }
                }
            }

            if (targetSlot >= 0 && targetSlot < accounts.size() && accounts.size() > 1) {
                return accounts.get(targetSlot);
            }
            if (activeListIdx >= 0 && activeListIdx < accounts.size()) {
                return accounts.get(activeListIdx);
            }
            if (!targetCarrier.isEmpty() && tm != null) {
                for (PhoneAccountHandle handle : accounts) {
                    PhoneAccount pa = tm.getPhoneAccount(handle);
                    if (pa != null && pa.getLabel() != null) {
                        String lbl = pa.getLabel().toString().trim().toLowerCase(Locale.ROOT);
                        if (lbl.contains(targetCarrier) || targetCarrier.contains(lbl)) {
                            return handle;
                        }
                    }
                }
            }
            return accounts.get(0);
        }
    }
}
`;
fs.writeFileSync(path.join(JAVA_DIR, 'MainActivity.java'), mainActivityJava, 'utf8');
console.log('Configured AndroidManifest.xml, MainActivity.java, and NuugeUssdAccessibilityService.java');
