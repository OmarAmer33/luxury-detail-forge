# src/components/owner

- Owner-facing copy may say "CRM" (he knows it by that name) for the system, never "diary"; "jobs in the diary" for his schedule stays. Never the CRM's brand, the build platform or AI tooling.
- Any action that can text a customer shows the exact text first (TextNote) and says on the button whether a message goes.
- First-run screen (WelcomeView): every sentence must be true the day he reads it. Lines come from welcomeLines(SendingState), fed by ownerSendingState, which reads the same switches the send paths read; render only the state he has, never wording for another setting. When quote sending gets a reachable path, the quote line must follow its switch too. tests/browser/welcome-fit.py keeps Show me on screen at 390x844.
