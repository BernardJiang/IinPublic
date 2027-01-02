# 16 — A newcomer in a crowd (J-NEARBY-16, BUG-61)

covers: SPEC-6.1

Five people stand together: their public points are the same, as all are in one square of the map. Each sees the other
four. Then a sixth arrives. The newcomer greets only the three nearest people; the other two must hear of them from
those three. All five have the newcomer on their Nearby list within 15 seconds.

Until 1.0.542 news was passed on only to people farther from the newcomer than oneself. In one square nobody is, so two of
the five waited for the next repair swap, up to ten minutes later.
