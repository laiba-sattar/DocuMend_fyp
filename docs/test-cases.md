# DocuMend: test cases

Part 1 is done by hand, screen by screen. Part 2 lists every automated test.

**Result column:** write `Pass` or `Fail`, and for a fail what happened instead.
**Auto column:** `yes` means an automated test covers the same thing, so the
hand test only confirms it on a real screen; `part` means it covers some of it;
`no` means only a person can check it. Start with the `no` and `part` rows when
time is short.

## Before you start

| What | Use |
|---|---|
| Live site | https://documend-fyp.vercel.app |
| Accounts | Two test accounts with different email addresses, **A** and **B** |
| Browsers | **Browser 1** for A (Chrome), **Browser 2** for B (Edge, or a Chrome private window) |
| Phone | Any Android or iPhone, for section 18 |
| Files | One `.docx` with headings, a table and a picture; one `.txt`; one `.md`; one `.pdf`; one photo |

- The server is free and goes to sleep. The first sign-in after a break can take
  up to a minute. That is not a fail.
- Use made-up text only, never a real thesis or a real password.
- Keep the browser's Console open (F12). A red error on any page is a fail, even
  when the page looks right.

---

# Part 1: by hand

## 1. Public pages

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| PUB-01 | Open the site without signing in | The landing page opens, no red errors, pictures and fonts load | yes | |
| PUB-02 | Press every button and menu item on the landing page | Each one opens a page or a section; nothing is dead | yes | |
| PUB-03 | Open Features, Plans and Help from the landing page | All three open without signing in | yes | |
| PUB-04 | Type `/dashboard` in the address bar while signed out | The sign-in page opens | yes | |
| PUB-05 | Type `/nothing-here` | A page that says it was not found, with a way back | yes | |
| PUB-06 | Scroll the landing page slowly to the end | Sections appear smoothly, nothing overlaps | no | |
| PUB-07 | Read every figure and claim on the landing page | Nothing is claimed that the app cannot do | no | |

## 2. Sign up, sign in, password

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| ACC-01 | Sign up with empty fields | Each empty field says what is missing | yes | |
| ACC-02 | Sign up with `abc` as email and `123` as password | "Try a valid email address." and "Use at least 8 characters." | yes | |
| ACC-03 | Sign up correctly | The dashboard greets you by first name | yes | |
| ACC-04 | Sign up again with the same email | Refused: the address already has an account | yes | |
| ACC-05 | Sign in with a wrong password | Refused; it does not say whether the email or the password was wrong | yes | |
| ACC-06 | Sign in without "Remember me", close the browser, open the site | You have to sign in again | yes | |
| ACC-07 | Sign in with "Remember me", close the browser, open the site | You are still signed in | yes | |
| ACC-08 | Continue with Google, with a new address | The account is made and the dashboard opens | no | |
| ACC-09 | Continue with Google, with the address of an account made by password | The same account opens, with the same documents | no | |
| ACC-10 | Close the Google window without choosing | The sign-in page stays, with a clear message | no | |
| ACC-11 | Ask for a sign-in link by email and open it | The email arrives (look in Spam too) and the link signs you in | no | |
| ACC-12 | Open the same email link a second time | "That link did not work", with a way to ask for another | no | |
| ACC-13 | Open the email link on a different device | It asks for the email address, then signs in | no | |
| ACC-14 | Forgot password → open the link → set a new password | You land on the new-password page; the new password works and the old one does not | no | |
| ACC-15 | Forgot password with `abc` | "That does not look like an email address." | yes | |
| ACC-16 | Change the password in Settings with a wrong current password | Refused | yes | |
| ACC-17 | Sign in on two browsers, change the password in one | The other browser is signed out | yes | |
| ACC-18 | Log out | A question appears first; afterwards the Back button does not show the workspace | yes | |

## 3. Dashboard

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| DASH-01 | Open the dashboard of a new account | "No documents yet", all counts are 00 | yes | |
| DASH-02 | Press Create document, Upload / drop, Create folder, Edit document | Each opens its own page | no | |
| DASH-03 | Drag a `.docx` from the desktop onto the Upload / drop tile | The import page opens with that file | no | |
| DASH-04 | Make two documents and come back | Both are under Recent uploads, newest first, with the right time | yes | |
| DASH-05 | Press the arrow on a row | That document opens in the editor | yes | |
| DASH-06 | Press the bin on a row, then Cancel | The document stays | yes | |
| DASH-07 | Press the bin again and confirm | The row is gone and the counts change | yes | |
| DASH-08 | Mark a document as done, then put it back | The ring and the numbers follow both times | yes | |
| DASH-09 | Press Filter and View all | Filter changes the list; View all opens My documents | no | |
| DASH-10 | Look at the storage card, then press Manage storage | A sensible size; the Storage page opens | no | |

## 4. New document and new folder

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| NEW-01 | Open Create document and leave the name empty | The Create button is off | no | |
| NEW-02 | Give a name, choose a type and a folder, create | The editor opens with that name; the document is in that folder | yes | |
| NEW-03 | Use a very long name, and one in Urdu | Both are kept and shown without breaking the page | no | |
| NEW-04 | Use a name such as `<b>Test</b>` | It is shown as plain letters | no | |
| NEW-05 | Create a folder with a colour | It appears in My documents with that colour | yes | |
| NEW-06 | Create a folder inside that folder | It is found inside the first one | yes | |
| NEW-07 | Choose another type in Settings → Document types, then Create document | The new type is already chosen | yes | |
| NEW-08 | With 10 documents on Basic, make one more | Refused: "The Basic plan keeps 10 documents" | yes | |

## 5. Opening files

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| IMP-01 | Import your `.docx` | Headings, lists, the table, links and the picture are there | part | |
| IMP-02 | Import a `.txt` and a `.md` file | The words are right; Markdown headings and lists are real headings and lists | yes | |
| IMP-03 | Choose a `.pdf` | Refused, and it says to save it as .docx first | yes | |
| IMP-04 | Choose a photo, or a file over 20 MB | Refused, with the reason | yes | |
| IMP-05 | Choose an empty `.docx` or a broken one | A clear message; nothing half-made is left behind | yes | |
| IMP-06 | Import a file whose name is in Urdu | The document has that name and the text reads correctly | no | |
| IMP-07 | Import the same file twice | Two separate documents | no | |
| IMP-08 | Import a real thesis of 80 pages or more | It opens; typing in it is not slow | no | |

## 6. My documents

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| DOC-01 | Search part of a title | Only matching documents stay | yes | |
| DOC-02 | Search a word that is only inside the text | The box says it searches titles, types and tags; the document is not found | yes | |
| DOC-03 | Search something that does not exist | "Nothing here matches", with a button that shows everything again | yes | |
| DOC-04 | Press each type button | The list follows | yes | |
| DOC-05 | Open a folder, then a folder inside it, and go back by the path at the top | The right documents every time | yes | |
| DOC-06 | Make a copy, change the copy | "Chapter one (copy)"; the original is unchanged | yes | |
| DOC-07 | Delete a folder that has documents in it | It asks; the documents move up and are not deleted | yes | |
| DOC-08 | Delete a document | It asks first, and it is gone after a reload | part | |
| DOC-09 | Look at the list with 10 documents with long names | Nothing overlaps or is cut off badly | no | |

