# Local card generation

The site uses only `qwen3.5:4b` at `http://127.0.0.1:11435/api`.
A separate per-user Ollama service keeps the existing Ollama application's settings intact.
The service is bound to loopback, allows the exact deployed Site origin, and disables cloud features.
The free local qwen3.5:4b model was installed from the official Ollama registry. No paid API is configured.

Installed on this Mac as `~/Library/LaunchAgents/tr.notatolyesi.ollama.plist`.
The service starts when the user logs in; generated model memory is released after five idle minutes.
Logs: `/tmp/not-atolyesi-ollama.log`.
To stop/uninstall the helper, run `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/tr.notatolyesi.ollama.plist` and remove that plist. The original Ollama app and models are unaffected.

Image-only notes are first read by the same local vision model, then converted into standalone cards. Unreadable images produce an actionable error. Source validation uses the extracted text for image-only notes.
Validation rejects source-dependent questions, cloze cards, duplicates, and references to nonexistent source sentences. It does not guarantee semantic correctness of every model response.
