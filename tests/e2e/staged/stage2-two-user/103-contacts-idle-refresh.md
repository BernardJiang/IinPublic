# Contacts refreshes when something changes

UI-6. Alice leaves Contacts open while Bob likes her Talk. His match count updates without
leaving the tab. The test then counts list computations over a real minute while TechSupport's
message poll continues. It also checks that a new message updates Bob's displayed interaction time
and that a presence update puts him back in the list when the Online now filter is active.

A second test: Alice has Contacts open and does not know Bob. He sends his Talk; he shows in her list without a tap.

Run with `npm run test:e2e -- 103-contacts-idle-refresh.spec.ts --project=chromium`.