## 7. Editor: writing and saving

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| ED-01 | Type a paragraph and wait a second | "Saved on this device" with the time | yes | |
| ED-02 | Reload the page | Everything is there | yes | |
| ED-03 | Type and close the tab at once | The browser asks before closing | no | |
| ED-04 | Type fast for a minute | No letter is lost and the page does not stutter | no | |
| ED-05 | Bold, italic, underline, strikethrough, subscript, superscript | Each works, and its button looks pressed while the cursor is in it | part | |
| ED-06 | Change font, size, text colour and highlight | The page changes and it is the same after a reload | no | |
| ED-07 | Heading 1, 2 and 3, bullets, numbers, checklist | Each changes only its own paragraph | yes | |
| ED-08 | Align left, centre, right, justify; change line spacing and indent | Each works | part | |
| ED-09 | Format Painter: copy the look of one word to another | The second word takes the same look | no | |
| ED-10 | Ctrl+Z and Ctrl+Y several times | Changes go back and come again in order | no | |
| ED-11 | Open document 2 from the list at the top and press Ctrl+Z | Nothing from document 1 appears | yes | |
| ED-12 | Copy a page from Word and paste it | Text, basic formatting and lists come in, without rubbish | part | |
| ED-13 | Copy part of a website and paste it | Text comes in; pictures from the web do not | yes | |
| ED-14 | Paste, and Paste text only, from the ribbon | The first keeps the formatting and tidies a Word list, the second brings plain text | yes | |
| ED-15 | Type a paragraph in Urdu | The letters join correctly and it is saved; the paragraph sits on the right, also in the Word file, and its words are not marked as misspelled | part | |
| ED-16 | Ctrl+F: find a word, Enter, Shift+Enter, Replace all | The count is right and it moves between matches | yes | |
| ED-17 | Zoom in, zoom out, Focus mode, layout guides, standard and wide page | The page follows; the text itself does not change | no | |
| ED-18 | File → Rename, Move to folder, Details, Delete | Each works, and the name changes everywhere | yes | |
| ED-19 | Open the same document in two tabs and type in both | No tab goes blank; a tab with nothing unsaved shows the newer text; a text that is replaced is in Version history | yes | |
| ED-20 | Press every button of every tab once | None is dead or gives an error | no | |

## 8. Editor: pictures, tables, links, references, track changes

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| INS-01 | Insert → Add a picture (a phone photo) | It appears quickly; a Picture tab opens | no | |
| INS-02 | Drop a picture on the page, and paste a screenshot | Both are added | part | |
| INS-03 | Change its width, describe it, remove it | Each works | no | |
| INS-04 | Insert a 2 by 2 table, add and delete a row and a column, make a header row | The table follows | yes | |
| INS-05 | Press Tab in the last cell | A new row is added | no | |
| INS-06 | Add a link to `example.com`, then click it | It becomes `https://example.com` and opens in a new tab | yes | |
| INS-07 | Add a link to `javascript:alert(1)` | Refused: "That is not a web address" | yes | |
| INS-08 | Add a bookmark, then a cross-reference to it | A link with its name; a click goes there | no | |
| INS-09 | References → Table of contents with 4 headings | All are listed; a click goes to the heading | yes | |
| INS-10 | Rename a heading and press Table of contents again | The list and the cross-references follow | yes | |
| INS-11 | Insert citation, once in each style: APA, MLA, IEEE | The citation is in the sentence and its source in the list, in that style | yes | |
| INS-12 | Manage sources: edit one and remove one | The list and the citations in the text follow | yes | |
| INS-13 | Review → Track changes: type and delete words | Typed words green, deleted words red | yes | |
| INS-14 | Accept one, reject one, then Accept all and Reject all | The text is what you chose | yes | |
| INS-15 | Page break, quote, mention a person | Each does what it says; a mention leaves room for the next word, and the page count counts the breaks | yes | |

## 9. The writing checks

Make a new document of the type **Other**, open the **Review panel**, paste the
text and wait a second. Empty the page before the next one. In the examples
**H1** means: make that line a Heading 1.

| ID | Text to use | Expected finding | Auto | Result |
|---|---|---|---|---|
| CHK-01 | The sample has 40 students. Everyone answered. The sample has 50 students. | Numbers do not match | yes | |
| CHK-02 | The new system reduced waiting time for all patients. The new system did not reduce waiting time for all patients. | Claims disagree | yes | |
| CHK-03 | Most students prefer to study in the library in the evening. The survey ran for two weeks. Most students prefer to study in the library in the evening. | Repeated sentence | yes | |
| CHK-04 | Type **Thesis**: half a page of text (100 words or more) without any heading | No headings yet | yes | |
| CHK-05 | Type **Thesis**, with only H1 Introduction and H1 Conclusion, a sentence under each | “Abstract” section is missing, and the button adds it | yes | |
| CHK-06 | Type **Thesis**, with H1 Introduction and H1 Findings, a sentence under each | A more standard name: Findings can be renamed to Results | yes | |
| CHK-07 | H1 Method with nothing under it, then H1 Results with a sentence | Section has no text | yes | |
| CHK-08 | H1 Introduction, a sentence, then a **Heading 3** | Heading level skipped | yes | |
| CHK-09 | Two H1 headings, both called Results, a sentence under each | Two sections share a name | yes | |
| CHK-10 | H1 headings "1. Introduction", "2. Method", "4. Results", a sentence under each | Numbering has a gap | yes | |
| CHK-11 | Under H1 References: Malik, O. Writing by day. Journal of Work, 4(1), 5-9. | Reference has no year | yes | |
| CHK-12 | Citation style **APA**: Work matters (Raza, 2019). and an H1 References list without Raza | Citation has no matching reference | yes | |
| CHK-13 | Citation style **APA**: two entries under H1 References, only one of them cited in the text | Reference is never cited | yes | |
| CHK-14 | Citation style **APA**, entry: Khan, Sana. "Reading at night." Journal of Sleep, vol. 3, no. 2, 2020, pp. 10-20. | Reference is not in APA style | yes | |
| CHK-15 | Citation style **APA**, list with Malik before Khan | References are out of order | yes | |
| CHK-16 | Citation style **MLA**, list headed References | Reference list should be called “Works Cited” | yes | |
| CHK-17 | Entry ending: ISBN 978-3-16-148410-5. | ISBN is not valid | yes | |
| CHK-18 | Entry ending: https://doi.org/10.12/ | DOI is not valid | yes | |
| CHK-19 | There are two  spaces here. (two spaces) | Extra space | yes | |
| CHK-20 | The survey ended early , as planned. | Space before punctuation | yes | |
| CHK-21 | The survey ended early,as planned. | Missing space after punctuation | yes | |
| CHK-22 | The survey ended early,, as planned. | Repeated punctuation | yes | |
| CHK-23 | The the survey ended early. | Repeated word | yes | |
| CHK-24 | The colour of the cover was red. The color of the page was white. | Spelling is inconsistent | yes | |
| CHK-25 | The parcel was recieved by them. | Misspelled word, with “received” to choose | yes | |
| CHK-26 | A correct paragraph from a published paper | Few or no findings. Write down every wrong one | no | |
| CHK-27 | Press "Show me" on a card, then the fix button | It goes to the sentence, in the middle of the page area; the fix is right and the card goes | yes | |
| CHK-28 | Press Ignore on a card, then reload | It goes at once and is back after the reload | yes | |
| CHK-29 | Settings → Checks & storage: switch off Extra space | It is not reported any more, also after a reload | yes | |
| CHK-30 | Settings: turn on "Find contradictions in different words", then use two sentences that disagree without the same words | A download the first time; then "Claims may disagree" can appear, never on a heading or the reference list. It is a small model and misses some | part | |
| CHK-31 | Settings: turn on "Check references online", with one real DOI and one invented title | The real one is quiet; the invented one says "Reference not found online" | part | |
| CHK-32 | AI Tools → Privacy scan, with an email, a phone number and a CNIC in the text | All three are listed; a click goes to each | yes | |
| CHK-33 | Structure tab | The outline follows the headings; a click goes there | part | |

