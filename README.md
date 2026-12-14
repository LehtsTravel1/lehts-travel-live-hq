# lehts-travel-live-hq
Automation for LEX, the single marketing manager of Leht's Travel. Thel approves every public post and reply; nothing here publishes on its own.

## What's here
| Part | What it does | Status |
|---|---|---|
| `poster/make_poster.py` | Builds the approved poster layout (photo on top, panel colour from the photo, small logo lower right, GCash/Mastercard/Visa/JCB logos). | Ready |
| `scripts/fact-check.mjs` | Checks every `Waiting for Thel` / `Approved by Thel` row in the Posting Queue against the Manager Brief (price, dates, hold, email, slot claims). Read-only. | Ready, needs `GOOGLE_SA_JSON` secret |
| Publer publisher | Publishes only `Approved by Thel` rows via Publer; Metricool fallback for FB/TikTok. | Next, needs Publer API key |
| Tour rotation + weekly stats | Picks tours, pulls Publer/Metricool numbers. | Later |

## Poster
```
python3 poster/make_poster.py photo.jpg out.jpg "BATAD" "IFUGAO · RICE TERRACES" "MAY 8–9, 2027" "2D1N small-group joiner tour" "₱4,999"
```

## Secrets (GitHub → Settings → Secrets → Actions)
- `GOOGLE_SA_JSON`: Google service-account key; share the "Leht's Bot HQ Data" sheet with the service account's email (Viewer is enough for the fact check).
- `PUBLER_API_KEY`, `PUBLER_WORKSPACE_ID`: for the publisher (not built yet).
