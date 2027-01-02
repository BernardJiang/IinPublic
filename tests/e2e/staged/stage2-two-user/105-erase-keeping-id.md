# 105 — Erase my data, keep my ID (two browsers)

covers: SPEC-31.10, SPEC-19.14

Alice and Bob match on a Talk and chat, and each has a Talk of the other. Alice erases her data in Settings
and keeps her ID. Her app starts empty: no Talks, no chat, no contact, but the same ID, key, name and
settings. Nobody told Bob. His next message reaches her in a new chat under his name, her answer reaches
him in the chat he still has, and new Talks arrive on both sides, once. Nothing of before comes back, also
not once the two have a direct link, on which each app sends the other what it seems to lack (BUG-45), and
not after a reload.

In the second test Alice blocks Bob before she erases. Afterwards he is still blocked: his Talk does not
arrive, and he is still in Contacts under his name, so she can unblock him. Then his next Talk arrives.

Covers J-ERASE-02. The steps are `tests/e2e/journeys/erase-keeping-id-journey.ts`, shared with
`phone-path/47`.