## 10. Getting a document out

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| EXP-01 | Export → Word, open it in Microsoft Word | No repair message; headings, lists, table, picture, colours and contents are right | part | |
| EXP-02 | The same file in Google Docs or WPS | It opens correctly | no | |
| EXP-03 | Export a document with tracked changes to Word | Word shows them as its own, to accept or reject | part | |
| EXP-04 | Export → PDF | The print window shows only the document, without menus; pages break well | no | |
| EXP-05 | Export → Plain text | All the words, in order | yes | |
| EXP-06 | Export a document called `A/B: draft?` | The file downloads with a safe name; Rename selects the old name | part | |

## 11. Version history

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| VER-01 | Create a snapshot with a name and a note | It is in the list | yes | |
| VER-02 | Change the text, then Compare changes | Added and removed words are marked correctly | yes | |
| VER-03 | Preview an old version | It can be read and cannot be changed | no | |
| VER-04 | Restore it | It asks first; the old text is back and the newer one is kept as a version | yes | |
| VER-05 | Download a version | A text file with that version's words | no | |
| VER-06 | Delete a version | Only that one goes; the document stays | yes | |
| VER-07 | Write for more than 20 minutes | Automatic versions appear, about one every 10 minutes | no | |
| VER-08 | Search, and each filter button | The list follows, the Filter menu ticks its choice, a time can be searched; Clear filters brings everything back | yes | |

## 12. Sync between two devices

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| SYN-01 | Settings → Sync across devices: two different passwords, then one under 12 characters | Refused both times, with the reason | yes | |
| SYN-02 | Turn it on | A backup code; Done stays off until you tick that you saved it | yes | |
| SYN-03 | Sign in as A in Browser 2 → My documents | The titles are there, marked "On another device" | yes | |
| SYN-04 | Open one → Unlock sync → wrong password, then the right one | Refused; then the text opens | yes | |
| SYN-05 | Unlock with the backup code instead | It opens | yes | |
| SYN-06 | Lock this device, then open a document | It asks for the password | yes | |
| SYN-07 | Leave the tab alone for 15 minutes | The text goes from the screen, and it asks for the password again | yes | |
| SYN-08 | Change a document in Browser 2, wait 10 seconds, then click into Browser 1's tab and open it there | Browser 2's text is shown | yes | |
| SYN-09 | Open a document in Browser 1, change it in Browser 2, then type in Browser 1 | A note says it was changed on another device; Browser 2's words stay on the server. "Load their version" shows them, and Browser 1's text is in Version history | yes | |
| SYN-10 | In Browser 2 unlock and open a document at once, on a slow connection | The text appears as soon as it has arrived; the page is never empty with the text missing | yes | |
| SYN-11 | F12 → Application → IndexedDB → documents, with sync on | `content` is empty and `sealed` is unreadable | yes | |

## 13. Sharing

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| SHA-01 | Share page without a sync password | It says one is needed, with a way to set it | yes | |
| SHA-02 | B turns on "Receive shared documents"; A shares with B, **View** | B finds it in My documents → Shared with me | yes | |
| SHA-03 | Compare the safety code on both screens | The same code | yes | |
| SHA-04 | B tries to type | Not possible; "Can view" is shown | yes | |
| SHA-05 | A changes the text; B keeps the page open | B sees the change within about half a minute | yes | |
| SHA-06 | Share another document with **Edit**; B changes it | A gets a note and "Load their version"; A's old text is in Version history | yes | |
| SHA-07 | A and B type at the same time | The second one is asked which text to keep | yes | |
| SHA-08 | A removes B while B has the document open | The text goes from B's screen and B is told | yes | |
| SHA-09 | B presses "Remove from my list" | It goes from B's list only | yes | |
| SHA-10 | Share with an address that has no account, and with your own | Refused; it does not reveal who has an account | yes | |
| SHA-11 | Create a code in Browser 1, enter it in Browser 2 on the **same** Wi-Fi, send | "Received", and it can be saved as a new document | yes | |
| SHA-12 | The same with the phone on mobile data | Note whether it connects. Some networks block direct connections | no | |
| SHA-13 | Open the shared link, and scan the QR code with a phone | The Share page opens with the code ready; Copy link copies it | part | |
| SHA-14 | Enter a wrong code, and a code whose owner has ended the session | A clear message both times | yes | |
| SHA-15 | Export an encrypted file for B's key; open it as B and as someone else | B can open it; the other cannot | yes | |
| SHA-16 | B (**View**) selects words, presses Comment and writes | The words turn blue and the comment is beside the page; A sees it in the editor within about a minute, under Review panel → Comments | yes | |
| SHA-17 | A replies, then presses Resolve; B presses Reopen | Both see the same; a resolved comment is under "Show resolved" and its words are no longer blue | yes | |
| SHA-18 | A corrects words near the comment, then deletes the words themselves | The comment stays with its words, then says "This text has changed." | yes | |
| SHA-19 | A exports the document with comments to Word and PDF | No comment and no blue in the file | no | |
| SHA-20 | A stops sharing with everyone | The comments are kept until A presses Delete comments on the Share page | yes | |
| SHA-21 | Write a comment in Urdu, and one on a phone | It reads from the right; the phone shows the box to write in | part | |
| SHA-22 | Share page → Share with a link: type a name, press Create link and Copy link, and open it in a private window | The document opens without signing in, with its title, that name and the last day; the text cannot be changed | yes | |
| SHA-23 | Comment through the link; A replies in the editor | A sees the name with "Link" beside it; the reply appears on the other page | yes | |
| SHA-24 | A makes a second link and deletes the first while both are open | The first page closes within about 20 seconds; the second goes on, with the comments | yes | |
| SHA-25 | Send a link through WhatsApp and by email, and open it from there | The whole link opens the document | no | |
| SHA-26 | Open a link on a phone, select words and comment | It fits the screen; the box to write in is shown | part | |
| SHA-27 | Open a link after its last day | "This link does not work any more."; A's list says "Expired on" | yes | |

