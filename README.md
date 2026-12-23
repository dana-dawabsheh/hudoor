# Hudoor

Attendance and lab sheets for university lab sections. Students check in by scanning a QR code that changes every 4 seconds, then solve and submit the lab sheet on any device.

![Check-in code on the projector](docs/projector.png)

## What it does

**Attendance**
- A new code every 4 seconds. Each one expires after 12 seconds, so a photo or a copied link is useless outside the room.
- One check-in per student and per device in each lab. A student number links to one Google account.
- A live class list with Present, Late, Absent and Excused. More than 10 minutes after the start counts as late, and 3 lates count as 1 absence.
- Students can attend with another section of the same course. They show up as guests there, and the lab with the same title counts in their own section.
- A projector view with the code and a head count, and no student names.

**Lab sheets**
- Code, text, or picture answers. Only students who checked in can open the sheet, and they submit once.
- A check question appears after submitting and is marked automatically.
- Answers that look alike are pointed out to the instructor.

**Report**
- Every lab in one grid, warnings before the absence limit, and an Excel export. One button on the home page downloads every course as a zip of Excel workbooks.
- A ready warning email for students near the limit, opened in Gmail for the instructor to review and send.
- Students see their own absence count on their page and when they check in.

![Live class list](docs/lab.png)
![Section report](docs/report.png)

## How it is built

Plain HTML, CSS and JavaScript modules, with no build step. Firebase Authentication handles sign-in and Cloud Firestore stores the data. The security checks run on the server in [`firestore.rules`](firestore.rules), so changing the page in the browser does not get around them.

| File | Purpose |
|---|---|
| `teacher.html`, `js/teacher.js` | Instructor dashboard, live lab, report |
| `js/sheet.js` | Writing and following lab sheets |
| `index.html`, `js/student.js`, `js/sheet-student.js` | Student check-in and lab sheet |
| `js/export.js` | Excel workbooks and the zip |
| `js/ui.js`, `style.css` | Shared interface |
| `js/demo.js` | Demo mode with made-up data |
| `js/config.js` | Firebase project and instructor email |

## Run your own copy

1. Create a Firebase project. Turn on Google sign-in and Cloud Firestore.
2. Add your site's domain under Authentication, Settings, Authorized domains.
3. Put your email in `firestore.rules` and publish the rules in the Firestore console.
4. Fill in `js/config.js` with your web app's settings and the same email.
5. Host the folder on any static host, such as GitHub Pages.

Leave `apiKey` empty in `js/config.js` to try the app in demo mode without Firebase.

## Limits

It does not stop a student from checking in for someone whose phone and account they hold, so the class list makes a quick roll call easy. Similar answers are a hint to look closer, not proof of copying.
