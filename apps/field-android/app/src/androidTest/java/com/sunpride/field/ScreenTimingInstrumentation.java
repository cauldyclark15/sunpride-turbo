package com.sunpride.field;

import android.app.Activity;
import android.app.Instrumentation;
import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Debug;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.function.Predicate;
import org.json.JSONArray;
import org.json.JSONObject;

/** Opt-in DEV-only real taps. Framework-only so an obfuscated app needs no test-library keep rules. */
public final class ScreenTimingInstrumentation extends Instrumentation {
    private Bundle args;
    private final JSONObject times = new JSONObject();
    private File output;
    @Override public void onCreate(Bundle arguments) { super.onCreate(arguments); args = arguments; start(); }
    private void require(boolean ok, String message) { if (!ok) throw new IllegalStateException(message); }
    private AccessibilityNodeInfo find(Predicate<String> matches) {
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        AccessibilityNodeInfo root = getUiAutomation().getRootInActiveWindow();
        if (root != null) queue.add(root);
        while (!queue.isEmpty()) {
            AccessibilityNodeInfo node = queue.removeFirst();
            if (node.isVisibleToUser() && (matches.test(String.valueOf(node.getText())) || matches.test(String.valueOf(node.getContentDescription())) || matches.test(String.valueOf(node.getHintText())))) {
                for (AccessibilityNodeInfo remaining : queue) remaining.recycle();
                return node;
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i); if (child != null) queue.add(child);
            }
            node.recycle();
        }
        return null;
    }
    private AccessibilityNodeInfo waitFor(String name, Predicate<String> matches) {
        long until = SystemClock.elapsedRealtime() + 60_000;
        while (SystemClock.elapsedRealtime() < until) {
            AccessibilityNodeInfo node = find(matches); if (node != null) return node;
            SystemClock.sleep(25);
        }
        throw new IllegalStateException("Screen did not open: " + name);
    }
    private void visible(String name, Predicate<String> matches) { waitFor(name, matches).recycle(); }
    private AccessibilityNodeInfo findTap(Predicate<String> matches, boolean bottom) {
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        AccessibilityNodeInfo root = getUiAutomation().getRootInActiveWindow();
        if (root != null) queue.add(root);
        AccessibilityNodeInfo chosen = null;
        int lowest = Integer.MIN_VALUE;
        while (!queue.isEmpty()) {
            AccessibilityNodeInfo node = queue.removeFirst();
            if (node.isVisibleToUser() && (matches.test(String.valueOf(node.getText())) || matches.test(String.valueOf(node.getContentDescription())))) {
                AccessibilityNodeInfo click = AccessibilityNodeInfo.obtain(node);
                while (!click.isClickable()) {
                    AccessibilityNodeInfo parent = click.getParent(); if (parent == null) break;
                    click.recycle(); click = parent;
                }
                if (click.isClickable() && click.isEnabled()) {
                    android.graphics.Rect bounds = new android.graphics.Rect(); click.getBoundsInScreen(bounds);
                    if (chosen == null || bottom && bounds.bottom > lowest) {
                        if (chosen != null) chosen.recycle(); chosen = click; lowest = bounds.bottom;
                    } else click.recycle();
                } else click.recycle();
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i); if (child != null) queue.add(child);
            }
            node.recycle();
        }
        return chosen;
    }
    private void tap(String name) { tap(name, text -> text.equals(name)); }
    private void tap(String name, Predicate<String> matches) {
        // A settling outer title can duplicate the embedded tab's text. Tap the enabled navigation
        // control, not that title or a same-named action higher up the screen.
        boolean bottom = name.equals("Today") || name.equals("Sell") || name.equals("More") || name.equals("Stock") || name.equals("Receipts");
        long until = SystemClock.elapsedRealtime() + 60_000;
        while (SystemClock.elapsedRealtime() < until) {
            AccessibilityNodeInfo node = findTap(matches, bottom);
            if (node != null) {
                try { if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return; }
                finally { node.recycle(); }
            }
            SystemClock.sleep(25);
        }
        throw new IllegalStateException("Button unavailable: " + name);
    }
    private void write(File file, String text) throws Exception {
        try (FileOutputStream stream = new FileOutputStream(file)) { stream.write(text.getBytes(StandardCharsets.UTF_8)); }
    }
    private void measure(String name, Runnable tap, Predicate<String> ready) throws Exception {
        long started = SystemClock.elapsedRealtime(); tap.run(); visible(name, ready);
        times.put(name, SystemClock.elapsedRealtime() - started); write(output, times.toString());
    }
    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            Context context = getTargetContext();
            require(context.getPackageName().equals("com.sunpride.field.dev"), "DEV package only");
            require(args != null && "yes".equals(args.getString("sp387Proof")), "Proof not requested");
            require(new File(context.getFilesDir(), "sp387-prepared.json").isFile(), "Sample preparation absent");
            String label = args.getString("label", "run");
            require(label.matches("[a-z0-9-]+"), "Invalid proof label");
            output = new File(context.getExternalFilesDir(null), "sp387-visual-" + label + ".json");
            context.startActivity(new Intent().setClassName(context.getPackageName(), "com.sunpride.field.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            visible("Home", text -> text.contains("Find a customer"));
            measure("Customers", () -> tap("Find a customer", text -> text.contains("Find a customer")), text -> text.startsWith("Approved"));
            measure("Customer list", () -> tap("Approved", text -> text.startsWith("Approved")), text -> text.contains("Sample performance store 1"));
            measure("Store details", () -> tap("Sample performance store 1", text -> text.contains("Sample performance store 1")), text -> text.equals("Unplanned visit"));
            measure("Store visit", () -> tap("Unplanned visit"), text -> text.equals("Start"));
            require(getUiAutomation().performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK), "Back unavailable");
            visible("Store details", text -> text.equals("Unplanned visit"));
            measure("More", () -> tap("More"), text -> text.equals("Add customer"));
            tap("Today");
            measure("Sell", () -> tap("Sell"), text -> text.equals("Start day") || text.equals("New sale"));
            measure("Sell customers", () -> tap("Sell"), text -> text.equals("Search customers") || text.equals("Search stores"));
            measure("Sell store", () -> tap("Sample performance store 1", text -> text.contains("Sample performance store 1")), text -> text.equals("Store"));
            measure("Stock", () -> tap("Stock"), text -> text.equals("Find a product"));
            measure("Receipts", () -> tap("Receipts"), text -> text.equals("No receipts yet"));
            measure("Sell more", () -> tap("More"), text -> text.equals("Saved work"));
            JSONArray walks = new JSONArray();
            for (int round = 0; round < 3; round++) {
                tap("Stock"); visible("Stock", text -> text.equals("Find a product"));
                tap("Receipts"); visible("Receipts", text -> text.equals("No receipts yet"));
                tap("Sell"); visible("Sell customers", text -> text.equals("Search customers") || text.equals("Search stores"));
                tap("More"); visible("Sell more", text -> text.equals("Saved work"));
                Runtime.getRuntime().gc(); System.runFinalization(); SystemClock.sleep(150);
                walks.put(new JSONObject().put("round", round + 1).put("pssKb", Debug.getPss()).put("nativeBytes", Debug.getNativeHeapAllocatedSize()));
            }
            write(new File(context.getExternalFilesDir(null), "sp387-visual-" + label + "-memory.json"), new JSONObject().put("gcAssisted", true).put("walks", walks).toString());
            Bitmap image = getUiAutomation().takeScreenshot();
            if (image != null) {
                try (FileOutputStream stream = new FileOutputStream(new File(context.getExternalFilesDir(null), "sp387-visual-" + label + ".png"))) { image.compress(Bitmap.CompressFormat.PNG, 100, stream); }
                finally { image.recycle(); }
            }
            result.putString("SP387_TIMINGS", times.toString()); finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            result.putString("SP387_ERROR", failure.toString()); finish(Activity.RESULT_CANCELED, result);
        }
    }
}
