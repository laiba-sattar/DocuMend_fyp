import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  Compass,
  Cpu,
  FileText,
  Keyboard,
  Lock,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import {
  MobileDrawer,
  MobileTopbar,
  Sidebar,
  WorkspaceModal,
} from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import { useTheme } from '../components/theme';
import useEscapeKey from '../components/useEscapeKey';
import useToast from '../components/useToast';
import { navigate } from '../router';

import { usePreference } from '../settings/preferences';
import './help.css';

/**
 * How long this article takes to read, from the article.
 *
 * Every one of these used to carry a typed "2 min read" — invented metadata,
 * presented as though something had measured it, on text sitting right there
 * in the same file waiting to be counted. 200 words a minute is the usual
 * figure for ordinary prose.
 */
function readingTime(article) {
  const words = (article?.content ?? '').split(/\s+/).filter(Boolean).length;
  return `${Math.max(1, Math.round(words / 200))} min read`;
}


/**
 * Every article below describes something you can actually go and do.
 *
 * The version before this one did not. It explained how to switch on
 * "strict air-gapped offline mode", how AES-GCM keeps your drafts encrypted
 * on disk, how to validate a DOI against CrossRef, and how to pick the "UCP
 * Final Year Project" blueprint in Settings. None of those existed in
 * that build. Help that sends someone looking for a button that was never written
 * is worse than a blank page: they assume they are the problem.
 *
 * Where something is not built, the article says so, and says where it is in
 * the plan. Where a number is quoted, it comes from the code.
 */
