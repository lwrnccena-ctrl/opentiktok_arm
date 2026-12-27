package dev.yusuf.opentiktok.phone;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.webkit.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.InputStream;
import java.util.Collections;
import java.util.Scanner;

public class MainActivity extends Activity {
    private static final String HOME = "https://www.tiktok.com/foryou";
    private WebView web;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        setContentView(web);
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

        web.addJavascriptInterface(new Object() {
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
        });
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            web.loadData("Update Android System WebView to use this app.", "text/plain", "utf-8");
            return;
        }
        try (InputStream in = getAssets().open("feed.js")) {
            String js = new Scanner(in, "UTF-8").useDelimiter("\\A").next();
            WebViewCompat.addDocumentStartJavaScript(web, js, Collections.singleton("https://*.tiktok.com"));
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
        web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
    }
}
