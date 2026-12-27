package dev.yusuf.opentiktok.phone;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.widget.FrameLayout;
import android.webkit.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.InputStream;
import java.util.Collections;
import java.util.Scanner;

public class MainActivity extends Activity {
    private static final String HOME = "https://www.tiktok.com/foryou";
    private WebView web;
    private View dot;
    private boolean pointer, held;
    private float x, y;
    private long downTime;

    private void setPointer(boolean on) {
        if (held) touch(MotionEvent.ACTION_UP);
        held = false;
        pointer = on;
        x = web.getWidth() / 2f;
        y = web.getHeight() / 2f;
        dot.setVisibility(on ? View.VISIBLE : View.GONE);
        place();
    }

    private void place() {
        float half = 12 * getResources().getDisplayMetrics().density;
        dot.setTranslationX(x - half);
        dot.setTranslationY(y - half);
        dot.setScaleX(held ? 0.7f : 1f);
        dot.setScaleY(held ? 0.7f : 1f);
    }

    private void touch(int action) {
        long now = SystemClock.uptimeMillis();
        if (action == MotionEvent.ACTION_DOWN) downTime = now;
        MotionEvent e = MotionEvent.obtain(downTime, now, action, x, y, 0);
        e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        web.dispatchTouchEvent(e);
        e.recycle();
    }

    // While the pointer is up: arrows move it, OK presses and holds, OK again lets go.
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        boolean ok = k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER;
        boolean arrow = k >= KeyEvent.KEYCODE_DPAD_UP && k <= KeyEvent.KEYCODE_DPAD_RIGHT;
        if (!pointer || !(ok || arrow)) return super.dispatchKeyEvent(e);
        if (e.getAction() != KeyEvent.ACTION_DOWN) return true;
        if (ok) {
            if (e.getRepeatCount() > 0) return true;
            held = !held;
            touch(held ? MotionEvent.ACTION_DOWN : MotionEvent.ACTION_UP);
        } else {
            float step = (4 + Math.min(e.getRepeatCount(), 8) * 2) * getResources().getDisplayMetrics().density;
            if (k == KeyEvent.KEYCODE_DPAD_LEFT) x -= step;
            if (k == KeyEvent.KEYCODE_DPAD_RIGHT) x += step;
            if (k == KeyEvent.KEYCODE_DPAD_UP) y -= step;
            if (k == KeyEvent.KEYCODE_DPAD_DOWN) y += step;
            x = Math.max(0, Math.min(x, web.getWidth() - 1));
            y = Math.max(0, Math.min(y, web.getHeight() - 1));
            if (held) touch(MotionEvent.ACTION_MOVE);
        }
        place();
        return true;
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        FrameLayout screen = new FrameLayout(this);
        screen.addView(web);
        dot = new View(this);
        android.graphics.drawable.GradientDrawable circle = new android.graphics.drawable.GradientDrawable();
        circle.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        circle.setColor(0xccfe2c55);
        circle.setStroke(5, Color.WHITE);
        dot.setBackground(circle);
        int size = (int) (24 * getResources().getDisplayMetrics().density);
        screen.addView(dot, new FrameLayout.LayoutParams(size, size));
        dot.setVisibility(View.GONE);
        setContentView(screen);
        web.requestFocus();
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(5894); // full screen

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        // TikTok's mobile site pushes its own app, so ask for the desktop site.
        String version = s.getUserAgentString().replaceAll(".*Chrome/(\\d+).*", "$1");
        s.setUserAgentString("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/"
                + version + ".0.0.0 Safari/537.36");
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);

        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void cursor(boolean on) {
                runOnUiThread(() -> setPointer(on));
            }

            @JavascriptInterface public void share(String url) {
                Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url);
                startActivity(Intent.createChooser(i, "Share"));
            }
        }, "phone");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String scheme = r.getUrl().getScheme();
                return !"https".equals(scheme); // ignore "open in app" links
            }

            // Web fonts are only used by the hidden page.
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String path = r.getUrl().getPath();
                if (path != null && path.matches(".*\\.(woff2?|ttf|otf)$"))
                    return new WebResourceResponse("font/woff2", null, new java.io.ByteArrayInputStream(new byte[0]));
                return null;
            }

            // Low-memory TVs can kill the web renderer: restart the screen instead of crashing.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                ((android.view.ViewGroup) v.getParent()).removeView(v);
                v.destroy();
                web = null;
                recreate();
                return true;
            }
        });
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            web.loadData("Update Android System WebView to use this app.", "text/plain", "utf-8");
            return;
        }
        try {
            for (String name : new String[] {"feed.js", "live.js"}) {
                try (InputStream in = getAssets().open(name)) {
                    String js = new Scanner(in, "UTF-8").useDelimiter("\\A").next();
                    WebViewCompat.addDocumentStartJavaScript(web, js, Collections.singleton("https://*.tiktok.com"));
                }
            }
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
        web.loadUrl(HOME);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.otBack && otBack())", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else finish();
        });
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }
}
