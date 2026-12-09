# AniList and MyAnimeList

Every reader can link their own [AniList](https://anilist.co) and [MyAnimeList](https://myanimelist.net) account. ManhuaReader then keeps them in step with the reader's library here, like the trackers of Mihon or Tachiyomi:

| What | Direction | How |
| --- | --- | --- |
| **Saved series** | list → library | Series on the list with a chosen status (Reading, Planning, Completed and Paused by default; Dropped too if you tick it) come into **My library**, once. A series you take out of your library stays out. |
| | library → list | A series you add to your library, or start reading, goes on the list as Planning (or Reading). A series you take out of your library comes off the list if you never read any of it, or is marked Dropped there if you did (so what you read stays on the list). Completed series stay as they are. Put back in your library, a Dropped series is Reading (or Planning) again. Switch all of this off with **Keep my library on …**. |
| **Status** | both ways | Your status in My library (Reading, Plan to read, Completed, Paused, Dropped) is the list's status. Set by hand or moved on by reading here, it goes to both lists; changed on a site, it comes here at the next sync and goes on to the other list. |
| **Chapters read** | both ways | The number of the last chapter read. Whichever side is further wins, and nothing is ever marked unread. Chapters read elsewhere are marked read here (only those in the library). Reading the last chapter the site knows marks the series Completed there. |
| **Ratings** | both ways | Your rating out of 10, on a series page. The side that changed since the last sync wins. MyAnimeList only keeps whole points, so 8.5 is 9 there. |

**18+ series** are a choice per account (**Settings › Lists › 18+ series**): **Everything** (the default), **No 18+** or **Only 18+** (1.19.0). A series counts as 18+ when it is on the site (AniList's adult flag, MyAnimeList's "nsfw") or in the library. With **No 18+**, 18+ series are left alone both ways: they don't come into your library, aren't put on your list, and their chapters read and ratings don't sync. **Only 18+** is the other way round: only 18+ series sync with that account, everything else is left alone there. Entries left out aren't counted or listed as missing. When the choice changes, the next sync treats the entries that come in as new: progress catches up and a rating set here wins.

## Several accounts of one site

A reader can link more than one account of each site (1.19.0), say a main AniList on **No 18+** and a second one on **Only 18+**. Under a linked account, **Link another AniList account** asks what the new account syncs, then goes to the site. Sign out on the site first (or use a private window): the site signs you in as whoever is signed in there, and signing in as an account that is linked already only renews its sign-in.

Each account keeps its own choices and its own record of what its list held, and every account syncs with the one library here: a series added here goes onto each account it belongs on, chapters read go to each, and a status or rating changed on one account comes here and goes on to the others. An entry picked by hand on a series page counts for the other accounts of that site too (they are the same series there). With several accounts of a site, the series page and the log name the account: "AniList (reader_after_dark)".

Changes made here go to the lists by themselves a few seconds later: finishing a chapter (or marking chapters read), rating a series, adding one to your library or taking one out. Changes made on the sites come here every 15 minutes, right after linking, and when you tap **Sync now** in **Settings › Lists**. The server's log has a line for each change it sends (`List sync: …`).

A series can only sync when ManhuaReader knows its entry on the site. If the series page says **Not found on AniList** (or MyAnimeList), nothing is sent for it: tap **Find** to pick it, or it isn't on that site at all. Series left out because they are 18+ say so there too.

## Matching series

A list entry is matched to a series here by:

1. its AniList or MyAnimeList id, which the server finds for most series (from `manhua.json`, or its own look-up on AniList, MangaUpdates and MangaDex),
2. otherwise the exact title (letters and digits only, so "Solo Leveling!" and "solo-leveling" are the same), English, romaji, native or a synonym, when exactly one series has it,
3. for a series you read, add or rate that has no id for the site and isn't on your list yet: a search on the site for its title. Only one exact title match counts; it is kept like a pick by hand. Nothing found: tried again a day later.

When a match is wrong or missing, open the series and tap **Change** (or **Find**) next to the list: search the site and pick the right one, or say it isn't on that site. Entries that aren't on this server are listed under **Settings › Lists › Show**; they come into your library by themselves once ManhuaScraper has them (an admin adds them there, for example with an import list).

## Why only these two

AniList and MyAnimeList let you sign in on their own page (OAuth), so ManhuaReader never sees your password there. MangaUpdates, Kitsu and MangaDex only give an app a token for your user name and password, which this project doesn't ask for. ManhuaScraper's import lists still read MangaUpdates, Kitsu and MangaDex lists to add series to the server.

## Setting it up (admins, once)

Register ManhuaReader as an app on each site; then readers can link their own accounts. In ManhuaReader, open **Settings › Admin › List sites**: it shows the **redirect URL** to register on each site, and the site must get exactly that address, letter for letter (`http` or `https`, port, path, no slash added at the end). A site refuses the sign-in when they differ: MyAnimeList says *invalid_client, Client authentication failed*, AniList shows an error after you sign in.

By default the redirect URL is the address readers open ManhuaReader at plus `/api/lists/<site>/callback`, for example `http://10.10.10.47:8788/api/lists/mal/callback`. **A home-network address is fine**: the site never calls your server, it only sends your browser there, and your browser reaches it at home. Set **Address readers use** if you open Settings from another address than readers do (a host name, a reverse proxy, https), so the redirect URL is always the same.

### When the site can't send you back by itself

Some setups can't use the server's own address: a site that won't take it, an app registered with another address (your own website, say), or readers away from home. Then put the address you registered in **Registered another address?** under the site. ManhuaReader sends that one, and after a reader allows ManhuaReader on the site, they land on that address with `?code=…` in it. Even if the page doesn't open, the address bar has what's needed: they copy the whole address into the box that **Settings › Lists** shows and tap **Finish linking**. The code alone works too.

AniList also has its own copy-the-code page: register `https://anilist.co/api/v2/oauth/pin` as the redirect URL and tap **Use AniList's copy-the-code page instead**. After allowing, AniList shows a code to paste. With that page, an AniList client works even without a secret: AniList then shows the token itself (a long text starting with `eyJ`), which is pasted the same way.

### AniList

1. Sign in on AniList and open **Settings › Developer** ([anilist.co/settings/developer](https://anilist.co/settings/developer)), **Create New Client**.
2. Name: ManhuaReader. Redirect URL: the one Settings shows for AniList (or AniList's pin page, above).
3. Paste the client **ID** and **Secret** in **Settings › Admin › List sites › AniList** and save.

AniList sign-ins last a year; after that ManhuaReader asks the reader to link again.

### MyAnimeList

1. Sign in on MyAnimeList and open **Account Settings › API** ([myanimelist.net/apiconfig](https://myanimelist.net/apiconfig)), **Create ID** (or **Edit** the one you have).
2. App type: **web**. **App Redirect URL**: the one Settings shows for MyAnimeList, exactly. Homepage URL can be any whole address (`https://…`). Fill in the other fields.
3. Paste the **Client ID** (and the **Client Secret**, if it shows one) in **Settings › Admin › List sites › MyAnimeList** and save.

A MyAnimeList account that signs in with Google (or Apple, or Facebook) links the same way: the sign-in happens on MyAnimeList's own page, which offers those buttons. ManhuaReader only gets the token afterwards. MyAnimeList sign-ins last a month and are renewed by themselves.

### When linking fails

| What you see | What to check |
| --- | --- |
| MyAnimeList: *invalid_client, Client authentication failed*, before any sign-in page | The App Redirect URL on MyAnimeList isn't exactly the redirect URL Settings shows. |
| AniList: an error page after signing in | The same, for the AniList client's Redirect URL. |
| *… answered 401: Client authentication failed* in ManhuaReader | Client ID or secret, or the redirect URL in Settings, doesn't match the site. |
| *This link has expired* | More than 15 minutes passed, the code was already used, or the server restarted in between. Tap **Link** again. |

## Privacy

Each account's sign-in tokens stay in ManhuaReader's database (`trackers` table, one row per linked account) and are only sent to the site they belong to. Unlinking forgets them and what the list held; your library, progress and ratings here stay. Removing an account removes its links and ratings.
