# REAL ENGLISH v1.5

Listening practice PWA. No lesson data is bundled. Import personal JSON decks directly in the browser; lesson data and progress are stored locally. Never commit private lesson files to this public repository.

Speech defaults to installed English voices, preferring US English. Voice discovery waits for asynchronous browser initialization. Unavailable voices, blocked autoplay, and stalled playback show recovery instructions. The settings screen includes a test button and Windows voice-installation help.

Online browser voices require a separate, explicit opt-in. With this enabled, spoken English text may be sent to the browser's speech provider (for example Google or Microsoft). This consent is stored separately from imported decks and backups; imports cannot enable it. Lesson text is never sent to the public repository.

Publish with GitHub Pages: Deploy from a branch, main, / (root).

Run the deterministic speech and application regression checks with `node --test tests/speech.test.cjs`. The tests use synthetic text and simulated speech engines; actual installed voices and audible output depend on the user's operating system and browser.
