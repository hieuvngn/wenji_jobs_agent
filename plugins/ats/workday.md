---
name: workday
hosts: [myworkdayjobs.com, myworkdaysite.com]
apply_path: /apply
---
This form needs a candidate account on the company's own site. The user signs in manually beforehand (`job-agent login`); the persistent browser profile keeps the session. If the page asks you to sign in, create an account, enter a password, or enter an email verification code, stop: never type a password, never sign in or register, never read email. Call finish_form with status blocked, blocked_by login, and say what the page asks for.

Both forms carry a hidden text field `beecatcher` (name `website`, "This input is for robots only"): never type in it.

The steps after sign-in, shown in the progress bar: "My Information", "My Experience", "Application Questions", "Voluntary Disclosures", "Self Identify" on some sites, and "Review". Each step ends with `[data-automation-id="bottom-navigation-next-button"]` ("Save and Continue"), and the page lists its errors at the top in red when a required field is missing: read them and fix each field before clicking again.

My Information: "How Did You Hear About Us?" is a list and "Have you previously worked for ..." a yes or no. Then the legal name (`legalNameSection_firstName`, `legalNameSection_lastName`), the address (`addressSection_addressLine1`, `addressSection_city`, `addressSection_postalCode`, with a region list on most countries) and the phone (`phone-device-type`, a country code list, `phone-number`).

My Experience: work experience, education and skills are blocks added with "Add" buttons. Upload the CV with the file input in the "Resume/CV" section, `[data-automation-id="file-upload-input-ref"]` or the `input[type="file"]` there, and wait until the file name shows. Websites and social links are optional.

Application Questions: the company's own questions, mostly lists and yes or no, all usually required. Voluntary Disclosures and Self Identify: demographic questions with a "prefer not to say" or "I do not wish to answer" option, and a "Terms and Conditions" checkbox that is required.

Review shows every answer; the send control is `[data-automation-id="bottom-navigation-next-button"]` there, labelled "Submit". Some sites name that button `[data-automation-id="pageFooterNextButton"]` instead, on every step.

After sending: the address leaves `/apply` for `/jobTasks/completed/application`, and the page says the application was submitted and offers the candidate home or more jobs. The Review page can stay on screen for some seconds after the click, its "Submit" button included: seen on a real form, where it was read as a refusal just before the address moved on. Only errors shown at the top mean the application was not received.