const helpSections = [
  {
    id: 'start',
    title: 'Getting started',
    icon: Compass,
    tone: 'mint',
    description: 'Making a document, bringing one in, and finding your way around the editor.',
    articles: [
      {
        id: 'first-document',
        title: 'Making your first document',
        tag: 'Basics',
        content:
          'From the dashboard, choose "Create document". Give it a name and a type — Thesis, Research paper, Report, Legal or Other. The type matters: it tells the engine which sections this kind of document usually has, so it can tell you when one is missing. You can change the default type under Settings → Document types.',
      },
      {
        id: 'import-file',
        title: 'Opening a file you already have',
        tag: 'Basics',
        content:
          'Word (.docx), plain text and Markdown files can be opened. Use "Upload / drop" on the dashboard, or drag the file straight onto that tile. The file is converted inside your browser — it is not uploaded anywhere — and becomes an ordinary DocuMend document you can edit. From a Word file you get the headings, lists, tables, links and pictures; fonts, colours and alignment are left behind, and so are drawings in Word\u2019s own picture formats. PDFs are not accepted: a PDF stores characters and positions, not headings and paragraphs, so its structure could only be guessed, and structure is the thing DocuMend checks. Open the PDF in Word, save it as .docx, and import that.',
      },
      {
        id: 'saving',
        title: 'How saving works',
        tag: 'Basics',
        content:
          'There is no save button to remember. The editor saves to this browser about a second after you stop typing, and every five seconds while you keep going; Ctrl+S saves immediately. If you close the tab before that, the browser asks first. A phone may close it without asking, so give it a second there. The status bar at the bottom shows when it last saved.',
      },
      {
        id: 'export',
        title: 'Getting your document back out',
        tag: 'Basics',
        content:
          'Editor → File → Export offers Word (.docx), PDF and plain text; the Export button at the top gives you the Word file. The Word file keeps your pictures, tables, formatting and list of contents, and tracked changes arrive as Word\u2019s own, so someone else can accept or reject them there. PDF goes through your browser\u2019s print dialogue and shows tracked changes the way they look on the page. Plain text has no pictures, only their descriptions, and leaves out words marked as deleted. Nothing you write is locked inside DocuMend.',
      },
    ],
  },
  {
    id: 'editing',
    title: 'Writing in the editor',
    icon: Type,
    tone: 'coral',
    description: 'Pictures, tables, links, a list of contents, and tracking what changed.',
    articles: [
      {
        id: 'pictures',
        title: 'Adding pictures',
        tag: 'Editor',
        content:
          'Insert → Add a picture, or paste one, or drop the file on the page. PNG, JPEG, GIF and WebP files up to 25 MB work; a large photo is made smaller first so the document stays quick to open. Click a picture and a Picture tab appears, where you set its width, describe it for people who cannot see it, or remove it. The picture is stored inside the document, so it is encrypted and shared together with the text. A picture that only exists on a website is not kept when you paste a page: save it and add the file.',
      },
      {
        id: 'tables',
        title: 'Working with tables',
        tag: 'Editor',
        content:
          'Insert → Insert 2 by 2 table. While the cursor is in a table, a Table tab appears: add or delete a row or a column, turn the first row into a header row, or delete the table. Tab moves to the next cell, and adds a row after the last one.',
      },
      {
        id: 'links-and-contents',
        title: 'Links, bookmarks and a list of contents',
        tag: 'Editor',
        content:
          'Insert has links (web and email addresses) and bookmarks: a bookmark names the paragraph you are in, and a small flag shows where it is. References → Table of contents lists your headings, and a click on one takes you there. References → Cross-reference puts the name of a heading or a bookmark into your sentence, as a link to it. When you add or rename headings, press Table of contents again: the list and every cross-reference are brought up to date. Insert → Mention a person only writes the name; nobody is told.',
      },
      {
        id: 'track-changes',
        title: 'Tracking changes',
        tag: 'Editor',
        content:
          'Review → Track changes marks what you type in green and what you delete in red, with your name and the time kept in the document. Put the cursor on a change, or select several, and choose Accept or Reject; Accept all and Reject all settle the whole document. Only words are tracked. Formatting, pictures, tables, and splitting or joining paragraphs change straight away. Words marked as deleted are skipped by the writing checks and the word count. The switch is for the editor: someone you share the document with sees the marks, but what they type on their page is not marked.',
      },
    ],
  },
  {
    id: 'checks',
    title: 'The writing checks',
    icon: Cpu,
    tone: 'gold',
    description: 'What the engine looks for, how to act on it, and how to quieten it.',
    articles: [
      {
        id: 'what-checks',
        title: 'What DocuMend checks for',
        tag: 'Checks',
        content:
          'Twenty-six things, in five groups. Four are about what you have written: figures that disagree (40% in one place, 45% in another about the same thing), two sentences that contradict each other, a sentence that repeats one you already wrote, and, only if you turn on the language model in Settings, two claims that disagree without sharing their words. Seven are about shape: a section your kind of document usually has but yours does not, a heading under an unusual name, a heading with nothing under it, a jump from Heading 1 to Heading 3, two sections with the same name, no headings at all, and numbering that skips or repeats (1, 2, 4). Eight are about references: an entry in your reference list with no year, a citation with no matching reference, a reference nothing cites, an ISBN or a DOI that is not valid, and three more once you choose a citation style for the document: an entry that does not follow the style, a list in the wrong order, and a list with the wrong name. Four are about punctuation and spacing: an extra space, a space before punctuation, a missing space after it, and punctuation typed twice. Three are about words: a word typed twice in a row, a word spelled two ways in the same document, and a misspelled English word. They read the reference list on your device and look nothing up online, unless you turn on Check references online in Settings (see What is sent when you check references online). The full list with descriptions is on the Features page.',
      },
      {
        id: 'citation-style',
        title: 'Choosing a citation style',
        tag: 'References',
        content:
          'In the Review panel, under Document type, choose a Citation style: APA, MLA or IEEE. It is kept with that document, so a thesis can be APA while the paper beside it is IEEE. Then write as you normally would, and put your references under a heading called References (Works Cited for MLA). Cite the way the style asks: (Smith, 2020) for APA, (Smith 45) for MLA, [1] for IEEE. DocuMend then says which entries do not follow the style, what is missing (the year in brackets, initials before or after the surname, quotation marks round an article title, the volume and pages, a full stop at the end) and shows an example of the right form. It also flags a citation with no entry, an entry nothing cites, and a list that is out of order: alphabetical for APA and MLA, order of first citation for IEEE. It reads plain text, so it cannot see italics, and on its own it does not check that a source exists: for that, turn on Check references online in Settings. In MLA, a product name followed by a number, such as (Python 3), looks like a citation; use Ignore on that card.',
      },
      {
        id: 'where-issues',
        title: 'Where the findings appear',
        tag: 'Workflow',
        content:
          'Open a document and turn on the Review panel from the editor toolbar. Findings are listed there, and the words they refer to are highlighted in the page. "Show me" jumps to the sentence. Where DocuMend can offer a fix, the card has a button that makes the change for you — for example, using the same figure in both places, or adding a missing heading in the right position with the numbering kept.',
      },
      {
        id: 'turn-off-check',
        title: 'Turning a check off',
        tag: 'Settings',
        content:
          'Settings → Checks & storage lists every check with a switch each; the Features page has the same switches. Turning one off stops it appearing in the review panel on this computer, for good. "Ignore" on a single card is different: it hides that one finding until you reload.',
      },
      {
        id: 'where-it-runs',
        title: 'Where the analysis happens',
        tag: 'Architecture',
        content:
          'On your computer. The checks are written in Rust and compiled to WebAssembly, and they run in a background thread in this browser, so typing never stutters. If WebAssembly cannot load for any reason, an identical set of checks written in JavaScript runs instead — the status pill in the editor\u2019s footer says which one you have. Either way, no sentence of yours is sent anywhere to be analysed. The one exception is the online reference check, and only if you turn it on: it sends a reference\u2019s DOI or title, never your sentences.',
      },
      {
        id: 'references-online',
        title: 'What is sent when you check references online',
        tag: 'Privacy',
        content:
          'Nothing, until you turn it on: Settings \u2192 Checks & storage \u2192 Check references online is off by default. Once it is on, DocuMend reads your reference list in this browser and, for each entry, sends one of two things: its DOI if it has one, or else its title and the first author\u2019s surname. Never the rest of the entry and never the text of your document. The year is not sent at all; it is compared on your computer. It goes to CrossRef (api.crossref.org) first. If CrossRef does not know a DOI, the DOI goes to the DOI registry (doi.org) to see whether it exists at all; if CrossRef has no work with that title, the title goes to Semantic Scholar (api.semanticscholar.org). If this copy of DocuMend has a contact address set up, CrossRef is also sent that address, which is the project\u2019s, not yours, so CrossRef can get in touch about heavy use. Requests go straight from your browser to those services, not through DocuMend\u2019s server; they carry no cookies and do not say which page they came from, though like any web request they show your IP address. Answers are kept in this browser so each reference is looked up once, and turning the switch off deletes them. In the Review panel you then see a reference that cannot be found, a year, title or first author that differs from the published record (a wrong year is fixed with one click), a DOI that belongs to another work, and a missing DOI with a button that adds it. Books, reports, theses and web pages are often not listed, so \u201cnot found\u201d is a prompt to check, not proof the source is made up. The references of a document that somebody shared with you are never looked up. Offline, or with the switch off, every other check works exactly as before.',
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Where your work lives',
    icon: Lock,
    tone: 'blue',
    description: 'What is on your computer, what the server knows, and what is not built yet.',
    articles: [
      {
        id: 'privacy-scan',
        title: 'Looking for personal details before you share',
        tag: 'Privacy',
        content:
          'In the editor, AI Tools → Privacy scan opens the Privacy tab of the Review panel. It lists email addresses, phone numbers, CNIC numbers, payment card numbers and bank account numbers (IBAN) found in the document; click one to go to it. It looks for the shape of a number, on your device, and sends nothing. It cannot tell that a name or a street address is private, so read those yourself. The same tab shows whether this document is encrypted here, synced, shared, and checked online.',
      },
      {
        id: 'what-is-stored',
        title: 'What is stored, and where',
        tag: 'Privacy',
        content:
          'The text of your documents is stored in this browser, in IndexedDB, and is encrypted there once you have a sync password (see Is my document encrypted on disk?). When you are signed in, DocuMend tells the server a title, a type, a date and a word count for each document — never the text. The server refuses a request that contains document content outright, with an error, rather than quietly ignoring it. The text only leaves this browser in two ways, and both encrypt it on your device first: Sync across devices (Settings → Account), which keeps a copy on the server that the server cannot read, so the document opens on your other computers; and the Share page, where a document you share with another account is also kept on the server in a form the server cannot read (see Sharing with another DocuMend account). If you turn on Check references online, a reference\u2019s DOI or title is also sent out to be looked up (see What is sent when you check references online). Without sync, a document created on another computer appears in your list with its name but cannot be opened here.',
      },
      {
        id: 'encrypted-on-disk',
        title: 'Is my document encrypted on disk?',
        tag: 'Privacy',
        content:
          'Yes, once you have a sync password (Settings → Account → Sync across devices). From then on the text of every document and every saved version is encrypted in this browser with AES-256, and what was there before is encrypted the first time you unlock. Without a sync password it is not: the text sits in this browser\u2019s own storage, protected only by your computer\u2019s login, so treat this browser profile as you would a folder on your desktop. Another DocuMend account in the same browser does not see your documents, but somebody who knows how to look into the browser\u2019s storage can. Some things stay readable either way, because the library needs them before you unlock: titles, folder names, dates, word counts, and the names and notes you give to versions. One limit worth knowing: right after the first encryption, the browser may keep traces of the old, unencrypted copy on the disk until it tidies up its own files.',
      },
      {
        id: 'sync-password',
        title: 'When DocuMend asks for your sync password',
        tag: 'Privacy',
        content:
          'When you open, create, import or share a document, or look at a saved version, in a tab that has not been unlocked yet. Type it once and that tab stays open until you close it, leave it untouched for 15 minutes, sign out, or choose Lock this device in Settings → Account; a new tab asks again. Locking hides the text on screen, and nothing typed is lost. It works without the internet. If you forget the password, use the backup code that was shown once when you set it up. If you lose both, the documents cannot be opened any more, not in this browser and not on the server, and nobody at DocuMend can open them for you. So keep the code somewhere safe, and keep an exported copy of anything you cannot afford to lose. Someone else who signs in to DocuMend in this same browser does not see your documents.',
      },
      {
        id: 'activity-log',
        title: 'The activity list in Settings',
        tag: 'Privacy',
        content:
          'Settings → Account → Recent activity lists sign-ins, exports, shares, and encrypted copies sent or received. It stays in this browser and is never sent anywhere, and it records which document, never its text. Entries are only added, and each one is chained to the one before, so if an entry is changed or removed later the list says so. Erasing the documents in this browser clears the list too.',
      },
      {
        id: 'privacy-mode',
        title: 'Hiding titles from the person beside you',
        tag: 'Privacy',
        content:
          'The Privacy mode switch in the sidebar blurs document titles in the dashboard and library until you point at one. It is for reading in a library or on a train. It does not encrypt anything, and it is remembered between visits.',
      },
      {
        id: 'offline',
        title: 'Working without the internet',
        tag: 'Offline',
        content:
          'Everything except signing in, sync, Share and the optional online reference check works offline: writing, importing, exporting, version history and every other check. Changes to your document list, and documents waiting to sync, wait in a queue and go up the next time you are online.',
      },
      {
        id: 'install',
        title: 'Installing DocuMend as an app',
        tag: 'App',
        content:
          'In Chrome and Edge, on a computer or an Android phone, press Install app in the sidebar. On an iPhone or iPad, open DocuMend in Safari, tap Share, then Add to Home Screen. The app has its own window and icon, opens without the internet, and holds the same documents as the browser it was installed from; on an iPhone or iPad it starts empty, and encrypted sync brings your documents over. On a computer you can also open a .docx, .txt or .md file with DocuMend from the file\u2019s own menu.',
      },
      {
        id: 'sharing',
        title: 'Sharing a document with someone',
        tag: 'Sharing',
        content:
          'Open the Share page. There are four ways, and all of them encrypt the document on your device first. With a DocuMend account: the other person finds it in their own library and it follows your changes (see Sharing with another DocuMend account). With a link: for a supervisor or anyone else without an account, who can read it and comment (see Sharing with a link). Sent directly: you give the other person a short room code, a link to it or a QR code, and the document goes from your browser straight to theirs; our server only introduces the two browsers and never sees the text. Or an encrypted file: the document is locked so that only the recipient’s key can open it, and you send the file however you like. The last two send a copy, so later changes do not reach the other person.',
      },
      {
        id: 'sharing-accounts',
        title: 'Sharing with another DocuMend account',
        tag: 'Sharing',
        content:
          'You both need a sync password (Settings → Account). The other person also turns on "Receive shared documents" there; until they do, nobody can find their address. Then open the Share page, type their email, choose View or Edit, compare the safety code if the document is sensitive, and press Share. They find it in My documents → Shared with me. With View they read it and comment on it. With Edit it opens in their editor, with the same tools, checks and export as their own documents; its name, folder, versions and deleting it stay with you. Your changes reach them a few seconds after they are saved, while you are online and unlocked. It is not live typing: if you both change the document, DocuMend asks which text to go on with. Any text of yours that is replaced is kept in your Version history. Two other people who both edit are asked the same question, but the text they give up may be lost.',
      },
      {
        id: 'sharing-link',
        title: 'Sharing with a link',
        tag: 'Sharing',
        content:
          'You need a sync password (Settings → Account); the other person needs nothing, not even an account. On the Share page, under Share with a link, type who it is for, choose 7, 30 or 90 days, press Create link, then Copy link, and send it to them. It opens in any browser and follows your changes. They can read the document, comment, reply and resolve, but not change the text. Anyone who has the link can open it, so make one for each person: their comments then carry the name you typed, and you can end one link without the others. A document can have up to 10 links. You can copy a link again on the Share page, or delete it there at any time. After its last day it stops working by itself.',
      },
      {
        id: 'sharing-comments',
        title: 'Commenting on a shared document',
        tag: 'Sharing',
        content:
          'Everyone who can open a shared document can comment on it, also with View or with a link. Select some words and press Comment: in the Review tab of the editor, or above the text of a document that you can only view. With nothing selected, the comment is about the whole document. In the editor they are in the review panel, under Comments. Anyone can reply, resolve a comment or open it again. You can delete your own comments, and the owner of the document can delete any. New comments arrive within about a minute, and need the internet. A comment is not part of the text, so exports and Version history do not include it. If the words it was about are gone, it stays in the list and says that the text has changed. Everyone with access sees the name on your account beside your comments, and only the owner sees your email address. Beside a comment made with a link stands the name the link was made for, and the word Link. When you stop sharing with somebody or delete their link, their comments stay.',
      },
      {
        id: 'sharing-server',
        title: 'What the server knows when you share with an account',
        tag: 'Sharing',
        content:
          'It keeps the title, the text and the comments encrypted with a key made for that one document, and that key locked for each person, so it can read none of them. It does know who shares with whom, whether they may view or edit, the dates, and how long the document is. It also knows who commented, when, and which comments are resolved, but not what they say or which words they are about. Of a link it knows when it was made, its last day, how often it is used and which comments came through it. The name you typed is encrypted, and so is the document’s key for the link. What opens them stands after the # in the link, a part that browsers never send to a server. Turning on "Receive shared documents" stores a public key for your account, and a private key that only your sync password opens. The safety code is made from the public key: if the code you see for someone is not the one they see in their Settings, somebody is in between, and you should not share.',
      },
      {
        id: 'sharing-stop',
        title: 'Stopping a share',
        tag: 'Sharing',
        content:
          'On the Share page, press the bin beside the person or the link. They can no longer open the document from that moment, and what you write afterwards is encrypted with a new key. It cannot take back what they already read, copied or wrote down. A shared document is never stored in the other person’s browser, which is why they need the internet to open it. They can also remove it from their own list. When the last person and the last link are gone, the comments are kept until you delete them there. Deleting the document, or closing your account, ends all its shares and deletes the comments.',
      },
    ],
  },
  {
    id: 'account',
    title: 'Your account and plan',
    icon: Sparkles,
    tone: 'mint',
    description: 'Signing in, what each plan allows, and how to leave.',
    articles: [
      {
        id: 'sign-in',
        title: 'Ways to sign in',
        tag: 'Account',
        content:
          'With Google, with a one-time link sent to your email, or with an email address and password. They all reach the same account: if you sign up with a password and later use Google with the same address, it is still you. The first time you do, the old password is removed, because only then is it certain that the address is yours; choose a new one in Settings. "Forgot password" sends the same one-time link and lands you on a page where you choose a new password.',
      },
      {
        id: 'plan-limits',
        title: 'What the plans actually limit',
        tag: 'Plans',
        content:
          'Basic keeps 50 documents and the last 10 automatic versions of each. Premium removes the document limit and keeps 50 automatic versions; Enterprise keeps 200. Versions you save by hand are never removed, on any plan. On every plan, the online space of one account ends at 1000 documents in the list and 200 MB of encrypted copies. These numbers are enforced in the app, not decoration — the 51st document on Basic is refused with a message saying why. Paid plans are planned for a future release, so no plan can be bought yet.',
      },
      {
        id: 'sign-out-everywhere',
        title: 'Signing out of a computer you no longer have',
        tag: 'Account',
        content:
          'Settings → Account → "Sign out everywhere" ends every session on every device, this one included. Changing your password does the same thing to every device except the one you changed it on.',
      },
      {
        id: 'leaving',
        title: 'Erasing your work, or closing your account',
        tag: 'Account',
        content:
          'Two separate buttons at the bottom of Settings → Account. "Erase your documents in this browser" removes the text and leaves the account. "Close your account" does both: the account, the document list on the server, and your documents here. Neither can be undone. Neither touches the documents of another account in this browser, and neither can reach documents on your other computers — those you clear from those computers.',
      },
    ],
  },
  {
    id: 'planned',
    title: 'Not built yet',
    icon: BookOpen,
    tone: 'blue',
    description: 'Things people ask about that this build does not do.',
    articles: [
      {
        id: 'mobile-planned',
        title: 'A phone app',
        tag: 'Planned',
        content:
          'An Android app built from this same workspace with Capacitor is section S10. The site works in a phone browser today, though the editor is happiest with a keyboard.',
      },
    ],
  },
];

/** Only shortcuts that are really wired up. Checked against Editor.jsx. */
const keyboardShortcuts = [
  { keys: ['Ctrl', 'S'], label: 'Save now' },
  { keys: ['Ctrl', 'Shift', 'S'], label: 'Save a copy (Save as)' },
  { keys: ['Ctrl', 'O'], label: 'Open a file' },
  { keys: ['Ctrl', 'P'], label: 'Print, or save as PDF' },
  { keys: ['Ctrl', 'F'], label: 'Find in document' },
  { keys: ['Ctrl', 'H'], label: 'Find and replace' },
  { keys: ['Ctrl', 'B'], label: 'Bold' },
  { keys: ['Ctrl', 'I'], label: 'Italic' },
  { keys: ['Ctrl', 'U'], label: 'Underline' },
  { keys: ['Ctrl', 'Z'], label: 'Undo' },
  { keys: ['Ctrl', 'Y'], label: 'Redo' },
];

export default function Help() {
  const [searchQuery, setSearchQuery] = useState('');
  const [openSections, setOpenSections] = useState({ start: true, checks: true, privacy: true });
  const [selectedArticle, setSelectedArticle] = useState(null);
  useEscapeKey(Boolean(selectedArticle), () => setSelectedArticle(null));
  const [toast, notify] = useToast(2600);

  // Global Shared Theme Context
  const { darkMode, toggleDarkMode } = useTheme();

  // Workspace Chrome Shell States
  const [activeNav, setActiveNav] = useState('Help and Guide');
  // The same stored preference every other page uses.
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);

  const toggleSection = (id) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return helpSections;

    return helpSections
      .map((sec) => {
        const matchingArticles = sec.articles.filter(
          (art) =>
            art.title.toLowerCase().includes(q) ||
            art.content.toLowerCase().includes(q) ||
            art.tag.toLowerCase().includes(q)
        );
        return {
          ...sec,
          articles: matchingArticles,
        };
      })
      .filter((sec) => sec.articles.length > 0 || sec.title.toLowerCase().includes(q));
  }, [searchQuery]);

  const selectNav = (label) => {
    const route = workspaceRoutes?.[label];
    if (route && label !== 'Help and Guide') {
      navigate(route);
      return;
    }
    if (label === 'Dashboard') return navigate('/dashboard');
    if (label === 'Editor') return navigate('/editor');
    if (label === 'Subscription' || label === 'Pricing') return navigate('/pricing');
    if (label === 'Version history') return navigate('/version');
    if (label === 'Features') return navigate('/features');
    if (label === 'Settings') return navigate('/settings');
    if (label === 'Storage') return navigate('/storage');
    if (label === 'Share Document') return navigate('/share');

    setActiveNav(label);
    if (label !== 'Help and Guide') notify(`${label} view selected`);
    setMobileSidebar(false);
  };

  return (
    <div className={`dash-shell ${darkMode ? 'dash-dark' : ''} ${privacyMode ? 'dash-private' : ''}`}>
      <MobileTopbar
        onMenu={() => setMobileSidebar(true)}
        onThemeToggle={toggleDarkMode}
        darkMode={darkMode}
      />

      <Sidebar
        activeNav={activeNav}
        onNavigate={selectNav}
        privacyMode={privacyMode}
        onPrivacyToggle={() => {
          setPrivacyMode(!privacyMode);
          notify(`Privacy mode ${privacyMode ? 'paused' : 'enabled'}`);
        }}
        darkMode={darkMode}
        onThemeToggle={toggleDarkMode}
        onLogout={() => setModal('logout')}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
      />

      <MobileDrawer
        open={mobileSidebar}
        onClose={() => setMobileSidebar(false)}
        activeNav={activeNav}
        onNavigate={selectNav}
        onPrivacyToggle={() => setPrivacyMode(!privacyMode)}
        onLogout={() => setModal('logout')}
      />

      <main className={`dash-main help-main-area ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <div className="help-glow-orb help-orb-1" aria-hidden="true" />
        <div className="help-glow-orb help-orb-2" aria-hidden="true" />

        <div className="help-container">
          {/* Top Page Banner */}
          <header className="help-hero">
            <div className="help-hero-badge">
              <Compass size={13} />
              <span>Help and Guide</span>
            </div>
            <h1>How DocuMend works</h1>
            <p>
              Quick answers about writing, saving, privacy and plans.
            </p>

            {/* Prominent Search Bar */}
            <div className="help-search-capsule">
              <Search size={18} className="help-search-icon" />
              <input
                type="text"
                placeholder="Search help"
                aria-label="Search help"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="help-clear-search-btn"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </header>

          {/* 3 Interactive Quick Start Cards */}
          <section className="help-quick-cards-grid" aria-label="Quick Start Guides">
            <div
              className="help-quick-card help-quick-card-mint"
              onClick={() => {
                setSelectedArticle(helpSections[0].articles[0]);
              }}
            >
              <div className="help-quick-card-icon">
                <Cpu size={22} />
              </div>
              <div className="help-quick-card-body">
                <span className="help-quick-tag">Start here</span>
                <h2>Making your first document</h2>
                <p>Create one, or open a Word or text file you already have.</p>
              </div>
              <span className="help-quick-arrow">
                Read Guide <ArrowRight size={13} />
              </span>
            </div>

            <div
              className="help-quick-card help-quick-card-gold"
              onClick={() => {
                setSelectedArticle(helpSections[1].articles[0]); // the checks
              }}
            >
              <div className="help-quick-card-icon">
                <Lock size={22} />
              </div>
              <div className="help-quick-card-body">
                <span className="help-quick-tag">The checks</span>
                <h2>What DocuMend checks for</h2>
                <p>Twenty-six things, all of them found on your own computer.</p>
              </div>
              <span className="help-quick-arrow">
                Read Guide <ArrowRight size={13} />
              </span>
            </div>

            <div
              className="help-quick-card help-quick-card-blue"
              onClick={() => {
                setSelectedArticle(helpSections[2].articles[0]); // where your work lives
              }}
            >
              <div className="help-quick-card-icon">
                <BookOpen size={22} />
              </div>
              <div className="help-quick-card-body">
                <span className="help-quick-tag">Privacy</span>
                <h2>What is stored, and where</h2>
                <p>Your text stays in this browser. With sync on, the server holds a copy it cannot read.</p>
              </div>
              <span className="help-quick-arrow">
                Read Guide <ArrowRight size={13} />
              </span>
            </div>
          </section>

          {/* Accordion Documentation Categories */}
          <section className="help-sections-wrap" aria-label="Help Categories">
            {filteredSections.map((sec) => {
              const IconComp = sec.icon;
              const isOpen = openSections[sec.id] ?? true;

              return (
                <div key={sec.id} className={`help-accordion-block help-tone-${sec.tone}`}>
                  <button
                    type="button"
                    className="help-accordion-header"
                    onClick={() => toggleSection(sec.id)}
                    aria-expanded={isOpen}
                  >
                    <div className="help-accordion-title">
                      <div className="help-accordion-icon-badge">
                        <IconComp size={18} />
                      </div>
                      <div>
                        <h2>{sec.title}</h2>
                        <p>{sec.description}</p>
                      </div>
                    </div>
                    <div className="help-accordion-right">
                      <span className="help-article-count-pill">{sec.articles.length} articles</span>
                      <ChevronDown
                        size={17}
                        className={`help-chevron-toggle ${isOpen ? 'is-expanded' : ''}`}
                      />
                    </div>
                  </button>

                  {isOpen && (
                    <div className="help-articles-list">
                      {sec.articles.map((art) => (
                        <div
                          key={art.id}
                          className="help-article-row"
                          onClick={() => setSelectedArticle(art)}
                        >
                          <div className="help-article-info">
                            <span className="help-article-tag">{art.tag}</span>
                            <h3>{art.title}</h3>
                          </div>
                          <div className="help-article-actions">
                            <span className="help-read-time">{readingTime(art)}</span>
                            <div className="help-row-arrow-circle">
                              <ArrowRight size={14} />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Keyboard Shortcuts Matrix Card */}
          <section className="help-shortcuts-matrix-card" aria-label="Keyboard Shortcuts">
            <div className="help-shortcuts-head">
              <div className="help-shortcuts-title">
                <div className="help-shortcuts-icon-badge">
                  <Keyboard size={18} />
                </div>
                <div>
                  <h2>Keyboard shortcuts</h2>
                  <p>Work faster from the keyboard.</p>
                </div>
              </div>
              <span className="help-shortcuts-counter">{keyboardShortcuts.length} shortcuts</span>
            </div>

            <div className="help-shortcuts-grid">
              {keyboardShortcuts.map((item) => (
                <div key={item.label} className="help-shortcut-card">
                  <span className="help-shortcut-label">{item.label}</span>
                  <div className="help-shortcut-keys">
                    {item.keys.map((k) => (
                      <kbd key={k} className="help-kbd">
                        {k}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Footer Contact Support Banner */}
          <footer className="help-support-banner">
            <div className="help-support-copy">
              <div className="help-support-icon">
                <MessageSquare size={20} />
              </div>
              {/* This offered "Explore Community Knowledge" with an
                  external-link icon, and opened nothing — there is no
                  community, no forum and no doc site to open. What does exist
                  is the Settings page, where every check is named, described
                  and switchable, which is where a question about the checks
                  actually gets answered. */}
              <div>
                <h2>See every writing check</h2>
                <p>Settings lists all 26 checks and the sections expected of every document type.</p>
              </div>
            </div>
            <button
              type="button"
              className="help-support-btn"
              onClick={() => navigate('/settings')}
            >
              <span>Open Settings</span>
              <ArrowRight size={14} />
            </button>
          </footer>
        </div>
      </main>

      {/* Article Detail Drawer Modal */}
      {selectedArticle && (
        <div
          className="help-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedArticle(null);
          }}
        >
          <div className="help-article-drawer" role="dialog" aria-modal="true" aria-labelledby="help-article-title">
            <div className="help-drawer-top">
              <div className="help-drawer-tags">
                <span className="help-drawer-tag-pill">{selectedArticle.tag}</span>
                <span className="help-drawer-time">{readingTime(selectedArticle)}</span>
              </div>
              <button
                type="button"
                className="help-drawer-close-btn"
                onClick={() => setSelectedArticle(null)}
                aria-label="Close article"
              >
                <X size={18} />
              </button>
            </div>

            <h2 className="help-drawer-title" id="help-article-title">{selectedArticle.title}</h2>

            <div className="help-drawer-body">
              <p>{selectedArticle.content}</p>
            </div>

            {/* "Validated by DocuMend ODIE Local Specification v2.4" used to
                sit here. There is no such specification and nothing validated
                these articles. This says something true instead. */}
            <div className="help-drawer-verified-box">
              <ShieldCheck size={16} />
              <span>Your writing stays private by default.</span>
            </div>

            <div className="help-drawer-footer">
              <button
                type="button"
                className="help-drawer-action-btn"
                onClick={() => {
                  setSelectedArticle(null);
                  navigate('/editor');
                }}
              >
                <FileText size={15} />
                <span>Try in Document Editor</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Dialog Modal */}
      <WorkspaceModal
        mode={modal}
        onClose={() => setModal(null)}
        onSubmit={() => setModal(null)}
        onLogout={() => {
          setModal(null);
          navigate('/');
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="help-toast" role="status" aria-live="polite">
          <Sparkles size={14} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}