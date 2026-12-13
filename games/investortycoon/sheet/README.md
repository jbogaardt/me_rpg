# The quest book (Google Sheet)

Optional. Without it the game works as before: a passed quiz gives a proof to text, and a quest counts once its cash entry is pushed in `accounts.json`. With it, a passed quiz lands as a row in a Google Sheet, the owner sets its status there, and every device sees it without a push.

## Set it up (about ten minutes, once)

1. Make a new Google Sheet (any name). Keep it private: do not share it.
2. **Extensions → Apps Script**. Delete what is there, paste all of `Code.gs` from this folder, and save.
3. In the script editor choose the function **setup** and press **Run**. Approve the permissions it asks for (the sheet, and sending yourself email). The sheet now has a **Quests** tab and a **Pins** tab. On a personal Gmail account the first run shows *"Google hasn't verified this app"*: choose **Advanced → Go to (your project) (unsafe)**; it is your own script asking for your own sheet.
4. In the **Pins** tab, type a PIN beside each player (4 to 8 characters; the column is plain text, so `0421` keeps its zero). Tell each child theirs in person. PINs live only in this sheet and on the child's device: never put them in the repository.
5. **Deploy → New deployment → Web app**. Execute as **Me**; who has access: **Anyone**. Deploy, and copy the web app URL (it ends in `/exec`).
6. Put that URL in `accounts.json` as `"sheet": "https://script.google.com/macros/s/…/exec"` (top level, beside `rules`) and push.

After changing `Code.gs` later: **Deploy → Manage deployments → Edit → New version**, so the same URL serves the new code.

## Using it

- A passed quiz adds a row with Status **pending** and emails you (turn that off with `NOTIFY = false`).
- When you have moved the money, set **Status** to `paid` and fill **Amount** (and **Paid on** if it was a different day). The quest then counts everywhere: XP, trophies, and the amount as cash in the Vault.
- `recorded` counts the quest with no money. `rejected` lets the player take it again.
- Entries in `accounts.json` still work and win if both name the same quest, so nothing is ever counted twice.

## What is and is not protected

The web app's address is in the public page, so anyone can find it. They can read the rows (player ids, quest ids, statuses, amounts: no more than the game already shows) and nothing else. Writing needs a player's PIN, eight wrong tries lock that player for an hour, and a row is only ever created as **pending**: only an edit in the sheet, by you, makes it worth anything.

Two limits to know:

- The lockout is per player, not per visitor: Apps Script does not tell a script the caller's IP address. Someone guessing PINs gets eight tries an hour for each player, and while they are at it that player is locked out too (the texted proof still works).
- Reading the rows shows the player ids, so keep them to what the game already publishes (first names). Never use anything sensitive as a player id.
