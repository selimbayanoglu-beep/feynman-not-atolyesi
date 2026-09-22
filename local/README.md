# Local card generation

The site uses local `qwen2.5:7b` for text cards and `qwen3.5:4b` for images at `http://127.0.0.1:11435/api`.
A separate per-user Ollama service keeps the existing Ollama application's settings intact.
The service is bound to loopback, allows the exact deployed Site origin, and disables cloud features.
The free local qwen3.5:4b model was installed from the official Ollama registry. No paid API is configured.

Installed on this Mac as `~/Library/LaunchAgents/tr.notatolyesi.ollama.plist`.
The service starts when the user logs in; generated model memory is released after five idle minutes.
Logs: `/tmp/not-atolyesi-ollama.log`.
To stop/uninstall the helper, run `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/tr.notatolyesi.ollama.plist` and remove that plist. The original Ollama app and models are unaffected.

Image-only notes are first read by the local vision model, then converted into standalone cards. Unreadable images produce an actionable error. Source validation uses the extracted text for image-only notes.
Validation rejects source-dependent questions, cloze cards, duplicates, references to nonexistent source sentences, and answers that cannot be matched to cited text. It does not guarantee semantic correctness of every model response.

## Exams

`exams.js` uses the installed free local `qwen2.5:7b` model with separate generation and answer-checking passes and neutral repetition penalties. Card answers are checked against exact source excerpts; a second pass reviews relevance and grammar. It adds local multiple-choice exams from an explicit PDF page range or selected text notes. Unit names are labels; the selected source range determines the content. Generated batches and answers are stored separately under `exams-v1` in the existing browser database. Closing the dialog does not interrupt generation; pausing or a connection failure preserves completed batches. Reloading during preparation requires resuming from the exam history.

Each question has five shuffled choices and one answer index, an explanation and source references. Structural validation checks batch size, distinct options, answer index, source references, duplicate stems and source-dependent wording. Difficulty is a requested model target, not a calibrated psychometric score. Local models may still produce factual or distractor errors; the result view exposes source passages for review.
