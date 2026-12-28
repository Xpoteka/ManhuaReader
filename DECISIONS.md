# Decisions

Judgment calls made while working through [docs/plan-good-to-great.md](docs/plan-good-to-great.md), newest last. Each says what was chosen, why, and how to undo it.

## How the work is done

- **Branch and worktree.** The work is on the branch `good-to-great`, in its own worktree beside the main checkout, starting from `main` at 1.45.0. The main checkout was not touched.
- **Nothing is pushed or released.** The goal says "commit". Merging to `main` cuts a public release, builds the Docker image and uploads to TestFlight, so that stays with the owner. Each step still gets its version number and release notes, so it is ready to merge.
- **Boxes.** The plan had none; every numbered item got one. "Note it in PLAN.md" is taken as a **Blocked** note under the item in the plan itself, because there is no PLAN.md.
- **End-to-end tests in parts.** `npm run e2e:parallel` runs the same tests as `npm run e2e` in parts side by side, each with a server, library and database of its own. 5:00 became 2:40 here.

## Step 0

- **0.1 and 0.2 are not done.** Both change settings on the live server, for every reader, and the plan says each needs the owner's yes. "Don't ask me" is not that yes, so they are marked Blocked with the exact switch to flip. In the code both defaults are the strict ones already.
- **0.4 needed nothing.** `library-filters` was merged as pull request #83; its content is identical to `main`.

## Step 1

- **1.1 to 1.6 share one commit.** They change the same files (cache, Home, series page), and splitting them afterwards would have made commits nobody had tested. Each was built and tested on its own first.
- **The web can't mark pictures as "for later".** The apps send `Purpose: prefetch`, so the server makes those pages after what somebody waits for; a browser does not let a page set that header on a picture. On the web they count as ordinary requests.
- **Opening a prepared chapter waits up to 150 ms for the newest place** from the server, so reading on from another device still lands right. After that it opens on the place it knows.
- **What the app keeps lives in the system's cache folder** (IndexedDB on the web), not in SQLite: it is a copy, one file an answer, and the system may clear it. 24 MB at most, one folder per account and server.
- **Changing the 18+ choice erases what was kept**, so nothing hidden stays on the device. The next opening of each screen then loads as before.
- **A book or audiobook waits for the server to say where the reader is**, 2.5 seconds at most, although its page is kept: the kept place may be older than one from another device.
- **Home's rows are still put together in the app.** The server sends the likeliest cards for each row instead of finished rows, so older servers and newer ones show the same through the same code.
- **The library list keeps every field** the filters use, and is made smaller by leaving out what is empty and by sending only changes. The server remembers the last four versions per reader (66 KB each with 5,500 series), in memory only.
- **The reader's 150 ms wait on leaving stays.** The plan allows a shorter one only after a test on an iPad, and none was available.
- **The tab bar moves in 260 ms instead of 380**, and what is in the search field shows from the first moments of it.
