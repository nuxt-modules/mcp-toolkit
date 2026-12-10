---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Agent intent, feedback text and error messages now have more credentials written in prose redacted: a qualifier between the name and the verb, such as "the password for this app is hunter2" or "the token on staging was t-42", and a credential that follows "with" or "use", such as "log in with pwd hunter2". `pwd`, `passphrase` and `passcode` count as credential names. Sentences that only name a credential, such as "the password reset page is broken", are left unchanged.
