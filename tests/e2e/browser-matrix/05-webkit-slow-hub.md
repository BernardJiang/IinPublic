# WebKit stays usable with a slow hub

covers: SPEC-5.2, SPEC-9.1

J-WEBKIT-02. WebKit starts with 400 ms of simulated latency on hub API requests and the Places
request held until the test releases it. While that request is held, the user can open Contacts, type into its filter, and open their Me page. The test
then releases the request and checks that the local hub endpoint is reachable.

Run with `npm run test:e2e:mixed-browsers -- --grep "WebKit opens and edits local filters"`.
