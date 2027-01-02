# A browser and a phone exchange files

covers: SPEC-25.4, SPEC-5.5

J-FILE-03. One user opens the app on the local hub and runs the browser core. The other opens a
separate browser on the embedded phone node. They match on a Talk and each sends a text file
through their chat. Each receiver waits for their local copy, saves it from the attachment card,
and checks the downloaded filename and exact bytes.

Run the spec with `npm run test:e2e:phone-path -- 41-phone-browser-file.spec.ts`.
