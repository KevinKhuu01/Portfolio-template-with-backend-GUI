# Portfolio Template with Backend GUI

A clean, fast portfolio website for students and developers, with a **point-and-click editor that runs on your own computer**. You edit everything (text, photo, projects, menu, resume, transcript) in your browser, click **Publish**, and the live site updates a minute later.

- **No code needed** once it's set up. Every word on the site can be changed from the editor.
- **Free to run.** The live site is plain HTML, CSS and JavaScript, hosted for free on Netlify (or Cloudflare Pages / Vercel).
- **Hard to hack.** The live site has no login, no database and no server code. The editor only ever runs on your computer.
- **Looks good everywhere.** Desktop, tablet and phone layouts, with a sticky menu and a collapsible phone menu.
- **No frameworks, no build step.** The editor is one Python file using only the standard library.
- **Open source (MIT).** Use it, change it and share it freely. See [License](#license).

![The public site on a desktop](docs/screenshots/desktop-public.png)

---

## Contents

1. [Screenshots](#screenshots)
2. [Features](#features)
3. [How it works](#how-it-works)
4. [Why it's secure](#why-its-secure)
5. [What it costs](#what-it-costs)
6. [Setup, step by step](#setup-step-by-step)
7. [Using the editor](#using-the-editor)
8. [Publishing changes](#publishing-changes)
9. [Removing parts you don't need](#removing-parts-you-dont-need)
10. [Changing colours and fonts](#changing-colours-and-fonts)
11. [Other free hosts](#other-free-hosts)
12. [Troubleshooting](#troubleshooting)
13. [Project structure](#project-structure)
14. [License](#license)

---

## Screenshots

These show a real portfolio built with this template. Your copy starts with placeholder content ("Your Name") that you replace in the editor.

### Public site

| Desktop | Transcript page (desktop) |
| --- | --- |
| ![Home page on a desktop](docs/screenshots/desktop-public.png) | ![Transcript page on a desktop](docs/screenshots/desktop-transcript.png) |

| Tablet | Phone: top of page | Phone: menu bar after scrolling | Phone: menu open |
| --- | --- | --- | --- |
| <img src="docs/screenshots/tablet-public.png" alt="Home page on a tablet" width="260"> | <img src="docs/screenshots/mobile-top.jpg" alt="Phone, top of the page" width="200"> | <img src="docs/screenshots/mobile-scrolled.jpg" alt="Phone, scrolled, with the small menu bar" width="200"> | <img src="docs/screenshots/mobile-menu.jpg" alt="Phone, menu open" width="200"> |

On phones the menu is a vertical list. Once you scroll past it, it collapses into a small bar with a ☰ button that opens it again.

### Editor (backend)

The editor is the same page with editing controls on top. It runs only on your computer.

| Log in | Editing the page |
| --- | --- |
| ![Editor login](docs/screenshots/editor-login.jpg) | ![The editor with its bottom toolbar](docs/screenshots/editor-desktop.jpg) |

| Reorder, edit or delete any item | Editing an entry |
| --- | --- |
| ![Hover controls on each item](docs/screenshots/editor-controls.jpg) | ![The edit dialog for a project](docs/screenshots/editor-edit-entry.jpg) |

| Sync GitHub repos | Publish to the live site |
| --- | --- |
| ![Adding GitHub repos that aren't on the page yet](docs/screenshots/editor-sync.jpg) | ![The publish dialog](docs/screenshots/editor-publish.jpg) |

---

## Features

**The public site**
- **Header:** name, role, school, program, specialization, expected graduation, GPA and contact links. Links shaped like `Email: you@example.com` show a dark label with the address as the link, and plain links (GitHub · LinkedIn) share one row. The square headshot grows to match the height of the text beside it.
- **Section types**, as many as you like, in any order:
  - **Entries** for positions, experience, volunteering, awards and projects. Each has a title, organization, location, dates, description, bullet points and an optional link shown on the right.
  - **About** text with an interests list.
  - **News** with dates. Long lists fold behind a "show more" button.
  - **Tech stack** groups shown as tiles.
  - **Course map:** every term as a row and every course as a box colour-coded by status (transfer, complete, in progress, registered, planned), with a legend. There's an optional second grid for a previous school.
  - **Link to the transcript or resume page.**
- **Menu:** one line on desktop, sticky while you scroll. Any section can sit inside another's dropdown. A dropdown button has its own name (e.g. "Academics ▾"), and its own entry inside the dropdown can be renamed and placed first or last.
- **Transcript page:** schools and groups each with a cumulative GPA, terms with a term GPA and standing (e.g. Dean's List), course tables, dividers between schools, and a link to your official PDF.
- **Resume:** opens your PDF in the visitor's browser.
- **Empty sections hide themselves** from visitors and from the menu, but stay visible in the editor so you can fill them later.
- **Link previews:** your name, description and photo appear when your link is pasted into LinkedIn, Discord, iMessage and similar apps.
- **Footer:** "Back to top", a "Last updated" date that the editor sets on every save, and ©.

**The editor**
- **Edit everything in place.** Hover any item for **⠿** (drag to reorder, or Tab to it and use the arrow keys), **✎** (edit) and **✕** (delete). There are **+ Add** buttons under every list, and **+ Add section** at the bottom.
- **Uploads:** photo (JPG, PNG, WebP, GIF), resume PDF and transcript PDF, up to 10 MB each. Replaced uploads are cleaned up automatically.
- **Edit menu:** names, dropdowns, and each dropdown's own entry.
- **Editor / Public view switch:** see exactly what visitors will see, including unsaved changes, without leaving the editor.
- **Sync GitHub repos:** a bubble counts your public GitHub repos that aren't on the page yet. Pick **Add to Projects**, **Decide later** or **Don't show again** for each one.
- **Save** (⌘S / Ctrl+S) keeps a backup of the previous version each time (the last 30). **Discard changes** throws away unsaved edits.
- **Publish** saves, commits the `site` folder with your message and pushes it to GitHub. Netlify then updates the live site.
- **Disconnect** logs you out and stops the editor. Closing the tab also stops it after a few seconds.
- The editor's browser tab title ends in "· Editor", so you can tell it apart from the live site.
- **Mac app:** double-click **Portfolio Editor.app** to start the editor and open it in your browser.

---

## How it works

```
 Your computer                                   The internet
 ┌───────────────────────────────────────┐       ┌───────────────────────┐
 │  Browser ── http://127.0.0.1:8765 ──┐ │       │  GitHub (your repo)   │
 │                                     ▼ │ push  │          │            │
 │  editor/editor_server.py  ── writes ──┼──────▶│          ▼            │
 │  (Python, local only)     site/content.json   │  Netlify publishes    │
 │                                       │       │  only the site/ folder│
 └───────────────────────────────────────┘       └──────────┬────────────┘
                                                             ▼
                                                  Visitors get plain files
                                                  (HTML, CSS, JS, JSON)
```

- **All your content lives in one file, `site/content.json`.** `site/script.js` reads it and builds the pages in the visitor's browser. You never need to edit HTML.
- **The editor** (`editor/editor_server.py`) is a small web server that only listens on `127.0.0.1`, so only your own computer can reach it. It serves the same pages with an editing layer added (`editor/static/editor.js` and `editor.css`), and writes your changes back to `content.json`.
- **Publishing** is ordinary git: commit `site/`, push to GitHub. Netlify watches the repo and republishes the `site` folder on each push. There's no build command.

---

## Why it's secure

**The live site has nothing to attack.**
- It's only static files: no login, no database, no server code, no admin page and no forms. There's nothing to log in to, inject into or take over.
- Netlify publishes **only the `site` folder**. The editor's code, your password hash and backups are never on the web.
- All text is inserted as plain text, never as HTML. Every link is checked, and only `http`, `https`, `mailto`, `tel` and the site's own files are allowed, so content can't inject scripts.
- `netlify.toml` adds strict security headers: a Content Security Policy that only allows the site's own scripts and styles, no framing (stops clickjacking), `nosniff`, and no camera, microphone or location access.

**The editor is locked down too.**
- It listens only on `127.0.0.1`. Other devices on your Wi-Fi, and the internet, can't reach it.
- The password is stored only as a **scrypt hash** in `editor/password_hash.txt`, never as the password itself. That file is in `.gitignore`. Passwords must be at least 12 characters.
- After 5 wrong passwords, logins lock for 30 seconds, then longer each time (up to 15 minutes).
- Sessions use an HttpOnly, SameSite=Strict cookie and end after 1 hour idle or 8 hours total.
- Every change needs a per-session security token. Requests from other websites or other host names are refused, which blocks cross-site requests and DNS-rebinding tricks.
- Saved content is validated, then written atomically, so a crash never leaves half a file. Uploads are checked by their actual contents, not their file name, and saved under a new random name.
- Publishing runs git with a fixed list of paths (`site`, `netlify.toml`, `.gitignore`), never through a shell, so a commit message can't run commands.

**Things you still need to do:**
- **Check PDFs for private details** (phone number, student ID, home address) before uploading. Everything in `site/files/` is public.
- **Keep your editor password private** and don't reuse it elsewhere.
- **Never commit `editor/password_hash.txt`.** `.gitignore` already blocks it.

---

## What it costs

**$0** for a normal personal portfolio:
- **Netlify's free plan** hosts static sites with a free `yourname.netlify.app` address and HTTPS. A portfolio uses a tiny fraction of the free bandwidth and needs no build minutes, since there's no build step.
- **GitHub** is free for public and private repositories. Netlify can deploy from a private repo.
- **The editor** runs on your own computer, so there's no server to pay for.
- **Optional:** a custom domain (e.g. `yourname.com`) costs around $10–20 a year from any registrar. Netlify connects it and adds HTTPS for free.

Free-plan limits can change, so check each host's pricing page.

---

## Setup, step by step

### 1. What you need
- **Python 3.9 or newer.** Macs with recent macOS usually have it: run `python3 --version` in Terminal to check. Otherwise install it from [python.org](https://www.python.org/downloads/) or with Homebrew (`brew install python`). On Windows, install it from python.org and tick "Add Python to PATH".
- **Git**, to send your site to GitHub. On a Mac, running `git --version` offers to install it if it's missing. On Windows, use [git-scm.com](https://git-scm.com/).
- **A GitHub account** and **a Netlify account.** Both are free, and you can sign up for Netlify with your GitHub account.

### 2. Get your own copy
- On GitHub, click **Use this template → Create a new repository** (or fork it). Name it whatever you like (e.g. `portfolio`). Public or private both work.
- Clone it to your computer:
  ```bash
  git clone git@github.com:YOUR-USERNAME/portfolio.git
  ```
  If you haven't set up an SSH key, use the HTTPS address GitHub shows instead, or follow GitHub's guide [Connecting to GitHub with SSH](https://docs.github.com/en/authentication/connecting-to-github-with-ssh). The editor's **Publish** button needs `git push` to work **without asking for a password**: an SSH key without a passphrase, or one loaded in your SSH agent / macOS Keychain, or a saved HTTPS credential.

### 3. Choose your editor password (one time)
In Terminal, from the project folder:
```bash
python3 editor/editor_server.py --set-password
```
Type it twice. Nothing shows while you type, which is normal. Use at least 12 characters. Only a scrambled hash is saved, in `editor/password_hash.txt`.

On a Mac you can instead just open **Portfolio Editor.app**: if no password is set yet, it offers to open Terminal for you.

### 4. Start the editor
- **Mac:** double-click **Portfolio Editor.app** in the project folder. It starts the editor and opens it in your browser.
  - The first time, macOS may say the app can't be opened because it's from an unidentified developer. Right-click the app and choose **Open**, then **Open** again. Or go to **System Settings → Privacy & Security** and click **Open Anyway**.
  - If macOS says the app is "damaged" (this happens with apps downloaded in a zip), run this once in Terminal from the project folder:
    ```bash
    xattr -dr com.apple.quarantine "Portfolio Editor.app"
    ```
  - Keep the app inside the project folder. To start it from the Dock, drag it there; that only adds a shortcut. To run a copy from somewhere else, open the app in Script Editor and set `projectFolderFullPath` at the top to your project folder's full path.
- **Any system (Mac, Windows, Linux):**
  ```bash
  python3 editor/editor_server.py
  ```
  It opens http://127.0.0.1:8765 in your browser. On Windows, use `py` instead of `python3` if needed.

Log in with your password.

### 5. Replace the sample content
Work from top to bottom:
1. **Edit header** (bottom bar): your name, role, school, program, specialization, graduation date and GPA. Leave any field empty to hide it.
2. **Contact links:** hover each link and click ✎. Use labels like `Email: you@example.com` with the address `mailto:you@example.com`. For GitHub, use your profile address (`https://github.com/your-username`); the Sync GitHub repos button reads your username from it.
3. **Upload new photo** under the headshot. A square photo works best.
4. **Each section:** ✎ to edit, ✕ to delete, ⠿ to drag. Delete the sample entries and add your own with **+ Add entry**.
5. **Projects:** click **Sync GitHub repos** to add your repos automatically, then edit each one.
6. **Resume:** **Upload new resume PDF** under the Resume section.
7. **Transcript page:** click the transcript link, then edit schools, terms and courses there. Use **Upload transcript PDF** for the official copy, or delete the transcript section if you don't want it (see [Removing parts you don't need](#removing-parts-you-dont-need)).
8. **✎ Edit menu** (under the menu): set names and dropdowns.
9. Flip **Editor / Public view** to check how it looks, then click **Save**.

### 6. Put it on GitHub
If you used **Use this template** and cloned it, your repo already exists. Click **Publish** in the editor, type a message like "My portfolio", and it commits and pushes.

Or by hand:
```bash
git add site netlify.toml .gitignore
git commit -m "My portfolio"
git push
```

### 7. Connect Netlify (one time)
1. Log in to [app.netlify.com](https://app.netlify.com/) and choose **Add new site → Import an existing project → GitHub**.
2. Allow Netlify to access your repository. You can limit it to just this repo.
3. Netlify reads `netlify.toml` automatically. Check that **Publish directory** is `site` and **Build command** is empty.
4. Click **Deploy**. After about a minute your site is live at an address like `https://random-name-123.netlify.app`.
5. Optional: **Site configuration → Change site name** to get `https://yourname.netlify.app`, or **Domain management** to add your own domain.

### 8. Turn on link previews
In the editor, open **Edit header**:
- **Site address:** your live address, e.g. `https://yourname.netlify.app`. This is needed for your photo to show in previews.
- **Link preview text:** optional, one sentence about you.

Save and Publish. Pasting your link into LinkedIn, Discord or iMessage now shows your name, text and photo. Apps cache previews, so an old preview can take a while to update.

---

## Using the editor

**Bottom bar**

| Button | What it does |
| --- | --- |
| **Editor / Public view** | Switch between editing and exactly what visitors see (including unsaved changes). |
| **Sync GitHub repos** | The bubble counts public repos whose link isn't on the page. Opens a list to add, defer or hide each one. |
| **Edit header** | Name, role, school, program, specialization, graduation, GPA, site address, link preview text. |
| **Edit transcript details** / **Edit resume details** | Shown on those pages: headings, notes and link text. |
| **Discard changes** | Throws away everything since your last save. |
| **Save** (⌘S / Ctrl+S) | Writes `content.json`, keeps a backup of the old one, and updates the link-preview tags. |
| **Publish** | Saves, then commits and pushes the site to GitHub. Netlify updates a minute or two later. |
| **Disconnect** | Logs out and stops the editor straight away. |

**On the page**
- **Hover any item** (a link, entry, course, term, tech group, news item or section) to see:
  - **⠿** drag to reorder. Press and hold, then move up or down. With the keyboard, Tab to it and use the arrow keys.
  - **✎** edit its fields.
  - **✕** delete it.
- **+ Add …** buttons under each list add a new item. **+ Add section** at the bottom of the home page adds a whole section and lets you pick its type.
- **Sections** reorder the same way, and the menu follows the section order.

**Menu (✎ Edit menu, under the menu)**
- **Menu name:** what the menu shows. Leave it empty to use the section title.
- **Show in menu:** top of the menu, or inside another item's dropdown. Dropdowns are one level deep.
- A section with others under it becomes a **dropdown button** with its menu name (e.g. "Experience ▾"). For those sections you can also set **its name inside its own dropdown** (e.g. "Professional") and whether that entry comes **first or last**.

**Entries**
- **Dates** like `Sep 2026 – Present` appear on the right.
- **Link address** plus **Link text** (e.g. "GitHub repository") shows the link next to the dates. Leave the link text empty to make the title itself the link.
- **Description** is a paragraph. Leave a blank line between paragraphs. **Bullet points** take one per line.

**Course map**
- Each **term** is a row and each **course** is a box. Set a course's **Status** to colour it: transfer, complete, in progress, registered or planned. The legend updates itself.
- The **second grid** (previous school) has its own heading and note in the section's ✎. Leave it empty to hide it.

**Transcript page**
- **Schools / groups** each have a title, subtitle and cumulative GPA, shown beside the heading.
- **Terms** have a term GPA and an optional standing badge (e.g. "Dean's List").
- **Courses** have a code, title, credits and grade.
- **Upload transcript PDF** adds a "View documented unofficial transcripts (PDF)" link that opens in a new tab.

**Sync GitHub repos**
- The editor asks GitHub's public API for your public repositories. Your username comes from the GitHub link in your header.
- A repo counts as "on the page" when its link appears anywhere in your content. Removing a project brings its repo back into the count.
- **Add to Projects** creates an entry with the repo's name, language, month created, description and link, placed by date among your projects.
- **Don't show again** hides a repo for good. Hidden repos are listed under **Hidden repos** in the same window, where you can show them again. The list is saved in `editor/github_excluded_repos.json`, on your computer only.
- **Check GitHub again** refreshes the list. GitHub allows 60 checks an hour without signing in, so the editor reuses the answer for 5 minutes.

**Uploads**
- **Photo:** JPG, PNG, WebP or GIF. **PDFs:** resume and transcript. Up to 10 MB each.
- Each upload gets a new name in `site/images/` or `site/files/`. Uploads you replace or never save are deleted automatically.

**Backups**
- Every save copies the previous `content.json` into `editor/backups/` (the last 30). To roll back, copy one over `site/content.json` while the editor is stopped.

---

## Publishing changes

1. Edit in the editor and click **Save**.
2. Click **Publish**, type a short message (e.g. "Add new project") and click **Done**.
3. The editor runs `git add site netlify.toml .gitignore`, `git commit` and `git push` for you. The status bar shows what happened.
4. Netlify notices the push and updates the live site in a minute or two.

If GitHub refuses the push (no SSH key, no internet, or newer changes on GitHub), the status bar says why and nothing is overwritten. Fix it, or run `git pull` in Terminal, then try again.

The Publish button only ever adds `site/`, `netlify.toml` and `.gitignore`. Changes to the editor itself, or to this README, are committed by hand.

---

## Removing parts you don't need

- **A section** (e.g. News, Course Map): hover the section heading and click ✕, then Save. Or leave it empty: empty sections are hidden from visitors and the menu automatically.
- **The transcript page:**
  1. Delete the **Transcripts** section on the home page. That removes the link and the menu entry.
  2. Optional: delete `site/transcript.html` so the page can't be reached at all.
- **The resume page:** delete the **Resume** section. `site/resume.html` is a fallback page and can be deleted too.
- **The previous-school grid** on the course map: clear its heading and delete its terms.

---

## Changing colours and fonts

Everything visual is in `site/style.css`. The main colours are at the top:

```css
:root {
  --color-text: #212529;     /* body text */
  --color-heading: #34495e;  /* section headings */
  --color-link: #2e78b7;     /* links and the menu */
  --color-accent: #ad0940;   /* error messages */
}
```

Change those and refresh. The course-map colours are further down (`.course-status-…`). The favicon is `site/favicon.svg`; replace it with your own (an `.svg` or `.ico`, then update the `<link rel="icon">` line in the three HTML files).

---

## Other free hosts

The site is plain files in `site/`, so any static host works. The editor's Publish button still just pushes to GitHub.

| Host | Settings |
| --- | --- |
| **Netlify** (recommended) | Reads `netlify.toml`: publish directory `site`, no build command. Security headers included. |
| **Cloudflare Pages** | Connect the repo, build command empty, build output directory `site`. To keep the security headers, copy them from `netlify.toml` into a `site/_headers` file (Cloudflare's format). |
| **Vercel** | Import the repo, framework "Other", no build command, output directory `site`. |
| **GitHub Pages** | Pages only serves the repo root or a `/docs` folder, so use a GitHub Actions workflow that uploads `site/`, or use one of the hosts above. |

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Opening `site/index.html` directly shows nothing | The pages load `content.json` with JavaScript, which browsers block for files opened from Finder or Explorer. Use the editor, or run `python3 -m http.server 8000 --directory site` and open http://localhost:8000. |
| "Save failed: …" | The message says what's wrong (e.g. an invalid site address, or "You are not logged in" after a long break). Fix it and save again. Nothing is written until it passes. |
| Publish fails with "Permission denied (publickey)" | `git push` needs a key without a passphrase, or a key loaded in your SSH agent. Test with `ssh -T git@github.com`. See GitHub's SSH guide. |
| Publish fails because "the remote contains work you do not have" | Someone (or you, on github.com) changed the repo. Run `git pull` in the project folder, then Publish again. |
| The Sync button shows **!** | Hover it for the reason: no GitHub link in your header, no internet, or GitHub's hourly limit (try again later). |
| The Mac app says it can't find the editor | Keep the app inside the project folder, or set `projectFolderFullPath` (see step 4). Its log is in `editor/editor.log`. |
| Port 8765 is already in use | An editor is already running: open http://127.0.0.1:8765. Or start another on a different port with `python3 editor/editor_server.py --port 8770`. |
| Forgot your password | Run `python3 editor/editor_server.py --set-password` again. |
| The live site didn't change | Check that Publish succeeded, then check the **Deploys** tab in Netlify. Hard-refresh the browser (⌘⇧R / Ctrl+Shift+R). |

---

## Project structure

```
├── Portfolio Editor.app     Mac app: double-click to start the editor
├── LICENSE.md               MIT License
├── netlify.toml             Netlify settings: publish site/, security headers
├── site/                    The website (the only folder that goes live)
│   ├── index.html           Home page
│   ├── transcript.html      Transcript page
│   ├── resume.html          Resume fallback page
│   ├── content.json         ALL your content: edited by the editor
│   ├── script.js            Builds the pages from content.json
│   ├── style.css            Look and layout
│   ├── favicon.svg          Browser tab icon
│   ├── images/              Headshot (uploads go here)
│   └── files/               Resume and transcript PDFs (uploads go here)
├── editor/                  Runs only on your computer
│   ├── editor_server.py     Local server: login, save, uploads, publish, GitHub sync
│   ├── static/editor.js     The editing layer (controls, dialogs, toolbar)
│   ├── static/editor.css    Editing layer styles
│   ├── password_hash.txt    Created by --set-password (git-ignored)
│   ├── backups/             Last 30 versions of content.json (git-ignored)
│   └── github_excluded_repos.json  Repos you hid from Sync (git-ignored)
└── docs/screenshots/        Images used in this README
```

---

## License

This template is released under the **[MIT License](LICENSE.md)**.

**In plain words** (this summary isn't legal advice; [LICENSE.md](LICENSE.md) is what counts): you can use, change, share and even sell it, for personal or commercial projects. The one condition is that copies of the code keep the copyright notice and license in [LICENSE.md](LICENSE.md). It comes with no warranty.

A small credit link in your site's footer, or a star on the repository, is appreciated but not required.

---

Built in collaboration with Claude Code.
