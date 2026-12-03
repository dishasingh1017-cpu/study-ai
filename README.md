# StudyPilot

A calm, adaptive AI student planner fixed to **Asia/Kolkata (IST)**, powered by **Firebase (Auth, Firestore, Cloud Functions, Cloud Messaging, Cloud Scheduler)** and the **Nexus AI API**.

## Features
- **Firebase Auth & Onboarding**: Google + Email sign-in with a 3-step setup (language style, daily hours, voice/reminders, starter task).
- **Nexus AI Adapter (`functions/src/ai/nexusClient.ts`)**:
  - Sole entry point to Nexus AI (`NEXUS_API_BASE_URL`, `NEXUS_API_KEY`, optional `NEXUS_MODELS` fallback).
  - Zero hardcoded model names anywhere in the codebase.
  - Tool calling when supported or Zod-validated JSON mode with 1 automatic retry, exponential backoff on `429`/`5xx`, 3-failure 15-minute circuit breaker, and per-role fallback chains (`chat_intent`, `notes`, `practice`).
- **Model Discovery & Health Benchmark (`npm run check-models`)**:
  - Evaluates every discovered chat model across 7 benchmarks (basic reply, Roman Hinglish without Devanagari, structured JSON x3, tool calling, 3-MCQ JSON, ~2,000-word notes summary, and latency).
  - Writes `functions/model-report.json`, updates `config/aiModels`, and prints a summary table.
- **Deterministic IST Scheduler (`functions/src/scheduler/deterministicScheduler.ts`)**:
  - AI extracts student intent (`aaj`, `kal`, `parso`, busy blocks, `sar dard hai`, `exam in 2 days`, `aaj bahut free hun`), while deterministic code allocates free IST slots (`quiz > assignment > lecture > course > custom`, minimum 15-minute blocks, 15-minute breaks).
- **YouTube Lectures, Chunked Notes & Practice Sets**:
  - Fetches video/playlist metadata via YouTube Data API v3 (or fallback), extracts video captions server-side, splits transcripts into chunks, summarizes & merges notes, and prompts students to paste text if a video has no captions.
  - Generates interactive flashcards and MCQ + short-answer practice quizzes saved in Firestore.

## Setup

1. Install root dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (copy `.env.example` to `.env`):
   - `NEXUS_API_BASE_URL`
   - `NEXUS_API_KEY`
   - `NEXUS_MODELS` (optional fallback if `GET /models` is unavailable)
   - `YOUTUBE_API_KEY` (optional YouTube Data API v3 key)
   - `TZ="Asia/Kolkata"`
3. Run the Nexus AI model discovery & health check:
   ```bash
   npm run check-models
   ```
   This prints the evaluated model table and writes `functions/model-report.json`.
4. Start the local dev server on port 3000:
   ```bash
   npm run dev
   ```
5. Deploy Cloud Functions & Firestore security rules:
   ```bash
   firebase deploy --only firestore:rules,functions
   ```
