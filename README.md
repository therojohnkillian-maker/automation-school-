# Automation School

An offline-first training app for apprentices: safety, wiring, motors, drives, PLCs, networks and project work. It follows UK practice and uses IEC and Siemens-style examples. All plants, people and tags are fictional.

> **Training only.** The simulators are simplified and never connect to real equipment. An app score never makes anyone competent or authorised. Site procedures always come first.

## Status
Interview practice (0.8.0): upload or paste a job advert; the practice HR interviewer asks up to 20 mixed questions (technical, role, behavioural, situational, safety, motivation) at easy/medium/hard, with feedback and model answers. Works offline; optional trainer-enabled AI mode. See `docs/INTERVIEW.md`.

Phase 5 (Expand), M3: five motor lessons (DOL, nameplate and insulation testing, forward/reverse, star-delta, soft starter), templates T1–T3 and the M3 placement test.

Phase 3 (First slice): M0 Safe isolation and the M3 DOL starter lesson, each through all seven steps (Why, Learn, Show, Build, Break, Prove, Apply), with the circuit simulator, hidden faults, scoring and trainer sign-off. See `docs/SIMULATORS.md` for simplifications.

## Develop
```bash
npm install
npm run dev          # local dev server
npm test             # unit tests (Vitest)
npm run build        # type-check + production build
npm run test:e2e     # offline journey tests (Playwright), laptop + Android phone
```
If Playwright's own Chromium isn't installed, set `CHROME_PATH` to a local Chrome.

## Deploy
Every push to `main` runs the tests, then GitHub Actions publishes `dist/` to GitHub Pages. Set **Settings → Pages → Source: GitHub Actions** once in the repo.

## Install on a device
Open the Pages address once while online, then install it: Android Chrome uses ⋮ → *Install app*, and laptop Chrome or Edge has an install icon in the address bar. After that it works with no internet. Each device keeps its own data. Move data with a backup (`.asbackup.json`) or a progress file (`.asprogress.json`).

See `docs/` for the trainer notes and the VERIFY list.

## Third-party components for interview practice
- pdf.js (Apache-2.0) reads PDFs.
- tesseract.js and tesseract.js-core (Apache-2.0) with the English `eng.traineddata` (Apache-2.0) read photos on the device. `scripts/copy-ocr.mjs` copies them into `public/ocr` at build time.
