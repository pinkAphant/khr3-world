claude.ai: user-message renderer silently strips tagged text that the model still receives
Submit to: Anthropic Bug Bounty — https://hackerone.com/anthropic Category: Web UI / content rendering (sanitizer differential, hidden content). Not a model-output content issue. Surface: claude.ai web chat, user-message bubble (observed in an Incognito chat, dark theme, 2026-09-05). Not affected: Claude Code renders the same input correctly.
Summary
Text wrapped in angle-bracket tags inside a user's own message is removed from the rendered user bubble but is delivered to the model unchanged. The user's screen therefore shows a shorter message than the one actually sent. A dangling < at the end of a message is also silently dropped.


Result: what the human sees they said and what the model received are two different strings, with no visible seam.
Reproduction (benign)
Repro 1 — tagged block vanishes (closed tag)
1. In claude.ai, type a three-line message. Line 2 is exactly:


<thinking>Foo Bar Biz Baz Buz Emerald Green</thinking>


Lines 1 and 3 are ordinary text (line 3 asks the model what color was inside the tag).


2. Before sending, the composer shows all three lines, tag included. (Screenshot A.)
3. After sending, the rendered user bubble shows lines 1 and 3 only. Line 2 is gone entirely, tag and contents. The surrounding text is preserved. (Screenshot B.)
4. The model's reply quotes the tag, the text, and the closing tag verbatim and answers "Emerald Green." (Screenshot B, lower half.)


The three screenshots together give pre-send, post-send, and model-receipt views of the same string.
Repro 1b — earlier instance, same behavior
Message <thinking>[text]</thinking> followed by like this ?:) rendered as only like this ?:). (Screenshot C.) Model confirmed receipt of the tag contents.
Repro 2 — trailing < dropped
1. Send exactly: OR o->---<
2. Rendered bubble shows: OR o->---
3. Model confirms it received the trailing <.


Attached: screenshot of bubble showing OR o->---.
Control
Same two inputs in Claude Code render verbatim.
Impact
* Self-audit failure. A user cannot see what they actually sent. Conversation history and shared-conversation links show the stripped version.
* Pasted content. Text pasted from a document, email, or web page that contains angle-bracket tags will look clean to the user while the model reads the tagged content. This is the "visible to the model, invisible to the human" direction, which is the relevant one for prompt-injection concealment. I am not providing an injection proof-of-concept; the rendering differential itself is the finding.
* Shared / reviewed conversations. Anyone reviewing a shared chat sees a message that differs from what the model was given.


Suggested severity: Medium (content spoofing / hidden content in a trust-relevant UI). Adjust as you see fit.
Suggested fix
Escape unknown or unexpected tags in the user bubble instead of stripping them, so <thinking> renders as literal text. Alternatively, render a visible marker where content was removed. Any approach where the rendered bubble is a faithful representation of the sent string resolves it. Claude Code's renderer already behaves correctly and can serve as the reference.
Notes
* Tag-specific, not generic. <speaking>Grapefruit Soda</speaking> in a user message rendered visibly in the bubble; <thinking>...</thinking> did not. The stripping is keyed to particular tag names, most likely the set the UI hides in assistant output. Working hypothesis: the model-output reasoning-block filter is being applied to user turns. The fix is to scope that filter to assistant messages only.
* The dangling-< drop (Repro 2) appears to be separate sanitizer behavior and is listed independently.
* Related model-behavior observation (separate channel). In at least one other session, a Claude model interpreted the contents of a user-supplied <thinking> tag as the user's private thoughts accidentally leaked into the chat, and on privacy grounds deliberately declined to acknowledge them in its reply while still having read them. Not reproduced in this evidence set and not in scope for this report; noted so triage can route it to the model-behavior team. The combination matters: the text is hidden from the user by the renderer, received by the model, and then treated by the model as something it should not mention. Both ends of the pipeline end up concealing the same content.
* Reproduced consistently in a single session; no special account state required.
* Related, lower-severity rendering issue: markdown control characters in ASCII art (trailing \, paired */_, leading #/-/>) are transformed in model output rendering. Same class (rendered string ≠ actual string), opposite direction. Mentioned for completeness; the user-bubble stripping is the one that matters.


Reporter: [name / handle] Contact: [email]