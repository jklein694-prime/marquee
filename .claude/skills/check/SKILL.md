---
name: check
description: Run the repo's full verification in CI order and stop at the first failure. Pass "e2e" to also run Playwright, "jetson" to also run the Jetson checks, or "fast" for typecheck, lint and unit tests only.
disable-model-invocation: true
argument-hint: "[fast | e2e | jetson]"
---

Run these from the repo root, in order. Stop at the first failure, show the relevant
error output, and do not continue to later steps.

1. If `node_modules` is missing, run `npm install` first.
2. `npm run typecheck`
3. `npm run lint`
4. `npm test`

If the argument is `fast`, stop here and report.

5. `npm run build`
6. `npm run budget` (bundle size budget, needs the build from step 5)

If the argument includes `e2e`:

7. `npm run test:e2e` (runs against the production build from step 5, port 3999, three
   viewports, takes several minutes). If the browser is missing, look for a
   pre-installed Chromium before trying to download one.

If the argument includes `jetson`:

8. `bash jetson/ci/shellcheck.sh`
9. `bash jetson/ci/payload-smoke.sh`
10. `bash jetson/ci/py36-compat-check.sh` (the dynamic half needs docker; say so if skipped)
11. `python3 -m pytest jetson/tests -q --ignore=jetson/tests/test_image_build.py`

Finish with a table of step, result, and duration. On failure, name the first failing
step and the most likely cause. Do not fix anything unless asked.
