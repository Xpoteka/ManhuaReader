# AniList and MyAnimeList

Every reader can link their own [AniList](https://anilist.co) and [MyAnimeList](https://myanimelist.net) account. ManhuaReader then keeps them in step with the reader's library here, like the trackers of Mihon or Tachiyomi:

| What | Direction | How |
| --- | --- | --- |
| **Saved series** | list → library | Series on the list with a chosen status (Reading, Planning, Completed and Paused by default; Dropped too if you tick it) come into **My library**, once. A series you take out of your library stays out. |
| | library → list | A series you add to your library, or start reading, goes on the list as Planning (or Reading). Switch off with **Add my library to …**. |
| **Chapters read** | both ways | The number of the last chapter read. Whichever side is further wins, and nothing is ever marked unread. Chapters read elsewhere are marked read here (only those ManhuaScraper has downloaded). Reading the last chapter the site knows marks the series Completed there. |
| **Ratings** | both ways | Your rating out of 10, on a series page. The side that changed since the last sync wins. MyAnimeList only keeps whole points, so 8.5 is 9 there. |

**18+ series** can be left out per list (**Settings › Lists › 18+ series**, on by default). Switched off, a series that is 18+ on the site (AniList's adult flag, MyAnimeList's "nsfw") or in ManhuaScraper is left alone both ways: it doesn't come into your library, isn't put on your list, and its chapters read and rating don't sync. Its entry isn't counted or listed as missing either. Switched back on, the next sync treats those entries as new: progress catches up and a rating set here wins.

Syncing runs every hour, right after linking, after you finish a chapter, rate a series or add one to your library, and when you tap **Sync now** in **Settings › Lists**.

## Matching series

A list entry is matched to a series here by:

1. its AniList or MyAnimeList id, which ManhuaScraper knows for most series (from AniList and MangaDex; ManhuaScraper 3.1.0 shares them on `/api/content/ids`),
2. otherwise the exact title (letters and digits only, so "Solo Leveling!" and "solo-leveling" are the same), English, romaji, native or a synonym, when exactly one series has it.

When a match is wrong or missing, open the series and tap **Change** (or **Find**) next to the list: search the site and pick the right one, or say it isn't on that site. Entries that aren't on this server are listed under **Settings › Lists › Show**; they come into your library by themselves once ManhuaScraper has them (an admin adds them there, for example with an import list).

## Why only these two

AniList and MyAnimeList let you sign in on their own page (OAuth), so ManhuaReader never sees your password there. MangaUpdates, Kitsu and MangaDex only give an app a token for your user name and password, which this project doesn't ask for. ManhuaScraper's import lists still read MangaUpdates, Kitsu and MangaDex lists to add series to the server.

## Setting it up (admins, once)

Register ManhuaReader as an app on each site; then readers can link their own accounts. In ManhuaReader, open **Settings › List sites**: it shows the **redirect URL** to give each site. It is the address readers open ManhuaReader at plus `/api/lists/<site>/callback`, so it must be an address their browsers reach (for example `http://10.10.10.47:8788/api/lists/anilist/callback`). Set **Address readers use** if you open Settings from another address than readers do.

### AniList

1. Sign in on AniList and open **Settings › Developer** ([anilist.co/settings/developer](https://anilist.co/settings/developer)), **Create New Client**.
2. Name: ManhuaReader. Redirect URL: the one Settings shows for AniList.
3. Paste the client **ID** and **Secret** in **Settings › List sites › AniList** and save.

AniList sign-ins last a year; after that ManhuaReader asks the reader to link again.

### MyAnimeList

1. Sign in on MyAnimeList and open **Account Settings › API** ([myanimelist.net/apiconfig](https://myanimelist.net/apiconfig)), **Create ID**.
2. App type: **web**. App redirect URL: the one Settings shows for MyAnimeList. Fill in the other fields (name, description, homepage: your server's address is fine).
3. Paste the **Client ID** (and the **Client Secret**, if it shows one) in **Settings › List sites › MyAnimeList** and save.

MyAnimeList sign-ins last a month and are renewed by themselves.

## Privacy

Each account's sign-in tokens stay in ManhuaReader's database (`trackers` table) and are only sent to the site they belong to. Unlinking forgets them and what the list held; your library, progress and ratings here stay. Removing an account removes its links and ratings.
