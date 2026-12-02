# Phone path 22 — buy/sell deal across two phones (J-DEAL-01)
covers: SPEC-30.2, SPEC-30.3

Adam on phone A buys an iPhone for $500–600 and sells a notebook for $300–400; Eve on phone B
sells the iPhone for $550–650 and buys the notebook for $350–450. The ranges overlap but are not
equal. Both turn the chatbot on; only Adam broadcasts. Each phone's node core answers the built-in
price questions and decides the match, and both phones end with exactly one conversation, with
each other. Journey body: `journeys/deal-journey.ts`, whose Talk-building steps
`stage2/87-price-overlap-buy-sell-match` also uses.