## 14. Settings

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| SET-01 | Change your name | It changes in the menu and on the dashboard | yes | |
| SET-02 | Sign out everywhere, with two browsers signed in | It asks; both are signed out | yes | |
| SET-03 | Recent activity after signing in, exporting and sharing | All are listed, with no title and no text | yes | |
| SET-04 | Turn every switch on and off, then reload | Each one is as you left it | no | |
| SET-05 | Close account with a wrong word, then with DELETE | Refused; then the account and its documents are gone | yes | |
| SET-06 | Sign in with the closed account | Refused | yes | |

## 15. Storage

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| STO-01 | Compare the sizes before and after adding a picture | They grow | no | |
| STO-02 | Clear old automatic saves | Only automatic versions older than 30 days go | no | |
| STO-03 | Erase everything in this browser, Cancel, then confirm | It asks first; then no document is left and you are still signed in | yes | |

## 16. Plans, Features, Help

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| PLN-01 | Open Plans | Your plan is marked; monthly and annual prices change | part | |
| PLN-02 | Choose Premium | It says payments are not connected. No card is asked for | no | |
| PLN-03 | Features: search, and switch one check off | The same switch is off in Settings | no | |
| PLN-04 | Help: search "tables", open three articles | The right article is found; what it says is what the app does | yes | |

## 17. Offline and installed app

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| OFF-01 | Visit once, turn the Wi-Fi off, reload | The app opens and says you are offline | yes | |
| OFF-02 | Write, check, export and look at versions while offline | All work | part | |
| OFF-03 | Sign in, sync and share while offline | A clear message, no endless spinner | yes | |
| OFF-04 | Turn the Wi-Fi on | Titles changed meanwhile reach the account | yes | |
| OFF-05 | Install the app from the address bar (Chrome) and open it | Its own window, with the right name and icon | no | |
| OFF-06 | Open the site after a new version went live | "A new version of DocuMend is ready."; nothing typed is lost | no | |

## 18. Phone, tablet, browsers

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| DEV-01 | Open every page on a phone, upright and sideways | No sideways scrolling, nothing cut off | part | |
| DEV-02 | Write in the editor on a phone | The keyboard does not cover the line; the toolbar can be used | no | |
| DEV-03 | Import a file and add a camera photo on a phone | Both work | no | |
| DEV-04 | The main path (sign in, write, export) in Chrome, Edge, Firefox and Safari | It works in each | no | |
| DEV-05 | Browser zoom at 150% and 200% | Still usable | no | |
| DEV-06 | Every page in light and in dark | All text is easy to read | no | |

## 19. Keyboard and reading aid

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| KEY-01 | Sign in and make a document with Tab, Enter and the arrows only | Possible, and you always see where you are; the name box and then the page get the cursor, and Enter makes the document | part | |
| KEY-02 | Open each dialog and press Esc | It closes, and you are back where you were | yes | |
| KEY-03 | Turn on the screen reader (Windows: Ctrl+Win+Enter) on the sign-in page | Every field and button says its name | yes | |

## 20. Privacy and safety

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| SEC-01 | F12 → Network, write a sentence with a rare word, search the requests for it | It is in none of them | yes | |
| SEC-02 | The same with sync on | Only unreadable data is sent | yes | |
| SEC-03 | Privacy mode on, in a room with others | Titles are blurred until you point at them, also after a reload | yes | |
| SEC-04 | Sign out A, sign in B in the same browser | B cannot read A's text, and A's titles never reach B's list, not even those A made offline | yes | |
| SEC-05 | Paste `<img src=x onerror=alert(1)>` as text, a title and a folder name | It stays plain letters; no window opens | part | |
| SEC-06 | Copy a document's address as A and open it as B | B does not get the document | no | |

## 21. The live site

| ID | Steps | Expected | Auto | Result |
|---|---|---|---|---|
| LIVE-01 | Open the site after an hour without visitors and sign in | It works, though the first time is slow | no | |
| LIVE-02 | Reload on every page, for example on `/documents` | The same page opens, not an error | no | |
| LIVE-03 | Open a page and wait 5 minutes with F12 open | No red errors, no endless requests | no | |
| LIVE-04 | Two or three people use the site at once | Nobody sees another person's documents | no | |
| LIVE-05 | Send the link in WhatsApp | The preview shows the right name and picture | part | |


# Part 2: automated

Run on 24 Dec 2026: **all 286 pass**, in about 9 minutes.
The writing engine has 135 more tests of its own, all pass, and both versions
of it gave the same answers on 841 documents.

```bash
npm test              # everything below except the engine
npm run test:engine   # the Rust and the JavaScript checks give the same answers
cd engine && cargo test
```

The browser tests need Chrome or Edge on the computer. They use made-up
accounts and their own server, and never touch the live site or its database.
GitHub runs all of this on every pull request, in about 3 minutes
(`.github/workflows/tests.yml`). It also applies every migration to an empty
database and compares the tables with `schema.prisma`.
A known fail does not stop the run; it turns into a normal test once the problem
is fixed and its `todo` is taken out.

## Known fails

None. The seven these tests found on 21 Dec 2026 were fixed the same day. The
first runs on GitHub, on 24 Dec 2026, found one more: on a slow computer, words
typed right after a mention landed at the start of the document (APP-62). It is
fixed too. Two tests failed there now and then, though the app was right: APP-24
looked before the page's own file had arrived, and SHR-28 took another message
for the one it waits for. Running everything as on a processor four times slower
then showed that a short message could disappear early, because the one before it
ended both (ten pages, APP-71). All of it is fixed.

## The server

`npm run test:api` · The real server code, over a database in memory.

