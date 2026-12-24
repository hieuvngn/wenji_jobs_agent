# Third-party notices

This tool (`job-agent/`) adapts core ideas, prompt structure and site plugin instructions from **AIHawk / Jobs_Applier_AI_Agent**:

- Upstream repository: https://github.com/hieuvngn/Jobs_Applier_AI_Agent (fork of https://github.com/feder-cr/Jobs_Applier_AI_Agent)
- Commit adapted: `7dddf39a54e95fb2e3d3c10fa41e230af9179b95` (2026-12-10, AIHawk 1.0.0)
- Copyright (c) 2026 feder-cr
- License: MIT

Adapted parts:

- The form-filling tool loop, `finish_form` contract, blocked/missing classification, loop watch (idle/repetition) and dry-run/proof concepts from `src/aihawk/apply.py` (rewritten in TypeScript for direct Playwright Firefox control).
- System/verification prompt rules from `src/aihawk/apply.py` (rewritten; CAPTCHA clicking, account creation and mailbox reading intentionally removed).
- ATS plugin Markdown instructions in `plugins/ats/*.md` adapted from `src/aihawk/plugins/*.md` (modified: tool names mapped to this tool's browser tools, CAPTCHA ticking/account creation/mailbox instructions removed).
- Encrypted local secret storage pattern inspired by `src/aihawk/secret.py` (reimplemented with Node AES-256-GCM).

Not copied or used: the Hugging Face job dataset/pipeline, DuckDB library, Python TUI, telemetry, proxy sponsorships, Gmail/Outlook mailbox automation.

## Self-hosted web fonts

The local web UI (`job-agent/web/fonts/`, subsetted `.woff2` files) bundles fonts fetched from Google Fonts so the interface works offline:

- **Instrument Sans** — Copyright 2022 The Instrument Sans Project Authors (https://github.com/Instrument/instrument-sans), SIL Open Font License 1.1.
- **Plus Jakarta Sans** — Copyright 2020 The Plus Jakarta Sans Project Authors (https://github.com/tokotype/PlusJakartaSans), SIL Open Font License 1.1.
- **Red Hat Mono** — Copyright 2021 Red Hat, Inc. (https://github.com/RedHatOfficial/RedHatFont), SIL Open Font License 1.1.
- **Material Symbols Outlined** (icon subset) — Copyright Google LLC (https://github.com/google/material-design-icons), Apache License 2.0.

## Shared resume/matching modules

`src/website/` vendors resume and matching modules shared with the Wenji jobs web app so this repository is self-contained. Resume schema, templates and HTML rendering are adapted from Reactive Resume (MIT, Copyright (c) 2026 Amruth Pillai); skill lexicon, matching and taxonomy modules are original project code. Original file headers are preserved.

## Desktop packaging

The packaged desktop application bundles the following components:

- **Electron** — Copyright (c) Electron contributors, Copyright (c) 2013-2020 GitHub Inc. License: MIT (https://github.com/electron/electron). Electron distributes Chromium and its own notices via `LICENSE.electron.txt` and `LICENSES.chromium.html` beside the executable.
- **electron-builder** — Copyright (c) 2015 Loopline Systems. License: MIT (https://github.com/electron-userland/electron-builder).
- **Playwright** — Copyright (c) Microsoft Corporation. License: Apache-2.0 (https://github.com/microsoft/playwright).
- **Playwright Firefox build** (`firefox-1572`) and **Playwright Chromium headless shell** (`chromium_headless_shell-1255`) — downloaded by `scripts/prepare-browsers.mjs` and bundled under `resources/browsers` in the app. Playwright ships its own license/notice files in the `playwright` package (Apache-2.0 `LICENSE`, `NOTICE`, `ThirdPartyNotices.txt`). The Playwright Firefox build has no standalone top-level license/NOTICE file; its license notices are bundled inside `omni.ja`. The Playwright Chromium headless shell build ships `LICENSE.headless_shell` beside the executable. Keep and redistribute those files when distributing the packaged app.

`THIRD_PARTY_NOTICES.md` (this file) is copied into the app's Electron resources directory (`resources/THIRD_PARTY_NOTICES.md`) by `electron-builder.yml` (`extraResources`), together with `web/` and `plugins/`.

## AIHawk MIT License

```
MIT License

Copyright (c) 2026 feder-cr

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
