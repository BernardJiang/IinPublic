# 57 — A test phone that stays out of Nearby
covers: SPEC-6.3, SPEC-9.2

Two phones at the same spot, on a hub of their own. One is started with `--ez stay_out_of_nearby true`.

Checked: the hub introduces the other phone and never this one, and neither has anybody on its Nearby list after
20 s of searching. A second check, without phones: only a hub outside this network turns the switch on by itself.

Why: the mobile-data tests (29, and 39 in its cellular mode) run on www.iinpublic.com, where real people are in Nearby.
On 2026-12-24 both test phones kept matching with one of them. The browser version, with a private room, is stage3/85.