| ID | What must be true | Result |
|---|---|---|
| API-01 | health answers, and an unknown address gets a clear 404 | Pass |
| API-02 | only the addresses in CORS_ORIGIN may call the API from a browser | Pass |
| API-03 | a body that is not JSON is refused | Pass |
| API-04 | a server error never shows the server’s insides | Pass |
| API-05 | every workspace route refuses a request without an account | Pass |
| API-06 | signing up makes an account and signs it in, with the email in small letters | Pass |
| API-07 | signing up is refused for a bad email, a short name, a short password and a taken email | Pass |
| API-08 | signing in: the right password works; a wrong one and an unknown email get the same answer | Pass |
| API-09 | no answer and no table holds a password or a usable refresh token | Pass |
| API-10 | a refresh token gives a new access token, until signing out or the 30 days are over | Pass |
| API-11 | signing out everywhere ends every session of this account only | Pass |
| API-12 | the name can be changed; nothing else about the account can | Pass |
| API-13 | changing the password needs the old one, and signs every other device out | Pass |
| API-14 | closing an account removes everything the server had about it | Pass |
| API-15 | Google sign-in makes an account, and finds the same one next time | Pass |
| API-16 | an account made with Google has no password until one is set, which needs no old one | Pass |
| API-17 | a verified address joins the account it already has; an unverified one cannot take it over | Pass |
| API-18 | forged, expired and foreign sign-in tokens are refused | Pass |
| API-19 | the list keeps title, type, size and date, newest first | Pass |
| API-42 | the list says which version of its encrypted copy the server holds | Pass |
| API-20 | a request that carries document text is refused, and nothing of it is stored | Pass |
| API-21 | a field the list does not know is dropped, and wrong values are refused | Pass |
| API-22 | one account cannot see, change or delete another account’s documents | Pass |
| API-23 | a deleted document leaves the list, and comes back if a device saves it again | Pass |
| API-24 | a very large request is refused | Pass |
| API-25 | the locked keys come back exactly as they were stored, to their own account only | Pass |
| API-26 | an encrypted copy goes up and comes back byte for byte | Pass |
| API-27 | a device that has not seen the newest copy cannot overwrite it | Pass |
| API-28 | an encrypted copy needs a real IV, some bytes, a valid id and a document of this account | Pass |
| API-29 | a sharing key is stored once, must be a strong RSA key, and takes no other field | Pass |
| API-30 | an address is found only when its account agreed, and the two kinds of “no” look the same | Pass |
| API-31 | trying address after address is stopped after 30 in ten minutes | Pass |
| API-32 | a shared document reaches the person it is for, and nobody else | Pass |
| API-33 | sharing refuses readable text, a second share of the same document, and text over 5 MB | Pass |
| API-34 | someone who may only view cannot save; someone who may edit can, but cannot rename | Pass |
| API-35 | two people saving over each other: the second is told, and who changed it | Pass |
| API-36 | permission can be changed, and only by the owner | Pass |
| API-37 | removing a person ends their access at once, and the text waits for a new key | Pass |
| API-38 | a person can leave by themselves; a stranger cannot remove anyone | Pass |
| API-39 | stopping a share, or deleting the document, takes it away from everyone | Pass |
| API-40 | a document can be shared with 20 people, and an account can share 50 documents | Pass |
| API-41 | a room passes messages between two browsers, turns a third away, and closes when one leaves | Pass |
| API-43 | a code nobody is sharing is refused, and a room nobody joins ends by telling its host | Pass |
| API-44 | everyone who can read a document can comment and answer; a stranger sees nothing | Pass |
| API-45 | a comment that is readable, too long, or not in shape is refused | Pass |
| API-46 | anyone may resolve and reopen a thread; only its writer or the owner may delete it | Pass |
| API-47 | a change to the comments is told to the others, and does not count as a change to the text | Pass |
| API-48 | someone who was removed loses the comments too, and a new key comes with every comment | Pass |
| API-49 | comments are never deleted by accident, and never outlive the document | Pass |
| API-50 | a document can have 300 comments | Pass |
| API-51 | a link opens the document without an account, and tells no address | Pass |
| API-52 | a wrong link, no link, an account and an old link are all told the same, and see nothing | Pass |
| API-53 | someone with a link can comment, answer, resolve, and delete only their own | Pass |
| API-54 | a deleted link opens nothing, its comments stay, and the document waits for a new key | Pass |
| API-55 | a link takes nothing readable, lasts 90 days at most, and a document can have 10 | Pass |
| API-56 | a page from before there were links cannot end a document that has one; deleting the document does | Pass |
| API-57 | a list that is far too long is refused without going through it | Pass |
| API-58 | a sharing code takes no message larger than a browser sends, and ends when the other side does not read | Pass |
| API-59 | a visitor who only asks for answers, and reads none, is cut off | Pass |

## The app in a real browser

`npm run test:app` · The built site in Chrome, clicked and typed in like a person would.

