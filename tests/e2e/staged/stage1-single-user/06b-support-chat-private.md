# Test: The Chat with TechSupport Is Hers

covers: SPEC-19.7

**File:** 06b-support-chat-private.spec.ts (journey J-SUPPORT-01, shared with `phone-path/48`)

1. Alice asks TechSupport something. She sees her question and the instant "a human will get back to you".
2. Two letters wait in TechSupport's mailbox. Their IDs say neither who asked nor what, and nothing that the
   hub hands out (its graph, the old route of this chat, the mailbox) contains her question or the reply.
3. A stranger who knows her ID and her public key writes to her as TechSupport. Her app takes the letter out
   of the mailbox and throws it away: the signature is not TechSupport's.
4. After a restart her question is still there. After "Erase my data, keep my ID" it is gone and does not
   come back.

TechSupport's own side (the answer arrives, helpers) needs the real key: specs 07 and 09, and stage2 00l–00n.
