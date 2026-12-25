# Daymark security audit report

Scope: the delivered Daymark static PWA source files in this folder. This is a source review and hardening pass, not a penetration test of a deployed Firebase project.

## Findings

| Severity | Finding | Status / action |
|---|---|---|
| High | The original README instructed permissive owner-only Firestore rules that allowed arbitrary fields and unrestricted writes under a user's own path. | Fixed with strict `firestore.rules`: UID ownership, field allowlist, type/length/category checks, immutable task fields, and default deny. Deploy the rules. |
| High (deployment-dependent) | No Firebase Hosting security headers or CSP were configured. | Added headers in `firebase.json`; deploy and validate CSP against the actual hosted app. |
| Medium | App queried every task for the user and filtered to today in the browser. This unnecessarily exposed the user's own historical task records to the client and increased reads. | Fixed query to request only documents for the current local day. |
| Medium | Raw Firebase error messages could be shown to users, exposing implementation details. | Replaced with generic user-facing messages. |
| Medium | Client accepted task text/category without explicit application-side validation. Rendering used `textContent` (good), but validation was incomplete. | Added trim/control-character/length/category checks. Firestore rules independently validate writes. |
| Low | Password minimum was only six characters. | Raised UI minimum to ten; configure and enforce Firebase Auth password policy in Console too. |
| Low | No repository ignore policy for environment files. | Added `.gitignore` and a safe `.env.example` with warnings. |
| Info | Firebase browser API key appears in client code. | Expected for Firebase web apps; it is not an authentication secret. Restrict it by referrer/API. No actual key was present in this copy. |
| Info | No admin routes or roles exist. | No role system added: this app has no admin functionality. Any future roles must be server-assigned custom claims, never client-editable profile fields. |
| Info | No custom API server exists. | No API endpoints to harden. Client-side delay is not real rate limiting; use Firebase protections/App Check and server-side quotas if custom APIs are added. |

## Scope limitations / not verified

- No `.git` directory or commit history was present; historical secret scanning was impossible.
- No `.env` file, real environment values, Firebase project, deployed hosting site, or Firebase Console access was present.
- No `package.json`, lockfile, or `node_modules` existed; dependency audit/update/removal could not be performed. Firebase SDK modules are CDN-pinned to version 10.14.1.
- No server-side debug mode or API exists in this static frontend.
- Firebase API key restrictions, Auth settings, App Check enforcement, IAM, and deployed headers require owner access to Firebase/Google Cloud and have not been activated by this source patch.

## Required owner actions

Follow the secure setup and launch checklist in `README.md`. In particular, deploy the rules and Hosting headers, restrict the browser API key, configure Firebase Auth and App Check, and scan the actual Git repository/history. Rotate any credential ever committed to Git.