| ID | What must be true | Result |
|---|---|---|
| | **pages** | |
| APP-01 | the pages anyone may read open, each with its own name on the tab | Pass |
| APP-02 | every workspace page sends someone without an account to the sign-in page | Pass |
| APP-03 | every workspace page opens, with its own name and without an error | Pass |
| APP-04 | an address that does not exist says so | Pass |
| APP-05 | no page is wider than a phone, a tablet or a laptop, in light and dark | Pass |
| APP-06 | every button and field has a name that a screen reader can say | Pass |
| APP-07 | the menu opens every page it names, also on a phone | Pass |
| | **accounts** | |
| APP-08 | signing up says what is missing, then opens the workspace | Pass |
| APP-09 | an email that already has an account is refused, and says why | Pass |
| APP-10 | a wrong password is refused, and the right one opens the workspace | Pass |
| APP-11 | “Remember me” decides whether the session is kept after the tab closes | Pass |
| APP-12 | logging out asks, then closes the workspace and forgets the session | Pass |
| APP-13 | signing out everywhere ends the session on the other device too, and keeps the documents | Pass |
| APP-14 | a new name shows everywhere at once | Pass |
| APP-15 | changing the password: two that differ, a wrong old one, then one that works | Pass |
| APP-16 | closing the account needs the word DELETE, then removes everything | Pass |
| APP-17 | asking for a password link checks the address first | Pass |
| | **documents** | |
| APP-18 | a new document takes a name, a type and a folder, and what is typed is there after a reload | Pass |
| APP-19 | undo never reaches the document that was open before | Pass |
| APP-20 | the type chosen in Settings is the one a new document starts with | Pass |
| APP-21 | the dashboard counts documents, and can open and delete them | Pass |
| APP-22 | marking a document as done is counted, and can be taken back | Pass |
| APP-23 | My documents: searching by title, and choosing a type | Pass |
| APP-24 | My documents: the search box looks at titles, types and tags, as it says | Pass |
| APP-25 | folders: one inside another, and deleting a folder keeps what is in it | Pass |
| APP-26 | a copy gets a name of its own, and changing it leaves the original alone | Pass |
| APP-27 | the Basic plan stops at ten documents, whichever way one is made | Pass |
| APP-28 | File menu: rename, move to a folder, details and delete | Pass |
| | **files in and out** | |
| APP-29 | text and Markdown files become documents, with their headings and lists | Pass |
| APP-30 | files DocuMend cannot read are refused, with the reason | Pass |
| APP-31 | a document saved as Word and as text comes back with the same words | Pass |
| | **the editor** | |
| APP-32 | bold, italic and underline, from the toolbar and from the keyboard | Pass |
| APP-33 | headings, lists and alignment change the paragraph they are in | Pass |
| APP-34 | find goes from match to match, and replace all changes every one | Pass |
| APP-35 | a table can be added, made bigger and removed | Pass |
| APP-36 | a picture is kept inside the document, and one from the web is never fetched | Pass |
| APP-37 | a link gets a full address, and one that would run code is refused | Pass |
| APP-38 | a citation goes into the text, and its source into the reference list | Pass |
| APP-39 | tracked changes are marked, and can be accepted or rejected | Pass |
| APP-40 | the checks find two numbers that disagree, and one click makes them agree | Pass |
| APP-41 | a finding can be ignored, and a check can be switched off for good | Pass |
| APP-42 | Structure says which sections a thesis still needs, and can add one | Pass |
| APP-43 | the privacy scan lists emails and phone numbers | Pass |
| APP-44 | the word count, the zoom and the review panel follow what is done | Pass |
| APP-45 | nothing that is pasted can bring code with it | Pass |
| | **versions** | |
| APP-46 | a snapshot can be named, compared and restored, and the newer text is kept | Pass |
| APP-47 | a version can be deleted, and the document stays | Pass |
| APP-48 | Basic keeps the ten newest automatic versions, and every named one | Pass |
| | **settings and storage** | |
| APP-49 | light or dark holds on every page and after a reload | Pass |
| APP-50 | privacy mode hides titles, and is still on after a reload | Pass |
| APP-51 | nothing goes to other sites, and the online reference check starts switched off | Pass |
| APP-52 | recent activity lists sign-ins and exports, without any title or text | Pass |
| APP-53 | erasing this browser asks first, then leaves the account and no documents | Pass |
| APP-54 | the plans page says which plan this account has | Pass |
| APP-55 | Help finds an article by a word in its title | Pass |
| | **from the hand test run, 22 Dec** | |
| APP-56 | every button and link on the front page opens a page or a part of it | Pass |
| APP-57 | Esc closes every dialog, and the focus goes back to where it was | Pass |
| APP-58 | with the keyboard alone: the name box has the cursor, Enter makes the document, and the page gets the cursor | Pass |
| APP-59 | the same document in two tabs: the other tab shows the newer text, and nothing typed is lost | Pass |
| APP-60 | a list pasted from Word is a real list, with its levels | Pass |
| APP-61 | Paste on the ribbon keeps the formatting and tidies a Word list; Paste text only brings the words alone | Pass |
| APP-62 | a mention leaves room for the next word, also on a slow computer; a page break starts a page, and at the start of a quote goes before it | Pass |
| APP-63 | an Urdu paragraph sits on the right and its words are not marked as misspelled | Pass |
| APP-64 | Show me brings the finding to the middle of the page area | Pass |
| APP-65 | the language model counts as downloaded only once both models are complete | Pass |
| APP-66 | the filter shows its choice, and search finds a time | Pass |
| APP-67 | the shared page with no document chosen says so | Pass |
| APP-68 | the front page does not bring the editor or the sign-in service along | Pass |
| APP-69 | a page that cannot be loaded says so, and Try again opens it | Pass |
| APP-70 | the other pages are fetched ahead, and open when their files are no longer there | Pass |
| APP-71 | a newer message stays its full time, also right after another one | Pass |
| APP-72 | Version history and Share begin with the newest document, also when the link names one that is gone | Pass |
| APP-73 | My documents: Recent holds what was changed in the last two days | Pass |
| APP-74 | Storage is measured when the page opens, and again with Refresh | Pass |
| APP-75 | a finding that was ignored is back when the document is opened again | Pass |
| APP-76 | the findings are those of the text on the page, also when it takes long to open or was changed elsewhere | Pass |

## Sync, sharing, offline

`npm run test:sharing` · Two browsers at once, as two devices or two people.

| ID | What must be true | Result |
|---|---|---|
| | **encrypted sync** | |
| SHR-01 | turning it on: the passwords must match, be long enough, and the backup code be saved | Pass |
| SHR-02 | afterwards neither this browser nor the server holds readable text, the password or the code | Pass |
| SHR-03 | a second device sees the list at once, and the text after the sync password | Pass |
| SHR-04 | a document opened on the second device while its text is still coming is not shown as empty | Pass |
| SHR-05 | the encrypted copy is sent even when the document reaches the list a little later | Pass |
| SHR-06 | the backup code opens the documents when the password is forgotten | Pass |
| SHR-07 | locking this device closes the text until the password is given again | Pass |
| SHR-08 | a change made on one device reaches the other | Pass |
| SHR-09 | writing on in an older copy does not wipe out what the other device wrote | Pass |
| SHR-10 | when both devices changed the same document, no text is lost | Pass |
| SHR-26 | a document that is not open takes the newer copy when the tab is looked at again | Pass |
| | **sharing between accounts** | |
| SHR-11 | view only: the other person reads it, cannot type in it, and it is not kept in their browser | Pass |
| SHR-12 | a change by the owner reaches the other person; stopping the share closes it | Pass |
| SHR-13 | someone who may edit changes it; the owner loads that, and the old text stays in the versions | Pass |
| SHR-14 | when two people write at the same time, the second one chooses | Pass |
| SHR-15 | the other person can take a shared document off their own list | Pass |
| SHR-16 | sharing says what is in the way: no sync password, your own address, someone who did not agree | Pass |
| SHR-31 | someone who may only view comments on a passage; the owner answers and resolves, and the server reads none of it | Pass |
| SHR-32 | a comment follows its words while the owner writes, and stays in the list when they are gone | Pass |
| SHR-33 | after somebody is removed the comments open with the new key, and the last person leaving does not delete them | Pass |
| SHR-34 | the comments tab of a document that is not shared leads to the Share page | Pass |
| SHR-35 | a link opens the document without an account; the reader comments by name, and the server reads none of it | Pass |
| SHR-36 | a deleted link closes at once; another one goes on with the new key, the comments and the changes | Pass |
| SHR-37 | a link that is over, cut off or without a connection says so | Pass |
| SHR-38 | a document with only a link: the Privacy tab counts it, and deleting it leaves nothing on the server | Pass |
| | **sending a document directly** | |
| SHR-17 | with a room code, from one browser to the other, and the server sees none of it | Pass |
| SHR-18 | in a locked file, which only the person it is for can open | Pass |
| | **without a connection** | |
| SHR-19 | with the server down, writing and saving go on, and the list follows when it is back | Pass |
| SHR-20 | signing in without a connection says why it does not work | Pass |
| SHR-21 | once visited, the app opens with no connection at all, and the checks still run | Pass |
| | **text from outside** | |
| SHR-22 | the clean-up removes anything that could run, and leaves honest text the same to the letter | Pass |
| SHR-23 | a second account in the same browser does not get the first one’s documents in its list | Pass |
| SHR-24 | nor those the first one made without a connection, which reach the first one when it is back | Pass |
| SHR-27 | with a code nobody is sharing, says so and gives the code back to correct | Pass |
| SHR-28 | offline, Create a code says it cannot reach the server and shows no code | Pass |
| SHR-29 | the link to a code can be copied | Pass |
| SHR-30 | a tab left alone for 15 minutes locks itself and hides the text | Pass |

## Plans, citations, checks list

`npm run test:logic`

