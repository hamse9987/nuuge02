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
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged|typeWindowsChanged|typeViewFocused"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault|flagRetrieveInteractiveWindows|flagReportViewIds"
    android:canRetrieveWindowContent="true"
    android:notificationTimeout="20"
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
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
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
        <package android:name="com.whatsapp" />
        <package android:name="com.whatsapp.w4b" />
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="whatsapp" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" />
        </intent>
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
} else if (!manifest.includes('android:scheme="whatsapp"')) {
  manifest = manifest.replace(
    '</queries>',
    `        <package android:name="com.whatsapp" />
        <package android:name="com.whatsapp.w4b" />
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="whatsapp" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" />
        </intent>
    </queries>`,
  );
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

if (!manifest.includes('NuugeLoopService')) {
  const loopServiceBlock = `
        <service
            android:name=".NuugeLoopService"
            android:exported="false"
            android:foregroundServiceType="dataSync" />
`;
  manifest = manifest.replace('</application>', `${loopServiceBlock}    </application>`);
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
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.Button;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class NuugeUssdAccessibilityService extends AccessibilityService {
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static WeakReference<NuugeUssdAccessibilityService> serviceRef = new WeakReference<>(null);
    private static Runnable pendingAction = null;
    private static volatile long dialEpoch = 0L;
    private static String lastText = "";
    private static long lastHandledAt = 0L;
    private static long lastContentEventAt = 0L;
    private static boolean pinTypedForCurrentDial = false;
    private static boolean pinRetryInFlight = false;
    private static int pinReentryCountForCurrentDial = 0;
    private static boolean finalPopupHandledForCurrentDial = false;

    private static final class TreeScan {
        final StringBuilder text = new StringBuilder();
        boolean hasEditText = false;
        boolean hasProgressBar = false;
        boolean hasOkButton = false;
    }

    private Button stopOverlayButton = null;
    private boolean overlayAttached = false;
    private boolean keyboardHiddenApplied = false;

    private static void cancelPendingAction() {
        if (pendingAction != null) {
            mainHandler.removeCallbacks(pendingAction);
            pendingAction = null;
        }
        pinRetryInFlight = false;
    }

    public static void resetLastHandled() {
        dialEpoch += 1L;
        cancelPendingAction();
        lastText = "";
        lastHandledAt = 0L;
        lastContentEventAt = 0L;
        pinTypedForCurrentDial = false;
        pinRetryInFlight = false;
        pinReentryCountForCurrentDial = 0;
        finalPopupHandledForCurrentDial = false;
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
        keyboardHiddenApplied = false;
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
        if (keyboardHiddenApplied == hidden) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                getSoftKeyboardController().setShowMode(
                    hidden ? AccessibilityService.SHOW_MODE_HIDDEN : AccessibilityService.SHOW_MODE_AUTO
                );
                keyboardHiddenApplied = hidden;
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

    private static boolean isKeyguardNode(AccessibilityNodeInfo node, String pkg, int depth) {
        if (node == null || depth > 5) return false;
        if (pkg != null && pkg.contains("keyguard")) return true;
        String vid = node.getViewIdResourceName();
        if (vid != null) {
            String v = vid.toLowerCase(Locale.ROOT);
            if (v.contains("keyguard")
                || v.contains("bouncer")
                || v.contains("lockscreen")
                || v.contains("lock_icon")
                || v.contains("emergency_call")
                || v.contains("notification_stack")
                || v.contains("qs_container")
                || v.contains("status_bar_container")) {
                return true;
            }
        }
        if (pkg == null || !pkg.contains("systemui")) {
            return false;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                boolean isKg = isKeyguardNode(child, pkg, depth + 1);
                child.recycle();
                if (isKg) return true;
            }
        }
        return false;
    }

    private static boolean isIgnoredUiPackage(String pkg) {
        if (pkg == null || pkg.isEmpty()) return false;
        return pkg.contains("${APP_ID}")
            || pkg.contains("inputmethod")
            || pkg.contains("keyboard")
            || pkg.contains("gboard")
            || pkg.contains("swiftkey")
            || pkg.contains("launcher");
    }

    private static void scanTreeSinglePass(AccessibilityNodeInfo node, TreeScan out, int depth) {
        if (node == null || depth > 14) return;
        CharSequence cls = node.getClassName();
        String clsLower = cls != null ? cls.toString().toLowerCase(Locale.ROOT) : "";
        boolean isButton = clsLower.contains("button");
        boolean isEdit = clsLower.contains("edittext") || node.isEditable();
        if (isEdit) {
            out.hasEditText = true;
        } else if (clsLower.contains("progressbar")) {
            out.hasProgressBar = true;
        } else if (isButton) {
            if (node.isClickable() && node.isEnabled()) {
                CharSequence rawTxt = node.getText() != null ? node.getText() : node.getContentDescription();
                if (rawTxt != null) {
                    String txt = rawTxt.toString().trim().toLowerCase(Locale.ROOT);
                    if (txt.equals("ok") || txt.equals("dismiss") || txt.equals("close") || txt.equals("got it")
                        || txt.contains("ok") || txt.contains("dismiss") || txt.contains("close") || txt.contains("got it")) {
                        out.hasOkButton = true;
                    }
                }
            }
        } else if (node.getText() != null) {
            String s = node.getText().toString().trim();
            if (!s.isEmpty()) {
                if (out.text.length() > 0) out.text.append(' ');
                out.text.append(s);
            }
        }
        int childCount = node.getChildCount();
        for (int i = 0; i < childCount; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                scanTreeSinglePass(child, out, depth + 1);
                child.recycle();
            }
        }
    }

    private AccessibilityNodeInfo findBestUssdRoot(String eventPkg) {
        return findBestUssdRoot(eventPkg, new TreeScan());
    }

    private AccessibilityNodeInfo findBestUssdRoot(String eventPkg, TreeScan outScan) {
        AccessibilityNodeInfo active = getRootInActiveWindow();
        boolean activeIsKeyguard = false;
        if (active != null) {
            CharSequence p = active.getPackageName();
            String activePkg = p != null ? p.toString().toLowerCase(Locale.ROOT) : eventPkg;
            activeIsKeyguard = isKeyguardNode(active, activePkg, 0);
            if (!isIgnoredUiPackage(activePkg) && !activeIsKeyguard) {
                TreeScan activeScan = new TreeScan();
                scanTreeSinglePass(active, activeScan, 0);
                String lower = activeScan.text.toString().toLowerCase(Locale.ROOT);
                boolean telecom = isTelecomPkg(activePkg);
                if (looksLikeEdahabOrUssd(telecom, lower)
                    || (telecom && !activePkg.contains("systemui")
                        && (activeScan.hasEditText || activeScan.hasOkButton || activeScan.hasProgressBar))) {
                    outScan.text.setLength(0);
                    outScan.text.append(activeScan.text);
                    outScan.hasEditText = activeScan.hasEditText;
                    outScan.hasProgressBar = activeScan.hasProgressBar;
                    outScan.hasOkButton = activeScan.hasOkButton;
                    return active;
                }
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                List<AccessibilityWindowInfo> windows = getWindows();
                if (windows != null) {
                    for (int i = windows.size() - 1; i >= 0; i--) {
                        AccessibilityWindowInfo win = windows.get(i);
                        if (win == null) continue;
                        AccessibilityNodeInfo root = win.getRoot();
                        if (root == null) continue;
                        CharSequence p = root.getPackageName();
                        String winPkg = p != null ? p.toString().toLowerCase(Locale.ROOT) : "";
                        if (isIgnoredUiPackage(winPkg) || isKeyguardNode(root, winPkg, 0)) {
                            root.recycle();
                            continue;
                        }
                        TreeScan winScan = new TreeScan();
                        scanTreeSinglePass(root, winScan, 0);
                        String lower = winScan.text.toString().toLowerCase(Locale.ROOT);
                        boolean telecom = isTelecomPkg(winPkg);
                        if (looksLikeEdahabOrUssd(telecom, lower)
                            || (MainActivity.isDialBusy() && telecom && !winPkg.contains("systemui")
                                && (winScan.hasEditText || winScan.hasOkButton || winScan.hasProgressBar))) {
                            if (active != null) active.recycle();
                            outScan.text.setLength(0);
                            outScan.text.append(winScan.text);
                            outScan.hasEditText = winScan.hasEditText;
                            outScan.hasProgressBar = winScan.hasProgressBar;
                            outScan.hasOkButton = winScan.hasOkButton;
                            return root;
                        }
                        root.recycle();
                    }
                }
            } catch (Exception ignored) {
                // Fall through to active root
            }
        }
        if (activeIsKeyguard && active != null) {
            active.recycle();
            return null;
        }
        if (active != null && outScan.text.length() == 0 && !outScan.hasEditText && !outScan.hasOkButton && !outScan.hasProgressBar) {
            scanTreeSinglePass(active, outScan, 0);
        }
        return active;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || !MainActivity.isLoopActive()) {
            return;
        }
        setKeyboardHidden(true);
        if (finalPopupHandledForCurrentDial) {
            return;
        }
        CharSequence pkgCs = event.getPackageName();
        String eventPkg = pkgCs != null ? pkgCs.toString().toLowerCase(Locale.ROOT) : "";
        if (isIgnoredUiPackage(eventPkg)) {
            return;
        }
        int evType = event.getEventType();
        if (evType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            if (!eventPkg.isEmpty() && !isTelecomPkg(eventPkg)) {
                return;
            }
            if (pinTypedForCurrentDial || !lastText.isEmpty()) {
                long nowEv = System.currentTimeMillis();
                if ((nowEv - lastContentEventAt) < 80L) {
                    return;
                }
                lastContentEventAt = nowEv;
            }
        }

        TreeScan scan = new TreeScan();
        AccessibilityNodeInfo root = findBestUssdRoot(eventPkg, scan);
        if (root == null) {
            return;
        }
        try {
            CharSequence rootPkgCs = root.getPackageName();
            String pkg = rootPkgCs != null ? rootPkgCs.toString().toLowerCase(Locale.ROOT) : eventPkg;
            // Ignore our own Nuuge window or SystemUI lockscreen keyguard
            if (isIgnoredUiPackage(pkg) || isKeyguardNode(root, pkg, 0)) {
                return;
            }

            String joined = scan.text.toString().replaceAll("\\\\s+", " ").trim();
            boolean hasEditableField = scan.hasEditText;
            boolean hasProgressBar = scan.hasProgressBar;
            boolean hasOkActionButton = scan.hasOkButton;
            if (joined.isEmpty() && !hasEditableField) {
                return;
            }

            String lower = joined.toLowerCase(Locale.ROOT);
            boolean telecomPkg = isTelecomPkg(pkg);

            if (!looksLikeEdahabOrUssd(telecomPkg, lower)
                && !(MainActivity.isDialBusy() && telecomPkg && !pkg.contains("systemui") && (hasEditableField || hasOkActionButton || hasProgressBar))) {
                return;
            }

            // Safety invariant: evaluate SUCCESS ("ka sarrifatay") before PIN_PROMPT ("ka sarrifanaysaa")
            boolean isSuccess = lower.contains("ka sarrifatay");
            boolean isDailyLimit = !isSuccess && containsAny(lower, new String[]{
                "xadig", "xaddig", "xadi ", "xaddi", "xadka", "xaddka", "xuduud",
                "baad gaadhay", "aad gaadhay", "waad gaadhay", "wuxuu gaadhay",
                "baad gaartay", "aad gaartay", "waad gaartay", "wuxuu gaaray",
                "dirihu wuxuu gaadhay", "daily limit", "limit exceeded", "maximum limit",
                "limit reached", "reached limit"
            });
            boolean isNoDollars = !isSuccess && !isDailyLimit && containsAny(lower, new String[]{
                "kuuguma jir", "kuguma jir", "uguma jir", "kuma jir",
                "kufilan uguma", "ku filan uguma", "kufilan kuma", "ku filan kuma",
                "hadha kufilan", "hadhaa kufilan", "hadha ku filan", "hadhaa ku filan",
                "haraa kufilan", "haraa ku filan", "haraaga ku filan", "hadhaaga ku filan",
                "kuma filna", "insufficient", "not enough"
            });
            boolean isWrongPin = !isSuccess && !isDailyLimit && !isNoDollars && isWrongPinPopup(lower);
            boolean isErrorPopup = !isSuccess && !isDailyLimit && !isNoDollars && !isWrongPin && containsAny(lower, new String[]{
                "connection problem", "invalid mmi", "mmi", "network error",
                "unable to process", "request failed", "ussd failed",
                "timed out", "timeout", "khalad", "qalad", "error", "failed",
                "try again", "isku day", "waa la diiday", "rejected",
                "cancelled", "canceled", "not valid", "invalid", "mashquul",
                "service unavailable", "no service", "not registered"
            });
            boolean isRunning = !isSuccess && !isDailyLimit && !isNoDollars && !isWrongPin && !isErrorPopup && (
                hasProgressBar || (lower.length() < 100 && containsAny(lower, new String[]{
                    "ussd code running", "running\u2026", "running...", "please wait",
                    "fadlan sug", "sending", "dialing", "calling", "connecting", "processing"
                }))
            );
            boolean isPinPrompt = !isSuccess && !isDailyLimit && !isNoDollars && !isWrongPin && !isErrorPopup && !isRunning && (
                containsAny(lower, new String[]{
                    "ka sarrifanaysaa", "geli pin", "gali pin", "pin-kaaga", "enter pin", "enter your pin",
                    "lambarka sirta", "lambar sir", "furaha sirta"
                }) || (hasEditableField && (telecomPkg || looksLikeEdahabOrUssd(telecomPkg, lower)))
            );
            boolean isGenericOkDialog = !isSuccess && !isDailyLimit && !isNoDollars && !isWrongPin && !isErrorPopup
                && !isRunning && !isPinPrompt && !hasEditableField && !hasProgressBar && !joined.isEmpty() && hasOkActionButton;
            boolean isFinalPopup = isSuccess || isDailyLimit || isNoDollars || isErrorPopup || isGenericOkDialog;

            long now = System.currentTimeMillis();
            final long expectedEpoch = dialEpoch;

            if (isWrongPin) {
                boolean asksToReenter = hasEditableField
                    && (lower.contains("dib u gali") || lower.contains("dib ugali") || lower.contains("re-enter") || lower.contains("reenter"));
                if (asksToReenter && pinReentryCountForCurrentDial < 1) {
                    String pin = MainActivity.getActivePin();
                    if (pin != null && !pin.isEmpty()) {
                        pinReentryCountForCurrentDial += 1;
                        pinTypedForCurrentDial = false;
                        pinRetryInFlight = false;
                        cancelPendingAction();
                        lastText = joined;
                        lastHandledAt = now;
                        MainActivity.deliverUssdPopup(joined, false);
                        attemptEnterPinNow(root, expectedEpoch, 0);
                        return;
                    }
                }
                finalPopupHandledForCurrentDial = true;
                cancelPendingAction();
                MainActivity.clearDialBusy();
                MainActivity.deliverUssdPopup(joined, true);
                // Critical rule: NEVER tap OK when PIN is wrong — stop and tell user!
                return;
            }

            if (isPinPrompt) {
                String pin = MainActivity.getActivePin();
                if (pin == null || pin.isEmpty()) {
                    return;
                }
                MainActivity.wakeScreenBrieflyForUssd();
                if (!joined.equals(lastText) || (now - lastHandledAt) >= 400L) {
                    lastText = joined;
                    lastHandledAt = now;
                    MainActivity.deliverUssdPopup(joined, false);
                }
                if (!pinTypedForCurrentDial && !pinRetryInFlight) {
                    cancelPendingAction();
                    pinRetryInFlight = true;
                    scheduleEnterPinRetry(expectedEpoch, 0, 45L);
                }
                return;
            }

            if (!isFinalPopup && joined.equals(lastText) && (now - lastHandledAt) < 500L) {
                return;
            }
            lastText = joined;
            lastHandledAt = now;

            if (isFinalPopup) {
                finalPopupHandledForCurrentDial = true;
                cancelPendingAction();
                MainActivity.deliverUssdPopup(joined, true);
                attemptClickOkAndWaitClose(root, expectedEpoch, 0);
            } else if (isRunning) {
                MainActivity.deliverUssdPopup(joined, false);
            } else {
                // Non-terminal intermediate window: inform UI status only, never trigger next dial
                MainActivity.deliverUssdPopup(joined, false);
            }
        } finally {
            root.recycle();
        }
    }

    private static boolean isNodeShowingHint(AccessibilityNodeInfo node) {
        if (node == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return node.isShowingHintText();
        }
        return false;
    }

    private static boolean isEditReadyForPinSend(AccessibilityNodeInfo editNode, String curPin) {
        if (editNode == null || curPin == null || curPin.isEmpty()) return false;
        editNode.refresh();
        if (isNodeShowingHint(editNode)) return false;
        CharSequence cs = editNode.getText();
        if (cs == null) return false;
        String txt = cs.toString().trim();
        if (txt.isEmpty()) return false;
        if (curPin.equals(txt)) return true;
        // Password fields mask characters as dots/asterisks of equal length
        boolean looksMasked = editNode.isPassword()
            || txt.contains("\u2022")
            || txt.contains("*")
            || txt.contains("\u25CF")
            || txt.contains("\u00B7");
        if (looksMasked && txt.length() == curPin.length()) {
            for (int i = 0; i < txt.length(); i++) {
                char c = txt.charAt(i);
                if (Character.isLetter(c) || Character.isWhitespace(c)) {
                    return false;
                }
            }
            return true;
        }
        return false;
    }

    private static boolean isEditEmpty(AccessibilityNodeInfo editNode) {
        if (editNode == null) return true;
        editNode.refresh();
        if (isNodeShowingHint(editNode)) return true;
        CharSequence cs = editNode.getText();
        return cs == null || cs.toString().trim().isEmpty();
    }

    private static boolean writePinIntoEditNode(AccessibilityNodeInfo editNode, String curPin) {
        if (editNode == null || curPin == null || curPin.isEmpty()) return false;
        editNode.refresh();
        if (!editNode.isEnabled()) return false;
        if (!editNode.isFocused()) {
            editNode.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        }
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, curPin);
        boolean ok = editNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        if (!ok) {
            editNode.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            editNode.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            ok = editNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        }
        return ok;
    }

    private void attemptEnterPinNow(AccessibilityNodeInfo immediateRoot, final long expectedEpoch, final int attempt) {
        if (!MainActivity.isLoopActive() || dialEpoch != expectedEpoch || finalPopupHandledForCurrentDial || pinTypedForCurrentDial) {
            pinRetryInFlight = false;
            return;
        }
        setKeyboardHidden(true);
        AccessibilityNodeInfo activeRoot = immediateRoot != null ? immediateRoot : findBestUssdRoot("");
        boolean shouldRecycleRoot = (immediateRoot == null && activeRoot != null);
        if (activeRoot == null) {
            if (attempt < 30) {
                pinRetryInFlight = true;
                scheduleEnterPinRetry(expectedEpoch, attempt + 1, 40L);
            } else {
                pinRetryInFlight = false;
            }
            return;
        }
        try {
            List<String> freshTexts = new ArrayList<>();
            collectTexts(activeRoot, freshTexts);
            String freshLower = String.join(" ", freshTexts).toLowerCase(Locale.ROOT);
            if (freshLower.contains("ka sarrifatay") || isWrongPinPopup(freshLower)) {
                pinRetryInFlight = false;
                return;
            }
            String curPin = MainActivity.getActivePin();
            if (curPin == null || curPin.isEmpty()) {
                pinRetryInFlight = false;
                return;
            }

            AccessibilityNodeInfo editNode = findEditText(activeRoot);
            if (editNode == null) {
                if (attempt < 30) {
                    pinRetryInFlight = true;
                    scheduleEnterPinRetry(expectedEpoch, attempt + 1, 40L);
                } else {
                    pinRetryInFlight = false;
                }
                return;
            }
            boolean okSet = false;
            try {
                if (isEditReadyForPinSend(editNode, curPin)) {
                    okSet = true;
                } else {
                    okSet = writePinIntoEditNode(editNode, curPin);
                }
            } finally {
                if (editNode != activeRoot) {
                    editNode.recycle();
                }
            }
            if (!okSet) {
                if (attempt < 30) {
                    pinRetryInFlight = true;
                    scheduleEnterPinRetry(expectedEpoch, attempt + 1, 50L);
                } else {
                    pinRetryInFlight = false;
                }
                return;
            }
            pinTypedForCurrentDial = true;
            pinRetryInFlight = false;
            scheduleClickSend(expectedEpoch, 0, 60L);
        } finally {
            if (shouldRecycleRoot) {
                activeRoot.recycle();
            }
        }
    }

    private void scheduleEnterPinRetry(final long expectedEpoch, final int attempt, final long delayMs) {
        pendingAction = () -> {
            pendingAction = null;
            attemptEnterPinNow(null, expectedEpoch, attempt);
        };
        mainHandler.postDelayed(pendingAction, delayMs);
    }

    private void scheduleClickSend(final long expectedEpoch, final int attempt, final long delayMs) {
        pendingAction = () -> {
            pendingAction = null;
            if (!MainActivity.isLoopActive() || dialEpoch != expectedEpoch || finalPopupHandledForCurrentDial) {
                return;
            }
            AccessibilityNodeInfo sendRoot = findBestUssdRoot("");
            if (sendRoot == null) {
                if (attempt < 15) {
                    scheduleClickSend(expectedEpoch, attempt + 1, 50L);
                } else {
                    pinTypedForCurrentDial = false;
                }
                return;
            }
            try {
                List<String> sendTexts = new ArrayList<>();
                collectTexts(sendRoot, sendTexts);
                String sendLower = String.join(" ", sendTexts).toLowerCase(Locale.ROOT);
                if (sendLower.contains("ka sarrifatay") || isWrongPinPopup(sendLower)) {
                    return;
                }
                // Verify EditText genuinely holds exact PIN length BEFORE clicking Send (never submit empty/hint/half text)
                String curPin = MainActivity.getActivePin();
                if (curPin != null && !curPin.isEmpty()) {
                    AccessibilityNodeInfo checkEdit = findEditText(sendRoot);
                    if (checkEdit != null) {
                        boolean ready = false;
                        boolean isPwdAndBlank = false;
                        try {
                            ready = isEditReadyForPinSend(checkEdit, curPin);
                            if (!ready) {
                                isPwdAndBlank = checkEdit.isPassword() && isEditEmpty(checkEdit);
                                // Re-write once if field is empty or mismatched
                                writePinIntoEditNode(checkEdit, curPin);
                            }
                        } finally {
                            if (checkEdit != sendRoot) checkEdit.recycle();
                        }
                        if (!ready) {
                            if (attempt < 12 && !(isPwdAndBlank && attempt >= 3)) {
                                scheduleClickSend(expectedEpoch, attempt + 1, 60L);
                                return;
                            }
                            if (!isPwdAndBlank) {
                                // Never submit a wrong/partial PIN — reset and re-enter cleanly
                                pinTypedForCurrentDial = false;
                                pinRetryInFlight = true;
                                scheduleEnterPinRetry(expectedEpoch, 0, 80L);
                                return;
                            }
                        }
                    }
                }
                boolean clicked = clickButtonMatching(sendRoot, new String[]{"send", "dir", "reply", "ok", "yes", "confirm", "submit", "haa", "accept"});
                if (!clicked) {
                    clicked = clickButtonByViewId(sendRoot, "android:id/button1");
                }
                if (!clicked) {
                    if (attempt < 15) {
                        scheduleClickSend(expectedEpoch, attempt + 1, 50L);
                    } else {
                        pinTypedForCurrentDial = false;
                    }
                    return;
                }
                // Only recover if the EditText is genuinely still empty/enabled after 14s (never double-submit during normal GSM latency!)
                schedulePinStuckRecovery(expectedEpoch);
            } finally {
                sendRoot.recycle();
            }
        };
        mainHandler.postDelayed(pendingAction, delayMs);
    }

    private void schedulePinStuckRecovery(final long expectedEpoch) {
        pendingAction = () -> {
            pendingAction = null;
            if (!MainActivity.isLoopActive() || dialEpoch != expectedEpoch || finalPopupHandledForCurrentDial) {
                return;
            }
            AccessibilityNodeInfo checkRoot = findBestUssdRoot("");
            if (checkRoot == null) return;
            try {
                if (hasProgressWidget(checkRoot)) {
                    return;
                }
                List<String> texts = new ArrayList<>();
                collectTexts(checkRoot, texts);
                String lower = String.join(" ", texts).toLowerCase(Locale.ROOT);
                if (lower.contains("ka sarrifatay") || isWrongPinPopup(lower)) {
                    return;
                }
                AccessibilityNodeInfo editNode = findEditText(checkRoot);
                if (editNode != null) {
                    boolean shouldRetry = false;
                    try {
                        shouldRetry = editNode.isEnabled() && isEditEmpty(editNode);
                    } finally {
                        if (editNode != checkRoot) editNode.recycle();
                    }
                    if (shouldRetry) {
                        pinTypedForCurrentDial = false;
                        pinRetryInFlight = false;
                        attemptEnterPinNow(checkRoot, expectedEpoch, 0);
                    }
                }
            } finally {
                checkRoot.recycle();
            }
        };
        mainHandler.postDelayed(pendingAction, 14000L);
    }

    private void attemptClickOkAndWaitClose(AccessibilityNodeInfo immediateRoot, final long expectedEpoch, final int attempt) {
        if (!MainActivity.isLoopActive() || dialEpoch != expectedEpoch) {
            return;
        }
        TreeScan unusedScan = new TreeScan();
        AccessibilityNodeInfo okRoot = immediateRoot != null ? immediateRoot : findBestUssdRoot("", unusedScan);
        boolean shouldRecycle = (immediateRoot == null && okRoot != null);
        boolean clicked = false;
        if (okRoot != null) {
            try {
                clicked = clickButtonMatching(okRoot, new String[]{"ok", "dismiss", "close", "got it"});
                if (!clicked) {
                    clicked = clickButtonByViewId(okRoot, "android:id/button1");
                }
                if (!clicked) {
                    clicked = clickButtonMatching(okRoot, new String[]{"cancel"});
                }
                if (!clicked) {
                    clicked = clickButtonByViewId(okRoot, "android:id/button2");
                }
            } finally {
                if (shouldRecycle) {
                    okRoot.recycle();
                }
            }
        }
        if (!clicked && attempt < 12) {
            pendingAction = () -> {
                pendingAction = null;
                attemptClickOkAndWaitClose(null, expectedEpoch, attempt + 1);
            };
            mainHandler.postDelayed(pendingAction, 45L);
            return;
        }
        scheduleWaitDialogClosed(expectedEpoch, 0);
    }

    private boolean isAnyUssdWindowStillOpen() {
        AccessibilityNodeInfo active = getRootInActiveWindow();
        if (active != null) {
            try {
                CharSequence p = active.getPackageName();
                String pkg = p != null ? p.toString().toLowerCase(Locale.ROOT) : "";
                if (!isIgnoredUiPackage(pkg) && !isKeyguardNode(active, pkg, 0)) {
                    if (hasOkButton(active) || hasEditText(active) || hasProgressWidget(active)
                        || (isTelecomPkg(pkg) && !pkg.contains("systemui"))) {
                        return true;
                    }
                }
            } finally {
                active.recycle();
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                List<AccessibilityWindowInfo> windows = getWindows();
                if (windows != null) {
                    for (int i = windows.size() - 1; i >= 0; i--) {
                        AccessibilityWindowInfo win = windows.get(i);
                        if (win == null) continue;
                        AccessibilityNodeInfo root = win.getRoot();
                        if (root == null) continue;
                        try {
                            CharSequence p = root.getPackageName();
                            String pkg = p != null ? p.toString().toLowerCase(Locale.ROOT) : "";
                            if (!isIgnoredUiPackage(pkg) && !isKeyguardNode(root, pkg, 0)
                                && isTelecomPkg(pkg) && !pkg.contains("systemui")
                                && (hasOkButton(root) || hasEditText(root) || hasProgressWidget(root))) {
                                return true;
                            }
                        } finally {
                            root.recycle();
                        }
                    }
                }
            } catch (Exception ignored) {
                // Ignore window query failure
            }
        }
        return false;
    }

    private void scheduleWaitDialogClosed(final long expectedEpoch, final int pollAttempt) {
        pendingAction = () -> {
            pendingAction = null;
            if (!MainActivity.isLoopActive() || dialEpoch != expectedEpoch) {
                return;
            }
            boolean dialogStillOpen = isAnyUssdWindowStillOpen();
            if (dialogStillOpen && pollAttempt < 80) {
                // If dialog is still visible after ~1.1s, try tapping OK once more cleanly
                if (pollAttempt == 25) {
                    TreeScan unused = new TreeScan();
                    AccessibilityNodeInfo retryRoot = findBestUssdRoot("", unused);
                    if (retryRoot != null) {
                        try {
                            boolean clicked = clickButtonMatching(retryRoot, new String[]{"ok", "dismiss", "close", "got it"});
                            if (!clicked) {
                                clickButtonByViewId(retryRoot, "android:id/button1");
                            }
                        } finally {
                            retryRoot.recycle();
                        }
                    }
                }
                scheduleWaitDialogClosed(expectedEpoch, pollAttempt + 1);
                return;
            }
            // Wait 150ms after dialog disappearance so Android Telecom / RIL releases the USSD channel cleanly
            pendingAction = () -> {
                pendingAction = null;
                if (!MainActivity.isLoopActive() || dialEpoch != expectedEpoch) {
                    return;
                }
                MainActivity.notifyUssdClosed();
            };
            mainHandler.postDelayed(pendingAction, 150L);
        };
        mainHandler.postDelayed(pendingAction, 45L);
    }

    @Override
    public void onInterrupt() {
        cancelPendingAction();
    }

    private static boolean containsAny(String text, String[] needles) {
        for (String needle : needles) {
            if (text.contains(needle)) return true;
        }
        return false;
    }

    private static boolean isWrongPinPopup(String lower) {
        if (lower == null || lower.isEmpty()) return false;
        if (containsAny(lower, new String[]{
            "incorrect pin", "wrong pin", "invalid pin", "bad pin", "pin error",
            "pin is wrong", "pin is incorrect", "wrong password", "incorrect password",
            "pin khalad", "pin qalad", "pinku waa khalad", "pinku waa qalad",
            "pinka waa khalad", "pinka waa qalad", "pin-ka waa khalad", "pin-ka waa qalad",
            "pin-kaagu waa khalad", "pin-kaagu waa qalad", "pin kaagu waa khalad", "pin kaagu waa qalad",
            "pinkaagu waa khalad", "pinkaagu waa qalad",
            "pinku ma saxna", "pinka ma saxna", "pin-ka ma saxna", "pin ma saxna",
            "pin-kaagu ma saxna", "pin sax maaha", "pin sax ma aha",
            "pinku sax maaha", "pinku sax ma aha", "pinku anu sax ahyn", "pin aan sax ahayn",
            "lambarka sirta ahi waa khalad", "lambarka sirta ahi waa qalad",
            "lambarka sirta ah waa khalad", "lambarka sirta ah waa qalad",
            "lambar sirta waa khalad", "lambar sirta waa qalad",
            "majiro pin", "ma jiro pin", "pin kan majiro", "pin-kan majiro",
            "pinkan majiro", "pin ma jiro", "pin aan jirin"
        })) {
            return true;
        }
        boolean mentionsPin = lower.contains(" pin") || lower.startsWith("pin ")
            || lower.contains("pin-") || lower.contains("pinka") || lower.contains("pinku")
            || lower.contains("lambar sir") || lower.contains("lambarka sir") || lower.contains("furaha sir");
        if (!mentionsPin) return false;
        return containsAny(lower, new String[]{
            "majiro", "ma jiro", "aan jirin",
            "khalad", "qalad", "ma saxna", "sax maaha", "sax ma aha",
            "aan sax", "sax ahayn", "sax ahyn", "wrong", "incorrect", "invalid", "error", "failed"
        });
    }

    private static boolean isTelecomPkg(String pkg) {
        return pkg.equals("android")
            || pkg.contains("phone")
            || pkg.contains("telecom")
            || pkg.contains("dialer")
            || pkg.contains("incallui")
            || pkg.contains("telephony")
            || pkg.contains("stk")
            || pkg.contains("systemui")
            || pkg.contains("mediatek")
            || pkg.contains("qti")
            || pkg.contains("qualcomm")
            || pkg.contains("transsion")
            || pkg.contains("ussd")
            || pkg.contains("mmi");
    }

    private static boolean looksLikeEdahabOrUssd(boolean isTelecomPkg, String lower) {
        boolean hasKeywords = lower.contains("sarrif")
            || lower.contains("shilling")
            || lower.contains("kuuguma")
            || lower.contains("uguma jir")
            || lower.contains("kuma filna")
            || lower.contains("kufilan")
            || lower.contains("ku filan")
            || lower.contains("xadig")
            || lower.contains("xaddig")
            || lower.contains("xadi ")
            || lower.contains("xaddi")
            || lower.contains("xadka")
            || lower.contains("xaddka")
            || lower.contains("xuduud")
            || lower.contains("baad gaadhay")
            || lower.contains("aad gaadhay")
            || lower.contains("waad gaadhay")
            || lower.contains("wuxuu gaadhay")
            || lower.contains("baad gaartay")
            || lower.contains("limit reached")
            || lower.contains("reached limit")
            || lower.contains("dirihu")
            || lower.contains("daily limit")
            || lower.contains("limit exceeded")
            || lower.contains("invalid mmi")
            || lower.contains("connection problem")
            || lower.contains("ussd code running")
            || lower.contains("tix:")
            || lower.contains("geli pin")
            || lower.contains("gali pin")
            || lower.contains("pin-kaaga")
            || lower.contains("pinku")
            || lower.contains("pinka")
            || lower.contains("lambarka sirta")
            || lower.contains("wrong pin")
            || lower.contains("incorrect pin")
            || lower.contains("invalid pin")
            || lower.contains("majiro pin")
            || lower.contains("ma jiro pin")
            || lower.contains("dib u gali")
            || lower.contains("pin khalad")
            || lower.contains("pin qalad")
            || lower.contains("ma saxna")
            || lower.contains("hadhaag")
            || lower.contains("hadhagu")
            || lower.contains("haraag")
            || lower.contains("mahadsanid")
            || lower.contains("guulaysatay")
            || lower.contains("ma hubtaa")
            || lower.contains("fadlan sug")
            || lower.contains("please wait")
            || lower.contains("khalad")
            || lower.contains("qalad");
        boolean isTelecomError = isTelecomPkg && (
            lower.contains("mmi")
            || lower.contains("ussd")
            || lower.contains("unable to process")
            || lower.contains("network")
            || lower.contains("error")
            || lower.contains("failed")
            || lower.contains("timeout")
            || lower.contains("timed out")
            || lower.contains("invalid")
        );
        return hasKeywords || isTelecomError;
    }

    private static void collectTexts(AccessibilityNodeInfo node, List<String> out) {
        if (node == null) return;
        CharSequence cls = node.getClassName();
        String clsLower = cls != null ? cls.toString().toLowerCase(Locale.ROOT) : "";
        boolean isButton = clsLower.contains("button");
        boolean isEdit = clsLower.contains("edittext") || node.isEditable();
        if (!isButton && !isEdit && node.getText() != null) {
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

    private static boolean hasEditText(AccessibilityNodeInfo root) {
        AccessibilityNodeInfo found = findEditText(root);
        if (found != null) {
            if (found != root) {
                found.recycle();
            }
            return true;
        }
        return false;
    }

    private static boolean hasProgressWidget(AccessibilityNodeInfo node) {
        if (node == null) return false;
        CharSequence cls = node.getClassName();
        if (cls != null && cls.toString().toLowerCase(Locale.ROOT).contains("progressbar")) {
            return true;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                boolean has = hasProgressWidget(child);
                child.recycle();
                if (has) return true;
            }
        }
        return false;
    }

    private static boolean hasOkButton(AccessibilityNodeInfo node) {
        if (node == null) return false;
        CharSequence cls = node.getClassName();
        boolean isButton = cls != null && cls.toString().toLowerCase(Locale.ROOT).contains("button");
        if (isButton && node.isClickable() && node.isEnabled()) {
            CharSequence rawTxt = node.getText() != null ? node.getText() : node.getContentDescription();
            if (rawTxt != null) {
                String txt = rawTxt.toString().trim().toLowerCase(Locale.ROOT);
                if (txt.equals("ok") || txt.contains("ok") || txt.contains("dismiss") || txt.contains("close") || txt.contains("got it")) {
                    return true;
                }
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                boolean ok = hasOkButton(child);
                child.recycle();
                if (ok) return true;
            }
        }
        return false;
    }

    private static AccessibilityNodeInfo findEditText(AccessibilityNodeInfo node) {
        if (node == null) return null;
        CharSequence cls = node.getClassName();
        if ((cls != null && cls.toString().contains("EditText")) || node.isEditable()) {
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
        if ((isButton || node.isClickable()) && node.isClickable() && node.isEnabled()) {
            CharSequence rawTxt = node.getText() != null ? node.getText() : node.getContentDescription();
            if (rawTxt != null) {
                String txt = rawTxt.toString().trim().toLowerCase(Locale.ROOT);
                if (txt.equals(target) || (isButton && txt.contains(target))) {
                    return node.performAction(AccessibilityNodeInfo.ACTION_CLICK);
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

    private static boolean clickButtonByViewId(AccessibilityNodeInfo node, String targetViewId) {
        if (node == null) return false;
        if (targetViewId.equals(node.getViewIdResourceName()) && node.isClickable() && node.isEnabled()) {
            return node.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                boolean clicked = clickButtonByViewId(child, targetViewId);
                child.recycle();
                if (clicked) return true;
            }
        }
        return false;
    }
}
`;
fs.writeFileSync(path.join(JAVA_DIR, 'NuugeUssdAccessibilityService.java'), accessibilityServiceJava, 'utf8');

/* 4b. Write NuugeLoopService.java foreground service to keep CPU + WebView alive when phone is locked */
const loopServiceJava = `package ${APP_ID};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

public class NuugeLoopService extends Service {
    public static final String ACTION_START = "${APP_ID}.action.START_LOOP";
    public static final String ACTION_UPDATE = "${APP_ID}.action.UPDATE_LOOP";
    public static final String ACTION_STOP = "${APP_ID}.action.STOP_LOOP";

    private static final String CHANNEL_ID = "nuuge_running_loop";
    private static final int NOTIF_ID = 4091;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock cpuWakeLock = null;
    private boolean heartbeatRunning = false;

    private final Runnable heartbeatRunnable = new Runnable() {
        @Override
        public void run() {
            if (!MainActivity.isLoopActive()) {
                heartbeatRunning = false;
                stopSelfSafe();
                return;
            }
            MainActivity.keepWebViewAwake();
            handler.postDelayed(this, 4000L);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        acquireCpuWakeLock();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            if (MainActivity.isLoopActive()) {
                MainActivity.stopFromNativeOverlay();
            }
            stopSelfSafe();
            return START_NOT_STICKY;
        }
        acquireCpuWakeLock();
        Notification notif = buildNotification(MainActivity.getSessionBuys());
        startForegroundCompat(notif);
        if (!heartbeatRunning && MainActivity.isLoopActive()) {
            heartbeatRunning = true;
            handler.removeCallbacks(heartbeatRunnable);
            handler.postDelayed(heartbeatRunnable, 4000L);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        heartbeatRunning = false;
        handler.removeCallbacks(heartbeatRunnable);
        releaseCpuWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopSelfSafe() {
        heartbeatRunning = false;
        handler.removeCallbacks(heartbeatRunnable);
        releaseCpuWakeLock();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            @SuppressWarnings("deprecation")
            boolean dummy = true;
            if (dummy) stopForeground(true);
        }
        stopSelf();
    }

    private void acquireCpuWakeLock() {
        try {
            if (cpuWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Nuuge:LoopCpuWakeLock");
                    cpuWakeLock.setReferenceCounted(false);
                }
            }
            if (cpuWakeLock != null && !cpuWakeLock.isHeld()) {
                cpuWakeLock.acquire();
            }
        } catch (Exception ignored) {
            // Ignore wake lock errors
        }
    }

    private void releaseCpuWakeLock() {
        try {
            if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
                cpuWakeLock.release();
            }
        } catch (Exception ignored) {
            // Ignore wake lock release errors
        }
    }

    private void startForegroundCompat(Notification notif) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private Notification buildNotification(int buysCount) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Nuuge Background Loop",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent openPi = PendingIntent.getActivity(this, 1, openIntent, piFlags);

        Intent stopIntent = new Intent(this, NuugeLoopService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 2, stopIntent, piFlags);

        String bodyText = "Shaqada USSD way socotaa (xitaa marka mobile-ku lock yahay) · Buys: " + Math.max(0, buysCount);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        builder.setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("Nuuge · Active")
            .setContentText(bodyText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPi)
            .addAction(new Notification.Action.Builder(getApplicationInfo().icon, "STOP", stopPi).build());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            builder.setCategory(Notification.CATEGORY_SERVICE);
            builder.setVisibility(Notification.VISIBILITY_PUBLIC);
        }
        return builder.build();
    }
}
`;
fs.writeFileSync(path.join(JAVA_DIR, 'NuugeLoopService.java'), loopServiceJava, 'utf8');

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
import android.os.PowerManager;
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
    private static volatile boolean dialBusy = false;
    private static volatile long dialStartedAtMs = 0L;
    private static volatile long lastUssdClosedAtMs = 0L;
    private static final long MIN_INTER_DIAL_COOLDOWN_MS = 180L;
    private static PowerManager.WakeLock screenWakeLock = null;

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
    public void onPause() {
        super.onPause();
        if (loopActive) {
            keepWebViewAwakeInternal(this);
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if (loopActive) {
            keepWebViewAwakeInternal(this);
        }
    }

    @Override
    public void onDestroy() {
        if (!isChangingConfigurations()) {
            activePin = "";
            loopActive = false;
            sessionBuys = 0;
            dialBusy = false;
            dialStartedAtMs = 0L;
            releaseScreenWakeLock();
            controlLoopService(this, NuugeLoopService.ACTION_STOP);
            NuugeUssdAccessibilityService.resetLastHandled();
            NuugeUssdAccessibilityService.syncLoopState(false, 0);
        }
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

    private static void keepWebViewAwakeInternal(MainActivity act) {
        if (act == null || act.getBridge() == null || act.getBridge().getWebView() == null) return;
        WebView wv = act.getBridge().getWebView();
        wv.post(() -> {
            try {
                wv.onResume();
                wv.resumeTimers();
            } catch (Exception ignored) {
                // Ignore WebView resume errors
            }
        });
    }

    public static void keepWebViewAwake() {
        if (!loopActive) return;
        keepWebViewAwakeInternal(activeRef.get());
    }

    public static void wakeScreenBrieflyForUssd() {
        try {
            MainActivity act = activeRef.get();
            if (act == null) return;
            PowerManager pm = (PowerManager) act.getSystemService(Context.POWER_SERVICE);
            if (pm == null || pm.isInteractive()) return;
            if (screenWakeLock == null) {
                @SuppressWarnings("deprecation")
                int flags = PowerManager.SCREEN_DIM_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP;
                screenWakeLock = pm.newWakeLock(flags, "Nuuge:UssdScreenWake");
                screenWakeLock.setReferenceCounted(false);
            }
            screenWakeLock.acquire(10000L);
        } catch (Exception ignored) {
            // Ignore wake lock errors
        }
    }

    private static void releaseScreenWakeLock() {
        try {
            if (screenWakeLock != null && screenWakeLock.isHeld()) {
                screenWakeLock.release();
            }
        } catch (Exception ignored) {
            // Ignore wake lock release errors
        }
    }

    private static void controlLoopService(Context ctx, String action) {
        if (ctx == null) return;
        try {
            Intent svc = new Intent(ctx, NuugeLoopService.class);
            svc.setAction(action);
            if (NuugeLoopService.ACTION_STOP.equals(action)) {
                ctx.stopService(svc);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc);
            } else {
                ctx.startService(svc);
            }
        } catch (Exception ignored) {
            // Ignore foreground service restrictions if any
        }
    }

    public static boolean isLoopActive() {
        return loopActive;
    }

    public static boolean isDialBusy() {
        if (dialBusy && (System.currentTimeMillis() - dialStartedAtMs) < 40000L) {
            return true;
        }
        return lastUssdClosedAtMs > 0L
            && (System.currentTimeMillis() - lastUssdClosedAtMs) < MIN_INTER_DIAL_COOLDOWN_MS;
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
        dialBusy = false;
        dialStartedAtMs = 0L;
        releaseScreenWakeLock();
        NuugeUssdAccessibilityService.resetLastHandled();
        NuugeUssdAccessibilityService.syncLoopState(false, 0);
        MainActivity act = activeRef.get();
        if (act == null) return;
        controlLoopService(act, NuugeLoopService.ACTION_STOP);
        if (act.getBridge() != null && act.getBridge().getWebView() != null) {
            keepWebViewAwakeInternal(act);
            WebView wv = act.getBridge().getWebView();
            wv.post(() -> wv.evaluateJavascript(
                "if (window.__nuugeStopFromNative) window.__nuugeStopFromNative();",
                null
            ));
        }
        try {
            PowerManager pm = (PowerManager) act.getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.isInteractive()) {
                Intent intent = new Intent(act, MainActivity.class);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                act.startActivity(intent);
            }
        } catch (Exception ignored) {
            // Ignore foreground bring error
        }
    }

    public static void deliverUssdPopup(String rawText, boolean isTerminal) {
        MainActivity act = activeRef.get();
        if (act == null || act.getBridge() == null || act.getBridge().getWebView() == null) return;
        String quoted = JSONObject.quote(rawText != null ? rawText : "");
        WebView wv = act.getBridge().getWebView();
        wv.post(() -> {
            if (loopActive && isTerminal) {
                try {
                    wv.onResume();
                    wv.resumeTimers();
                } catch (Exception ignored) {
                    // Ignore WebView resume errors
                }
            }
            wv.evaluateJavascript(
                "if (window.__nuugeOnUssdPopup) window.__nuugeOnUssdPopup(" + quoted + ", " + isTerminal + ");",
                null
            );
        });
    }

    public static void clearDialBusy() {
        dialBusy = false;
        dialStartedAtMs = 0L;
    }

    public static void notifyUssdClosed() {
        dialBusy = false;
        dialStartedAtMs = 0L;
        lastUssdClosedAtMs = System.currentTimeMillis();
        MainActivity act = activeRef.get();
        if (act == null || act.getBridge() == null || act.getBridge().getWebView() == null) return;
        WebView wv = act.getBridge().getWebView();
        wv.post(() -> {
            if (loopActive) {
                try {
                    wv.onResume();
                    wv.resumeTimers();
                } catch (Exception ignored) {
                    // Ignore WebView resume errors
                }
            }
            wv.evaluateJavascript(
                "if (window.__nuugeOnUssdClosed) window.__nuugeOnUssdClosed();",
                null
            );
        });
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
                dialBusy = false;
                dialStartedAtMs = 0L;
                releaseScreenWakeLock();
                controlLoopService(MainActivity.this, NuugeLoopService.ACTION_STOP);
                NuugeUssdAccessibilityService.resetLastHandled();
                NuugeUssdAccessibilityService.syncLoopState(false, 0);
            } else {
                activePin = pin.trim();
                loopActive = true;
                dialBusy = false;
                hideSoftKeyboard();
                controlLoopService(MainActivity.this, NuugeLoopService.ACTION_START);
                NuugeUssdAccessibilityService.syncLoopState(true, sessionBuys);
            }
        }

        @JavascriptInterface
        public void updateSessionBuys(int buys) {
            sessionBuys = Math.max(0, buys);
            if (loopActive) {
                controlLoopService(MainActivity.this, NuugeLoopService.ACTION_UPDATE);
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

        @SuppressLint("HardwareIds")
        @JavascriptInterface
        public String getDeviceId() {
            try {
                String aid = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
                if (aid != null && !aid.trim().isEmpty()) {
                    return "and-" + aid.trim().toLowerCase(Locale.ROOT);
                }
            } catch (Exception ignored) {
                // Fall back below
            }
            return "";
        }

        @JavascriptInterface
        public String getDeviceName() {
            try {
                String mfg = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
                String mdl = Build.MODEL != null ? Build.MODEL.trim() : "";
                if (!mfg.isEmpty() && !mdl.isEmpty()) {
                    if (mdl.toLowerCase(Locale.ROOT).startsWith(mfg.toLowerCase(Locale.ROOT))) {
                        return mdl;
                    }
                    return mfg + " " + mdl;
                }
                if (!mdl.isEmpty()) return mdl;
                if (!mfg.isEmpty()) return mfg;
            } catch (Exception ignored) {
                // Fall back below
            }
            return "Android Phone";
        }

        @JavascriptInterface
        public boolean openWhatsAppChat(String phoneDigits, String message) {
            try {
                String digits = phoneDigits != null ? phoneDigits.replaceAll("[^0-9]", "") : "";
                if (digits.startsWith("00")) {
                    digits = digits.substring(2);
                }
                if (digits.startsWith("0") && digits.length() == 10) {
                    digits = "252" + digits.substring(1);
                } else if (digits.length() == 9 && (digits.startsWith("6") || digits.startsWith("7"))) {
                    digits = "252" + digits;
                }
                if (digits.length() < 7) {
                    digits = "252659985558";
                }
                String msg = message != null ? message : "";
                String encodedMsg = Uri.encode(msg);
                Uri waUri = Uri.parse("whatsapp://send?phone=" + digits + "&text=" + encodedMsg);
                String[] pkgs = new String[] { "com.whatsapp", "com.whatsapp.w4b" };
                for (String pkg : pkgs) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, waUri);
                        intent.setPackage(pkg);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                        return true;
                    } catch (Exception ignored) {
                        // Try next WhatsApp client or generic scheme
                    }
                }
                try {
                    Intent genericWa = new Intent(Intent.ACTION_VIEW, waUri);
                    genericWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(genericWa);
                    return true;
                } catch (Exception ignored) {
                    // Fall back to wa.me URL
                }
                Intent webWa = new Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("https://wa.me/" + digits + "?text=" + encodedMsg)
                );
                webWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(webWa);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isUssdBusy() {
            return isDialBusy();
        }

        @JavascriptInterface
        public void clearUssdBusy() {
            clearDialBusy();
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        public boolean dialUssd(String ussdCode, int subId) {
            if (ussdCode == null || ussdCode.trim().isEmpty()) return false;
            // Never start a new call if the previous USSD session or cooldown has not finished
            if (isDialBusy()) {
                return false;
            }
            dialBusy = true;
            dialStartedAtMs = System.currentTimeMillis();
            wakeScreenBrieflyForUssd();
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
                dialBusy = false;
                dialStartedAtMs = 0L;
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
