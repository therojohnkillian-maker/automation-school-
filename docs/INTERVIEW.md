# Interview practice

A learner gives the app a job advert (photo, PDF or pasted text). The practice HR interviewer, **Naledi** (fictional), reads it and runs a practice interview of 5 to 20 questions at easy, medium or hard difficulty, then gives a report with feedback and model answers.

## How the offline interviewer works
- **Reading the advert** happens on the device. PDFs: pdf.js reads the text layer; scanned PDFs (up to 4 pages) and photos go through on-device text recognition (tesseract.js, English). The photo reader (about 7 MB) is cached the first time it is used, or from Interview → "Get photo reading ready for offline".
- **Analysis** (`src/engines/interview/analyse.ts`): keyword matching against 15 skill areas (`content/interview/bank.json`), job title, company, years of experience, level (entry / technician / senior, which suggests the difficulty), working conditions (shifts, standby, licence, travel, teamwork…) and requirement lines. The learner can correct the title and company and untick skills.
- **Questions** (`generate.ts`): always opens with "Tell me about yourself" and closes with "Do you have any questions for us?". The middle is mixed so it is never purely technical: about 40% technical (weighted to the skills in the advert and the chosen difficulty), 15% questions built from the advert itself (skills, working conditions, why this role), 20% behavioural (STAR), 10% situational, 10% safety (at least one) and 5% motivation. Easy never asks hard technical questions and hard never asks easy ones.
- **Interview**: one question at a time, typed or spoken (speech uses the phone's speech service, which usually needs internet). A very short or weak answer gets one follow-up question. Feedback after each answer is optional; by default it comes at the end, as in a real interview.
- **Feedback** (`score.ts`) is a rule-based check: the key points an interviewer listens for (with synonyms), STAR structure and "I" rather than "we" for examples, safety in practical answers, and length. It is labelled as a practice guide, not a judgement.

## Optional AI mode
- Off by default. A trainer turns it on per device in Settings and enters an Anthropic API key and model (Claude Haiku 5.5 or Sonnet 5.5).
- The learner still chooses it per interview. Claude reads the advert (the original photo or PDF when under about 4.5 MB, plus the extracted text), writes the questions, and assesses each answer with an optional follow-up.
- Replies are validated; on any error (no internet, bad key, no credit, bad format) the offline interviewer takes over.

## Privacy
- Adverts, answers and reports are stored only on the device, in the `interviews` table. They are in the device backup but are **never** included in a progress file sent to a trainer.
- The API key and AI settings stay on the device: never in backups or progress files, and kept when a backup is restored. Anyone using the device can use the key, so use a key with a spending limit.
- AI mode sends the advert and answers to Anthropic over the internet. The screen says so before the learner chooses it.

## Limits
- Analysis is keyword-based: it finds what the advert names, not what it implies. Photos of poor quality may misread; the learner can correct the text before continuing.
- The question bank (78 reviewed questions) is aimed at electrical, instrumentation, automation and maintenance roles. Behavioural, situational, safety and motivation questions suit most technical jobs.