| ID | What must be true | Result |
|---|---|---|
| LOG-01 | each plan allows what its own page promises | Pass |
| LOG-02 | an unknown or missing plan counts as Basic, never as more | Pass |
| LOG-03 | a date reads as today, yesterday, or the day itself | Pass |
| LOG-04 | words and pages are counted the way a reader would | Pass |
| LOG-05 | initials are made from any way of writing a first name | Pass |
| LOG-06 | a source is written the way each style asks for | Pass |
| LOG-07 | a source without a volume, issue or pages leaves no empty brackets or commas | Pass |
| LOG-08 | the citation in the sentence matches the style | Pass |
| LOG-09 | what the citation dialog writes, the checks accept in the same style | Pass |
| LOG-10 | the reference list is found by any of its names, and ends at the next heading | Pass |
| LOG-11 | a place the engine names is the same words in the editor | Pass |
| LOG-12 | headings reach the engine one to a line, without the empty ones | Pass |
| LOG-13 | every finding is marked in a colour the stylesheet has | Pass |
| LOG-14 | every finding the engine can make belongs to a check in Settings, so it can be switched off | Pass |
| LOG-15 | an empty document, and a very long one, are checked without trouble | Pass |
| LOG-16 | every import is spelled with the right capital letters, or the live site does not build | Pass |
| LOG-17 | a shared link shows a name and a description, and a picture once the site address is known | Pass |

## Word, text and Markdown files, track changes

`npm run test:editor`

| ID | What must be true | Result |
|---|---|---|
| EDT-01 | a Word file holds every piece of text, wherever it sits | Pass |
| EDT-02 | a Word file keeps size, colour, shading, indent, spacing, borders and styles | Pass |
| EDT-03 | two numbered lists each start again, and a list can start at another number | Pass |
| EDT-04 | pictures, jumps and tracked changes go into the Word file | Pass |
| EDT-05 | plain text writes out bullets, numbers, ticks and table columns | Pass |
| EDT-06 | Markdown becomes real headings, lists, tables and formatting | Pass |
| EDT-07 | Markdown cannot bring in HTML, scripts or pictures from the web, and leaves odd text alone | Pass |
| EDT-08 | typing and deleting are marked, and taking back your own words removes them | Pass |
| EDT-09 | Backspace keeps moving left, and Delete keeps moving right | Pass |
| EDT-10 | a deletion across paragraphs keeps both, until it is accepted or rejected | Pass |
| EDT-11 | accept and reject all, or only the change at the cursor | Pass |
| EDT-12 | nothing is marked while it is off, and text in a code block changes as usual | Pass |
| EDT-13 | the list of contents is written, brought up to date with its cross-references, and removed | Pass |
| EDT-14 | a reference to a bookmarked heading may use either name, until both have changed | Pass |
| EDT-15 | words put into a sentence get the spaces they need, and no more | Pass |
| EDT-16 | the privacy scan finds details with a known shape and leaves ordinary numbers alone | Pass |
| EDT-17 | only a picture that is inside the document is allowed | Pass |
| EDT-18 | an Urdu paragraph runs right to left in the Word file, an English one does not | Pass |

## Encryption in the browser

`npm run test:atrest`

| ID | What must be true | Result |
|---|---|---|
| ENC-01 | a sealed record shows no readable text and opens back unchanged | Pass |
| ENC-02 | the same text is sealed differently every time | Pass |
| ENC-03 | a plain record still opens, and empty text is not sealed | Pass |
| ENC-04 | text sealed by another account is named as such, not called damaged | Pass |
| ENC-05 | damaged text is refused rather than shown wrong | Pass |
| ENC-06 | a version copied from a sealed document opens without sealing it again | Pass |
| ENC-07 | the migration seals every document and changes nothing else about it | Pass |
| ENC-08 | the tab closing at any point loses nothing, and the next run finishes | Pass |
| ENC-09 | something typed while the migration runs is never overwritten | Pass |
| ENC-10 | a document deleted while the migration runs stays deleted | Pass |
| ENC-11 | a long document survives the round trip | Pass |
| ENC-12 | the activity log notices an entry that was changed, removed or reordered | Pass |

## Sync password and backup code

`npm run test:vault`

| ID | What must be true | Result |
|---|---|---|
| VLT-01 | content encrypted with the vault key decrypts back unchanged | Pass |
| VLT-02 | the stored record does not contain plaintext content or a raw key | Pass |
| VLT-03 | a wrong passphrase cannot unlock the vault | Pass |
| VLT-04 | the recovery code unlocks the same vault key as the passphrase | Pass |
| VLT-05 | the recovery code tolerates spaces and lowercase when typed back in | Pass |
| VLT-06 | a wrong recovery code is rejected | Pass |
| VLT-07 | a malformed recovery code is rejected with a clear error | Pass |
| VLT-08 | tampered ciphertext fails to decrypt | Pass |
| VLT-09 | each encryption uses a fresh IV, so the same text never produces the same ciphertext | Pass |

## Keys for sharing between accounts

`npm run test:accounts`

| ID | What must be true | Result |
|---|---|---|
| KEY-01 | a document key locked for one account opens the title and the text | Pass |
| KEY-02 | another account cannot unlock it | Pass |
| KEY-03 | the server cannot swap a public key, or the owner’s copy of a document key | Pass |
| KEY-04 | what the server stores holds nothing readable | Pass |
| KEY-05 | a changed text, or a title passed off as the text, is refused | Pass |
| KEY-06 | a replaced document key does not open later text | Pass |
| KEY-07 | a safety code is the same every time and different for every key | Pass |
| KEY-08 | only ordinary links survive | Pass |
| KEY-09 | only the styles the editor writes survive | Pass |
| KEY-10 | a comment and its answers open as one thread, and nothing in them is readable | Pass |
| KEY-11 | a comment moved to another place, or from outside, opens as nothing | Pass |
| KEY-12 | comments follow the document to its new key; a damaged one does not stop that | Pass |
| KEY-13 | the longest comment fits what the server takes | Pass |
| KEY-14 | a comment finds its words again after the text changed, and nothing when they are gone | Pass |
| KEY-15 | what stands in a link opens the document and the name, and nothing the server has can take its place | Pass |
| KEY-16 | a link belongs to one document and one owner, and goes on with a new key | Pass |
| KEY-17 | an address without a whole secret is no link | Pass |
| KEY-18 | the name a comment from a link carries is sealed with it, stays with a new key, and has a limit | Pass |

## Encrypted files

`npm run test:share`

| ID | What must be true | Result |
|---|---|---|
| FIL-01 | a document round-trips through export and import unchanged | Pass |
| FIL-02 | the exported public key is a genuine SPKI RSA key, not a fake string | Pass |
| FIL-03 | a package cannot be decrypted with the wrong private key | Pass |
| FIL-04 | rotating a key (a fresh keypair) can no longer open an old package | Pass |
| FIL-05 | a public key exported and re-imported (as if pasted by a recipient) still works | Pass |

## Checking references online

`npm run test:refs` · With made-up answers: nothing is sent.

