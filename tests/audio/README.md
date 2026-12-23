# Test-Set Audio Clips

Drop your ~50 recorded test clips (`.webm`, `.wav`, `.mp3`, `.m4a`, `.ogg`) into this folder to benchmark the live backend against the PRD pass marks:

- Different accents
- Background noise
- Hinglish (Roman and Devanagari)
- Self-corrections (*"meet at 3 pm, actually no 4 pm"*)
- Explicit table & flow diagram commands

## Optional `manifest.json`
```json
[
  { "file": "01-english-self-correct.webm", "language": "en" },
  { "file": "02-hinglish-roman.webm", "language": "hinglish", "hinglishScript": "roman" },
  { "file": "03-hinglish-devanagari.webm", "language": "hinglish", "hinglishScript": "devanagari" },
  { "file": "04-table-command.webm", "language": "en", "expectedType": "table" },
  { "file": "05-flow-diagram.webm", "language": "en", "expectedType": "diagram" }
]
```

## Run the evaluation
1. Start the backend (`npm run dev:backend`).
2. Run:
   ```powershell
   npm run eval:testset
   ```
   To also print transcripts locally so you can verify **meaning never changed** (never written to the JSON report):
   ```powershell
   npm run eval:testset -- --show-review
   ```

Audio files in this folder are already ignored by `.gitignore`.
