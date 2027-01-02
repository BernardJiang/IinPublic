# Many visitors at once — what the hub pays

Tool: `npm run build:server`, then `npm run load-test:visitors -- <visitors> <arrive s> <stay s>`
(`scripts/load-test-visitors.mts`). It starts a hub of its own in memory and lets simulated visitors do what a
real page was counted doing on 2027-01-01: load the website, show a card, ask who is nearby, write 48 small records,
link up with six others, then poll the mailbox every 3 s and the list of people every 21 s. Since 1.0.544 each visitor is
also trying to open three connections all the time and asks for signals every 0.6 s per attempt: a page with public Talks does.

Hub and visitors share one Mac and its loopback network. The numbers compare versions; they do not say what the
live server can take. Talks and chats are not simulated: they go from device to device.

## 2027-01-01, 1.0.542

"Before" is the same build with `IINPUBLIC_HUB_FLOOD=1`: every write goes to everyone ([BUG-58](../completed.md#bug-58)).

| Visitors | | Hub sends | Each visitor, over the line | Each visitor, by HTTP | Hub, share of a core |
|---|---|---:|---:|---:|---:|
| 100, arriving in 40 s | before | 108 Mbit/s | 4.8 MB | 0.7 MB | 27 % |
| | now | 15 Mbit/s | 0.08 MB | 0.7 MB | 12 % |
| 400, arriving in 100 s | before | 641 Mbit/s | 19.2 MB | 0.9 MB | 40 % |
| | now | 32 Mbit/s | 0.16 MB | 0.9 MB | 27 % |
| 400, staying, per 45 s | before | 53 Mbit/s | 0.5 MB | 0.25 MB | 34 % |
| | now | 18 Mbit/s | 0.001 MB | 0.25 MB | 35 % |
| 1,000, arriving in 120 s | now | about 100 Mbit/s | 0.3 MB | 1.3 MB | 50 % |

## 2027-01-01, 1.0.543

Visitors say whom they have on their list and get only the others ([BUG-60](../completed.md#bug-60)). "Before" is
`LOAD_TEST_WHOLE_LIST=1`. Run without the website's own files, so the numbers are lower than above.

| 400 visitors | | Hub sends | Each visitor, by HTTP | Hub, share of a core |
|---|---|---:|---:|---:|
| arriving in 60 s | before | 16 Mbit/s | 142 KB | 27 % |
| | now | 14 Mbit/s | 106 KB | 27 % |
| staying, per 45 s | before | 18 Mbit/s | 245 KB | 26 % |
| | now | 6 Mbit/s | 84 KB | 22 % |

## 2027-01-01, 1.0.544

What visitors with public Talks add: 2,000 questions a second for signals. "Without" is `LOAD_TEST_ATTEMPTS=0`.

| 400 visitors | | Hub sends | Hub, share of a core | Calls, slowest 5 % from |
|---|---|---:|---:|---:|
| arriving in 25 s | without | 110 Mbit/s | 32 % | 1,102 ms |
| | with | 111 Mbit/s | 37 % | 8 ms |
| staying, per 20 s | without | 9 Mbit/s | 18 % | 11 ms |
| | with | 11 Mbit/s | 31 % | 5 ms |

The other side of a crowd, one visitor's own device ([BUG-63](../completed.md#bug-63)), measured with ten public Talks:

- A browser page among 200 people who never answer: 3 to 4 attempts at a time, 5 to 7 questions a second.
- Ten real pages with ten Talks each: every link was open after 13 s, half of them within 1.1 s.
- Two real phones (Android 14 and 7) among 300 people who never answer: the page answers within 10 to 65 ms and never stands still
  for more than 0.55 s. The app uses 1.3 to 2.6 processor cores, because Node tries 20 to 28 connections at once; that ends when
  everybody was tried twice.

## All runs

No connection was lost and no call failed in any run. Half of the calls took 2 to 4 ms; `/api/chatrooms` takes 1.1 s and
`/api/support/recovery` 0.6 s when there is nothing to tell, here and on the live server.

What is left is mostly the website itself (0.65 MB, once) and, once, the list of people nearby (92 KB with 400 around).
