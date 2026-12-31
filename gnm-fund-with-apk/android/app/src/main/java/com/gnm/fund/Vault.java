package com.gnm.fund;

import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.SecureRandom;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** The passwords kept on the phone, encrypted with a key made from the app password. */
final class Vault {
    private static final String[] KINDS = {"web", "misc", "bank", "mfapp"};
    private final File file;
    private byte[] salt;
    private SecretKey key;
    private String password;
    private JSONObject data;   // url, store, items, base, synced

    Vault(File dir) { file = new File(dir, "vault.bin"); }

    boolean exists() { return file.exists(); }
    boolean isOpen() { return data != null; }
    void lock() { data = null; key = null; password = null; }
    void erase() { lock(); file.delete(); }

    private static SecretKey derive(String pw, byte[] salt) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(pw.toCharArray(), salt, 310_000, 256);
        return new SecretKeySpec(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded(), "AES");
    }

    private static byte[] random(int n) { byte[] b = new byte[n]; new SecureRandom().nextBytes(b); return b; }

    private static JSONObject emptyItems() throws JSONException {
        JSONObject o = new JSONObject();
        for (String k : KINDS) o.put(k, new JSONArray());
        return o;
    }

    private void write() throws Exception {
        byte[] iv = random(12);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(salt);
        out.write(iv);
        out.write(c.doFinal(data.toString().getBytes(StandardCharsets.UTF_8)));
        File tmp = new File(file.getPath() + ".tmp");
        try (FileOutputStream f = new FileOutputStream(tmp)) {
            f.write(out.toByteArray());
            f.getFD().sync();
        }
        Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
    }

    void unlock(String pw) throws Exception {
        byte[] raw = Files.readAllBytes(file.toPath());
        byte[] s = Arrays.copyOfRange(raw, 0, 16);
        SecretKey k = derive(pw, s);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, Arrays.copyOfRange(raw, 16, 28)));
        byte[] plain;
        try {
            plain = c.doFinal(raw, 28, raw.length - 28);
        } catch (AEADBadTagException e) {
            Thread.sleep(1500);
            throw new Exception("Wrong password.");
        }
        data = new JSONObject(new String(plain, StandardCharsets.UTF_8));
        salt = s; key = k; password = pw;
    }

    /** First run: the server checks the password and sends what it already has. */
    void setup(String url, String pw) throws Exception {
        JSONObject fresh = new JSONObject().put("url", url).put("store", "").put("items", emptyItems()).put("base", emptyItems());
        JSONObject reply = post(url, pw, fresh);
        salt = random(16); key = derive(pw, salt); password = pw; data = fresh;
        apply(reply);
    }

    /** newPassword is only given after the password was changed on the server. */
    void sync(String newPassword) throws Exception {
        need();
        String pw = newPassword.isEmpty() ? password : newPassword;
        JSONObject reply = post(data.getString("url"), pw, data);
        if (!pw.equals(password)) { salt = random(16); key = derive(pw, salt); password = pw; }
        apply(reply);
    }

    private void apply(JSONObject reply) throws Exception {
        data.put("items", reply.getJSONObject("items"));
        data.put("base", new JSONObject(reply.getJSONObject("items").toString()));
        data.put("store", reply.getString("store"));
        data.put("synced", System.currentTimeMillis());
        data.put("dirty", false);
        write();
    }

    private static JSONObject post(String url, String pw, JSONObject d) throws Exception {
        JSONObject body = new JSONObject().put("password", pw).put("store", d.getString("store"))
                .put("items", d.getJSONObject("items")).put("base", d.getJSONObject("base"));
        HttpsURLConnection h = (HttpsURLConnection) new URL(url + "/api/phone/sync").openConnection();
        try {
            h.setConnectTimeout(90_000);   // a sleeping Render service is slow to wake
            h.setReadTimeout(90_000);
            h.setInstanceFollowRedirects(false);
            h.setRequestMethod("POST");
            h.setRequestProperty("Content-Type", "application/json");
            h.setDoOutput(true);
            try (OutputStream o = h.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = h.getResponseCode();
            InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (in != null) { byte[] b = new byte[8192]; for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n); }
            if (code == 200) return new JSONObject(buf.toString("UTF-8"));
            if (code == 403) throw new Exception("WRONG_SERVER_PASSWORD");
            if (code == 429) throw new Exception("Too many wrong tries. Wait 5 minutes.");
            throw new Exception("Server error " + code + ". Check the address and that the new code is deployed.");
        } catch (IOException e) {
            throw new Exception("Cannot reach the server. You are offline or the address is wrong.");
        } finally {
            h.disconnect();
        }
    }

    private void need() throws Exception { if (data == null) throw new Exception("LOCKED"); }

    String view() throws Exception {
        need();
        return new JSONObject().put("items", data.getJSONObject("items")).put("synced", data.optLong("synced"))
                .put("dirty", data.optBoolean("dirty")).toString();
    }

    void save(String kind, JSONObject item) throws Exception {
        need();
        JSONArray list = data.getJSONObject("items").getJSONArray(kind);
        if (item.optString("id").isEmpty()) item.put("id", UUID.randomUUID().toString().replace("-", ""));
        int at = list.length();
        for (int i = 0; i < list.length(); i++)
            if (list.getJSONObject(i).getString("id").equals(item.getString("id"))) at = i;
        list.put(at, item);
        data.put("dirty", true);
        write();
    }

    void delete(String kind, String id) throws Exception {
        need();
        JSONArray list = data.getJSONObject("items").getJSONArray(kind);
        for (int i = list.length() - 1; i >= 0; i--)
            if (list.getJSONObject(i).getString("id").equals(id)) list.remove(i);
        data.put("dirty", true);
        write();
    }
}
