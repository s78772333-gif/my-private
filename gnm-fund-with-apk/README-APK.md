# GNM Fund Android app

## 1. Update your GitHub repo (keep it PRIVATE)
Upload everything in this folder over your existing repo, including the `.github` and `android` folders.
If `.github` does not upload, use "Add file > Create new file", name it `.github/workflows/apk.yml` and paste the contents.
Render redeploys by itself.

## 2. Check Render
Your service needs the disk from render.yaml (paid plan), otherwise data is wiped on each restart.

## 3. Get the APK
GitHub > Actions > "Build Android APK" (Run workflow if it has not started). When it turns green, open the run and
download **GNM-Fund-apk** under Artifacts. Unzip it, copy app-debug.apk to the phone, open it and allow the install.

## 4. First run
Enter your Render address (https://....onrender.com) and your app password, then tap Connect. Internet is needed once.

## How it works
- "Online" tab: your Render pages, inside the app.
- "Passwords (offline)" tab: Banking and Website passwords, stored encrypted on the phone.
- Sync runs after unlock and after each change, and with the Sync button. Changes made on the web arrive on the next sync.
  Deleting on one side deletes on the other. If the same entry was changed on both, both copies are kept.
- `android/app/app.p12` is the app's signing key. Keep it, so updates install over the old app.
