import { Link } from 'react-router-dom';
import { CODE_ALPHABET, CODE_SPACE } from '../../core/code';
import { DEFAULT_RULES } from '../../core/rules';

const SECTIONS = [
  ['codes', 'The 4-character code'],
  ['students', 'For students'],
  ['korean', 'The Korean library'],
  ['my-learning', 'My learning'],
  ['offline', 'Offline and on your phone'],
  ['creators', 'For teachers and creators'],
  ['import', 'Import and export'],
  ['rules', 'Defaults and teacher rules'],
  ['modes', 'Reading, Listening and Writing'],
  ['accounts', 'Accounts and sign-in'],
  ['your-data', 'Your data: download or delete'],
  ['safety', 'Reports and moderation'],
  ['data', 'How data is stored'],
  ['api', 'API'],
  ['docker', 'Run it on a server'],
  ['scaling', 'Going to production'],
] as const;

export function DocsPage() {
  const r = DEFAULT_RULES;
  return (
    // minmax(0, 1fr): a long code line scrolls inside its box instead of widening the page on a phone.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav className="top-20 hidden self-start text-sm lg:sticky lg:block">
        <div className="mb-2 font-semibold">Manual</div>
        <ul className="space-y-1">
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="block py-0.5 text-slate-600 hover:text-slate-900">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="prose-doc max-w-3xl min-w-0">
        <details className="group mb-6 rounded-xl border border-slate-200 bg-white px-4 lg:hidden">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between font-semibold">
            Contents
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 text-slate-500 group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 8l5 5 5-5" />
            </svg>
          </summary>
          <ul className="mb-3 list-none! pl-0!">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="flex min-h-11 items-center text-slate-700 no-underline">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </details>
        <h1 className="text-3xl font-bold">Manual</h1>
        <p className="mt-2">
          This is a local prototype of a vocabulary and skills practice site for many teachers and many languages. Everything runs on your own computer: the database is one file and uploads go in one
          folder. No cloud account is needed.
        </p>

        <h2 id="codes">The 4-character code</h2>
        <p>
          Every deck gets its own code, such as <code>A7K9</code>. The code is the whole share link: a student types it on the home page, or opens <code>{location.origin}/A7K9</code>.
        </p>
        <ul>
          <li>
            Codes use only <code>{CODE_ALPHABET}</code>. There is no 0, O, 1, I or L, so a code read aloud in a video or copied from a screenshot is never mixed up.
          </li>
          <li>That gives {CODE_SPACE.toLocaleString()} possible codes. Codes that spell rude words are skipped.</li>
          <li>Upper or lower case both work (a7k9 = A7K9). Spaces and dashes are ignored.</li>
          <li>
            A code is picked at random when the deck is made and checked against every existing deck. The database also has a unique rule on the code, so two decks can never share one, even if they
            are made at the same moment.
          </li>
          <li>The code never changes when you edit the deck, so links in old videos keep working.</li>
        </ul>

        <h2 id="students">For students</h2>
        <ol>
          <li>Type the code on the home page (or open the link). No sign-up.</li>
          <li>Pick a mode: Words, Reading, Listening or Writing (the teacher decides which are on).</li>
          <li>
            Each session has up to {r.wordsPerSession} words: words due for review first, then new ones. Each word must be answered right {r.targetReps} times.
          </li>
          <li>
            Progress is saved for you as a guest in this browser. To keep it on other devices, <Link to="/login">create an account</Link>: your guest progress moves into it.
          </li>
        </ol>
        <p>
          Answers are saved in your browser first and then sent to the server. If the connection drops, keep practicing: a note shows how many answers are waiting, and they are sent as soon as you are
          back online (even after closing the tab). Each answer is stored once, even if it is sent twice.
        </p>
        <p>Keyboard: Space or Enter to continue, 1 to 4 to pick an option, 5 for “Not in the list”, X for “I don't know”, J to play the sound again, H for a reading hint.</p>

        <h2 id="korean">The Korean library</h2>
        <p>
          The Korean app’s 2,000-word list is built in. <Link to="/p/KR2K">KR2K</Link> holds every word: about 1,000 from the study images and 1,000 common TOPIK I words, each with romanization, Hindi
          and English meanings and two example sentences with Hindi translations. New words come in a mixed order, so a topic’s words are never all learned on the same day (related words learned
          together get confused).
        </p>
        <p>
          The same words are also split into 29 smaller decks on <Link to="/@korean">/@korean</Link>: one per study image (<code>KD23</code> to <code>KD2P</code>) and nine parts of common words (
          <code>KC23</code> to <code>KC2B</code>), handy for sharing one day’s words with a class. Run <code>npm run import:korean</code> after the word files change; decks are updated in place and
          progress is kept.
        </p>

        <h2 id="my-learning">My learning</h2>
        <p>
          <Link to="/me">My learning</Link> gathers every deck you have practiced, as a guest or signed in:
        </p>
        <ul>
          <li>
            <b>Reviews due now</b>, per deck and per skill, with a button that opens the skill with the most reviews waiting.
          </li>
          <li>
            <b>Day streak</b>: a day counts once you give a few answers (5, or your daily goal if smaller). One missed day a week is forgiven if you studied the day before. A study day ends at 4 a.m.
            your time, so a late session counts for the day you started it.
          </li>
          <li>
            <b>Today’s goal</b>: answers per day; change it from 5 to 1,000.
          </li>
          <li>
            <b>Reviews coming up</b> for the next 14 days, <b>memory strength</b> (learning, young, mature, mastered: how many days a word would stay without a review), a six-month <b>activity</b>{' '}
            map, and <b>words that keep slipping</b> (missed in half their recent answers, or forgotten 8 or more times after being learned: a “leech”; the deck's teacher can change the number).
          </li>
          <li>
            <b>Paused words</b>: when a word turns into a leech during practice, a note offers to pause it. You can also pause any slipping word here. Paused words leave practice and your due counts,
            on every skill, until you press <b>Bring back</b>. Their memory is kept.
          </li>
        </ul>

        <h2 id="offline">Offline and on your phone</h2>
        <p>
          The site works as an app: in Chrome or Edge choose <b>Install</b> (or <b>Add to Home screen</b> on a phone; on an iPhone, Share → Add to Home Screen). After the first visit the site itself
          is kept on your device, so it opens without a connection.
        </p>
        <p>
          To practise a deck offline, open it while you are online and press <b>Save for offline</b>. That keeps its words, your progress for each skill, and its recordings and pictures. Saved decks
          are listed on the home page under <b>Saved on this device</b>; press <b>Update</b> after the teacher changes the deck, or <b>Remove</b> to free the space. Answers you give offline are kept
          on the device and sent as soon as the connection is back (a note under the top bar says when you are offline). Progress shown offline is the copy from your last save or visit.
        </p>
        <p>
          When the site is updated, a note offers <b>Reload</b>; it never reloads by itself, so a practice session is not interrupted. Signing in or out on a shared device clears the saved progress of
          the previous person; saved decks and their files stay until removed.
        </p>
        <p>
          On a shared device, answers that are still waiting to be sent belong to the account that gave them. If someone else signs in before they are sent, they wait on the device and are sent when
          their own account signs in there again, never under someone else&apos;s. A guest who signs in or creates an account brings their waiting answers along, just like their progress.
        </p>

        <h2 id="creators">For teachers and creators</h2>
        <ol>
          <li>
            <Link to="/login">Create an account</Link> (username and password, or Google). You get a creator page at <code>/@yourname</code>, and also <code>yourname.localhost:5173</code>.
          </li>
          <li>
            In <Link to="/studio">Studio</Link>, press <b>New deck</b>, choose the languages and paste your words, one per line:
            <pre>
              <code>{'term | meaning | reading | example | example translation | meaning 2 | writing prompt\n물 | पानी | mul | 물 좀 주세요. | थोड़ा पानी दीजिए। | water'}</code>
            </pre>
            Only the first two columns are needed. Copying from a spreadsheet works too (tabs instead of |). In a Korean deck, <b>Add it automatically</b> fills in the romanization of every word that
            has none (the official Revised Romanization, sound changes included: 백마 becomes baengma). Glance over names and loanwords.
          </li>
          <li>You get the code right away. Share it in your video or class.</li>
          <li>Open the deck to change rules, branding (logo, title, note, badge, color), words and settings. Learners get the changes on their next session.</li>
        </ol>
        <p>
          Editing words keeps learner progress for every word whose term you did not change. Under <b>Words → Audio and pictures</b> you can upload your own recording for a word, and a picture that
          learners see with the meaning (when they meet the word, after each answer, and in reading and writing rounds). Photos are made smaller in your browser before they are sent, and the server
          removes location, camera and other hidden details from every picture; only which way up the photo goes is kept.
        </p>

        <h2 id="import">Import and export</h2>
        <p>
          Already have a list? On <b>New deck</b>, press <b>Import a file</b>. These work:
        </p>
        <ul>
          <li>
            <b>CSV or TSV</b> from Excel, Google Sheets or Numbers (save or download the sheet as CSV first). Commas, tabs, semicolons and <code>|</code> are all recognised, and so are files saved as
            UTF-8, UTF-16 or the older Korean code page.
          </li>
          <li>
            <b>Anki decks</b> (<code>.apkg</code>), from any Anki version. Your browser unpacks the file and sends only the words to the server first, so even a large deck previews quickly. When notes
            play a sound (<code>[sound:…]</code>) or show a picture, the <b>Import the audio … and the pictures …</b> option is ticked: after you create the deck, only the files its words use are
            uploaded (recordings in MP3, M4A, OGG, WAV or WebM up to 5 MB; pictures in PNG, JPEG, WebP or GIF up to 2 MB). Learners hear the recording instead of the device voice and see the picture
            with the meaning. Files count towards your account's upload space (500 MB unless the server says otherwise).
          </li>
          <li>
            <b>Anki text exports</b> (“Notes in Plain Text”). Their <code>#separator</code>, <code>#columns</code> and <code>#tags column</code> lines are followed.
          </li>
        </ul>
        <p>
          You then see <b>What each column holds</b>, already filled in from the column names (Word, Meaning, Romanization, Example …) or, without names, from the scripts it finds: a column in Hangul
          is the word. Change any column, check the preview, and create the deck. The deck languages are guessed the same way. HTML from Anki (bold, line breaks, <code>&amp;nbsp;</code>) is cleaned
          out; tags become the word's topic. For a Korean deck, words without a romanization get one automatically; untick <b>Add romanization</b> to leave them empty.
        </p>
        <p>
          A deck holds up to 2,000 words. A longer file becomes several decks, “Title (1 of 3)” and so on, each with its own code. Rows with no word or no meaning are skipped and listed, and fields
          longer than the card limits are shortened.
        </p>
        <p>
          To take a deck out, open it, go to <b>Words</b> and press <b>Download CSV</b> (opens in any spreadsheet; formulas are disarmed) or <b>Download for Anki</b> (in Anki: File → Import). Both
          read back in here with every column recognised.
        </p>

        <h2 id="rules">Defaults and teacher rules</h2>
        <p>
          Every deck starts with beginner-friendly defaults. A deck stores only the rules its teacher changed, so if a default gets better later, decks that never touched it get the improvement too.
        </p>
        <table>
          <thead>
            <tr>
              <th>Rule</th>
              <th>Default</th>
              <th>What a teacher can do</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Practice modes</td>
              <td>All four on</td>
              <td>Turn any of them off (at least one stays on)</td>
            </tr>
            <tr>
              <td>Words per session</td>
              <td>{r.wordsPerSession}</td>
              <td>3 to 50</td>
            </tr>
            <tr>
              <td>Right answers per word (target repetitions)</td>
              <td>{r.targetReps}</td>
              <td>1 to 5</td>
            </tr>
            <tr>
              <td>How questions start</td>
              <td>Recall first: think of the meaning, press “I know it”, then pick</td>
              <td>Show options at once</td>
            </tr>
            <tr>
              <td>“Not in the list”</td>
              <td>On: about 1 question in 5 leaves the answer out (never on a word's very first test)</td>
              <td>Turn off</td>
            </tr>
            <tr>
              <td>Show new words first</td>
              <td>On (a “New word” card before the first test)</td>
              <td>Turn off</td>
            </tr>
            <tr>
              <td>End of session</td>
              <td>Drill missed words, show a summary, suggest a next step</td>
              <td>Turn each one off</td>
            </tr>
            <tr>
              <td>Reading hint</td>
              <td>One tap away</td>
              <td>Always show, or hide completely</td>
            </tr>
            <tr>
              <td>Listening</td>
              <td>
                Speed {r.listening.speed}×, {r.listening.gapSeconds}s pause, then an example sentence; reading aid when no voice
              </td>
              <td>Change speed and pause, turn sentences or the text fallback off</td>
            </tr>
            <tr>
              <td>Writing</td>
              <td>Guided: type or tap letter tiles, one-letter slips count, accents optional</td>
              <td>Self-check on paper, or strict typing; add your own writing prompts</td>
            </tr>
            <tr>
              <td>How well learners should remember (desired retention)</td>
              <td>{Math.round(r.memory.retention * 100)}%</td>
              <td>80% to 97%. Higher brings words back sooner (more reviews, less forgetting)</td>
            </tr>
            <tr>
              <td>Word that keeps slipping (leech)</td>
              <td>
                Forgotten {r.memory.leechLapses} times after it was learned, then every {Math.ceil(r.memory.leechLapses / 2)} more
              </td>
              <td>4 to 20 misses</td>
            </tr>
          </tbody>
        </table>
        <p>
          Wrong options are chosen to be hard to rule out: words the learner already studied, the same part of speech and topic, and words that look alike. Never a true synonym. Options a word showed
          recently are not reused right away.
        </p>

        <h2 id="modes">Reading, Listening and Writing</h2>
        <h3>📖 Reading</h3>
        <p>
          The learner reads a word (first time) or its example sentence (repeats), then reveals the meaning and says if they got it. The reading aid (romanization, pinyin, romaji, transliteration) is
          one tap away by default, so beginners are never stuck. Teachers can show it always or hide it. Using the hint still counts, but the word comes back a little sooner.
        </p>
        <h3>🎧 Listening</h3>
        <p>
          The word plays, then a pause, then an example sentence, and the learner picks the meaning. Sliders change speed and pause length (remembered on that device). Sound comes from the teacher's
          recording if there is one, otherwise from the device's voice for that language. If the device has no voice for the language, the page says so and shows the reading aid instead, so the round
          still works.
        </p>
        <h3>✍️ Writing</h3>
        <ul>
          <li>
            <b>Guided (default):</b> type the word, or tap letter tiles (the word's own letters or syllables plus a few extra). Nobody needs a special keyboard. A one-letter slip counts as “almost”;
            accents are optional.
          </li>
          <li>
            <b>Strict:</b> type it exactly, accents and all. No tiles.
          </li>
          <li>
            <b>Letter by letter:</b> after a wrong or almost-right answer, the word is shown with the wrong, missing and extra letters marked, and a short note says what differs. In Korean the note
            looks inside the syllable block: “방 (you wrote 밤): final consonant ㅇ, not ㅁ”.
          </li>
          <li>
            <b>Keyboard still on English?</b> In Korean decks, letters typed on an English layout are read the way a Korean (2-set) keyboard would type them: <code>rkqkd</code> counts as 가방.
            Romanization (<code>gabang</code>) does not count: the task is to write Hangul.
          </li>
          <li>
            <b>Self-check:</b> write on paper, then compare.
          </li>
          <li>
            <b>Writing prompts:</b> add a 7th column to a word, like “Write a sentence about your friend”. On the word's repeat, the learner writes freely and compares with the example.
          </li>
        </ul>
        <p>Only writing (producing the word) can push a word's next review beyond 7 days. Recognising it (words, reading, listening) keeps reviews within a week.</p>

        <h2 id="accounts">Accounts and sign-in</h2>
        <ul>
          <li>
            <b>Guest:</b> made automatically the first time someone practices. Stored as a normal user marked “guest”.
          </li>
          <li>
            <b>Username and password:</b> passwords are hashed with scrypt and a random salt. Sessions are random tokens in an httpOnly cookie; only a hash of the token is stored.
          </li>
          <li>
            <b>Choosing a password:</b> at least 8 characters, with no rules about capitals or symbols; a few words in a row make a strong one. The 2,000 or so most common passwords, runs like
            <code>12345678</code>, and passwords built from your username, your name or this site&apos;s name (<code>mina2024</code>, <code>Vocab123!</code>) are refused, and the message says why.
          </li>
          <li>
            <b>Your account page</b> (press your name in the top bar): change your name or password, and see the devices you are signed in on (as &ldquo;Chrome on Android&rdquo; and the like). Sign
            out one you do not recognise, or all others at once. Changing the password signs out every other device.
          </li>
          <li>
            <b>Forgot your password?</b> There is no email here, so ask the person who runs the site. An admin opens the Admin page, types your username under <b>Help someone sign in</b> and gives you
            the link it makes. The link works once, within 24 hours; it asks for a new password (same rules as above), signs out every device on your account, and then you sign in as usual. A newer
            link stops older ones working. On the server, <code>npm run admin -- reset-link &lt;username&gt;</code> makes the same link, so the only admin can get back in too.
          </li>
          <li>
            <b>Google:</b> locally this opens a pretend Google page where you type any name and email. The real Google sign-in plugs into the same place (see below).
          </li>
        </ul>

        <h2 id="your-data">Your data: download or delete</h2>
        <p>
          Open <Link to="/account">Your account</Link> (press your name in the top bar, or the link at the bottom of My learning). Guests have the same page.
        </p>
        <ul>
          <li>
            <b>Download my data</b> gives one JSON file with everything the site stores about you: your account, settings, your creator page, every deck and word you made, how well you know each word
            in each skill, every answer you gave (with time and result), paused words, reports you filed, your uploads (as links), your signed-in devices and when password reset links were made for
            you. Passwords, sign-in tokens and reset links themselves are never in it. Ten downloads an hour.
          </li>
          <li>
            <b>Delete my account</b> asks you to type your username (or your name, for a Google account; guests type <code>delete</code>) and, if you have one, your password. It removes your account,
            your creator page with its decks and words, what students learned on those words, your uploads, progress, answers, paused words, settings and sessions, and signs this browser out. Reports
            you filed stay for moderators without your name; students keep their own record of what they answered. It cannot be undone, and backups made before keep their copy until they are rotated
            out (14 by default).
          </li>
          <li>The only admin cannot delete their account: make someone else an admin first, so reports can still be handled.</li>
          <li>
            <b>This device</b> shows answers that have not reached the server yet, and answers from another account waiting on a shared device (you can discard those).
          </li>
        </ul>

        <h2 id="safety">Reports and moderation</h2>
        <ul>
          <li>Every deck and word has a ⚑ Report link. Guests can report too.</li>
          <li>
            Each deck or word has a status: <b>active</b>, <b>flagged</b> (still usable, shows “under review”) or <b>hidden</b> (the code says “not found”).
          </li>
          <li>Reports from 3 different people flag it automatically; 10 hide it. An admin decides on the Admin page, which closes the reports.</li>
          <li>Rate limits: 10 new decks per hour per account and per network address, 20 reports per hour, plus limits on sign-up, sign-in and uploads.</li>
          <li>Uploads accept only images (2 MB) and audio (5 MB) of known types.</li>
        </ul>

        <h2 id="data">How data is stored</h2>
        <p>
          Everything lives in the <code>platform/.data</code> folder: <code>vocab.db</code> (SQLite) and <code>media/</code> (uploads). Delete the folder, or run <code>npm run reset</code>, to start
          fresh.
        </p>
        <table>
          <thead>
            <tr>
              <th>Table</th>
              <th>What it holds</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>users, sessions, password_resets</td>
              <td>Guests and members, password hashes, session token hashes, reset link hashes (kept 30 days after use or expiry)</td>
            </tr>
            <tr>
              <td>creators</td>
              <td>One per teacher: slug (for /@slug and subdomains), name, branding, status</td>
            </tr>
            <tr>
              <td>decks</td>
              <td>creator_id, unique code, target and source language, script_meta, ruleset (only changed rules), branding, visibility, moderation_status</td>
            </tr>
            <tr>
              <td>cards</td>
              <td>term, reading, meaning, second meaning, examples, audio, writing prompt, moderation_status</td>
            </tr>
            <tr>
              <td>progress</td>
              <td>Spaced-repetition memory (FSRS) per learner, word and skill</td>
            </tr>
            <tr>
              <td>attempts</td>
              <td>Every answer: skill, outcome, grade, time</td>
            </tr>
            <tr>
              <td>reports, rate_events, media</td>
              <td>Moderation reports, rate-limit counters, uploaded file records</td>
            </tr>
          </tbody>
        </table>
        <p>
          Any language works because nothing is tied to Korean: a deck says which language it teaches and how that language is written (<code>script_meta</code>: script code like Hang, Latn, Deva or
          Jpan, left-to-right or right-to-left, and what the reading aid is called). The script decides how typed answers are compared and how letter tiles are cut.
        </p>

        <h2 id="api">API</h2>
        <p>
          Everything the site does goes through a small JSON API. The <Link to="/docs/api">API reference</Link> lists every route, who may call it, and the exact fields it accepts. It is built from
          the running server's OpenAPI 3.1 document (<a href="/api/openapi.json">/api/openapi.json</a>), which you can import into Postman, Insomnia or Bruno. A test keeps the document and the server
          in step.
        </p>

        <h2 id="docker">Run it on a server</h2>
        <p>
          The whole site is one Docker image: the API, the website and the Korean library. Everything it stores (database, uploads, backups) lives in one volume, so the container itself can be
          replaced at any time. From the <code>platform</code> folder:
        </p>
        <pre>
          <code>{`docker compose up -d --build          start on http://localhost:8787
docker compose logs -f                follow the logs (JSON lines)
docker compose down                   stop; the data volume is kept`}</code>
        </pre>
        <p>The first start creates the database and adds the Korean library. Nobody is an admin yet: sign up on the site, then make your account an admin from the server:</p>
        <pre>
          <code>{`docker compose exec app node dist/server/admin.js promote <your username>
docker compose exec app node dist/server/admin.js list`}</code>
        </pre>
        <p>
          Someone forgot their password? Make them a one-time link (set <code>PUBLIC_URL</code> so it prints the full address):
        </p>
        <pre>
          <code>{`docker compose exec app node dist/server/admin.js reset-link <their username>`}</code>
        </pre>
        <p>Backups can be taken while the site runs. Copy them off the server too, so a lost disk does not take the backups with it:</p>
        <pre>
          <code>{`docker compose exec app node dist/server/backup.js
docker compose cp app:/data/backups ./vocab-backups`}</code>
        </pre>
        <p>To restore, stop the site first. The database being replaced is kept next to it, so a restore can be undone:</p>
        <pre>
          <code>{`docker compose stop app
docker compose run --rm app node dist/server/restore.js /data/backups/vocab-<time>.db
docker compose start app`}</code>
        </pre>
        <p>On a new server, restore from the copied folder before the first start:</p>
        <pre>
          <code>{`docker compose run --rm -v "$PWD/vocab-backups:/restore:ro" app node dist/server/restore.js /restore/vocab-<time>.db
docker compose up -d`}</code>
        </pre>
        <p>
          The container runs as an unprivileged user with a read-only file system and no extra capabilities, and only this computer can reach it until you change the port line in{' '}
          <code>compose.yaml</code>. For a public site, put a reverse proxy such as Caddy in front for https, and set <code>PUBLIC_URL</code>, <code>BASE_DOMAIN</code> and{' '}
          <code>TRUST_PROXY=true</code>.
        </p>
        <p>
          To know when something goes wrong, turn on metrics and start the bundled Prometheus. It checks the site every 30 seconds and raises an alert when the site is down, more than 2 % of requests
          fail, the API gets slow, there has been no backup for 2 days, housekeeping stops, or many sign-ins fail at once:
        </p>
        <pre>
          <code>{`echo "METRICS_TOKEN=$(openssl rand -hex 24)" >> .env
docker compose --profile monitoring up -d
# alerts: http://localhost:9090/alerts`}</code>
        </pre>
        <p>
          The metrics (<code>/metrics</code>, only with the token) count requests by route and status with their times, answers by skill and sign-ins, and show accounts, decks, words, storage and when
          the last backup ran. They never contain names, deck codes or anything a learner typed. The rules are in <code>docker/monitoring/alerts.yml</code>; add an Alertmanager to get them by e-mail
          or chat.
        </p>

        <h2 id="scaling">Going to production</h2>
        <p>The code is split so storage can move to the cloud without touching the learning logic:</p>
        <pre>
          <code>{`src/core/      pure logic: codes, rules, quiz, sessions, scripts (no database)
src/server/ports.ts      the swap points (interfaces)
  DeckStore  CreatorStore  UserStore  ProgressStore  ReportStore
  AuthService  MediaStore  ModerationService  RateLimiter  GoogleProvider
src/server/adapters/     today's local versions: SQLite, local folder, mock Google
src/server/container.ts  the one file that picks which adapter to use`}</code>
        </pre>
        <ul>
          <li>
            <b>Database:</b> write Postgres (for example Supabase) versions of the stores. The schema already uses UUIDs, creator_id on every tenant row and JSON columns, so it maps one to one.
          </li>
          <li>
            <b>Files:</b> a <code>MediaStore</code> for S3, Cloudflare R2 or Supabase Storage (put, get, remove).
          </li>
          <li>
            <b>Google:</b> a <code>GoogleProvider</code> that redirects to Google and checks the returned token. The routes and the account linking are already there.
          </li>
          <li>
            <b>Subdomains:</b> set <code>BASE_DOMAIN</code> to your domain and add a wildcard DNS record (<code>*.yourdomain.com</code>). The server already reads the creator from the host name.
            Custom domains need one extra lookup table.
          </li>
          <li>
            <b>Rate limits:</b> move <code>RateLimiter</code> to Redis or the database when running more than one server.
          </li>
        </ul>
      </article>
    </div>
  );
}
