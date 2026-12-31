package com.gnm.fund;

import android.app.Activity;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.print.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.OutputStream;
import java.util.concurrent.*;
import org.json.*;

public class MainActivity extends Activity {
    private static final int PICK = 1, SAVE = 2;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();  // one vault action at a time
    private Vault vault;
    private SharedPreferences prefs;
    private WebView online, offline, printer;
    private Button onlineTab, passwordTab;
    private ValueCallback<Uri[]> picking;
    private byte[] saving;
    private long leftAt;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        vault = new Vault(getFilesDir());
        prefs = getSharedPreferences("app", MODE_PRIVATE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(7, 13, 24));
        LinearLayout bar = new LinearLayout(this);
        onlineTab = tab(bar, "Online");
        passwordTab = tab(bar, "Passwords (offline)");
        FrameLayout pages = new FrameLayout(this);
        online = web();
        offline = web();
        pages.addView(online);
        pages.addView(offline);
        root.addView(pages, new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(bar);
        setContentView(root);

        // The server's pages and the offline vault are separate views: server pages can never read the vault.
        online.addJavascriptInterface(new PageBridge(), "Android");
        online.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl(), home = Uri.parse(server());
                if (!"https".equals(u.getScheme()) || !String.valueOf(u.getHost()).equals(home.getHost())) return true;  // never leave the app
                String path = String.valueOf(u.getPath());
                if (path.equals("/open/banking") || path.equals("/open/website")) {
                    showPasswords(path.endsWith("banking") ? "banking" : "website");
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame())
                    v.loadDataWithBaseURL(null, "<body style='background:#070d18;color:#e8f1ff;font:18px sans-serif;text-align:center;padding:40px'>"
                            + "<p>You are offline, or the server is not reachable.</p><p>Your passwords still work: tap <b>Passwords (offline)</b>.</p>"
                            + "<p>Tap <b>Online</b> to try again.</p>", "text/html", "utf-8", null);
            }
        });
        online.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picking = null; return false; }
                return true;
            }
        });

        offline.addJavascriptInterface(new VaultBridge(), "Vault");
        offline.setWebChromeClient(new WebChromeClient());  // needed for confirm() and prompt()
        offline.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });
        offline.loadUrl("file:///android_asset/vault.html");

        onlineTab.setOnClickListener(v -> showOnline());
        passwordTab.setOnClickListener(v -> showPasswords(""));
        if (server().isEmpty()) showPasswords("");
        else showOnline();
    }

    private Button tab(LinearLayout bar, String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        bar.addView(b, new LinearLayout.LayoutParams(0, -2, 1));
        return b;
    }

    private WebView web() {
        WebView w = new WebView(this);
        w.getSettings().setJavaScriptEnabled(true);
        w.getSettings().setDomStorageEnabled(true);
        w.setBackgroundColor(Color.rgb(7, 13, 24));
        return w;
    }

    private String server() { return prefs.getString("url", ""); }

    private void select(boolean passwords) {
        online.setVisibility(passwords ? View.GONE : View.VISIBLE);
        offline.setVisibility(passwords ? View.VISIBLE : View.GONE);
        onlineTab.setAlpha(passwords ? 0.5f : 1f);
        passwordTab.setAlpha(passwords ? 1f : 0.5f);
        if (passwords) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);  // no screenshots of passwords
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    private void showOnline() {
        if (server().isEmpty()) { showPasswords(""); return; }
        select(false);
        if (online.getUrl() == null || !online.getUrl().startsWith(server())) online.loadUrl(server() + "/");
    }

    private void showPasswords(String section) {
        select(true);
        if (!section.isEmpty()) offline.evaluateJavascript("window.showSection && showSection('" + section + "')", null);
    }

    /** What the server's pages already call: saving a file and printing. */
    private class PageBridge {
        @JavascriptInterface
        public void saveFile(String name, String base64) {
            runOnUiThread(() -> {
                saving = Base64.decode(base64, Base64.DEFAULT);
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream")
                        .putExtra(Intent.EXTRA_TITLE, name);
                startActivityForResult(i, SAVE);
            });
        }

        @JavascriptInterface
        public void printHtml(String html) {
            runOnUiThread(() -> {
                printer = new WebView(MainActivity.this);
                printer.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView v, String url) { print(v, PrintAttributes.MediaSize.ISO_A4); }
                });
                printer.loadDataWithBaseURL(server() + "/", html, "text/html", "utf-8", null);
            });
        }

        @JavascriptInterface
        public void printLandscape() {
            runOnUiThread(() -> print(online, PrintAttributes.MediaSize.ISO_A4.asLandscape()));
        }
    }

    private void print(WebView v, PrintAttributes.MediaSize size) {
        ((PrintManager) getSystemService(PRINT_SERVICE)).print("GNM Fund", v.createPrintDocumentAdapter("GNM Fund"),
                new PrintAttributes.Builder().setMediaSize(size).build());
    }

    private class VaultBridge {
        @JavascriptInterface
        public void run(int id, String action, String json) {
            worker.execute(() -> {
                String result = "";
                boolean ok = true;
                try {
                    JSONObject a = new JSONObject(json);
                    switch (action) {
                        case "status":
                            result = new JSONObject().put("exists", vault.exists()).put("open", vault.isOpen()).toString();
                            break;
                        case "setup": {
                            String url = a.getString("url").trim().replaceAll("/+$", "");
                            if (!url.contains("://")) url = "https://" + url;
                            Uri u = Uri.parse(url);
                            if (!"https".equals(u.getScheme()) || u.getHost() == null) throw new Exception("Use your https:// Render address.");
                            url = "https://" + u.getAuthority();
                            vault.setup(url, a.getString("password"));
                            prefs.edit().putString("url", url).apply();
                            break;
                        }
                        case "unlock": vault.unlock(a.getString("password")); break;
                        case "view": result = vault.view(); break;
                        case "save": vault.save(a.getString("kind"), a.getJSONObject("item")); break;
                        case "delete": vault.delete(a.getString("kind"), a.getString("id")); break;
                        case "sync": vault.sync(a.optString("password")); break;
                        case "lock": vault.lock(); break;
                        case "erase":
                            vault.erase();
                            prefs.edit().clear().apply();
                            break;
                        case "copy":
                            ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE))
                                    .setPrimaryClip(ClipData.newPlainText("password", a.getString("text")));
                            break;
                        default: throw new Exception("Unknown action.");
                    }
                } catch (Exception e) {
                    ok = false;
                    result = String.valueOf(e.getMessage());
                }
                String js = "done(" + id + "," + ok + "," + JSONObject.quote(result) + ")";
                runOnUiThread(() -> offline.evaluateJavascript(js, null));
            });
        }
    }

    @Override
    protected void onActivityResult(int request, int code, Intent data) {
        Uri uri = code == RESULT_OK && data != null ? data.getData() : null;
        if (request == PICK && picking != null) {
            picking.onReceiveValue(uri == null ? null : new Uri[]{uri});
            picking = null;
        } else if (request == SAVE) {
            if (uri != null && saving != null) {
                try (OutputStream o = getContentResolver().openOutputStream(uri)) {
                    o.write(saving);
                    Toast.makeText(this, "Saved.", Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(this, "Could not save the file.", Toast.LENGTH_LONG).show();
                }
            }
            saving = null;
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        leftAt = SystemClock.elapsedRealtime();
    }

    @Override
    protected void onStart() {
        super.onStart();
        // away for over a minute: ask for the password again (long enough to paste a copied one)
        if (leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > 60_000) {
            worker.execute(() -> {
                vault.lock();
                runOnUiThread(() -> offline.reload());
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (offline.getVisibility() == View.VISIBLE && !server().isEmpty()) showOnline();
        else if (online.getUrl() != null && !online.getUrl().equals(server() + "/") && online.canGoBack()) online.loadUrl(server() + "/");
        else super.onBackPressed();
    }
}
