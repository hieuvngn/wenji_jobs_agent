---
name: icims
hosts: [icims.com]
---
These pages never reach network idle: wait for the DOM, or 45 seconds go each time.

The form has steps, the Candidate Profile first, then pages of questions: "Candidate Questions" at `/questions`, "EEO", "Job Specific Questions". The first page asks for `#email`, with two boxes the form requires, `#accept_privacy` and `#accept_gdpr`. If the page asks for a password, sign-in, account creation, passkey or email verification code, stop: never type a password or register, never read email. Call finish_form with status blocked, blocked_by login. A step already done shows as Completed: leave it as it is.

Each step ends with its own button labelled Submit, seen as `#quesp_form_submit_i` on the pages of questions. It is the send control: name it in finish_form and never click it. Whether the application went, or only the next step came, is what the page says after it.

The CV goes first, before anything is typed. Its control is `#PortalProfileFields.Resume_File`, behind "My Computer"; giving it the file sends the page, which keeps the file, renamed like `Resume202611070210.pdf`, and comes back without what had been typed. Seen on a real form: three uploads after the fields were filled, each one wiping them, 10 minutes and about 70 steps lost. After the upload, read the page again, check what iCIMS read from the CV, then fill the rest. A profile that already holds a CV keeps it: "Replace Resume" did not replace it on a real form, so leave it.

The lists are iCIMS's own: the native select is hidden, and `#<select id>_icimsDropdown` opens it. Type into `input[aria-controls="<select id>_dropdown-results"]`, click the `li` whose id starts `result-selectable_<select id>_`, then read `#<select id>_fakeSelected_icimsDropdown` to see what was chosen. For Italy the state list says "No states available": leave it.
