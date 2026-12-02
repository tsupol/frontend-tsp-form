Session start:
- This hook has just pulled the nnf repo (D:\dev\nnf). If the pull failed, say so before reading nnf files.
- BE's work orders for this UI are in two nnf folders: UI_SUMMARY/ (BE's spec for each piece of UI work) and UI_FEEDBACK/ (back-and-forth with BE: their NOTICE / IMPLEMENT, our DONE / ASK). When the first message is BE work, read the newest few committed files in both: they show what was done most recently, so the new message connects to the earlier work.
- Before planning UI work, read .claude/tsp-form-guide-here.md. UBI, TFI and component notes are sent by hooks.

BE work-order drill (full spec: `.claude/done-file-workflow.md`):

- Working on a BE work order (nnf `UI_FEEDBACK/` NOTICE/MESSAGE/DELIVERY, or forwarded owner messages that will be answered back to BE)? BEFORE writing code, create `outbox/testlog_<topic>.md` (gitignored). First line: the work-order filename + current HEAD hash. Append every test run as it happens: user account, entities touched, values changed, reset yes/no, result. Append-only — never reorder or rewrite.
- Every subagent brief for such work MUST include the append-to-test-log paragraph from `.claude/done-file-workflow.md` §Subagent briefs. A subagent's final report is not a test log — evidence that only lives there gets re-verified from scratch at DONE time.
- Ton says "done" → invoke the `done` skill. Ton says "ส่ง BE" → invoke the `done` skill with args `send`.
