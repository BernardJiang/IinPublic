# A message written without a network

covers: SPEC-19.4, SPEC-5.2

Alice's phone loses its network right after Bob closes his app. She writes to him.

1. Her chat shows the message as "Queued for delivery", and the hub has nothing.
2. Her network comes back: the message is at the hub within a minute, without her doing anything.
3. Bob opens his app and has the message in his chat with Alice, once.

Before 1.0.468 the phone's node answered "stored" before the hub had the message, so it never went out (BUG-14).