| ID | What must be true | Result |
|---|---|---|
| REF-01 | reads an APA entry with a DOI link | Pass |
| REF-02 | reads an IEEE entry: quoted title, initials before the surname | Pass |
| REF-03 | a page range is not a year | Pass |
| REF-04 | reads an MLA entry | Pass |
| REF-05 | reads a Harvard entry, and an MLA book | Pass |
| REF-06 | an issue number in brackets is not the year | Pass |
| REF-07 | an organisation as author, a web page, and an access date | Pass |
| REF-08 | keeps brackets that belong to a DOI, drops the full stop after it | Pass |
| REF-09 | cleans markup out of titles | Pass |
| REF-10 | finds the reference list and where each entry sits | Pass |
| REF-11 | no reference heading, nothing to look up | Pass |
| REF-12 | the lookup key is the DOI, or else the title and surname | Pass |
| REF-13 | a CrossRef record keeps every year the work can be cited by | Pass |
| REF-14 | a Semantic Scholar record in the same shape | Pass |
| REF-15 | a short title needs the author too | Pass |
| REF-16 | a long title can match on its own; a different one never does | Pass |
| REF-17 | the three findings of the S8 "done when": real DOI, wrong year, made-up source | Pass |
| REF-18 | a DOI missing from the entry is offered with one click | Pass |
| REF-19 | a DOI nobody knows, and a DOI that is another work | Pass |
| REF-20 | a registered DOI with no record, and a web page not found, raise nothing | Pass |
| REF-21 | says so when Semantic Scholar did not answer | Pass |
| REF-22 | a different first author, and a title that is close but not the same | Pass |
| REF-23 | a year in print is as good as the year online | Pass |

## Which sentences the language model compares

`npm run test:nli`

| ID | What must be true | Result |
|---|---|---|
| NLI-01 | keeps a pair in the related-but-not-verbatim band | Pass |
| NLI-02 | drops a pair that is nearly identical — repetition() already covers that | Pass |
| NLI-03 | drops a pair that is not about the same thing at all | Pass |
| NLI-04 | drops a pair the deterministic pass already turned into an issue | Pass |
| NLI-05 | a structure or citation issue does not count as already-resolved | Pass |
| NLI-06 | keeps the highest-similarity candidates when there are more than the cap | Pass |
| NLI-07 | alreadyResolvedPairs maps issue offsets back to sentence indices | Pass |

## Building the writing engine

`node --test scripts/build-engine.test.mjs` · With made-up tools: nothing real is built.

| ID | What must be true | Result |
|---|---|---|
| BLD-01 | the engine is built when it is missing or its source has changed, and not again otherwise | Pass |
| BLD-02 | without the Rust tools the app is still built, and the terminal says which checks it uses | Pass |
| BLD-03 | an engine that does not build stops Vercel, but not the work on the app, and is tried again | Pass |

## The writing engine

`cargo test` in `engine/` · every one passes

| Part | Tests | What they check |
|---|---|---|
| citation style | 16 | apa flags a numbered entry and and; apa reads the author after a lead in word; a good ieee list is quiet; apa matches citations to entries; apa matches an organisation by its last words; a missing source in a group is pointed at alone; a good apa list is quiet; a stray number or missing bracket does not hide a match; apa wants year in parentheses and alphabetical order; ieee ignores gaps when checking order; ieee numbers follow first citation; ieee says what to fix; mla matches citations by surname; mla needs a page number to count a citation; mla wants works cited and surname first; parses style names |
| identifiers | 12 | a bare number is never mistaken for an identifier; a correct doi is quiet; a correct isbn 10 ending in x is quiet; a correct isbn 10 is quiet; a correct isbn 13 is quiet; a doi missing its 10 prefix is caught; a doi with no slash is caught; a mistyped isbn check digit is caught; an isbn with the wrong number of digits is flagged; isbn 10 check digit formula; isbn 13 check digit formula; trailing sentence punctuation is not part of the doi |
| json | 3 | builds objects; escapes quotes and newlines; writes whole numbers without a dot |
| numbering | 9 | a fresh start at one is not a gap; a line between items ends the list; a repeated and a backwards number; finds a gap in a typed list; finds a skipped heading number; reads heading numbers; reads list markers; strips the number from a heading; subsections are compared within their parent |
| numbers | 9 | a space before the percent sign still counts as a percentage; a trailing comma is not part of the number; citation numbers are not figures; ignores filler words as units; multiplies millions; offsets point at the number; reads a currency amount; reads a percentage; singular and plural share a unit |
| punctuation | 20 | a colon before a digit is not flagged; a comma with no space after is caught; a five dot run is caught; a four dot sentence ending ellipsis is fine; a period with no space is not flagged; a run of spaces before a mark is reported once; a space before a comma is caught; a thousands comma is not flagged; a three dot ellipsis is fine; a two dot run is caught; a url colon is not flagged; double spaces are caught; doubled commas are caught; doubled exclamation marks are caught; every punctuation issue carries a one click repair; plain writing is quiet; the extra space repair collapses to one space; the missing space repair adds one; the repeated punctuation repair keeps a single mark; the space before punctuation repair removes the space |
| references | 7 | a complete list is quiet; expands citation groups; finds years; flags a citation with no reference and an uncited reference; flags a reference with no year; no reference heading means no checks; recognises the reference list heading |
| rules | 9 | a different project is not compared; catches a budget conflict; catches a negated claim; catches a repeated sentence; different units are not compared; plain writing reports nothing; repair points at the second number; same number is not an issue; the same distinguisher on both sides still compares |
| spelling | 20 | a word separated by a comma is not a repeat; a lone british spelling is not flagged as misspelled; a very short unknown word is left alone; a lone ise verb is not flagged as misspelled; a capitalized unknown word is left alone; a doubled word is caught; each pair is reported once even if repeated; edit distance counts a transposition as one move; mixed ise ize spelling is caught without a word list; mixed ised ized spelling is also caught; ise words with no real ize counterpart are quiet; mixed our or spelling is caught; plain writing is quiet; one spelling used throughout is quiet; the repeated word repair removes the repeat and its gap; the spelling consistency repair matches the earlier spelling; an accented word counts its letters not its bytes; suggestions prefer the more common word when distance ties; a transposed typo suggests the transposition first; an unrecognised word is caught with a suggestion |
| structure | 14 | an empty section after a filled one is still found; a heading that says research methodology counts; catches a repeated heading; a parent heading is not empty; catches a skipped heading level; finds an empty section; no template means no missing sections; offers the whole outline when there are no headings; reads the outline the editor sends; reports a missing thesis section; suggests the standard name for a synonym; stays quiet on a page barely started; stays quiet when the kind has no template; the standard name itself is never flagged |
| the whole engine | 6 | a missing section suggests the heading; empty document is clean; counts what it read; json has the fields the editor reads; quotes inside the document do not break the json; structure and sentence checks run together |
| text | 8 | content words drop stopwords; distinguish keeps a word neither side singles out; emoji counts as two units; distinguish vetoes the whole pair when one word means something else; finds negation; keeps decimals together; offsets are utf16; splits on full stops |
