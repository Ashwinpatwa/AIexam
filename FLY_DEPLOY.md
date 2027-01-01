# Deploying MarkLedger to Fly.io

## 1. Install and sign in
Install the Fly CLI if needed, then sign in:
```bash
fly auth login
```

## 2. Create the Fly app (pick a unique name)
Update `app = "markledger"` in `fly.toml` to a globally unique name (or let `fly launch` overwrite it):
```bash
fly launch --no-deploy --copy-config
```

## 3. Set required secrets
Set your server-side Gemini API key as a Fly secret (never commit it to git):
```bash
fly secrets set GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
```

Optionally set your deployed URL:
```bash
fly secrets set APP_URL="https://<your-app-name>.fly.dev"
```

## 4. Deploy
```bash
fly deploy
```

Verify health once running:
```bash
curl https://<your-app-name>.fly.dev/api/health
```

## 5. Post-deploy Firebase checklist (important)
1. **Google Sign-In Authorized Domains**: Open the Firebase Console for project `gen-lang-client-0383457823` → **Authentication → Settings → Authorized domains**, and add `<your-app-name>.fly.dev` (plus any custom domain). Without this, Google login will fail with `auth/unauthorized-domain`.
2. **Firebase Storage CORS** (if loading scanned PDFs cross-origin in browser): Configure CORS on bucket `gen-lang-client-0383457823.firebasestorage.app` to allow `GET` requests from `https://<your-app-name>.fly.dev`.
3. **Firestore & Storage Rules**: Keep `firestore.rules` and `storage.rules` deployed in Firebase (no changes needed when moving the web host).
