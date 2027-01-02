# Traveler mark: real GPS or not

covers: SPEC-6.3, SPEC-31.7

Owner rule, 2026-12-28: a normal user has real GPS and stays at that location. Everyone else is a Traveler ✈.

Ann has GPS. Ben's tablet has none and only estimates where it is, in the same square as Ann.

1. Ann's Nearby list shows Ben with the ✈ mark; Ben's shows Ann without it. Ben's own row carries ✈, Ann's does not.
2. Only the mark differs: Ben's card still has the square his device is in. His Settings say the location is estimated without GPS.
3. Ann picks a point in London: Ben sees her marked. She goes back to her device location: the mark is gone.

`__test_location.gps = false` plays the device without GPS.
