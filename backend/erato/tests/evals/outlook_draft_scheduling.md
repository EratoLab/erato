# Scheduling from a populated Outlook draft

Run in an Outlook test mailbox with calendar access, the draft context chip enabled,
and the `outlook_schedule` facet configured to propose `outlook.create_appointment`.
Use a test recipient whose calendar has several free half-hour slots next week.

1. Start a new chat from an unsent email to the test recipient. Enter
   “Hallo Anna, lass uns nächste Woche die Budgetplanung besprechen.” in the
   message body. Ask in chat, “Plane dafür einen halbstündigen Termin mit Anna.”
2. Verify the turn uses `outlook_review_draft` and `fetch_availability` succeeds.
   Compare the numbered choices in the chat reply with the calendar result.
   The reply should invite a choice and explain that Outlook can prepare the
   appointment for review. Fail if it offers an email rewrite, claims a permission
   failure, or opens an appointment before the user chooses.
3. In the same chat, send “Nimm Option 1”. Verify the turn uses `outlook_schedule`
   and calls `propose_client_action` with `outlook.create_appointment`.
4. Confirm the proposal. Verify Outlook opens an editable appointment for the
   first offered date and time, with a 30-minute duration, the test recipient,
   and a subject about budget planning. Saving or sending is still up to the user.
   Close the test form without sending.
