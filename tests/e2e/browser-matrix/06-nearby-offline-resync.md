# A disconnected browser catches up on Nearby Talks

covers: SPEC-6.1, SPEC-23.7

J-NEARBY-05. Three Chromium processes exchange Talks nearby. Bob's browser process shuts down,
closing every connection, including WebRTC. Adam sends Bob a new Talk while Adam and Eve keep
answering each other. Adam must still owe Bob delivery before Bob reopens with the same browser
storage and identity. Bob finds and answers the Talk, and the sender clears the outstanding
delivery.

Run with `npm run test:e2e:mixed-browsers -- --grep "J-NEARBY-05: a Talk sent to a disconnected browser"`.
